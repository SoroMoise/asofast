"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import {
  applyPrices,
  fetchPlayCatalog,
  reloadMatrix,
  saveColumnMapping,
  saveMatrixPath,
  simulatePrices,
} from "@/app/(app)/projects/[projectId]/prices/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import type { Catalog, CatalogOption, MatrixState, ProductSimulation, Simulation } from "@/lib/pricing";
import type { PriceHistoryEntry, PriceMapping } from "@/lib/pricing/db";
import { COLUMN_KIND, COLUMN_LABELS, type PriceColumn } from "@/lib/pricing/matrix";
import { cn } from "@/lib/utils";

const STATUS_LABELS = { changed: "Changed", added: "Added", same: "Unchanged" } as const;

/** Date ISO -> "2026-12-20 05:14 UTC": identique côté serveur et client. */
function formatDate(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function optionLabel(o: CatalogOption): string {
  const details = [o.period, o.state, `${o.regionCount} countries`].filter(Boolean).join(", ");
  return `${o.productId} · ${o.optionId}${o.productTitle ? ` — ${o.productTitle}` : ""} (${details})`;
}

/**
 * Suggestion tirée de "produits" dans la matrice: l'identifiant exact s'il
 * existe dans Play, ou le produit seul s'il n'a qu'une option.
 */
function suggestedRef(noted: string | undefined, options: CatalogOption[]): string | undefined {
  if (!noted) return undefined;
  if (options.some((o) => o.ref === noted)) return noted;
  const sameProduct = options.filter((o) => o.productId === noted.split(":")[0]);
  return sameProduct.length === 1 ? sameProduct[0].ref : undefined;
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="whitespace-pre-wrap break-words rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {children}
    </div>
  );
}

