import { readFile,writeFile } from "node:fs/promises";
import { controlSql } from "@/db/control";
import { inspectPeriods } from "./inspect";

const [source,decision,report]=process.argv.slice(2);
if(!source || !decision || !report) throw new Error("Geef broncijfers, besluit en een nieuw uitvoerpad op.");
const read=async(file:string):Promise<unknown>=>JSON.parse(await readFile(file,"utf8"));
try {
  const result=await inspectPeriods(await read(source),await read(decision));
  await writeFile(report,JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log(result.assessment.decision,report);
  if(result.assessment.blockers.length) process.exitCode=2;
} finally { await controlSql.end(); }
