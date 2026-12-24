import { readFileSync } from "node:fs";
import { openFields, participation, profileSchema } from "./profile";

const args = process.argv.slice(2);
const file = args.find(arg => arg !== "--strict") ?? "docs/fase-0/aansluitstaat.json";
try {
  const result = profileSchema.safeParse(JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
  if (!result.success) {
    for (const issue of result.error.issues) console.error(issue.path.join("."), issue.message);
    process.exitCode = 1;
  } else {
    const p = result.data;
    const pending = openFields(p);
    console.log("Administraties:", p.entities.length, "Eenheden:", p.units.length,
      "Deelnames:", p.units.reduce((n, u) => n + u.members.length, 0));
    for (const tax of ["BTW", "VPB"] as const) {
      const states = p.entities.map(e => p.asOf ? participation(p, e.id, tax, p.asOf).status : "onbekend");
      console.log(tax, "op peildatum, in volgorde van de administraties:", states.join(", "));
    }
    if (pending.length) {
      console.log("Concept. Nog in te vullen velden:", pending.length);
      for (const path of pending) console.log(" -", path);
      if (args.includes("--strict")) process.exitCode = 2;
    } else {
      console.log("Velden ingevuld. Inhoudelijke controle door de boekhouder en fiscalist blijft nodig.");
    }
  }
} catch {
  console.error("Controle mislukt. Controleer het bestandspad en de JSON-opmaak.");
  process.exitCode = 1;
}
