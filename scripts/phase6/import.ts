import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { control } from "@/db/control";
import { accounts, assets, assetDepreciations, auditLog, bankAccounts, contacts, files,
  intercompany, invoices, numberSequences, openingImports, receipts } from "@/db/schema";
import { addMonths } from "@/lib/dates";
import { sha256 } from "@/lib/crypto";
import { postEntry } from "@/lib/ledger";
import { accountBalances } from "@/lib/reports";
import { setSetting } from "@/lib/settings";
import { sequence, sum, validate, type Company } from "./source";

// De beheerder zet de bestanden vooraf klaar, buiten de webroot. Geen bestandsnamen uit de export.
async function document(companyId:number,hash:string) {
  if(!process.env.DATA_DIR) throw new Error("Stel DATA_DIR van de proefomgeving in.");
  const root=await realpath(process.env.DATA_DIR);
  const rel=path.join("companies",String(companyId),"files","opening",hash+".pdf");
  const file=path.join(root,rel);
  if(await realpath(file)!==file) throw new Error("Document buiten de opgegeven opslag.");
  const bytes=await readFile(file);
  if(sha256(bytes)!==hash || bytes.subarray(0,5).toString()!=="%PDF-")
    throw new Error("Bestandscontrole mislukt voor BV "+companyId);
  return {path:rel, filename:hash+".pdf", mime:"application/pdf", size:bytes.length, sha256:hash};
}
async function scope(tx:Tx,id:number) {
  await tx.execute(sql`set local role freebird_company`);
  await tx.execute(sql`select set_config('freebird.company_id',${String(id)},true),
    set_config('freebird.legal_form','BV',true), set_config('freebird.actor','proefmigratie',true),
    set_config('freebird.origin','migration',true), set_config('freebird.permission','manage',true)`);
}

async function opening(tx:Tx,id:number,c:Company,date:string) {
  await scope(tx,id);
  const [present]=await tx.execute(sql`select exists(select from journal_entries) or exists(select from contacts)
    or exists(select from bank_accounts) or exists(select from assets) or exists(select from receipts)
    or exists(select from invoices) or exists(select from number_sequences) or exists(select from files)
    or exists(select from periods) or exists(select from month_closures) as used`);
  if(present.used) throw new Error(c.code+" is geen lege proefadministratie.");
  const chart=await tx.select().from(accounts);
  const required=new Set(c.balances.map(b=>b.account));
  if(c.current.length) required.add("1998");
  for(const code of required) {
    if(!chart.some(a=>a.code===code && a.active && a.groupCode===code && ["asset","liability","equity"].includes(a.type)))
      throw new Error(c.code+" · controleer groepsrekening "+code);
  }
  await setSetting("general",{openingDate:date},tx);
  await setSetting("invoice",{series:c.series},tx);
  await tx.insert(numberSequences).values({key:sequence(c,date).key,next:c.next});
  // Alleen het saldo boeken. De open posten en historische afschrijvingen specificeren dit saldo.
  const lines=c.balances.filter(b=>!["1200","1610"].includes(b.account) && b.cents)
    .map(b=>({accountCode:b.account,amountCents:b.cents}));
  const clearing=sum(c.current.map(p=>p.cents));
  if(clearing) lines.push({accountCode:"1998",amountCents:clearing});
  const entry=lines.length ? await postEntry(tx,{date,sourceType:"migration_opening",sourceId:c.exportRef,
    description:"Opening "+c.code+" · "+c.exportRef,lines}) : null;
  const parties=new Map<string,number>(), documents=new Map<string,string>();
  const items=[], fixed=[];
  for(const b of c.banks) await tx.insert(bankAccounts).values({name:b.name,iban:b.iban,
    balanceCents:b.cents,balanceAt:new Date(date+"T00:00:00Z")});
  for(const i of c.items) {
    if(!parties.has(i.contact)) {
      const both=c.items.filter(x=>x.contact===i.contact);
      const [person]=await tx.insert(contacts).values({name:i.name,externalRef:i.contact,
        isCustomer:both.some(x=>x.side==="sale"),isSupplier:both.some(x=>x.side==="purchase")}).returning();
      parties.set(i.contact,person.id);
    }
    const contactId=parties.get(i.contact)!;
    if(!documents.has(i.pdf)) {
      const [f]=await tx.insert(files).values(await document(id,i.pdf)).returning();
      documents.set(i.pdf,f.id);
    }
    const fileId=documents.get(i.pdf)!;
    const amounts={totalCents:i.total,paidCents:i.paid};
    const [row]=i.side==="sale" ?
      await tx.insert(invoices).values({...amounts,number:i.number,contactId,status:"open",
        issueDate:i.date,dueDate:i.due,pdfFileId:fileId,subtotalCents:i.total-i.vat,vatCents:i.vat,
        reference:i.id}).returning({id:invoices.id}) :
      await tx.insert(receipts).values({...amounts,source:"migration",sourceKey:"opening:"+i.id,
        status:"booked",date:i.date,invoiceNumber:i.number,supplierContactId:contactId,fileId,
        parsed:{dueDate:i.due,vatCents:i.vat},autoNote:"Open post uit "+c.exportRef}).returning({id:receipts.id});
    items.push({source:i.id,side:i.side,id:row.id,contactId,fileId,pdf:i.pdf});
  }
  for(const a of c.assets) {
    if(!entry) throw new Error("Activum zonder openingsbalans.");
    const [asset]=await tx.insert(assets).values({name:a.name,purchaseDate:a.date,costCents:a.cost,
      residualCents:a.residual,months:a.months}).returning();
    await tx.insert(assetDepreciations).values(a.history.map((amountCents,m)=>({assetId:asset.id,
      month:addMonths(a.date,m).slice(0,7),journalEntryId:entry,amountCents})));
    fixed.push({source:a.id,id:asset.id});
  }
  return {entry,items,assets:fixed};
}

