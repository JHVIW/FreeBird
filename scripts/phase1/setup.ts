import { readFile } from "node:fs/promises";
import { controlSql } from "@/db/control";
import { configure } from "./configure";

async function read(path: string) {
  return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
}
try {
  const [, , profile, access] = process.argv;
  if (!profile || !access) throw new Error("Gebruik npm run db:setup -- profiel.json rechten.json");
  const result = await configure(await read(profile), await read(access));
  console.log(`${result.companies} administraties en ${result.units} fiscale eenheden ingericht.`);
  for (const pending of result.pending) console.warn("Nog onbevestigd en overgeslagen – " + pending);
} catch (e) {
  // Drizzle-fouten kunnen SQL-parameters en hashes bevatten.
  console.error("Inrichting afgebroken.", e instanceof Error && !e.cause && e.name === "Error"
    ? e.message : "Controleer de invoer, dubbele gegevens en bestaande tijdvakken.");
  process.exitCode = 1;
} finally {
  await controlSql.end();
}
