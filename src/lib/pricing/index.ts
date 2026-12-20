/**
 * Onglet Prix: lit la matrice de prix de l'app sur le disque, la contrôle
 * (price-round.py), lit le catalogue Play, simule puis applique produit par
 * produit (play-price-sync.py). Simulation par défaut: rien n'est écrit dans
 * Play sans un appel explicite à `applyColumn`.
 *
 * Abonnés existants: un PATCH de base plan ne change que le prix des nouveaux
 * abonnés. Ce module ne lance jamais de migration de prix.
 */

import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { decryptJSON } from "@/lib/crypto";
import { getProject as dbGetProject, getStoreCredentials as dbGetStoreCredentials } from "@/lib/db";
import { parseProject } from "@/lib/db/parse";
import { accessToken } from "@/lib/publish/playstore";
import type { PlayStoreCredentials } from "@/lib/publish/types";
import type { Project } from "@/types";

import { checkMatrix, checkPasses, type MatrixCheck } from "./check";
import {
  getPricingSettings,
  recordPriceChanges,
  type PriceMapping,
} from "./db";
import {
  COLUMN_KIND,
  columnPrices,
  matrixColumns,
  parseMatrix,
  PRICE_COLUMNS,
  type PriceColumn,
  type PriceMatrix,
  type PriceRules,
} from "./matrix";
import { formatMoney, moneyAmount } from "./money";
import {
  changedLines,
  planFingerprint,
  planOneTime,
  planSubscription,
  type ProductPlan,
  type RegionStatus,
} from "./plan";
import { withLock } from "./lock";
import {
  getOneTimeProduct,
  getSubscription,
  latestRegionsVersion,
  listOneTimeProducts,
  listSubscriptions,
  patchOneTimeProduct,
  patchSubscription,
  PlayPricingError,
} from "./play";

const MAX_MATRIX_BYTES = 1024 * 1024;

// --- Matrice ------------------------------------------------------------------

/** Chemin saisi -> chemin absolu (le `~` initial désigne le dossier personnel). */
export function resolveMatrixPath(input: string): string {
  const trimmed = input.trim();
  const expanded =
    trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")
      ? path.join(os.homedir(), trimmed.slice(1))
      : trimmed;
  if (!path.isAbsolute(expanded)) {
    throw new Error("Give the absolute path of the prices.json file (or one starting with ~/).");
  }
  return path.normalize(expanded);
}

