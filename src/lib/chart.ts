type Acc = { code: string; name: string; type: "asset" | "liability" | "equity" | "revenue" | "expense"; ib?: string; vat?: string; system?: boolean };

export const ACCOUNTS: Acc[] = [
  // Balans
  { code: "0200", name: "Inventaris", type: "asset", ib: "Inventaris", system: true },
  { code: "0210", name: "Afschrijving inventaris", type: "asset", ib: "Inventaris", system: true },
  { code: "0900", name: "Ondernemingsvermogen", type: "equity", ib: "Ondernemingsvermogen", system: true },
  { code: "0910", name: "Privé-stortingen", type: "equity", ib: "Ondernemingsvermogen", system: true },
  { code: "0920", name: "Privé-onttrekkingen", type: "equity", ib: "Ondernemingsvermogen", system: true },
  { code: "1000", name: "Bank zakelijk", type: "asset", ib: "Liquide middelen", system: true },
  { code: "1100", name: "Debiteuren", type: "asset", ib: "Vorderingen", system: true },
  { code: "1500", name: "Te betalen BTW hoog", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1510", name: "Te betalen BTW laag", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1520", name: "Te betalen BTW verlegd", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1530", name: "Voorbelasting", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1540", name: "Te betalen BTW OSS", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1550", name: "Af te dragen BTW (aangifte)", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1600", name: "Crediteuren", type: "liability", ib: "Kortlopende schulden", system: true },
  { code: "1900", name: "Vraagposten", type: "asset", ib: "Vorderingen", system: true },
  // Kosten
  { code: "4510", name: "Hosting", type: "expense", ib: "Andere kosten", vat: "RC_EU" },
  { code: "4520", name: "Software & API", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4530", name: "Bankkosten", type: "expense", ib: "Andere kosten", vat: "NONE" },
  { code: "4600", name: "Telefoon & internet", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4610", name: "Kantoorbenodigdheden", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4620", name: "Kleine aanschaffingen", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4700", name: "Reiskosten", type: "expense", ib: "Auto- en transportkosten", vat: "I21" },
  { code: "4710", name: "Marketing & advertenties", type: "expense", ib: "Verkoopkosten", vat: "I21" },
  { code: "4720", name: "Representatie", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4730", name: "Opleiding & boeken", type: "expense", ib: "Andere kosten", vat: "I9" },
  { code: "4740", name: "Verzekeringen", type: "expense", ib: "Andere kosten", vat: "NONE" },
  { code: "4750", name: "Domeinnamen", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4800", name: "Overige kosten", type: "expense", ib: "Andere kosten", vat: "I21" },
  { code: "4900", name: "Afschrijvingen", type: "expense", ib: "Afschrijvingen", system: true },
  { code: "7000", name: "Inkoop materialen", type: "expense", ib: "Inkoopkosten", vat: "I21" },
  { code: "7010", name: "Verzendkosten inkoop", type: "expense", ib: "Inkoopkosten", vat: "I21" },
  // Omzet
  { code: "8000", name: "Omzet diensten NL", type: "revenue", ib: "Netto-omzet", vat: "V21" },
  { code: "8100", name: "Omzet diensten EU (verlegd)", type: "revenue", ib: "Netto-omzet", vat: "ICP_S" },
  { code: "8110", name: "Omzet leveringen EU (ICP)", type: "revenue", ib: "Netto-omzet", vat: "ICP_G" },
  { code: "8200", name: "Omzet buiten EU", type: "revenue", ib: "Netto-omzet", vat: "NONEU_S" },
  { code: "8300", name: "Omzet webshop", type: "revenue", ib: "Netto-omzet", vat: "V21" },
  { code: "8400", name: "Omzet producten", type: "revenue", ib: "Netto-omzet", vat: "V21" },
  { code: "8900", name: "Overige opbrengsten", type: "revenue", ib: "Overige opbrengsten", vat: "V21" },
];

// Een vaste groepscode voorkomt dat gelijke benamingen stilzwijgend worden samengevoegd.
export const BV_ACCOUNTS: Acc[] = [
  { code: "0300", name: "Deelnemingen", type: "asset" },
  { code: "0350", name: "Leningen u/g groep", type: "asset" },
  { code: "0800", name: "Geplaatst aandelenkapitaal", type: "equity" },
  { code: "0810", name: "Agioreserve", type: "equity" },
  { code: "0820", name: "Overige reserves", type: "equity" },
  { code: "0850", name: "Vastgesteld dividend", type: "equity" },
  { code: "0950", name: "Langlopende leningen groep", type: "liability" },
  { code: "1200", name: "Vorderingen op groepsmaatschappijen", type: "asset" },
  { code: "1210", name: "Rekening-courant DGA te ontvangen", type: "asset" },
  { code: "1220", name: "Voorlopige VPB", type: "asset" },
  { code: "1610", name: "Schulden aan groepsmaatschappijen", type: "liability" },
  { code: "1620", name: "Rekening-courant DGA te betalen", type: "liability" },
  { code: "1700", name: "Te betalen nettolonen", type: "liability" },
  { code: "1710", name: "Te betalen loonheffingen", type: "liability" },
  { code: "1720", name: "Te betalen pensioenpremies", type: "liability" },
  { code: "1750", name: "Te betalen VPB", type: "liability" },
  { code: "1760", name: "Te betalen dividend", type: "liability" },
  { code: "1770", name: "Te betalen dividendbelasting", type: "liability" },
  { code: "4000", name: "Brutolonen", type: "expense" },
  { code: "4010", name: "Werkgeverslasten", type: "expense" },
  { code: "4020", name: "Pensioenlasten", type: "expense" },
  { code: "4400", name: "Managementkosten groep", type: "expense" },
  { code: "8500", name: "Managementopbrengsten groep", type: "revenue" },
  { code: "9100", name: "Resultaat deelnemingen", type: "revenue" },
  { code: "9900", name: "Vennootschapsbelasting", type: "expense" },
];

export function accountsFor(bv: boolean) {
  return bv ? [...ACCOUNTS.filter(a => !["0900", "0910", "0920"].includes(a.code)), ...BV_ACCOUNTS] : ACCOUNTS;
}
