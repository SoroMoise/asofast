/**
 * Contrôles de la matrice avant tout envoi à Play. Port fidèle de
 * app-factory/scripts/pricing/price-round.py (même algorithme, mêmes
 * constantes): on rejoue l'arrondi sur la matrice puis l'audit. Une matrice
 * prête à partir est celle que price-round.py laisserait telle quelle ET qui
 * passe son audit. ASOFAST n'écrit jamais la matrice: s'il reste un prix à
 * déplacer, c'est `price-round.py --apply` qui le fait, dans le dépôt de l'app.
 *
 * Extrait de la docstring du script:
 * La colonne mensuelle porte les prix psychologiques réglés à la main. Le script
 * lit la convention locale dessus (suffixe .99 / .90 / entier, et granularité)
 * et ramène les colonnes annuelle et à vie sur cette convention. La bande A
 * porte l'essentiel du revenu: l'arrondi n'y perd jamais d'argent.
 *
 * Écart volontaire: une ligne sans prix annuel ou à vie (app sans achat à vie)
 * n'est pas contrôlée sur la colonne absente, là où le script s'arrête.
 */

import type { PriceColumn, PriceRow, PriceRules } from "./matrix";

export type Family = "int" | ".99" | ".90";

const DELTA: Record<Family, number> = { int: 0.0, ".99": 0.01, ".90": 0.1 };
const LAMBDA = 2.0;
const BAND_A_FLOOR = 0.995;
const MAX_DEVIATION = 8.0;
const COLUMNS: readonly PriceColumn[] = ["mensuel", "annuel", "a_vie"];
const PRICED: readonly PriceColumn[] = ["annuel", "a_vie"];

/** `round(x)` de Python: arrondi au pair sur une égalité exacte. */
function pyRound(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff === 0.5) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(x);
}

/** `round(x, 2)` de Python. Les prix candidats ne tombent jamais sur une
 *  égalité binaire exacte, toFixed (valeur exacte du double) suffit. */
function round2(x: number): number {
  return Number(x.toFixed(2));
}

/** Format `f"{x:.Nf}"` de Python: arrondi au pair sur une égalité exacte
 *  (1.625 -> "1.62"), là où toFixed arrondit vers le haut. */
function pyFixed(x: number, digits: number): string {
  // Développement décimal exact du double: une égalité vraie s'écrit "…5000…".
  const exact = x.toFixed(80);
  const dot = exact.indexOf(".");
  const rest = exact.slice(dot + 1 + digits);
  if (/^50*$/.test(rest)) {
    const kept = exact.slice(0, dot + 1 + digits).replace(/\.$/, "");
    const lastDigit = Number(kept[kept.length - 1]);
    // Dernier chiffre pair: on tronque; impair: toFixed arrondit vers le haut, au pair.
    return lastDigit % 2 === 0 ? kept : x.toFixed(digits);
  }
  return x.toFixed(digits);
}