/** Lecture seule: ASOFAST n'écrit jamais la matrice. */
export async function readMatrixFile(input: string): Promise<PriceMatrix> {
  const file = resolveMatrixPath(input);
  let info;
  try {
    info = await stat(file);
  } catch {
    throw new Error(`No file at ${file}.`);
  }
  if (!info.isFile()) throw new Error(`${file} is not a file.`);
  if (info.size > MAX_MATRIX_BYTES) throw new Error(`${file} is too large for a price matrix.`);
  const text = await readFile(file, "utf-8");
  try {
    return parseMatrix(text);
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : "invalid matrix"}`);
  }
}

export type MatrixState = {
  path: string;
  error?: string;
  regions: { region: string; country: string; currency: string; band: string }[];
  columns: PriceColumn[];
  /** Identifiants notés sous "produits" dans la matrice. */
  products: PriceMapping;
  rules: PriceRules;
  check?: MatrixCheck;
  /** Contrôles passés: l'envoi est permis. */
  ready: boolean;
};

export async function loadMatrixState(matrixPath: string): Promise<MatrixState> {
  const empty: MatrixState = { path: matrixPath, regions: [], columns: [], products: {}, rules: {}, ready: false };
  if (!matrixPath.trim()) return empty;
  try {
    const matrix = await readMatrixFile(matrixPath);
    const check = checkMatrix(matrix.prix, matrix.regles);
    return {
      path: matrixPath,
      regions: matrix.prix.map((r) => ({
        region: r.region,
        country: r.pays ?? r.region,
        currency: r.devise,
        band: r.bande ?? "",
      })),
      columns: matrixColumns(matrix),
      products: matrix.produits,
      rules: matrix.regles,
      check,
      ready: checkPasses(check),
    };
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : "Unable to read the matrix." };
  }
}

// --- Projet et jeton Play ------------------------------------------------------

function loadPlayProject(projectId: string): Project {
  const project = parseProject(dbGetProject(projectId) ?? {});
  if (!project.id) throw new Error("Project not found.");
  if (project.store !== "playstore") throw new Error("Prices are managed for Google Play projects only.");
  return project;
}

/** Jeton OAuth depuis la clé déjà enregistrée pour le projet. La clé ne quitte
 *  pas cette fonction. */
async function playToken(projectId: string): Promise<string> {
  const row = dbGetStoreCredentials(projectId, "playstore");
  if (!row) throw new Error("Google Play is not connected for this project. Connect it in the Store section first.");
  const creds = decryptJSON<PlayStoreCredentials>(row.encrypted_payload as string);
  return accessToken(creds.serviceAccountJson);
}

// --- Catalogue -----------------------------------------------------------------

export type CatalogOption = {
  /** "productId:basePlanId" ou "productId:purchaseOptionId". */
  ref: string;
  productId: string;
  optionId: string;
  productTitle: string;
  state: string;
  /** Durée ISO 8601 (P1M, P1Y) pour un base plan. */
  period?: string;
  regionCount: number;
};

export type Catalog = { subscriptions: CatalogOption[]; oneTime: CatalogOption[] };

function title(listings: { languageCode?: string; title?: string }[] | undefined): string {
  const list = listings ?? [];
  return (list.find((l) => l.languageCode?.startsWith("en")) ?? list[0])?.title ?? "";
}

export async function loadCatalog(projectId: string): Promise<Catalog> {
  const project = loadPlayProject(projectId);
  const token = await playToken(projectId);
  const [subscriptions, oneTime] = await Promise.all([
    listSubscriptions(token, project.store_identifier),
    listOneTimeProducts(token, project.store_identifier),
  ]);
  return {
    subscriptions: subscriptions.flatMap((s) =>
      (s.basePlans ?? []).map((p) => ({
        ref: `${s.productId}:${p.basePlanId}`,
        productId: String(s.productId),
        optionId: String(p.basePlanId),
        productTitle: title(s.listings),
        state: p.state ?? "",
        period:
          p.autoRenewingBasePlanType?.billingPeriodDuration ?? p.prepaidBasePlanType?.billingPeriodDuration,
        regionCount: p.regionalConfigs?.length ?? 0,
      }))
    ),
    oneTime: oneTime.flatMap((o) =>
      (o.purchaseOptions ?? []).map((p) => ({
        ref: `${o.productId}:${p.purchaseOptionId}`,
        productId: String(o.productId),
        optionId: String(p.purchaseOptionId),
        productTitle: title(o.listings),
        state: p.state ?? "",
        regionCount: p.regionalPricingAndAvailabilityConfigs?.length ?? 0,
      }))
    ),
  };
}

// --- Simulation et application -------------------------------------------------

export function splitRef(ref: string | undefined): { productId: string; optionId: string } | null {
  const match = /^([^:\s]+):([^:\s]+)$/.exec(ref ?? "");
  return match ? { productId: match[1], optionId: match[2] } : null;
}

export type SimulatedLine = {
  region: string;
  country: string;
  before: string;
  after: string;
  status: RegionStatus;
};

export type ProductSimulation = {
  column: PriceColumn;
  kind: "subscription" | "oneTime";
  ref: string;
  lines: SimulatedLine[];
  skipped: string[];
  changes: number;
  fingerprint: string;
  error?: string;
};

export type Simulation = { regionsVersion?: string; products: ProductSimulation[]; error?: string };

async function planColumn(
  token: string,
  packageName: string,
  matrix: PriceMatrix,
  column: PriceColumn,
  ref: string
): Promise<ProductPlan> {
  const ids = splitRef(ref);
  if (!ids) throw new Error(`'${ref}' is not a productId:optionId pair.`);
  const prices = columnPrices(matrix, column);
  if (COLUMN_KIND[column] === "subscription") {
    const subscription = await getSubscription(token, packageName, ids.productId);
    return planSubscription(subscription, ids.optionId, prices);
  }
  const product = await getOneTimeProduct(token, packageName, ids.productId);
  return planOneTime(product, ids.optionId, prices);
}

function mappedColumns(mapping: PriceMapping, matrix: PriceMatrix): [PriceColumn, string][] {
  const present = new Set(matrixColumns(matrix));
  return PRICE_COLUMNS.filter((c) => present.has(c) && splitRef(mapping[c])).map((c) => [c, mapping[c]!]);
}

/** Matrice relue et contrôlée: refuse si un contrôle de price-round.py échoue. */
async function readyMatrix(matrixPath: string): Promise<PriceMatrix> {
  const matrix = await readMatrixFile(matrixPath);
  const check = checkMatrix(matrix.prix, matrix.regles);
  if (!checkPasses(check)) {
    throw new Error(
      "The price matrix does not pass the price-round.py checks: fix it (python3 scripts/pricing/price-round.py --matrix … --apply in app-factory), then simulate again."
    );
  }
  return matrix;
}

export async function simulate(projectId: string): Promise<Simulation> {
  const project = loadPlayProject(projectId);
  const settings = getPricingSettings(projectId);
  const matrix = await readyMatrix(settings.matrixPath);
  const columns = mappedColumns(settings.mapping, matrix);
  if (columns.length === 0) return { products: [], error: "Link at least one matrix column to a Google Play product." };

  const token = await playToken(projectId);
  const countries = new Map(matrix.prix.map((r) => [r.region, r.pays ?? r.region]));
  const products = await Promise.all(
    columns.map(async ([column, ref]): Promise<ProductSimulation> => {
      const base = { column, kind: COLUMN_KIND[column], ref };
      try {
        const plan = await planColumn(token, project.store_identifier, matrix, column, ref);
        return {
          ...base,
          lines: plan.lines.map((l) => ({
            region: l.region,
            country: countries.get(l.region) ?? l.region,
            before: formatMoney(l.before),
            after: formatMoney(l.after),
            status: l.status,
          })),
          skipped: plan.skipped,
          changes: changedLines(plan).length,
          fingerprint: planFingerprint(plan),
        };
      } catch (e) {
        return { ...base, lines: [], skipped: [], changes: 0, fingerprint: "", error: errorMessage(e) };
      }
    })
  );
  // Lue comme le script à chaque passage: elle sert aussi de test d'accès.
  let regionsVersion: string | undefined;
  try {
    regionsVersion = await latestRegionsVersion(token, project.store_identifier);
  } catch (e) {
    return { products, error: errorMessage(e) };
  }
  return { regionsVersion, products };
}

export type ApplyResult = {
  applied: number;
  regionsVersion: string;
  /** L'envoi a abouti mais l'historique n'a pas pu être écrit. */
  historyError?: string;
  /** Pas de réponse de Google à l'envoi, mais une relecture montre les nouveaux prix. */
  confirmedByReading?: boolean;
};

/**
 * Envoie UNE colonne à Play. Relit Play et la matrice, et refuse si les
 * changements diffèrent de la simulation confirmée par l'utilisateur. Les envois
 * d'un même projet passent l'un après l'autre (voir lock.ts).
 */
export function applyColumn(
  projectId: string,
  column: PriceColumn,
  expectedFingerprint: string
): Promise<ApplyResult> {
  return withLock(`prices:${projectId}`, () => applyColumnNow(projectId, column, expectedFingerprint));
}

async function applyColumnNow(
  projectId: string,
  column: PriceColumn,
  expectedFingerprint: string
): Promise<ApplyResult> {
  const project = loadPlayProject(projectId);
  const settings = getPricingSettings(projectId);
  const ref = settings.mapping[column];
  const ids = splitRef(ref);
  if (!ref || !ids) throw new Error(`No Google Play product linked to the "${column}" column.`);
  const matrix = await readyMatrix(settings.matrixPath);

  const token = await playToken(projectId);
  const packageName = project.store_identifier;
  const plan = await planColumn(token, packageName, matrix, column, ref);
  if (planFingerprint(plan) !== expectedFingerprint) {
    throw new Error("Google Play or the matrix changed since the simulation. Simulate again, then apply.");
  }
  const changes = changedLines(plan);
  if (changes.length === 0) throw new Error("Nothing to change: Google Play already holds these prices.");

  const regionsVersion = await latestRegionsVersion(token, packageName);
  let confirmedByReading = false;
  try {
    if (COLUMN_KIND[column] === "subscription") {
      await patchSubscription(token, packageName, ids.productId, plan.body, regionsVersion);
    } else {
      await patchOneTimeProduct(token, packageName, ids.productId, plan.body, regionsVersion);
    }
  } catch (e) {
    // Une réponse 4xx de Google: rien n'a été appliqué. Sans réponse (délai,
    // coupure) ou sur un 5xx, l'envoi a pu aboutir: on relit le produit.
    if (e instanceof PlayPricingError && e.status < 500) throw e;
    let landed: boolean;
    try {
      const after = await planColumn(token, packageName, matrix, column, ref);
      landed = changedLines(after).length === 0;
    } catch {
      throw new Error(
        `${errorMessage(e)} The product could not be read again to check whether Google Play applied the change: simulate again to see what Google Play holds.`
      );
    }
    if (!landed) throw new Error(`${errorMessage(e)} Google Play was read again: the new prices are not there.`);
    confirmedByReading = true;
  }

  console.info(
    `[prices] project=${projectId} ${column} ${ref}: ${changes.length} region(s) applied, regions ${regionsVersion}`
  );
  let historyError: string | undefined;
  try {
    recordPriceChanges(
      projectId,
      changes.map((l) => ({
        column,
        productId: ids.productId,
        optionId: ids.optionId,
        region: l.region,
        currency: l.after.currencyCode,
        oldPrice: l.before ? moneyAmount(l.before) : null,
        newPrice: moneyAmount(l.after),
      }))
    );
  } catch (e) {
    // Les prix sont dans Play: on le dit, plutôt que d'annoncer un échec.
    historyError = errorMessage(e);
    console.error(`[prices] project=${projectId} ${column}: history not saved: ${historyError}`);
  }
  return { applied: changes.length, regionsVersion, historyError, confirmedByReading };
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Unexpected error.";
}