async function check(tx:Tx,id:number,c:Company,date:string) {
  await scope(tx,id);
  const gl=await accountBalances(null,date,tx);
  const codes=new Set([...gl.map(a=>a.code),...c.balances.map(b=>b.account),"1998"]);
  const balances=[...codes].sort().map(account=>{
    const expected=c.balances.find(b=>b.account===account)?.cents??0;
    const actual=gl.find(r=>r.code===account)?.cents??0;
    return {account,expected,actual,difference:actual-expected};
  });
  const [details]=await tx.execute(sql`select
    (select coalesce(sum(total_cents-paid_cents),0) from invoices) as sales,
    (select coalesce(sum(paid_cents-total_cents),0) from receipts) as purchases,
    (select coalesce(sum(balance_cents),0) from bank_accounts) as bank,
    (select coalesce(sum(cost_cents),0) from assets) as cost,
    (select -coalesce(sum(amount_cents),0) from asset_depreciations) as depreciation,
    (select count(*) from vat_entries) as vat,
    (select next from number_sequences where key=${sequence(c,date).key}) as next`);
  const actual=(code:string)=>gl.find(r=>r.code===code)?.cents??0;
  if(balances.some(b=>b.difference!==0) || Number(details.sales)!==actual("1100") ||
    Number(details.purchases)!==actual("1600") || Number(details.bank)!==actual("1000") ||
    Number(details.cost)!==actual("0200") || Number(details.depreciation)!==actual("0210") ||
    Number(details.vat)!==0 || details.next!==c.next) throw new Error(c.code+" · nacontrole mislukt.");
  return balances;
}

export async function importOpening(input:unknown,mapping:unknown) {
  const {batch,digest}=validate(input,mapping);
  const {organizationId,date,companies}=batch;
  return control.transaction(async tx=>{
    const [db]=await tx.execute(sql`select current_database() as name`);
    if(!/_(test|proef)$/.test(String(db.name))) throw new Error("Alleen een _test of _proef database.");
    await tx.execute(sql`select pg_advisory_xact_lock(72011,${organizationId}::int)`);
    const rows=await tx.execute(sql`select id,code,legal_form from companies
      where organization_id=${organizationId} and active order by id for update`);
    const ids=new Map(rows.map(r=>[String(r.code),Number(r.id)]));
    if(rows.length!==companies.length || rows.some(r=>r.legal_form!=="BV") || companies.some(c=>!ids.has(c.code)))
      throw new Error("De actieve BV's komen niet overeen met de koppeltabel.");
    const previous=await tx.select().from(openingImports)
      .where(inArray(openingImports.companyId,[...ids.values()])).orderBy(openingImports.companyId);
    if(previous.length) {
      if(previous.length!==companies.length || previous.some(r=>r.digest!==digest))
        throw new Error("Afwijkende of gedeeltelijke migratie. Begin met een nieuwe proefomgeving.");
      for(const c of companies) {
        const id=ids.get(c.code)!;
        if(!previous.some(r=>r.companyId===id && r.sourceId===c.sourceId && r.sourceSystem===c.system))
          throw new Error("Bronkoppeling gewijzigd.");
        for(const pdf of new Set(c.items.map(i=>i.pdf))) await document(id,pdf);
      }
      return {status:"skipped",digest,reports:previous.map(p=>p.report)};
    }
    const imported=new Map<number,Awaited<ReturnType<typeof opening>>>();
    for(const c of companies) {
      const id=ids.get(c.code)!;
      imported.set(id,await opening(tx,id,c,date));
    }
    for(const c of companies) for(const p of c.current.filter(p=>p.cents>0)) {
      const sellerId=ids.get(c.code)!, buyerId=ids.get(p.other)!;
      const key="opening:"+p.id;
      const common={date,description:"Beginstand RC "+p.id,sourceType:"intercompany",sourceId:key};
      await scope(tx,sellerId);
      const sellerEntry=await postEntry(tx,{...common,lines:[
        {accountCode:"1200",amountCents:p.cents},{accountCode:"1998",amountCents:-p.cents}]});
      await scope(tx,buyerId);
      const buyerEntry=await postEntry(tx,{...common,lines:[
        {accountCode:"1998",amountCents:p.cents},{accountCode:"1610",amountCents:-p.cents}]});
      await tx.execute(sql`reset role`);
      await tx.insert(intercompany).values({sellerId,buyerId,kind:"opening",reference:p.id,amount:p.cents,
        date,service:date,origin:"migration",key,reason:c.exportRef,sellerEntry,buyerEntry});
    }
    const reports=[];
    for(const c of companies) {
      const companyId=ids.get(c.code)!;
      const balances=await check(tx,companyId,c,date);
      const report={code:c.code,exportRef:c.exportRef,balances,controls:c.controls,...imported.get(companyId)!};
      await tx.insert(auditLog).values({tableName:"opening_imports",rowId:String(companyId),action:"import",
        after:{digest,exportRef:c.exportRef,controls:c.controls}});
      await tx.execute(sql`reset role`);
      await tx.insert(openingImports).values({companyId,date,digest,sourceSystem:c.system,sourceId:c.sourceId,report});
      reports.push(report);
    }
    return {status:"imported",digest,reports};
  });
}
