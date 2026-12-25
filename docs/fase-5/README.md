# Fase 5 – Groepsjaar en vennootschapsbelasting

Open **Groep en VPB** vanuit een deelnemende administratie. Het jaaroverzicht toont eerst de commerciële cijfers van alle actieve BV’s in de organisatie. Per BV zie je ook het resultaat in de afzonderlijke VPB-voegingsperioden. Voor de fiscale berekening gebruikt FreeBird de VPB-deelnames. De btw-deelname en de eigendomsgegevens blijven zelfstandige registraties.

## Voor de eerste berekening

1. Werk op een herstelde proefkopie. Volg de [inrichting met afzonderlijke databasegebruikers](../fase-1/database.md), voer `npm ci` en `npm run db:migrate` uit met de migratieconfiguratie en herstart de applicatie. Migratie 0010 maakt het jaararchief en de beveiliging van de jaarboekingen aan. De migratie geeft de aanmeldverbinding ook leesrecht op de eigendomsgegevens.
2. Leg in de eigen [aansluitstaat](../fase-0/aansluitstaat.json) per dochter het belang van H, de begindatum en eventuele einddatum vast. Een belang van 100% is `shareBp = 10000`. Neem de VPB-vertegenwoordiger, deelnemers en ingangsdatums over uit het gecontroleerde dossier. De einddatum is steeds de eerste dag buiten de periode. Het lege sjabloon bevestigt geen deelname.
3. De automatische afsluiting is ingericht voor een kalenderjaar, één directe moeder en volledig gehouden BV’s die het hele jaar tot dezelfde VPB-eenheid behoren. Het belang van 100% is de grens van deze automatische consolidatieproef. Voor fiscale toelating gelden eigen voorwaarden. [Belastingdienst over de fiscale eenheid voor de VPB](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/fiscale_eenheid_vennootschapsbelasting/>)
4. Controleer de lokale rekeningen en groepscodes. De bronadministraties gebruiken voor deze automatische route 0300 voor deelnemingen, 1200 en 1610 voor rekening-courant, 0350 en 0950 voor leningen, 1220 voor betaalde voorlopige VPB, 1750 voor VPB-schuld en 9900 voor VPB-last. Een lokaal nummer kan in het rapport via de groepscode worden samengevoegd. Voor de automatische VPB-boekingen moeten nummer, soort en groepscode overeenkomen.
5. Lezen vereist `pair` en boekrechten bij alle actieve BV’s. Bewaren vereist bovendien afsluitrechten bij alle BV’s. Goedkeuren, boeken en heropenen gebeuren vanuit de vertegenwoordiger. Downloaden vereist per BV ook exportrecht. Trek je deze rechten in bij één BV, dan vervalt de toegang tot de betreffende groepsfunctie.

De commerciële rapportage is voorlopig bij ontbrekende eigendomsgegevens, een verkoop of overname gedurende het jaar, een minderheidsbelang of een afwijkende groep. Er volgt dan geen automatische definitieve VPB-verdeling. De individuele jaaroverzichten blijven beschikbaar. De voorziening voor lokale modellen blijft uitgeschakeld.

## Controle van de commerciële cijfers

- Klik op een BV voor haar saldibalans met begin, mutatie en einde. In de proefbalans is debet positief. In het groepsrapport worden opbrengsten en creditposten in de gebruikelijke leesrichting getoond. Open een groepsrekening om de lokale rekeningen te zien.
- Het overzicht gebruikt de [onderlinge paren](../fase-3/README.md) voor de saldi sinds de eerste boeking en de baten en lasten van het verslagjaar. Het verwerkt managementfees, doorbelaste kosten, rente, leningen, aflossingen, verrekeningen en tegenboekingen. Elke eliminatie verwijst naar het oorspronkelijke paar en de twee journaalposten.
- Vul per dochter de waarderingsmethode, boekwaarde en onderbouwing in. De eenvoudige proef sluit de waarde op 0300 aan op de geboekte kapitaal- en reserverekeningen van de dochter. Controleer ingehouden resultaten, dividend, afwijkende waarderingen en goodwill met de accountant. Een onverklaard verschil blokkeert de toerekening.
- Leg aanvullende eliminaties met beide groepscodes, een positief bedrag en een bewijsverwijzing vast. Voor dividend, deelnemingsresultaat en interne winst zijn aparte keuzes beschikbaar. Controleer het effect op het groepsresultaat. Herberekening verandert geen journaalposten van een BV.

