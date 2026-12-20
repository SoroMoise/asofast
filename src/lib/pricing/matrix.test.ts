import { describe, expect, it } from "vitest";

import { columnPrices, matrixColumns, parseMatrix } from "./matrix";

describe("parseMatrix", () => {
  it("reads produits, prix and regles", () => {
    const matrix = parseMatrix(
      JSON.stringify({
        produits: { mensuel: "premium_monthly:monthly", a_vie: "premium_lifetime" },
        prix: [{ region: "IN", pays: "Inde", bande: "C", devise: "INR", mensuel: 199.0, annuel: 999.0 }],
        regles: { a_vie_min_annuel: 1.9 },
      })
    );
    expect(matrix.produits).toEqual({ mensuel: "premium_monthly:monthly", a_vie: "premium_lifetime" });
    expect(matrix.prix[0]).toEqual({ region: "IN", pays: "Inde", bande: "C", devise: "INR", mensuel: 199, annuel: 999 });
    expect(matrix.regles).toEqual({ a_vie_min_annuel: 1.9 });
    expect(matrixColumns(matrix)).toEqual(["mensuel", "annuel"]);
  });

  it("accepts a bare array of rows, like play-price-sync.py", () => {
    expect(parseMatrix('[{"region":"CI","devise":"XOF","mensuel":650}]').prix).toHaveLength(1);
  });

  it("names the faulty row", () => {
    expect(() => parseMatrix("{}")).toThrow('no rows under "prix"');
    expect(() => parseMatrix('{"prix":[{"region":"CI","devise":"XOF","mensuel":"650"}]}')).toThrow(
      'CI: "mensuel" must be a number'
    );
    expect(() => parseMatrix('{"prix":[{"region":"Ivory","devise":"XOF"}]}')).toThrow("two-letter region code");
    expect(() => parseMatrix("{nope")).toThrow("unreadable JSON");
  });
});

describe("columnPrices", () => {
  it("refuses a row without a price for the column", () => {
    const matrix = parseMatrix('{"prix":[{"region":"CI","devise":"XOF","mensuel":650}]}');
    expect(columnPrices(matrix, "mensuel").get("CI")).toEqual({ currency: "XOF", amount: 650 });
    expect(() => columnPrices(matrix, "a_vie")).toThrow('CI has no "a_vie" price');
  });
});
