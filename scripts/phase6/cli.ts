import { readFile } from "node:fs/promises";
import { validate } from "./source";

const [mode,plan,source]=process.argv.slice(2);
if(!plan || !source || !["check","import"].includes(mode))
  throw new Error("Gebruik check of import, gevolgd door koppeltabel.json en bron.json.");
const mapping:unknown=JSON.parse(await readFile(plan,"utf8"));
const input:unknown=JSON.parse(await readFile(source,"utf8"));
const {batch,digest}=validate(input,mapping);
if(mode==="check") {
  console.log(JSON.stringify({status:"validated",digest,date:batch.date,
    companies:batch.companies.map(c=>({code:c.code,controls:c.controls}))},null,2));
} else {
  if(process.env.NODE_ENV==="test" || !process.env.MIGRATION_DATABASE_URL || !process.env.DATA_DIR)
    throw new Error("Gebruik de migratieverbinding en de bestandsmap van de proefomgeving.");
  const {controlSql}=await import("@/db/control");
  try {
    const {importOpening}=await import("./import");
    console.log(JSON.stringify(await importOpening(input,mapping),null,2));
  } finally { await controlSql.end(); }
}