export function PricesPanel({
  projectId,
  initialMatrix,
  initialMapping,
  history,
}: {
  projectId: string;
  initialMatrix: MatrixState;
  initialMapping: PriceMapping;
  history: PriceHistoryEntry[];
}) {
  const router = useRouter();
  const [matrix, setMatrix] = React.useState(initialMatrix);
  const [pathInput, setPathInput] = React.useState(initialMatrix.path);
  const [pathError, setPathError] = React.useState<string | null>(null);
  const [savingPath, startSavingPath] = React.useTransition();

  const [mapping, setMapping] = React.useState<PriceMapping>(initialMapping);
  const [mappingError, setMappingError] = React.useState<string | null>(null);
  const [catalog, setCatalog] = React.useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = React.useState<string | null>(null);
  const [loadingCatalog, setLoadingCatalog] = React.useState(false);

  const [simulation, setSimulation] = React.useState<Simulation | null>(null);
  const [simulating, setSimulating] = React.useState(false);
  // Un seul envoi à la fois: deux base plans d'un même abonnement partent dans
  // le même PATCH (le serveur sérialise aussi, voir lib/pricing/lock.ts).
  const [applyingColumn, setApplyingColumn] = React.useState<PriceColumn | null>(null);

  const countries = React.useMemo(
    () => new Map(matrix.regions.map((r) => [r.region, r.country])),
    [matrix.regions]
  );

  const updateMapping = React.useCallback(
    async (column: PriceColumn, ref: string) => {
      setMapping((m) => ({ ...m, [column]: ref }));
      setSimulation(null);
      const res = await saveColumnMapping(projectId, column, ref);
      setMappingError(res.error ?? null);
    },
    [projectId]
  );

  const loadCatalog = React.useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    const res = await fetchPlayCatalog(projectId);
    setLoadingCatalog(false);
    if (res.error || !res.catalog) {
      setCatalogError(res.error ?? "Unable to read the Google Play products.");
      return;
    }
    setCatalog(res.catalog);
  }, [projectId]);

  // Catalogue lu à l'ouverture de l'onglet: on choisit dans une liste.
  React.useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  // Préremplit une colonne jamais réglée avec ce que la matrice note sous
  // "produits". « Not synced » est enregistré ("") et n'est donc jamais remplacé.
  React.useEffect(() => {
    if (!catalog) return;
    for (const column of matrix.columns) {
      if (column in mapping) continue;
      const options = COLUMN_KIND[column] === "subscription" ? catalog.subscriptions : catalog.oneTime;
      const ref = suggestedRef(matrix.products[column], options);
      if (ref) void updateMapping(column, ref);
    }
  }, [catalog, matrix.columns, matrix.products, mapping, updateMapping]);

  function savePath(e: React.FormEvent) {
    e.preventDefault();
    startSavingPath(async () => {
      const res = await saveMatrixPath(projectId, pathInput);
      setPathError(res.error ?? null);
      if (res.matrix) setMatrix(res.matrix);
      setSimulation(null);
    });
  }

  function reload() {
    startSavingPath(async () => {
      setMatrix(await reloadMatrix(projectId));
      setSimulation(null);
    });
  }

  async function runSimulation() {
    setSimulating(true);
    // La matrice est relue côté serveur à chaque simulation: on rafraîchit aussi l'affichage.
    const [res, fresh] = await Promise.all([simulatePrices(projectId), reloadMatrix(projectId)]);
    setMatrix(fresh);
    setSimulation(res);
    setSimulating(false);
  }

  const mappedColumns = matrix.columns.filter((c) => mapping[c]);
  const canSimulate = matrix.ready && mappedColumns.length > 0 && !simulating && !applyingColumn;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Price matrix</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form onSubmit={savePath} className="flex flex-col gap-1.5">
            <Label htmlFor="matrix-path">Path of the app&apos;s prices.json on this computer</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="matrix-path"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="~/code/health-log/apps/mobile/assets/prices.json"
                className="min-w-0 flex-1 font-mono"
                spellCheck={false}
              />
              <Button type="submit" variant="outline" disabled={savingPath}>
                {savingPath ? <Spinner /> : null} Save
              </Button>
              {matrix.path ? (
                <Button type="button" variant="ghost" onClick={reload} disabled={savingPath}>
                  Reload
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              ASOFAST only reads this file. The matrix is edited in the app&apos;s repository.
            </p>
          </form>
          {pathError ? <Alert>{pathError}</Alert> : null}
          {matrix.error ? <Alert>{matrix.error}</Alert> : null}
          {matrix.path && !matrix.error ? <MatrixSummary matrix={matrix} /> : null}
        </CardContent>
      </Card>

      {matrix.columns.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Google Play products</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {loadingCatalog ? (
                <>
                  <Spinner /> Reading the subscriptions and one-time products from Google Play…
                </>
              ) : catalog ? (
                `${catalog.subscriptions.length} base plan(s) and ${catalog.oneTime.length} purchase option(s) found.`
              ) : null}
              <Button type="button" variant="ghost" size="sm" onClick={loadCatalog} disabled={loadingCatalog}>
                Reload from Google Play
              </Button>
            </div>
            {catalogError ? <Alert>{catalogError}</Alert> : null}
            {matrix.columns.map((column) => {
              const kind = COLUMN_KIND[column];
              const options = catalog ? (kind === "subscription" ? catalog.subscriptions : catalog.oneTime) : [];
              const current = mapping[column] ?? "";
              const known = options.some((o) => o.ref === current);
              return (
                <div key={column} className="flex flex-col gap-1.5">
                  <Label htmlFor={`map-${column}`}>
                    {COLUMN_LABELS[column]} <span className="font-mono text-muted-foreground">({column})</span>{" "}
                    <span className="font-normal text-muted-foreground">
                      → {kind === "subscription" ? "subscription base plan" : "one-time product purchase option"}
                    </span>
                  </Label>
                  <select
                    id={`map-${column}`}
                    value={current}
                    onChange={(e) => void updateMapping(column, e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <option value="">Not synced</option>
                    {current && !known ? (
                      <option value={current}>
                        {current}
                        {catalog ? " (not found in Google Play)" : ""}
                      </option>
                    ) : null}
                    {options.map((o) => (
                      <option key={o.ref} value={o.ref}>
                        {optionLabel(o)}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
            {mappingError ? <Alert>{mappingError}</Alert> : null}
          </CardContent>
        </Card>
      ) : null}

      {matrix.columns.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Simulation</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={runSimulation} disabled={!canSimulate}>
                {simulating ? (
                  <>
                    <Spinner /> Simulating…
                  </>
                ) : (
                  "Simulate"
                )}
              </Button>
              <p className="text-xs text-muted-foreground">
                Reads Google Play and the matrix, and changes nothing. Each product is then applied on its own.
              </p>
            </div>
            {!matrix.ready ? (
              <p className="text-sm text-destructive">Sending is blocked until the matrix passes its checks.</p>
            ) : mappedColumns.length === 0 ? (
              <p className="text-sm text-muted-foreground">Link at least one column to a Google Play product.</p>
            ) : null}
            {simulation?.error ? <Alert>{simulation.error}</Alert> : null}
            {simulation?.regionsVersion ? (
              <p className="text-xs text-muted-foreground">Google Play regions version: {simulation.regionsVersion}</p>
            ) : null}
            {simulation?.products.map((product) => (
              <ProductResult
                key={product.column}
                projectId={projectId}
                product={product}
                canApply={matrix.ready && !simulating && !simulation.error && !applyingColumn}
                applying={applyingColumn === product.column}
                onApplyingChange={(on) => setApplyingColumn(on ? product.column : null)}
                onApplied={() => {
                  router.refresh();
                  void runSimulation();
                }}
              />
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No price sent to Google Play from ASOFAST yet.</p>
          ) : (
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Date</th>
                    <th className="py-2 pr-4 font-medium">Product</th>
                    <th className="py-2 pr-4 font-medium">Country</th>
                    <th className="py-2 pr-4 text-right font-medium">Old price</th>
                    <th className="py-2 text-right font-medium">New price</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className="whitespace-nowrap py-1.5 pr-4 text-muted-foreground">{formatDate(h.appliedAt)}</td>
                      <td className="py-1.5 pr-4">
                        {COLUMN_LABELS[h.column] ?? h.column}{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          {h.productId}:{h.optionId}
                        </span>
                      </td>
                      <td className="py-1.5 pr-4">
                        {countries.get(h.region) ?? h.region}{" "}
                        <span className="font-mono text-xs text-muted-foreground">{h.region}</span>
                      </td>
                      <td className="whitespace-nowrap py-1.5 pr-4 text-right tabular-nums">
                        {h.oldPrice ? `${h.oldPrice} ${h.currency}` : "-"}
                      </td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums">
                        {h.newPrice} {h.currency}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function MatrixSummary({ matrix }: { matrix: MatrixState }) {
  const rules: string[] = [];
  if (matrix.rules.remise_annuelle_pct) {
    rules.push(`annual discount ${matrix.rules.remise_annuelle_pct[0]}–${matrix.rules.remise_annuelle_pct[1]}%`);
  }
  if (matrix.rules.a_vie_min_annuel) rules.push(`lifetime ≥ ${matrix.rules.a_vie_min_annuel}× annual`);
  if (matrix.rules.fixes) rules.push(`fixed regions: ${Object.keys(matrix.rules.fixes).join(", ")}`);
  if (matrix.rules.devises_fixes) rules.push(`fixed currencies: ${Object.keys(matrix.rules.devises_fixes).join(", ")}`);
  if (matrix.rules.plancher_a_vie_bande_a) rules.push("band A lifetime floor");
  const check = matrix.check;

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        {matrix.regions.length} countries · columns: {matrix.columns.map((c) => COLUMN_LABELS[c]).join(", ")}
        {rules.length > 0 ? ` · rules: ${rules.join(" · ")}` : " · no rules under \"regles\""}
      </p>
      <p className="text-xs text-muted-foreground">
        {matrix.regions.map((r) => `${r.region} ${r.currency}`).join(" · ")}
      </p>
      {matrix.ready ? (
        <p role="status" className="text-tertiary">
          Every price sits on a native price point and the matrix holds its rules (price-round.py checks).
        </p>
      ) : check ? (
        <Alert>
          <p className="font-medium">Sending is blocked: the matrix does not pass the price-round.py checks.</p>
          {check.moves.length > 0 ? (
            <>
              <p className="mt-2">price-round.py would still move {check.moves.length} price(s):</p>
              <ul className="list-disc pl-5">
                {check.moves.map((m) => (
                  <li key={`${m.region}-${m.column}`}>
                    {m.region} {m.column} {m.before} → {m.after} {m.currency}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {check.problems.length > 0 ? (
            <>
              <p className="mt-2">{check.problems.length} problem(s):</p>
              <ul className="list-disc pl-5">
                {check.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </>
          ) : null}
          {check.duplicates.length > 0 ? (
            <p className="mt-2">Listed twice: {check.duplicates.join(", ")}.</p>
          ) : null}
          <p className="mt-2 text-xs">
            Fix it in the app&apos;s repository, for example with{" "}
            <code className="font-mono">python3 scripts/pricing/price-round.py --matrix … --apply</code> from
            app-factory, then reload.
          </p>
        </Alert>
      ) : null}
    </div>
  );
}

function ProductResult({
  projectId,
  product,
  canApply,
  applying,
  onApplyingChange,
  onApplied,
}: {
  projectId: string;
  product: ProductSimulation;
  /** Faux pendant une simulation ou l'envoi d'un autre produit. */
  canApply: boolean;
  applying: boolean;
  onApplyingChange: (applying: boolean) => void;
  onApplied: () => void;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [warning, setWarning] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const same = product.lines.filter((l) => l.status === "same").length;

  async function apply() {
    onApplyingChange(true);
    setError(null);
    setWarning(null);
    const res = await applyPrices(projectId, product.column, product.fingerprint);
    onApplyingChange(false);
    setConfirming(false);
    if (res.error || !res.result) {
      setError(res.error ?? "Applying failed.");
      return;
    }
    const { applied, regionsVersion, confirmedByReading, historyError } = res.result;
    setDone(
      `Applied to ${applied} countr${applied > 1 ? "ies" : "y"} (regions version ${regionsVersion}).` +
        (confirmedByReading ? " Google Play did not answer in time, but reading the product back shows the new prices." : "")
    );
    if (historyError) setWarning(`The prices are in Google Play, but the history could not be saved: ${historyError}`);
    onApplied();
  }

  return (
    <section className="flex flex-col gap-3 rounded-md border p-4" aria-label={`${COLUMN_LABELS[product.column]} prices`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {COLUMN_LABELS[product.column]}{" "}
          <span className="font-mono text-sm font-normal text-muted-foreground">{product.ref}</span>
        </h3>
        {!product.error ? (
          <p className="text-xs text-muted-foreground">
            {product.changes} change(s) · {same} unchanged · {product.skipped.length} left untouched
          </p>
        ) : null}
      </div>

      {product.error ? <Alert>{product.error}</Alert> : null}

      {product.lines.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Country</th>
                <th className="py-2 pr-4 text-right font-medium">In Google Play now</th>
                <th className="py-2 pr-4 text-right font-medium">New price</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {product.lines.map((l) => (
                <tr key={l.region} className={cn("border-t", l.status === "same" && "text-muted-foreground")}>
                  <td className="py-1.5 pr-4">
                    {l.country} <span className="font-mono text-xs text-muted-foreground">{l.region}</span>
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-4 text-right tabular-nums">{l.before}</td>
                  <td className={cn("whitespace-nowrap py-1.5 pr-4 text-right tabular-nums", l.status !== "same" && "font-medium")}>
                    {l.after}
                  </td>
                  <td className="py-1.5">{STATUS_LABELS[l.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {product.skipped.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Left as they are in Google Play (not in the matrix): {product.skipped.join(", ")}
        </p>
      ) : null}

      {done ? (
        <p role="status" className="text-sm text-tertiary">
          {done}
        </p>
      ) : null}
      {warning ? <Alert>{warning}</Alert> : null}
      {error ? <Alert>{error}</Alert> : null}

      {!product.error && product.changes === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to change: Google Play already holds these prices.</p>
      ) : null}

      {!product.error && product.changes > 0 ? (
        confirming ? (
          <div className="flex flex-col gap-3 rounded-md border border-destructive/40 p-3">
            <p className="text-sm font-medium">
              Send {product.changes} price(s) for {product.ref} to Google Play?
            </p>
            {product.kind === "subscription" ? (
              <p className="text-sm text-muted-foreground">
                Existing subscribers keep the price they pay today, whether it goes up or down: these prices apply
                to new subscribers only. ASOFAST never starts a price migration.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                The new prices apply to purchases made from now on.
              </p>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="destructive" onClick={apply} disabled={!canApply}>
                {applying ? (
                  <>
                    <Spinner /> Applying…
                  </>
                ) : (
                  "Confirm and apply"
                )}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirming(false)} disabled={applying}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button type="button" variant="outline" onClick={() => setConfirming(true)} disabled={!canApply}>
              Apply {COLUMN_LABELS[product.column].toLowerCase()} prices…
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}
