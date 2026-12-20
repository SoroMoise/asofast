/**
 * Montants Google Play (type Money de l'Android Publisher API) à partir des
 * prix de la matrice. Port de `to_money` / `format_money` de
 * app-factory/scripts/pricing/play-price-sync.py.
 */

/** Money tel que Play le lit et l'écrit: `units` en chaîne, `nanos` absent à zéro. */
export type PlayMoney = {
  currencyCode: string;
  units?: string;
  nanos?: number;
};

/**
 * Play refuse un prix dont les unités mineures ne collent pas à la devise.
 * Toute devise absente de cette table est traitée comme à 2 décimales.
 */
export const CURRENCY_EXPONENT: Record<string, number> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0,
  PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0,
  XPF: 0, BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
};

export function currencyExponent(currency: string): number {
  return CURRENCY_EXPONENT[currency] ?? 2;
}

/**
 * Décompose un nombre JSON en partie entière et décimales, en passant par sa
 * représentation la plus courte (même texte que `str()` en Python): 17.9 donne
 * "17" + "9", jamais 17.899999…
 */
function decimalParts(amount: number): { whole: string; fraction: string } | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return null; // notation exponentielle: hors de toute grille de prix
  return { whole: match[1].replace(/^0+(?=\d)/, ""), fraction: (match[2] ?? "").replace(/0+$/, "") };
}

/** Prix de la matrice -> Money Play. Lève une erreur lisible si le montant ne
 *  tombe pas sur les décimales de sa devise. */
export function toMoney(amount: number, currency: string): PlayMoney {
  const exponent = currencyExponent(currency);
  const parts = typeof amount === "number" ? decimalParts(amount) : null;
  if (!parts) throw new Error(`${currency}: '${amount}' is not a positive amount`);
  if (parts.fraction.length > exponent) {
    throw new Error(`${currency} takes ${exponent} decimals, got ${amount}`);
  }
  const money: PlayMoney = { currencyCode: currency, units: parts.whole };
  const nanos = parts.fraction ? Number(parts.fraction.padEnd(9, "0")) : 0;
  // Play omet un nanos nul; l'envoyer ferait passer chaque prix rond pour un changement.
  if (nanos) money.nanos = nanos;
  return money;
}

/** Même montant, même devise. Tolère un nanos explicite à 0 côté Play. */
export function sameMoney(a: PlayMoney | null | undefined, b: PlayMoney | null | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.currencyCode === b.currencyCode &&
    String(a.units ?? "0").replace(/^0+(?=\d)/, "") === String(b.units ?? "0").replace(/^0+(?=\d)/, "") &&
    Number(a.nanos ?? 0) === Number(b.nanos ?? 0)
  );
}

/** Montant décimal exact ("17.9", "199"), sans devise. */
export function moneyAmount(money: PlayMoney): string {
  const units = String(money.units ?? "0");
  const nanos = Number(money.nanos ?? 0);
  if (!nanos) return units;
  const negative = units.startsWith("-") || nanos < 0;
  const fraction = String(Math.abs(nanos)).padStart(9, "0").replace(/0+$/, "");
  return `${negative && !units.startsWith("-") ? "-" : ""}${units}.${fraction}`;
}

/** "17.9 BRL", "-" pour un prix absent. */
export function formatMoney(money: PlayMoney | null | undefined): string {
  if (!money) return "-";
  return `${moneyAmount(money)} ${money.currencyCode ?? ""}`.trim();
}
