// Alleen een nieuwe, lokale proefcluster. Geen bestaande URL, back-up of datamap als invoer.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import path from "node:path";
import assert from "node:assert/strict";
import postgres from "postgres";
import { sha256 } from "@/lib/crypto";

const output=process.argv[2];
if(!output || existsSync(output)) throw new Error("Geef een nieuw rapportpad op.");
const root=mkdtempSync(path.join(tmpdir(),"freebird-restore-"));
const source=path.join(root,"source"), backup=path.join(root,"backup"), restore=path.join(root,"restore");
const password=randomBytes(24).toString("hex");
const pg=(tool:string,args:string[])=>execFileSync(tool,args,{windowsHide:true,stdio:["ignore","ignore","inherit"]});
const config=(dir:string)=>path.join(dir,"config.json");
function manifest(dir:string) {
  const sums:Record<string,string>={};
  for(const entry of readdirSync(dir,{recursive:true,withFileTypes:true})) {
    if(entry.isDirectory()) continue;
    if(!entry.isFile() || entry.isSymbolicLink()) throw new Error("Onverwachte koppeling in proefmap.");
    const file=path.join(entry.parentPath,entry.name);
    sums[path.relative(dir,file)]=sha256(readFileSync(file));
  }
  return sums;
}
async function freePort() {
  const s=createServer();
  await new Promise<void>((ok,fail)=>s.once("error",fail).listen(0,"127.0.0.1",ok));
  const address=s.address();
  assert(address && typeof address==="object");
  await new Promise<void>((ok,fail)=>s.close(err=>err?fail(err):ok()));
  return address.port;
}
async function execute(dir:string,stage:"prepare"|"after"|"restore") {
  const port=await freePort();
  const url="postgres://freebird:"+password+"@127.0.0.1:"+port+"/";
  const db=path.join(dir,"db"), result=path.join(root,stage+".json");
  const parameters=["-D",db,"-w"];
  const started=performance.now();
  pg("pg_ctl",[...parameters,"-l",path.join(root,"server.log"),"-o","-h 127.0.0.1 -p "+port,"start"]);
  try {
    const startupMs=Math.round(performance.now()-started);
    if(stage==="prepare") {
      const conn=postgres(url+"postgres",{max:1});
      try { await conn`create database freebird_recovery_test`; } finally { await conn.end(); }
    }
    const settings=JSON.parse(readFileSync(config(dir),"utf8"));
    execFileSync(process.execPath,["--import","tsx","scripts/phase6/recovery-case.ts",stage,dir,result,
      path.join(root,"delta.json")],{
      windowsHide:true,stdio:["ignore","ignore","inherit"],
      env:{...process.env,NODE_ENV:"test",MIGRATION_DATABASE_URL:"",AUTH_DATABASE_URL:"",
        DATABASE_URL:url+"freebird_recovery_test",DATA_DIR:path.join(dir,"files"),
        APP_ENCRYPTION_KEY:settings.key,SESSION_SECRET:settings.session},
    });
    return {startupMs,result:JSON.parse(readFileSync(result,"utf8"))};
  } finally { pg("pg_ctl",[...parameters,"-m","fast","stop"]); }
}
try {
  mkdirSync(source);
  const pass=path.join(root,"password");
  writeFileSync(pass,password+"\n",{flag:"wx",mode:0o600});
  writeFileSync(config(source),JSON.stringify({key:randomBytes(32).toString("base64"),
    session:randomBytes(32).toString("hex")}),{flag:"wx",mode:0o600});
  pg("initdb",["-D",path.join(source,"db"),"--no-locale","-E","UTF8","-U","freebird",
    "-A","scram-sha-256","--pwfile",pass]);
  const {result:before}=await execute(source,"prepare");
  assert(!existsSync(path.join(source,"db","postmaster.pid")));
  const original=manifest(source);
  cpSync(source,backup,{recursive:true,errorOnExist:true,force:false});
  assert.deepEqual(manifest(backup),original);
  const {result:changed}=await execute(source,"after");
  const start=performance.now();
  cpSync(backup,restore,{recursive:true,errorOnExist:true,force:false});
  assert.deepEqual(manifest(restore),original);
  const copyMs=Math.round(performance.now()-start);
  const {startupMs,result}=await execute(restore,"restore");
  assert.deepEqual(result.restored,before.state);
  assert.deepEqual(result.fallback.after,changed.state);
  const report={synthetic:true,at:new Date().toISOString(),method:"cold copy",filesChecked:Object.keys(original).length,
    copyAndVerifyMs:copyMs,serverStartupMs:startupMs,restoreAndCheckMs:Math.round(performance.now()-start),
    ...before,...result};
  writeFileSync(output,JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log("Herstelproef geslaagd",output,report.restoreAndCheckMs,"ms");
} finally {
  if([source,backup,restore].some(dir=>existsSync(path.join(dir,"db","postmaster.pid"))))
    throw new Error("Controleer de tijdelijke proefserver in "+root);
  rmSync(root,{recursive:true,force:true});
}