/** Premier élément maximal selon `key` (comme `max()` de Python). */
function maxBy<T>(items: T[], key: (item: T) => number[]): T {
  let best = items[0];
  let bestKey = key(best);
  for (const item of items.slice(1)) {
    const k = key(item);
    if (compareKeys(k, bestKey) > 0) {
      best = item;
      bestKey = k;
    }
  }
  return best;
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

/** La convention de prix de la devise, lue sur ses montants mensuels (en centimes modulo 100). */
export function family(cents: Set<number>): Family {
  if ([...cents].every((c) => c === 0)) return "int";
  return cents.has(90) || cents.has(50) ? ".90" : ".99";
}

export function isNative(value: number, fam: Family): boolean {
  if (fam === "int") {
    if (Math.abs(value - pyRound(value)) > 1e-9) return false;
    const digits = String(Math.trunc(pyRound(value))).replace(/0+$/, "") || "0";
    return digits.length <= 2 || (digits.length === 3 && "059".includes(digits[digits.length - 1]));
  }
  const cents = pyRound(value * 100) % 100;
  return fam === ".99" ? cents === 99 || cents === 49 : cents === 90 || cents === 50;
}

/**
 * Pas de l'échelle de prix à cette magnitude. Seul un prix .99 peut reposer sur
 * une demi-forme (87.50 -> 87.49); un suffixe .90 ou une devise entière ne le
 * peuvent pas, donc ces deux familles n'ont pas de pas sous l'unité.
 */
function grid(value: number, fam: Family): number {
  if (fam === ".99") {
    if (value < 10) return 0.5;
    if (value < 30) return 1.0;
    if (value < 100) return 2.5;
  } else if (value < 100) {
    return 1.0;
  }
  if (value < 300) return 5.0;
  if (value < 1000) return 10.0;
  return Math.pow(10, Math.floor(Math.log10(value)) - 2);
}

function niceness(steps: number): number {
  const scores: [number, number][] = [[100, 5.0], [50, 4.5], [25, 4.0], [10, 3.5], [5, 2.5], [2, 1.0]];
  for (const [modulus, score] of scores) {
    if (steps % modulus === 0) return score;
  }
  return 0.0;
}

type Candidate = { score: number; price: number; deviation: number };

export function snap(value: number, fam: Family, band: string | undefined): number {
  if (isNative(value, fam)) return value;
  const shape = value + DELTA[fam];
  const step = grid(shape, fam);
  let candidates: Candidate[] = [];
  let n = Math.max(1, Math.trunc((shape * 0.88) / step));
  while (n * step <= shape * 1.12) {
    const price = round2(n * step - DELTA[fam]);
    if (price > 0) {
      const deviation = ((price - value) / value) * 100;
      candidates.push({ score: niceness(n) - LAMBDA * Math.abs(deviation), price, deviation });
    }
    n += 1;
  }
  if (candidates.length === 0) return value;
  const native = candidates.filter((c) => isNative(c.price, fam));
  if (native.length > 0) candidates = native;

  const best = Math.max(...candidates.map((c) => c.score));
  const near = candidates.filter((c) => c.score >= best - 0.6);
  let pick: Candidate;
  if (band === "A") {
    const floor = value * BAND_A_FLOOR;
    const above = near.filter((c) => c.price >= floor);
    if (above.length > 0) {
      pick = maxBy(above, (c) => [c.price]);
    } else {
      const atFloor = candidates.filter((c) => c.price >= floor);
      const pool = atFloor.length > 0 ? atFloor : near;
      pick = maxBy(pool, (c) => [c.score, c.price]);
    }
  } else {
    pick = maxBy(near, (c) => [c.score, c.price]);
  }
  if (Math.abs(pick.deviation) > MAX_DEVIATION) {
    // min() de Python: le premier des plus proches.
    pick = candidates.reduce((a, c) => (Math.abs(c.deviation) < Math.abs(a.deviation) ? c : a));
  }
  return pick.price;
}

export function conventions(rows: PriceRow[]): Map<string, Family> {
  const cents = new Map<string, Set<number>>();
  for (const row of rows) {
    if (row.mensuel === undefined) continue;
    const seen = cents.get(row.devise) ?? new Set<number>();
    seen.add(pyRound(row.mensuel * 100) % 100);
    cents.set(row.devise, seen);
  }
  const families = new Map<string, Family>();
  for (const [currency, seen] of cents) families.set(currency, family(seen));
  return families;
}

export type PriceMove = {
  region: string;
  currency: string;
  column: PriceColumn;
  before: number;
  after: number;
};

/** Ce que price-round.py changerait (arrondi, puis "fixes", "devises_fixes",
 *  "plancher_a_vie_bande_a"). */
export function reprice(
  rows: PriceRow[],
  rules: PriceRules
): { rows: PriceRow[]; moves: PriceMove[]; families: Map<string, Family> } {
  const families = conventions(rows);
  const fixedRows = rules.fixes ?? {};
  const fixedCurrencies = rules.devises_fixes ?? {};
  const lifetimeFloor = rules.plancher_a_vie_bande_a;
  const out: PriceRow[] = [];
  const moves: PriceMove[] = [];
  for (const row of rows) {
    const fam = families.get(row.devise) ?? "int";
    const after: PriceRow = { ...row };
    if (fixedCurrencies[row.devise]) {
      for (const [column, value] of Object.entries(fixedCurrencies[row.devise])) {
        after[column as PriceColumn] = Number(value);
      }
    } else {
      for (const column of PRICED) {
        const value = row[column];
        if (value !== undefined) after[column] = snap(value, fam, row.bande);
      }
      if (
        Array.isArray(lifetimeFloor) &&
        row.bande === "A" &&
        row.a_vie !== undefined &&
        row.a_vie === lifetimeFloor[0]
      ) {
        after.a_vie = lifetimeFloor[1];
      }
      Object.assign(after, fixedRows[row.region] ?? {});
    }
    out.push(after);
    for (const column of COLUMNS) {
      const before = row[column];
      const moved = after[column];
      if (before !== undefined && moved !== undefined && moved !== before) {
        moves.push({ region: row.region, currency: row.devise, column, before, after: moved });
      }
    }
  }
  return { rows: out, moves, families };
}

/** Tout ce que la matrice doit continuer de vérifier (`audit` du script). */
export function audit(rows: PriceRow[], families: Map<string, Family>, rules: PriceRules): string[] {
  const discountRange = rules.remise_annuelle_pct;
  const lifetimeFloor = rules.a_vie_min_annuel;
  const problems: string[] = [];
  for (const row of rows) {
    const fam = families.get(row.devise) ?? "int";
    for (const column of PRICED) {
      const value = row[column];
      if (value !== undefined && !isNative(value, fam)) {
        problems.push(`${row.region} ${column} ${value} is not a ${fam} point`);
      }
    }
    if (Array.isArray(discountRange) && row.annuel !== undefined && row.mensuel !== undefined) {
      const [low, high] = discountRange;
      const discount = 100 * (1 - row.annuel / (12 * row.mensuel));
      if (!(low <= discount && discount <= high)) {
        problems.push(`${row.region} annual discount ${pyFixed(discount, 1)}% outside ${low}-${high}%`);
      }
    }
    if (typeof lifetimeFloor === "number" && row.a_vie !== undefined && row.annuel !== undefined) {
      const ratio = row.a_vie / row.annuel;
      if (ratio < lifetimeFloor) {
        problems.push(
          `${row.region} lifetime ${pyFixed(ratio, 2)}x annual, under the ${lifetimeFloor}x floor`
        );
      }
    }
  }
  return problems;
}

export type MatrixCheck = {
  /** Prix que price-round.py déplacerait encore: la matrice n'est pas finale. */
  moves: PriceMove[];
  /** Règles cassées après arrondi (points non natifs, remise, plancher à vie). */
  problems: string[];
  /** Régions présentes deux fois: seule la dernière ligne partirait. */
  duplicates: string[];
};

export function checkMatrix(rows: PriceRow[], rules: PriceRules): MatrixCheck {
  const missingMonthly = rows.filter((r) => r.mensuel === undefined).map((r) => r.region);
  const { rows: out, moves, families } = reprice(rows, rules);
  const problems = audit(out, families, rules);
  if (missingMonthly.length > 0) {
    // Sans prix mensuel, la convention de la devise ne se lit pas.
    problems.unshift(`no "mensuel" price for ${missingMonthly.join(", ")}: the currency convention is read off it`);
  }
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.region)) duplicates.add(row.region);
    seen.add(row.region);
  }
  return { moves, problems, duplicates: [...duplicates] };
}

export function checkPasses(check: MatrixCheck): boolean {
  return check.moves.length === 0 && check.problems.length === 0 && check.duplicates.length === 0;
}
