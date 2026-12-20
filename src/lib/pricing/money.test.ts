import { describe, expect, it } from "vitest";

import { formatMoney, moneyAmount, sameMoney, toMoney } from "./money";

describe("toMoney", () => {
  it("splits a price into units and nanos, without a zero nanos", () => {
    expect(toMoney(17.9, "BRL")).toEqual({ currencyCode: "BRL", units: "17", nanos: 900_000_000 });
    expect(toMoney(199.0, "INR")).toEqual({ currencyCode: "INR", units: "199" });
    expect(toMoney(0.99, "USD")).toEqual({ currencyCode: "USD", units: "0", nanos: 990_000_000 });
    expect(toMoney(1.255, "KWD")).toEqual({ currencyCode: "KWD", units: "1", nanos: 255_000_000 });
  });

  it("refuses more decimals than the currency takes", () => {
    expect(() => toMoney(650.5, "XOF")).toThrow("XOF takes 0 decimals, got 650.5");
    expect(() => toMoney(12.345, "EUR")).toThrow("EUR takes 2 decimals");
    expect(toMoney(470000, "VND")).toEqual({ currencyCode: "VND", units: "470000" });
  });

  it("refuses an amount that is not a positive number", () => {
    expect(() => toMoney(0, "USD")).toThrow("not a positive amount");
    expect(() => toMoney(-1, "USD")).toThrow("not a positive amount");
    expect(() => toMoney(Number.NaN, "USD")).toThrow("not a positive amount");
  });
});

describe("sameMoney / formatMoney", () => {
  it("treats an explicit zero nanos as the same price", () => {
    expect(sameMoney({ currencyCode: "INR", units: "199", nanos: 0 }, toMoney(199, "INR"))).toBe(true);
    expect(sameMoney({ currencyCode: "INR", units: "199" }, toMoney(199.5, "INR"))).toBe(false);
    expect(sameMoney({ currencyCode: "EUR", units: "199" }, toMoney(199, "INR"))).toBe(false);
  });

  it("prints the exact decimal amount", () => {
    expect(formatMoney(toMoney(17.9, "BRL"))).toBe("17.9 BRL");
    expect(formatMoney({ currencyCode: "USD", units: "4", nanos: 990000000 })).toBe("4.99 USD");
    expect(formatMoney(null)).toBe("-");
    expect(moneyAmount({ currencyCode: "JPY", units: "480" })).toBe("480");
  });
});
