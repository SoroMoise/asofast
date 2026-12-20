import { describe, expect, it } from "vitest";

import { columnPrices, parseMatrix } from "./matrix";
import { changedLines, planFingerprint, planOneTime, planSubscription, type Subscription } from "./plan";

const matrix = parseMatrix(
  JSON.stringify({
    produits: { annuel: "premium_annual:annual", a_vie: "premium_lifetime" },
    prix: [
      { region: "IN", pays: "Inde", bande: "C", devise: "INR", mensuel: 199, annuel: 999, a_vie: 2000 },
      { region: "BR", pays: "Brésil", bande: "B", devise: "BRL", mensuel: 17.9, annuel: 89.9, a_vie: 179.9 },
      { region: "NG", pays: "Nigeria", bande: "D", devise: "NGN", mensuel: 1990, annuel: 12000, a_vie: 24000 },
    ],
    regles: { remise_annuelle_pct: [40, 60] },
  })
);

const subscription: Subscription = {
  productId: "premium_annual",
  basePlans: [
    { basePlanId: "other", regionalConfigs: [{ regionCode: "IN", price: { currencyCode: "INR", units: "1" } }] },
    {
      basePlanId: "annual",
      regionalConfigs: [
        { regionCode: "US", newSubscriberAvailability: true, price: { currencyCode: "USD", units: "29", nanos: 990000000 } },
        { regionCode: "IN", newSubscriberAvailability: true, price: { currencyCode: "INR", units: "999" } },
        { regionCode: "BR", newSubscriberAvailability: false, price: { currencyCode: "BRL", units: "99", nanos: 900000000 } },
      ],
    },
  ],
};

describe("planSubscription", () => {
  const plan = planSubscription(subscription, "annual", columnPrices(matrix, "annuel"));

  it("changes, adds and leaves regions like play-price-sync.py", () => {
    expect(plan.lines.map((l) => [l.region, l.status])).toEqual([
      ["IN", "same"],
      ["BR", "changed"],
      ["NG", "added"],
    ]);
    expect(plan.skipped).toEqual(["US"]);
    expect(changedLines(plan)).toHaveLength(2);
  });

  it("sends every base plan, touching only the target one", () => {
    const plans = plan.body.basePlans as Subscription["basePlans"];
    expect(plans?.[0]).toEqual(subscription.basePlans?.[0]);
    expect(plans?.[1].regionalConfigs).toEqual([
      { regionCode: "US", newSubscriberAvailability: true, price: { currencyCode: "USD", units: "29", nanos: 990000000 } },
      { regionCode: "IN", newSubscriberAvailability: true, price: { currencyCode: "INR", units: "999" } },
      { regionCode: "BR", newSubscriberAvailability: false, price: { currencyCode: "BRL", units: "89", nanos: 900000000 } },
      { regionCode: "NG", price: { currencyCode: "NGN", units: "12000" }, newSubscriberAvailability: true },
    ]);
    // L'objet lu dans Play n'est pas modifié.
    expect(subscription.basePlans?.[1].regionalConfigs?.[2].price?.units).toBe("99");
  });

  it("fingerprints only what changes", () => {
    expect(planFingerprint(plan)).toBe("BR:99.9 BRL>89.9 BRL|NG:->12000 NGN");
  });

  it("refuses a currency Play does not bill in", () => {
    const usd: Subscription = {
      productId: "p",
      basePlans: [{ basePlanId: "annual", regionalConfigs: [{ regionCode: "NG", price: { currencyCode: "USD", units: "5" } }] }],
    };
    expect(() => planSubscription(usd, "annual", columnPrices(matrix, "annuel"))).toThrow(
      "NG: Play bills in USD, the matrix says NGN"
    );
  });

  it("names the base plans present when the id is wrong", () => {
    expect(() => planSubscription(subscription, "yearly", columnPrices(matrix, "annuel"))).toThrow(
      "base plan 'yearly' not found on 'premium_annual' (present: other, annual)"
    );
  });
});

describe("planOneTime", () => {
  it("adds missing regions as AVAILABLE and keeps the rest of the product", () => {
    const product = {
      productId: "premium_lifetime",
      listings: [{ languageCode: "en-US", title: "Lifetime" }],
      purchaseOptions: [
        {
          purchaseOptionId: "legacy-base",
          buyOption: { legacyCompatible: true },
          regionalPricingAndAvailabilityConfigs: [
            { regionCode: "IN", availability: "AVAILABLE", price: { currencyCode: "INR", units: "1500" } },
          ],
        },
      ],
    };
    const plan = planOneTime(product, "legacy-base", columnPrices(matrix, "a_vie"));
    expect(plan.lines.map((l) => [l.region, l.status])).toEqual([
      ["IN", "changed"],
      ["BR", "added"],
      ["NG", "added"],
    ]);
    expect(plan.body.listings).toEqual(product.listings);
    const option = (plan.body.purchaseOptions as typeof product.purchaseOptions)[0];
    expect(option.buyOption).toEqual({ legacyCompatible: true });
    expect(option.regionalPricingAndAvailabilityConfigs[1]).toEqual({
      regionCode: "BR",
      price: { currencyCode: "BRL", units: "179", nanos: 900000000 },
      availability: "AVAILABLE",
    });
  });
});
