import { z } from "zod";
import { quarterOf } from "../../src/lib/dates";

const label = z.string().trim().min(1);
const inputs = z.strictObject({
  entity: label, product: label, year: z.int().positive(), quarter: z.int().min(1).max(4),
  payments: z.array(z.strictObject({
    entity: label, product: label, lineId: label, paidOn: z.iso.date(),
    rate: z.union([z.literal(9), z.literal(21)]), vatCents: z.int(),
  })),
});

/** Analyse van toegerekende, betaalde inkoop-btw. Geen verdeelregel voor verkopen. */
export function purchaseMix(input: unknown) {
  const { entity, product, year, quarter, payments } = inputs.parse(input);
  const seen = new Set<string>();
  const totals = { 9: 0n, 21: 0n };
  for (const p of payments) {
    const period = quarterOf(p.paidOn);
    if (p.entity !== entity || p.product !== product || year !== period.year || quarter !== period.quarter) continue;
    if (seen.has(p.lineId)) throw new Error("Dubbele betaalregel");
    seen.add(p.lineId);
    totals[p.rate] += BigInt(p.vatCents);
  }
  const sum = totals[9] + totals[21];
  if (sum <= 0n || totals[9] < 0n || totals[21] < 0n) {
    throw new Error("Geen bruikbare verhouding. Controleer betalingen en creditnota’s.");
  }
  // Rond uitsluitend de weergave af, op 0,01 procentpunt.
  const lowBp = Number((totals[9] * 10_000n + sum / 2n) / sum);
  return {
    year, quarter, count: seen.size,
    lowCents: z.int().parse(Number(totals[9])), highCents: z.int().parse(Number(totals[21])),
    lowBp, highBp: 10_000 - lowBp,
  };
}
