// Onafhankelijke proefsignalen bij de 33 onderwerpen van RGS MKB.
// Gebruik bedragen in centen en aantallen uit een gecontroleerde bron.
// Geen landelijke drempels of percentages invullen namens de gebruiker.
export const signals = {
  onterechteVoorbelasting:"Btw op uitgesloten kosten",
  autoZonderBeoordeling:"Privégebruik auto zonder btw-beoordeling",
  terugboekingen:"Nog terug te draaien correcties",
  vraagposten:"Onverklaard bedrag op vraagposten",
  kruisDebiteur:"Open tussenrekening debiteuren",
  kruisCrediteur:"Open tussenrekening crediteuren",
  kruisBank:"Open overboekingen tussen banken",
  overigeTussenposten:"Overige doorlooprekeningen met saldo",
  renteOntbreekt:"Rente verwacht volgens afspraak",
  rcVerschil:"Verschil met de andere BV",
  activaVerschil:"Verschil met het activaregister",
  afschrijvingVerschil:"Afwijkende afschrijvingslast",
  ontbrekendeTermijnen:"Niet geboekte afschrijvingstermijnen",
  teHogeBoekwaarde:"Boekwaarde boven kostprijs",
  verlopenReserve:"Reserve na overeengekomen vrijvaldatum",
  investeringAlsKosten:"Te beoordelen kapitaaluitgave",
  loonVerschil:"Loonstaat wijkt af",
  loonheffingVerschil:"Loonheffing sluit niet aan",
  pensioenVerschil:"Pensioenafdracht sluit niet aan",
  vpbVerschil:"VPB wijkt af van controleberekening",
  kas:"Kastekort",
  bankVerschil:"Afschrift wijkt af",
  negatieveDebiteuren:"Creditsaldi bij afnemers",
  achterstalligeVerkoop:"Verstreken betaaltermijn verkoop",
  positieveCrediteuren:"Debetsaldi bij leveranciers",
  achterstalligeInkoop:"Verstreken betaaltermijn inkoop",
  voorraadVerschil:"Voorraaddossier wijkt af",
  xafFouten:"Auditfile sluit niet aan",
  brugstaatFouten:"Brugstaat wijkt af",
  apiVerschil:"Verschil na gegevensuitwisseling",
  inactief:"Gebruik geblokkeerde rekening",
  zzpMismatch:"Rekening buiten profiel eenmanszaak",
  bvMismatch:"Rekening buiten BV-profiel",
};
export type Signal=keyof typeof signals;

/** Controles voor de Nederlandse proefbalans, met debet positief.
 * Ontbrekende grootboeksaldi zijn geen bevestigde nulbedragen. */
export function checkTrialBalance(data:{
  ledger:ReadonlyMap<string,number>;
  statementEnd:number;
  assets:{costCents:number}[];
  openSales:{totalCents:number;paidCents:number}[];
  deductibleVat:number;
}) {
  const amounts:Partial<Record<Signal,number>>={};
  const compare=(code:string,key:Signal,expected:number)=>{
    const actual=data.ledger.get(code);
    if(actual!==undefined) amounts[key]=actual-expected;
  };
  compare("1000","bankVerschil",data.statementEnd);
  compare("1900","vraagposten",0);
  compare("0200","activaVerschil",data.assets.reduce((n,a)=>n+a.costCents,0));
  compare("1530","onterechteVoorbelasting",data.deductibleVat);
  amounts.negatieveDebiteuren=data.openSales.filter(i=>i.paidCents>i.totalCents).length;
  return checkSignals(amounts);
}

export function checkSignals(input:Partial<Record<Signal,number>>) {
  const issues:Signal[]=[],missing:Signal[]=[];
  for(const key of Object.keys(signals) as Signal[]) {
    const n=input[key];
    if(n===undefined) missing.push(key);
    else if(!Number.isSafeInteger(n)) throw Error("Ongeldige meetwaarde");
    else if(key==="kas"?n<0:n!==0) issues.push(key);
  }
  return {issues,missing};
}
