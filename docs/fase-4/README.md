# Fase 4 – Samen aangifte doen voor de btw

De holding en de drie werkmaatschappijen houden hun eigen administratie. Het scherm **BTW → Btw-eenheid** brengt per kwartaal de bijdragen en onderliggende boekingen samen. De proef gaat uit van één externe aangifte en betaling door H. FreeBird verstuurt geen aangifte, geeft geen betaalopdracht en wijzigt geen eerder ingediende aangifte.

## Inrichting op een proefkopie

1. Volg de [inrichting met gescheiden databasegebruikers](../fase-1/database.md). Voer `npm ci` en `npm run db:migrate` uit met de migratieconfiguratie. Migratie 0009 voegt de versiehistorie en de periodebeveiliging toe. De inrichting voegt ontbrekende rekeningen en de inkoopcode `I9_ND` toe. Controleer bestaande codes op hergebruik.
2. Werk met een lokale kopie van de [aansluitstaat](../fase-0/aansluitstaat.json) en de [gebruikersrechten](../fase-1/README.md). Vul voor de btw-eenheid `representative` en `payingEntity` met `H`, `period` met `kwartaal` en `filingNumber` met het gecontroleerde omzetbelastingnummer van de eenheid. Houd het eigen btw-id per BV beschikbaar voor buitenlandse transacties. [Belastingdienst over de fiscale eenheid](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/hoe_werkt_de_btw/voor_wie_geldt_de_btw/fiscale_eenheid/gevolgen_fiscale_eenheid_voor_de_btw>)
3. Leg per deelnemer `from`, eventueel `until` en een verwijzing in `evidence` vast. De einddatum is de eerste dag buiten de deelname. De voorbeeldstaat bevat geen bevestigde deelname. Bij een wijziging binnen een kwartaal stopt de groepsroute voor beoordeling van de deelperioden. Controleer vóór de eerste aangifte ook de volledigheid van de deelnemerslijst aan de hand van de beschikking.
4. Houd btw en VPB apart. Alleen VPB-deelname activeert geen gezamenlijke btw-aangifte. Een zelfstandige administratie blijft de eigen route gebruiken. Gebruik `individueel` uitsluitend bij bevestigde afzonderlijke aangiften binnen de btw-eenheid. De interne prestatie blijft dan apart behandeld. Een ander aangiftetijdvak en een afzonderlijke betaler worden nog niet door de groepsroute verwerkt.
5. Lezen van het groepsdossier vereist groepsrecht `pair` en boekrechten bij alle deelnemende BV’s. Verwerk de stappen vanuit de vertegenwoordiger. Voor de controle van alle onderlinge boekingen zijn boek- en afsluitrechten bij alle actieve administraties in de organisatie nodig. Dezelfde bevoegde persoon kan controleren en vastleggen. De applicatie dwingt geen tweede beoordelaar af.
6. Controleer de rekeningsoorten, actieve status en gelijknamige groepscodes voor 1200, 1500 tot en met 1530, 1550, 1610 en 8900. Gebruik de [onderlinge route](../fase-3/README.md) voor de interne prestaties. Boek een managementfee binnen de btw-eenheid nooit als externe verkoop met V0. Vrije bankregels, geïmporteerde posten en bestaande facturen worden niet automatisch als intern aangemerkt.

## Per kwartaal

| Stap | Uitvoering en controle |
|---|---|
| Voorstel en concept | Open BTW bij de vertegenwoordiger. Kies de eenheid en het kwartaal. Vergelijk de vier BV’s met de aansluitstaat. Kies een rubriek voor de journaalposten, factuurregels, bonnen en beschikbare bewijsstukken. Een actueel concept rekent opnieuw. De historie bewaart de eerdere stand. |
| Gecontroleerd | Controleer de tussenrekeningen en onderlinge saldi, open bonnen, conceptfacturen, bankregels en uitgesloten voorbelasting. Beoordeel ICP en OSS afzonderlijk. Een afwijkend btw-saldo, een eerdere open btw-periode of ontbrekende ICP-validatie blokkeert de controle. |
| Bevroren | FreeBird vergelijkt de cijfers met de gecontroleerde versie. Een gewijzigde stand vereist heropening met reden. De database blokkeert boekingen in het kwartaal, ook via de achtergrondtaak. Een maandafsluiting mag de verrekening niet blokkeren. Bevries daarom vóór afsluiting van de laatste maand. |
| Ingediend | Dien de aangifte extern in. Bevestig dit na kwartaalafloop met het indieningskenmerk. Eén transactie sluit de betrokken btw-perioden en boekt de interne verrekening. Een mislukte registratie verandert de externe indiening niet. Controleer het bewijs en herhaal alleen de registratie. |
| Betaald of ontvangen | Kies bij H de open bankmutatie in euro na kwartaalafloop met de juiste richting, tegenrekening en het exacte bedrag. Controleer het betalingskenmerk handmatig. Bij nihil volstaat bevestiging. De rekening 1550 van H komt op nul voor deze aangifte. |
| Correctieversie | Na indiening blijft de oorspronkelijke versie staan. Registreer een onderbouwd verschil in euro’s, positief bij extra te betalen btw. De correctie is een dossiernotitie met bedrag en bronverwijzing. Boek en verwerk de fiscale correctie afzonderlijk volgens de [procedure van de Belastingdienst](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aangifte_doen_en_betalen/aangifte_corrigeren/>). |

