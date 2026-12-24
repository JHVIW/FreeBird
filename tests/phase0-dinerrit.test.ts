import { describe, expect, it } from "vitest";
import { purchaseMix } from "../scripts/phase0/purchase-mix";
import data from "./fixtures/dinerrit.json";

describe("Dinerrit: aandeel in betaalde inkoop-btw per kwartaal", () => {
  it("selecteert alleen het product, de BV en de betaaldatums in het kwartaal", () => {
    expect(purchaseMix(data)).toEqual({
      year: 2026, quarter: 1, count: 3, lowCents: 75600, highCents: 18900, lowBp: 8000, highBp: 2000,
    });
    expect(purchaseMix({ ...data, quarter: 2 })).toMatchObject({ count: 2, lowBp: 7500, highBp: 2500 });
    expect(purchaseMix({ ...data, entity: "B" })).toMatchObject({ count: 1, lowBp: 10000, highBp: 0 });
  });

  it("neemt een terugbetaling mee en houdt de twee aandelen samen op 100%", () => {
    const refund = { ...data.payments[2], lineId: "credit", vatCents: -2100 };
    expect(purchaseMix({ ...data, payments: [...data.payments, refund] }))
      .toMatchObject({ lowBp: 8182, highBp: 1818, highCents: 16800 });
  });

  it("weigert een onbruikbare verhouding, onbekende tarieven en dubbele regels", () => {
    expect(() => purchaseMix({ ...data, year: 2025 })).toThrow(/verhouding/);
    const row = data.payments[0];
    expect(() => purchaseMix({ ...data, payments: [row, row] })).toThrow(/Dubbele/);
    expect(() => purchaseMix({ ...data, payments: [{ ...row, rate: 0 }] })).toThrow();
    expect(() => purchaseMix({ ...data, payments: [row, { ...data.payments[2], vatCents: -100 }] }))
      .toThrow(/verhouding/);
  });
});