## Fiscale aansluiting

De berekening gaat uit van het commerciële groepsresultaat vóór VPB. Elke fiscale correctie krijgt een BV, een getekend bedrag en een unieke onderbouwing. Een positief bedrag is een bijtelling. Een permanent verschil verandert de fiscale balans niet. Voor een waarderingsverschil kun je de betrokken activa- of schuldrekening opgeven. Het resultaat en de fiscale balans tonen de aansluiting. Gebruik een afzonderlijke toelichting als een commerciële eliminatie ook fiscale gevolgen heeft. FreeBird weigert een fiscale correctie met dezelfde bronverwijzing als een commerciële eliminatie.

Registreer voorvoegingsverliezen per BV en verliesjaar met het nog beschikbare bedrag, de inzet en de beschikking. Controleer de winstsplitsing, het juiste verliesjaar, de al gebruikte bedragen en bijzondere beperkingen. Het programma controleert dubbelen binnen een versie, de beschikbare ruimte en een bovengrens bij de betrokken BV en de groep. Het stelt de winstsplitsing of het resterende verlies uit eerdere aangiften niet zelfstandig vast. [Belastingdienst over verliesverrekening](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/verrekenen_van_verliezen/verrekenen_van_verliezen>)

Voor 2025 en 2026 is één tabel per jaar opgenomen. De voorlopige berekening gebruikt 19% tot en met € 200.000 en 25,8% over het meerdere. Er is geen terugval op een ander jaar. Het model rekent in centen en rondt de uitkomst van de twee schijven samen af op centen. [Tarieven vennootschapsbelasting](<https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/tarieven_vennootschapsbelasting>)

Vul de voorlopige aanslagbedragen met hun eigen referenties in. Boek de bijbehorende bankbetalingen van het verslagjaar bij de vertegenwoordiger op 1220. De proef gaat ervan uit dat deze rekening voor de geselecteerde periode uitsluitend de voorschotten van dat jaar bevat. Controleer afwijkende betaaljaren en teruggaven afzonderlijk. De vergelijking is op jaartotaal. Een voorlopige aanslag die nog openstaat vermindert de schuld niet.

## Vastleggen en afsluiten

| Stap | Wat er gebeurt |
|---|---|
| Concept bewaren | De actuele proefbalansen, deelnames, paren, handmatige invoer, berekening en controlepunten vormen een nieuwe versie. Na opslaan verschijnt een extra lege regel bij iedere lijst. |
| Goedkeuren | Leg de fiscale beoordeling en de overeengekomen percentages vast, inclusief 0% voor BV’s zonder aandeel. Het totaal moet 100% zijn. Bevestig de opgeslagen versie. Nieuwe brongegevens vereisen een nieuw concept. |
| VPB boeken en afsluiten | Na jaarafloop en de vier aangegeven btw-kwartalen per BV voert FreeBird alle boekingen en de vergrendeling in één transactie uit. De interne maandafsluiting van december of een latere maand moet nog open zijn. |
| Heropenen | Leg de reden vast. FreeBird maakt tegenboekingen van de VPB-last, verrekening en voorschotten. De oude versie blijft bewaard. Een later gesloten jaar, een definitief maandslot of reeds gekoppelde interne betalingen kunnen de heropening blokkeren. Btw-perioden blijven vergrendeld. |
| Export | Download de gewenste opgeslagen versie. Een historisch dossier geeft de cijfers en onderbouwing van dat moment weer. Het afsluitbesluit bevat ook de werkelijke boekingsnummers en onderlinge paren. |

