import { SaxesParser } from "saxes";

// Alleen-lezen broncontrole. Geen XSD-certificering of import naar een administratie.
function money(s:string) {
  if (!/^-?\d{1,13}(?:\.\d{1,2})?$/.test(s)) throw Error("Bedrag ongeldig of meer dan twee decimalen");
  const [whole,part=""]=s.replace("-","").split(".");
  return (BigInt(whole)*100n+BigInt(part.padEnd(2,"0")))*(s.startsWith("-")?-1n:1n);
}

export async function inspectXaf(chunks:AsyncIterable<string>,onLine?:(account:string,cents:bigint)=>void) {
  const parser=new SaxesParser({xmlns:true});
  const path:string[]=[];
  const accounts=new Set<string>(),unknown=new Set<string>();
  let version="", namespace="", field="", size=0, companies=0, journalCount=0, transactions=0, count=0;
  let debit=0n,credit=0n, net=0n, unbalanced=0, mapped=0, lines=0;
  let acc="", amount="", side="", rgs="", declaredCount="", declaredDebit="", declaredCredit="";
  parser.on("doctype",()=>{throw Error("Geen DTD toegestaan");});
  parser.on("opentag",t=>{
    if (!path.length) {
      if (t.uri==="http://www.auditfiles.nl/XAF/3.2") version="3.2";
      if (t.uri==="http://www.odb.belastingdienst.nl/Belastingdienst/BCPP/1.1/structures/XmlauditfileXAF_4.0") version="4.0";
      if (t.local!=="auditfile" || !version) throw Error("Verwacht XAF 3.2 of 4.0");
      namespace=t.uri;
    }
    if (t.uri!==namespace || path.length>50) throw Error("Onverwachte XML-structuur");
    path.push(t.local);
    field="";
    if(t.local==="company" && ++companies>1) throw Error("Verwerk één onderneming per bestand");
    if(t.local==="journal") {
      if(path.at(-2)!=="transactions") throw Error("Dagboek buiten transacties");
      journalCount++;
    }
    if(t.local==="transaction"){
      if(path.at(-2)!=="journal") throw Error("Transactie buiten dagboek");
      transactions++;net=0n;lines=0;
    }
    if(t.local==="trLine" || t.local==="ledgerAccount"){acc="";amount="";side="";rgs="";}
  });
  const add=(s:string)=>{field+=s;if(field.length>1000000) throw Error("Te lang veld");};
  parser.on("text",add);parser.on("cdata",add);
  parser.on("closetag",()=>{
    const k=path.pop()!, parent=path.at(-1), value=field.trim();
    if(parent==="transactions"){
      if(k==="linesCount") declaredCount=value;
      if(k==="totalDebit") declaredDebit=value;
      if(k==="totalCredit") declaredCredit=value;
    }
    if(parent==="ledgerAccount" || parent==="trLine"){
      if(k==="accID") acc=value;
      if(k==="amnt") amount=value;
      if(k==="amntTp") side=value;
      if(k.toLowerCase()==="rgscode") rgs=value;
    }
    if(k==="ledgerAccount"){
      if(!acc || accounts.has(acc)) throw Error("Ontbrekende of dubbele grootboekcode");
      accounts.add(acc); if(rgs) mapped++;
    }
    if(k==="trLine"){
      if(parent!=="transaction" || !["D","C"].includes(side)) throw Error("Ongeldige mutatie");
      if(!accounts.has(acc)) unknown.add(acc);
      const n=money(amount);
      onLine?.(acc,side==="D"?n:-n);
      if(side==="D") {debit+=n;net+=n;} else {credit+=n;net-=n;}
      count++;lines++;
    }
    if(k==="transaction" && (net!==0n || lines<2)) unbalanced++;
    field="";
  });
  for await (const chunk of chunks) {
    size+=Buffer.byteLength(chunk);
    if(size>100_000_000) throw Error("Limiet 100 MB");
    parser.write(chunk);
  }
  parser.close();
  if(!companies || !accounts.size || !journalCount || !count || !/^\d+$/.test(declaredCount))
    throw Error("Onvolledige auditfile");
  const totalsMatch=Number(declaredCount)===count && money(declaredDebit)===debit && money(declaredCredit)===credit;
  return {version,accounts:accounts.size,mapped,journalCount,transactions,count,
    debitCents:String(debit),creditCents:String(credit),unknownAccounts:unknown.size,unbalanced,totalsMatch,
    valid:totalsMatch && !unbalanced && !unknown.size && debit===credit};
}
