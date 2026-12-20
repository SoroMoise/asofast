/**
 * Calcul du changement à envoyer à Play pour UN produit, sans réseau. Port de
 * `plan_subscription` / `plan_one_time` de app-factory/scripts/pricing/play-price-sync.py:
 *
 * - les pays absents de la matrice restent tels quels dans Play;
 * - un pays de la matrice absent de Play est ajouté (newSubscriberAvailability
 *   pour un base plan, availability AVAILABLE pour une purchase option);
 * - si Play facture le pays dans une autre devise que la matrice, on refuse.
 */

import type { ColumnPrice } from "./matrix";
import { formatMoney, sameMoney, toMoney, type PlayMoney } from "./money";

export type RegionalConfig = {
  regionCode: string;
  price?: PlayMoney;
  [key: string]: unknown;
};

export type BasePlan = {
  basePlanId?: string;
  state?: string;
  regionalConfigs?: RegionalConfig[];
  autoRenewingBasePlanType?: { billingPeriodDuration?: string };
  prepaidBasePlanType?: { billingPeriodDuration?: string };
  [key: string]: unknown;
};

export type Subscription = {
  productId?: string;
  basePlans?: BasePlan[];
  listings?: { languageCode?: string; title?: string }[];
  [key: string]: unknown;
};

export type PurchaseOption = {
  purchaseOptionId?: string;
  state?: string;
  regionalPricingAndAvailabilityConfigs?: RegionalConfig[];
  [key: string]: unknown;
};

export type OneTimeProduct = {
  productId?: string;
  purchaseOptions?: PurchaseOption[];
  listings?: { languageCode?: string; title?: string }[];
  [key: string]: unknown;
};

export type RegionStatus = "changed" | "added" | "same";

export type RegionLine = {
  region: string;
  /** Prix actuel dans Play, null si le pays n'y est pas encore. */
  before: PlayMoney | null;
  after: PlayMoney;
  status: RegionStatus;
};

export type ProductPlan = {
  /** Un ligne par pays de la matrice, dans l'ordre de Play puis les ajouts. */
  lines: RegionLine[];
  /** Pays présents dans Play mais absents de la matrice: laissés tels quels. */
  skipped: string[];
  /** Corps du PATCH (ressource complète, champ masqué par updateMask). */
  body: Record<string, unknown>;
};

/** Les lignes qui partiront réellement (ajout ou changement). */
export function changedLines(plan: ProductPlan): RegionLine[] {
  return plan.lines.filter((l) => l.status !== "same");
}

/**
 * Empreinte des changements, pour vérifier au moment d'appliquer que Play et la
 * matrice n'ont pas bougé depuis la simulation montrée à l'utilisateur.
 */
export function planFingerprint(plan: ProductPlan): string {
  return changedLines(plan)
    .map((l) => `${l.region}:${formatMoney(l.before)}>${formatMoney(l.after)}`)
    .sort()
    .join("|");
}

function mergeRegions(
  existing: RegionalConfig[],
  prices: Map<string, ColumnPrice>,
  added: (region: string, price: PlayMoney) => RegionalConfig
): { merged: RegionalConfig[]; lines: RegionLine[]; skipped: string[] } {
  const merged: RegionalConfig[] = [];
  const lines: RegionLine[] = [];
  const present = new Set<string>();
  for (const config of existing) {
    present.add(config.regionCode);
    const target = prices.get(config.regionCode);
    if (!target) {
      merged.push(config);
      continue;
    }
    const before = config.price ?? null;
    if (before && before.currencyCode !== target.currency) {
      throw new Error(
        `${config.regionCode}: Play bills in ${before.currencyCode}, the matrix says ${target.currency}`
      );
    }
    const after = toMoney(target.amount, target.currency);
    lines.push({
      region: config.regionCode,
      before,
      after,
      status: sameMoney(before, after) ? "same" : "changed",
    });
    merged.push({ ...config, price: after });
  }
  for (const region of [...prices.keys()].filter((r) => !present.has(r)).sort()) {
    const target = prices.get(region)!;
    const after = toMoney(target.amount, target.currency);
    lines.push({ region, before: null, after, status: "added" });
    merged.push(added(region, after));
  }
  const skipped = existing
    .map((c) => c.regionCode)
    .filter((r) => !prices.has(r))
    .sort();
  return { merged, lines, skipped };
}

export function planSubscription(
  subscription: Subscription,
  basePlanId: string,
  prices: Map<string, ColumnPrice>
): ProductPlan {
  const plans: BasePlan[] = structuredClone(subscription.basePlans ?? []);
  const target = plans.find((p) => p.basePlanId === basePlanId);
  if (!target) {
    const known = plans.map((p) => p.basePlanId ?? "?").join(", ") || "none";
    throw new Error(
      `base plan '${basePlanId}' not found on '${subscription.productId ?? "?"}' (present: ${known})`
    );
  }
  const { merged, lines, skipped } = mergeRegions(
    target.regionalConfigs ?? [],
    prices,
    (regionCode, price) => ({ regionCode, price, newSubscriberAvailability: true })
  );
  target.regionalConfigs = merged;
  return { lines, skipped, body: { basePlans: plans } };
}

export function planOneTime(
  product: OneTimeProduct,
  optionId: string,
  prices: Map<string, ColumnPrice>
): ProductPlan {
  const copy: OneTimeProduct = structuredClone(product);
  const options = copy.purchaseOptions ?? [];
  const target = options.find((o) => o.purchaseOptionId === optionId);
  if (!target) {
    const known = options.map((o) => o.purchaseOptionId ?? "?").join(", ") || "none";
    throw new Error(
      `purchase option '${optionId}' not found on '${product.productId ?? "?"}' (present: ${known})`
    );
  }
  const { merged, lines, skipped } = mergeRegions(
    target.regionalPricingAndAvailabilityConfigs ?? [],
    prices,
    (regionCode, price) => ({ regionCode, price, availability: "AVAILABLE" })
  );
  target.regionalPricingAndAvailabilityConfigs = merged;
  return { lines, skipped, body: { ...copy, purchaseOptions: options } };
}