De vertegenwoordiger boekt de groepslast op 9900 tegen 1750. Betaalde voorschotten gaan van 1220 naar 1750. Per toegewezen aandeel boekt H de vordering op 1200 tegen 9900 en de dochter de last op 9900 tegen 1610. De grootste breukrest krijgt bij afronding de eerste overblijvende cent. Gelijke resten worden op administratie-id gesorteerd. De som van de lokale lasten blijft exact de groepslast.

De jaarboeking valt op 31 december. De database staat hiervoor binnen het gesloten btw-kwartaal alleen de speciale VPB-boekingen zonder btw-regels toe. Ze controleert de rekeningcodes en het bijbehorende jaarbesluit. Andere aanpassingen, ook door de achtergrondtaak, blijven geblokkeerd. Houd december en latere maanden open zolang het jaardossier nog kan wijzigen. Een jaarheropening heft een bestaand maand- of btw-slot niet op.

De applicatie registreert de goedkeuring, actor en tijd. Dezelfde bevoegde persoon kan het concept en de goedkeuring verzorgen. Organiseer een onafhankelijke beoordeling als dat in jullie werkwijze is afgesproken. Het programma dient geen VPB-aangifte in en verstuurt geen betalingen.

## Export voor de accountant

Het JSON-formaat `FreeBird-groepsjaar-1` bewaart geld in eurocenten en percentages in basispunten. Debet is positief en credit negatief. De bedragen in het brondossier gaan vooraf aan de VPB-boeking. De sectie `postings` bevat de geboekte wijzigingen per BV. Bij een heropening bevat deze de tegenboekingen.

| Onderdeel | Inhoud |
|---|---|
| `snapshot.facts.books` | Lokale rekeningen met groepscode en begin- en mutatiesaldi, VPB-perioden, btw-status en geboekte voorschotten |
| `snapshot.facts.ownership` en `snapshot.facts.pairs` | Belangen, bronnen, boekingsdatums en beide journaalnummers per paar |
| `snapshot.input` | Waarderingen, eliminaties, fiscale verschillen, verliezen, aanslagen, beoordeling en verdeelafspraak |
| `snapshot.totals` en `snapshot.removals` | Kolommen per BV in de volgorde van `books`, eliminaties en commerciële en fiscale saldi |
| `snapshot.table`, `tax`, `advanceStatus`, `outstanding`, `allocation` | Tariefbron, belastinglast, betaalstatus van voorschotten, resterend saldo en verdeling |

## Referentieproef

De [integratietest](../../tests/phase5.test.ts) gebruikt de bedragen uit [fase 0](../../tests/fixtures/fase-0.json). De volledige afsluitproef gebruikt het verstreken kalenderjaar 2025. De proef voor 2026 controleert ook de tarieven, doorbelastingen, rente, een correctie en een gedeeltelijk afgeloste lening. Gebruik alleen een geïsoleerde testdatabase volgens [fase 1](../fase-1/README.md).

| Rekensom | Uitkomst |
|---|---:|
| Omzet inclusief interne fees | € 744.000 |
| Eliminatie van interne omzet én kosten | € 144.000 per kant |
| Externe omzet min externe kosten | € 600.000 − € 430.000 |
| Resultaten H, A, B en C | € 44.000 + € 90.000 + € 52.000 − € 16.000 |
| Commercieel resultaat | € 170.000 |
| Bijtelling | € 2.000 |
| Fiscaal resultaat vóór verliezen | € 172.000 |
| Berekende VPB zonder verliesverrekening | € 32.680 |
| Voorlopig opgelegd en betaald | € 11.000 opgelegd, € 10.000 betaald |
| Nog te betalen inclusief open voorschot | € 22.680 |

De deelnemingsproef elimineert € 50.000 kapitaal tegen € 50.000 boekwaarde. De proefpercentages van 23,33%, 43,34%, 33,33% en 0% zijn fictief. Ze zijn uitsluitend gekozen om de verdeling van een afrondingscent te controleren. Voor echte cijfers zijn de eigen aansluitstaat, fiscale beoordeling en goedgekeurde verdeelafspraak nodig.

```sh
npm test -- --testTimeout=90000 --hookTimeout=120000
npm run build
npm run phase1:http
```