De verwerking sluit de nationale btw-rekeningen 1500, 1510, 1520 en 1530 af tegen 1550. De verrekening per niet-nulbijdrage loopt via 1200 en 1610. De vertegenwoordiger verwerkt de gezamenlijke afronding eenmaal op 8900. OSS op 1540 blijft apart. Voor de aangifte berekent FreeBird de bedragen eerst per rubriek in centen en rondt de verschuldigde btw naar beneden en de aftrek naar boven af. [Belastingdienst over afronding](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/facturen_maken/btw-bedrag_afronden>)

De bankcontrole herkent voor historische afschriften de ING-rekening en voor de overstap in 2026 de Rabobank-rekening. De controle bepaalt nooit zelfstandig dat een bankregel bij deze aangifte hoort. Controleer voor een werkelijke betaling de [actuele betaalgegevens](<https://www.belastingdienst.nl/wps/wcm/connect/nl/betalenenontvangen/content/betaalgegevens-zakelijke-belastingen>).

## Dinerrit

Boek de relevante ingrediënten voor het eten op 7020 met I9 en wijn op 7030 met I21. De analyse gebruikt de **betaaldatum op het bankafschrift** van de deelnemende administraties. Ze telt de btw-bedragen bij bankkoppelingen aan bonnen en rechtstreeks geboekte uitgaven. Rechtstreeks geboekte inkoopretouren verlagen de bedragen. Een deelbetaling telt naar rato van het betaalde brutobedrag. Cumulatieve afronding per bon voorkomt dat er bij de laatste betaling een cent ontbreekt.

Bij € 800 laag en € 200 hoog toont de analyse 80% en 20%. Zonder bruikbare grondslag blijft het aandeel leeg. Betalingen buiten de bank, privégeld, andere rekeningen, horeca zonder aftrek en kosten van de tram vallen buiten deze analyse. Controleer gemengde bonnen en de keuze van de betrokken BV’s apart.

De verdeling van betaalde inkoop-btw is geen vastgestelde verdeelsleutel voor de verkoop. Beoordeel eerst de combinatie van vervoer, diner en wijn. Bij afzonderlijke prestaties met verschillende tarieven gaat de Belastingdienst uit van gangbare prijzen of een aantoonbaar betere verdeling op kostenbasis. [Belastingdienst over combinatieprestaties](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_berekenen_aan_uw_klanten/waarover_btw_berekenen/combinatie_goederen_en_diensten/>) Leg de methode en de behandeling van verkopen vóór kwartaalafloop vast voordat de verkoopverdeling wordt geautomatiseerd.

## Twee onafhankelijke proeven

**Groep H, A, B en C.** De [groepsproef](../../tests/phase4.test.ts) gebruikt de [referentiecijfers uit fase 0](../../tests/fixtures/fase-0.json). De € 12.000 aan managementfees levert geen aangifteregels op. De externe V0-proef blijft in 1e. De som van de afgeronde BV-saldi zou € 252 zijn. Het juiste groepsresultaat in deze proef is € 253,26 vóór afronding en € 253 op de aangifte. Er zijn drie interne verrekeningen en eenmaal € 0,26 afronding. De volgende proef verwerkt € 28,50 teruggaaf tot een ontvangst van € 29. Ook lege deelnemers, gelijktijdige indieningen, intrekking van rechten en uitval bij de laatste BV zijn afgedekt.

**Losse Nederlandse administratie.** De [proef van januari tot en met maart](../../tests/nl-q1-2026.test.ts) gebruikt een zelfstandig profiel voor de aangeleverde beginbalans met ondernemingsvermogen. Daardoor blijft de vraag naar de precieze opbouw van het BV-vermogen buiten deze test. Dezelfde invoer tweemaal als verschillende boekingen importeren zou de resultaten verdubbelen. Gebruik de [bestanden en verwachte uitkomsten](../../tests/fixtures/nl-q1-2026/README.md) als alternatieve weergaven van één administratie.

De lunch is in de proef ter plaatse genuttigd en komt volledig op kosten. [Belastingdienst over uitgaven in de horeca](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aftrekken/welke_btw_is_aftrekbaar/bijzondere_situaties/uitgaven_in_de_horeca>) De Amerikaanse clouddienst is in deze proef belast in Nederland, met volledig aftrekrecht. [Diensten uit landen buiten de EU](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/zakendoen_met_het_buitenland/zakendoen_buiten_de_eu/aangifte_doen_als_u_zakendoet_buiten_de_eu/aangifte_doen_als_u_diensten_afneemt_van_leveranciers_uit_niet_eu_landen>), [aftrek van verlegde btw](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aftrekken/welke_btw_is_aftrekbaar/verlegde_btw_aftrekken>) De Duitse goederenlevering wordt apart aan de [ICP-opgaaf](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/zakendoen_met_het_buitenland/goederen_en_diensten_naar_andere_eu_landen/opgaaf_icp/opgaaf_icp>) getoetst. De VIES-uitkomst is gesimuleerd.

## Herhaalbare controles

Gebruik de geïsoleerde PostgreSQL-testomgeving uit fase 1. De tests maken de testdatabase opnieuw aan. Gebruik geen echte boekhouding of productiegegevens.

```sh
npm test -- --testTimeout=90000 --hookTimeout=120000
npm run build
npm run phase1:http
npm run phase4:xaf -- tests/fixtures/nl-q1-2026/proefbalans.xaf
```

De XAF-controle leest UTF-8-bestanden van maximaal 100 MB. Ze vergelijkt grootboekcodes, debet en credit per boeking, regelaantallen en opgegeven totalen. Ze schrijft geen data naar de administratie. Een positief resultaat van deze controle zegt op zichzelf niets over XSD-conformiteit. Toets een bestand aanvullend met een lokaal, zelfstandig schema van dezelfde versie. De controle laadt geen externe schema’s.

```powershell
./scripts/phase4/validate-xsd.ps1 -XmlPath ./tests/fixtures/nl-q1-2026/proefbalans.xaf -SchemaPath ./.local/XmlAuditfileFinancieel3.2.xsd
./scripts/phase4/validate-xsd.ps1 -XmlPath ./tests/fixtures/nl-q1-2026/afschrift.xml -SchemaPath ./.local/camt.053.001.02.xsd
```

Het fictieve bankafschrift voldoet aan de gebruikte [kopie van het CAMT.053.001.02-schema](https://github.com/jasperkrijgsman/dutch-sepa-iso20022/blob/master/src/main/resources/camt.053.001.02.xsd). De versie is terug te vinden in het [ISO 20022-archief](https://www.iso20022.org/catalogue-messages/iso-20022-messages-archive?search=camt.053). De test omvat één eurorekening met enkelvoudige boekingen. Er is geen acceptatieproef door een bank uitgevoerd.

| Proefbestand | Boekingen | Regels | Uitkomst |
|---|---:|---:|---|
| Eigen proefbalans 3.2 | 11 | 28 | In balans, schema 3.2 geaccepteerd |
| [Exact Online uit rxaf](https://github.com/koenderks/rxaf/blob/master/tests/testthat/ExactOnline.xaf) | 57 | 167 | In balans, schema 3.2 wijst de negatieve hoeveelheid `qntity = -3` af |
| [Fiba 4.0, klein](https://fiba.nl/dist/fiba_xaf40_voorbeeld_5mb.xaf) | 3.784 | 10.999 | In balans, 36 rekeningen met RGS-code |
| [Fiba 4.0, groot](https://fiba.nl/dist/fiba_xaf40_voorbeeld_50mb.xaf) | 41.432 | 121.019 | In balans, 36 rekeningen met RGS-code |

De twee schemaproeven gebruiken [het 3.2-schema uit Jee1971/XAF](https://github.com/Jee1971/XAF/blob/master/XmlAuditfileFinancieel3.2.xsd). Voor de twee voorbeelden met versie 4.0 is alleen de boekhoudkundige controle uitgevoerd. Externe voorbeeldbestanden blijven buiten de repository. Raadpleeg voor versies en specificaties het [ontwikkelaarsportaal van de Belastingdienst](https://odb.belastingdienst.nl/auditfiles/).

De [RGS MKB-controles](https://www.boekhoudplaza.nl/cmm/rgs/rgs_controles_boekhouding.php) zijn verwerkt als 33 testonderwerpen. Vijf signalen gebruiken gegevens uit de eigen proefbalans, het bankafschrift, de verkoopfacturen, het activaregister en de referentie voor aftrekbare btw. Voor de andere 28 testen we de verwerking van aangeleverde afwijkingen en ontbrekende meetwaarden. Er is geen volledige automatische accountantscontrole. De [RGS-koppeling](<https://www.referentiegrootboekschema.nl/ondernemers/hoe-werkt-het>) staat los van de lokale rekeningnummers.

De [ontwerpkeuzes uit Daelder](../fase-1/daelder.md) zijn terug te zien in de bronverwijzingen, de controle op een herhaald verzoek, de transacties en het log per BV. De VPB-consolidatie en jaarafsluiting vallen buiten deze fase. De voorziening voor lokale modellen blijft uitgeschakeld. Het dossier gebruikt geen AI.
