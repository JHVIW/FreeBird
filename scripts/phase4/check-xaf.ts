import {createReadStream} from "node:fs";
import {inspectXaf} from "./xaf";
async function main(){
  const files=process.argv.slice(2);
  if (!files.length) throw Error("Geef een of meer lokale XAF-bestanden op.");
  for(const name of files){
    const summary=await inspectXaf(createReadStream(name,{encoding:"utf8"}));
    console.log(JSON.stringify(summary));
    if(!summary.valid) process.exitCode=2;
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
