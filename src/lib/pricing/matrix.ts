/**
 * Matrice de prix d'une app (`apps/mobile/assets/prices.json` dans son dépôt).
 * Format décrit dans app-factory/scripts/pricing/README.md:
 *
 *   { "produits": { "mensuel": "premium:premium-monthly", ... },
 *     "prix": [{ "region": "CI", "pays": "Côte d'Ivoire", "bande": "C",
 *                "devise": "XOF", "mensuel": 650, "annuel": 3900, "a_vie": 12500 }],
 *     "regles": { ... } }
 *
 * ASOFAST la lit, ne l'écrit jamais.
 */

/** Colonnes de prix de la matrice, dans l'ordre d'affichage. */
export const PRICE_COLUMNS = ["mensuel", "annuel", "a_vie"] as const;
export type PriceColumn = (typeof PRICE_COLUMNS)[number];

export const COLUMN_LABELS: Record<PriceColumn, string> = {
  mensuel: "Monthly",
  annuel: "Annual",
  a_vie: "Lifetime",
};

/** Mensuel et annuel sont des base plans d'abonnement, à vie une purchase
 *  option de produit ponctuel (comme `--product` dans play-price-sync.py). */
export const COLUMN_KIND: Record<PriceColumn, "subscription" | "oneTime"> = {
  mensuel: "subscription",
  annuel: "subscription",
  a_vie: "oneTime",
};

export type PriceRow = {
  region: string;
  pays?: string;
  bande?: string;
  devise: string;
  mensuel?: number;
  annuel?: number;
  a_vie?: number;
};

/** Règles propres à l'app, lues par les contrôles (voir price-round.py). */
export type PriceRules = {
  fixes?: Record<string, Partial<Record<PriceColumn, number>>>;
  devises_fixes?: Record<string, Partial<Record<PriceColumn, number>>>;
  plancher_a_vie_bande_a?: [number, number];
  remise_annuelle_pct?: [number, number];
  a_vie_min_annuel?: number;
};

export type PriceMatrix = {
  /** Identifiants Play notés dans la matrice, pour préremplir l'association. */
  produits: Partial<Record<PriceColumn, string>>;
  prix: PriceRow[];
  regles: PriceRules;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse et valide la forme de la matrice. Lève une erreur qui nomme la ligne
 * fautive. Comme play-price-sync.py, un tableau nu est accepté comme `prix`.
 */
export function parseMatrix(text: string): PriceMatrix {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (e) {
    throw new Error(`unreadable JSON (${e instanceof Error ? e.message : "parse error"})`);
  }
  const rows = Array.isArray(payload) ? payload : isRecord(payload) ? payload.prix : undefined;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("the matrix carries no rows under \"prix\"");

  const prix: PriceRow[] = rows.map((raw, index) => {
    if (!isRecord(raw)) throw new Error(`row ${index + 1} is not an object`);
    const region = raw.region;
    const devise = raw.devise;
    if (typeof region !== "string" || !/^[A-Z]{2}$/.test(region)) {
      throw new Error(`row ${index + 1}: "region" must be a two-letter region code, got ${JSON.stringify(region)}`);
    }
    if (typeof devise !== "string" || !/^[A-Z]{3}$/.test(devise)) {
      throw new Error(`${region}: "devise" must be a three-letter currency code, got ${JSON.stringify(devise)}`);
    }
    const row: PriceRow = { region, devise };
    if (typeof raw.pays === "string") row.pays = raw.pays;
    if (typeof raw.bande === "string") row.bande = raw.bande;
    for (const column of PRICE_COLUMNS) {
      const value = raw[column];
      if (value === undefined || value === null) continue;
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`${region}: "${column}" must be a number, got ${JSON.stringify(value)}`);
      }
      row[column] = value;
    }
    return row;
  });

  const produits: Partial<Record<PriceColumn, string>> = {};
  const regles: PriceRules = {};
  if (isRecord(payload)) {
    if (isRecord(payload.produits)) {
      for (const column of PRICE_COLUMNS) {
        const id = payload.produits[column];
        if (typeof id === "string" && id.trim()) produits[column] = id.trim();
      }
    }
    if (isRecord(payload.regles)) Object.assign(regles, payload.regles);
  }
  return { produits, prix, regles };
}

/** Colonnes renseignées sur au moins une ligne. */
export function matrixColumns(matrix: PriceMatrix): PriceColumn[] {
  return PRICE_COLUMNS.filter((column) => matrix.prix.some((row) => row[column] !== undefined));
}

export type ColumnPrice = { currency: string; amount: number };

/**
 * Une colonne de la matrice indexée par région (`load_matrix` du script). Une
 * ligne sans montant pour cette colonne est une erreur: le script refuse aussi.
 */
export function columnPrices(matrix: PriceMatrix, column: PriceColumn): Map<string, ColumnPrice> {
  const prices = new Map<string, ColumnPrice>();
  for (const row of matrix.prix) {
    const amount = row[column];
    if (amount === undefined) throw new Error(`${row.region} has no "${column}" price`);
    prices.set(row.region, { currency: row.devise, amount });
  }
  return prices;
}
