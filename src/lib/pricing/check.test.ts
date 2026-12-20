import { describe, expect, it } from "vitest";

import { checkMatrix, checkPasses, isNative, snap } from "./check";
import type { PriceRow } from "./matrix";

// Valeurs de référence relevées sur app-factory/scripts/pricing/price-round.py.
describe("snap (price-round.py)", () => {
  it.each([
    [47.88, ".99", "A", 49.99],
    [47.88, ".99", "C", 47.49],
    [119.4, ".90", "B", 119.9],
    [3612, "int", "C", 3600],
    [87.5, ".99", "A", 87.49],
    [12.37, ".99", "B", 11.99],
    [235123, "int", "C", 235000],
  ] as const)("%s (%s, band %s) -> %s", (value, fam, band, expected) => {
    expect(snap(value, fam, band)).toBe(expected);
  });

  it("leaves a native price alone", () => {
    expect(isNative(29.99, ".99")).toBe(true);
    expect(isNative(89.9, ".90")).toBe(true);
    expect(isNative(235000, "int")).toBe(true);
    expect(isNative(3612, "int")).toBe(false);
    expect(snap(29.99, ".99", "A")).toBe(29.99);
  });
});

const healthLog: PriceRow[] = [
  { region: "IN", bande: "C", devise: "INR", mensuel: 199, annuel: 999, a_vie: 2000 },
  { region: "BR", bande: "B", devise: "BRL", mensuel: 17.9, annuel: 89.9, a_vie: 179.9 },
  { region: "VN", bande: "C", devise: "VND", mensuel: 49000, annuel: 295000, a_vie: 590000 },
];

describe("checkMatrix", () => {
  it("passes a matrix price-round.py leaves alone", () => {
    const check = checkMatrix(healthLog, { remise_annuelle_pct: [40, 60], a_vie_min_annuel: 1.9 });
    expect(check).toEqual({ moves: [], problems: [], duplicates: [] });
    expect(checkPasses(check)).toBe(true);
  });

  it("lists the prices price-round.py would still move", () => {
    const rows: PriceRow[] = [{ region: "US", bande: "C", devise: "USD", mensuel: 4.99, annuel: 12.37, a_vie: 49.99 }];
    const check = checkMatrix(rows, {});
    expect(check.moves).toEqual([{ region: "US", currency: "USD", column: "annuel", before: 12.37, after: 11.99 }]);
    expect(checkPasses(check)).toBe(false);
  });

  it("applies the app's own rules: fixes, band A lifetime floor", () => {
    const rows: PriceRow[] = [
      { region: "US", bande: "A", devise: "USD", mensuel: 4.99, annuel: 29.99, a_vie: 87.49 },
      { region: "CH", bande: "A", devise: "CHF", mensuel: 4.9, annuel: 31, a_vie: 89.9 },
    ];
    const check = checkMatrix(rows, { plancher_a_vie_bande_a: [87.49, 89.99], fixes: { CH: { annuel: 29.9 } } });
    expect(check.moves.map((m) => `${m.region} ${m.column} ${m.before}->${m.after}`)).toEqual([
      "US a_vie 87.49->89.99",
      "CH annuel 31->29.9",
    ]);
  });

  it("reports broken rules with the script's wording", () => {
    const rows: PriceRow[] = [{ region: "IN", bande: "C", devise: "INR", mensuel: 199, annuel: 1990, a_vie: 2000 }];
    const check = checkMatrix(rows, { remise_annuelle_pct: [40, 60], a_vie_min_annuel: 1.9 });
    expect(check.problems).toEqual([
      "IN annual discount 16.7% outside 40-60%",
      "IN lifetime 1.01x annual, under the 1.9x floor",
    ]);
  });

  it("flags a region listed twice", () => {
    expect(checkMatrix([...healthLog, healthLog[0]], {}).duplicates).toEqual(["IN"]);
  });
});
