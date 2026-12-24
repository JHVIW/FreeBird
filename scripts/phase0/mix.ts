import { readFileSync } from "node:fs";
import { formatEur, formatPct } from "../../src/lib/money";
import { purchaseMix } from "./purchase-mix";

try {
  const file = process.argv[2] ?? "tests/fixtures/dinerrit.json";
  const mix = purchaseMix(JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
  console.log(process.argv[2] ? "Lokale analyse" : "Fictieve dinerrit", mix.year, "Q" + mix.quarter,
    "Betaalregels:", mix.count);
  console.log("Inkoop-btw 9%:", formatEur(mix.lowCents), formatPct(mix.lowBp));
  console.log("Inkoop-btw 21%:", formatEur(mix.highCents), formatPct(mix.highBp));
  console.log("De percentages tonen alleen de verdeling van de betaalde inkoop-btw.");
} catch {
  console.error("Controleer het bestand, de tarieven, dubbele regels en saldi per tarief.");
  process.exitCode = 1;
}
