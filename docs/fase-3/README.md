# Fase 3 – Onderlinge boekingen

Deze lokale tak bouwt voort op [fase 2](../fase-2/README.md). De vier administraties blijven afzonderlijk boekhouden. De onderlinge route legt een prestatie, lening, betaling of correctie in twee grootboeken tegelijk vast. De [uitgangspunten uit Daelder](../fase-1/daelder.md) zijn terug te vinden in de herhaalsleutels, de transactiegrenzen, het controlelog en de databasecontroles.

## Voor de eerste proef

1. Werk op een herstelde proefkopie met de [gescheiden databasegebruikers](../fase-1/database.md). Draai `npm ci` en `npm run db:migrate` met de migratieconfiguratie. Migratie 0008 maakt de twee onderlinge tabellen aan. De inrichting voegt ontbrekende rekeningen toe. Bestaande rekeningen worden niet overschreven.
2. Controleer per BV de juridische naam, het land en de bankrekening. Sla het land expliciet op. Een standaardwaarde op het scherm is onvoldoende. Controleer de aansluitstaat met bevestigde ingangsdatums en dossierverwijzingen en volg de [inrichtingsprocedure](../fase-1/README.md). De lege voorbeeldstaat bevestigt geen deelname.
3. De gebruiker moet bij beide BV’s mogen boeken en binnen dezelfde groep de bevoegdheid `pair` hebben. Voor de volledige groepscontrole zijn boek- en afsluitrechten bij alle actieve administraties nodig. De achtergrondtaak kan geen onderlinge opdracht starten.
4. Controleer bij Instellingen de lokale rekeningen en groepscodes. Deze versie verwacht voor de automatische route een actieve rekening met de onderstaande code, dezelfde groepscode en de juiste rekeningsoort. Hergebruik van een bestaande code met een andere betekenis vraagt beoordeling vóór de koppeling.

| Soort | Verstrekker of leverancier | Ontvanger |
|---|---|---|
| Managementfee | Debet 1200, credit 8500 | Debet 4400, credit 1610 |
| Kostendeling | Debet 1200, credit 8520 | Debet 4420, credit 1610 |
| Rente | Debet 1200, credit 8510 | Debet 4410, credit 1610 |
| Uitbetaling lening | Debet 0350, credit bank | Debet bank, credit 0950 |
| Betaling of aflossing | Debet bank, credit 1200 of 0350 | Debet 1610 of 0950, credit bank |

De rekeningnummers en de verwerking van doorbelaste kosten via aparte kosten- en opbrengstrekeningen zijn voorstellen. Rente is een ingevoerd bedrag. Er is geen renteberekening of aflossingsschema.

## FB-11. Twee boekingen bij één opdracht

Open **Onderlinge boekingen** vanuit de leverancier of geldverstrekker. Kies de boekmaand. Vul voor een eenmalige prestatie de tegenpartij, soort, referentie, onderbouwing, het bedrag, de prestatiedatum en de boekdatum in. Gebruik een stabiele referentie uit het dossier. Bedragen worden in gehele eurocenten opgeslagen.

De applicatie controleert de bevoegdheden, kiest een vaste volgorde voor het vergrendelen van de administraties en voert beide aanroepen van `postEntry` uit binnen dezelfde databasetransactie. Iedere boeking moet op zichzelf sluiten. De boekingsdatum moet in beide administraties open zijn. Een fout aan de tweede zijde draait ook de eerste boeking en het controlelog terug.

Een herhaling met dezelfde gegevens geeft het bestaande paar terug. Voor een maandvoorstel bestaat de sleutel uit de afspraak per BV-paar en de maand. Voor een losse prestatie of bankopdracht is de referentie uniek per soort opdracht en BV-paar. Afwijkende gegevens bij dezelfde sleutel worden geweigerd. Na een correctie krijgt de vervangende opdracht een nieuwe referentie.

## FB-12. Voorstellen en btw-controle

Maak voor iedere managementovereenkomst een maandafspraak met één ontvanger op 100%. Bij een gezamenlijke kostenpost kan één totaalbedrag verdeeld worden over meerdere ontvangers. Gebruik percentages met maximaal twee decimalen die samen 100% zijn. Het restant na verdelen in centen gaat eerst naar de grootste breukdelen. Bij gelijkstand gaat de laagste administratie-ID voor. De totale verdeling en de onderbouwing blijven per afspraakdeel zichtbaar.

De beginmaand telt mee. De optionele eindmaand is de eerste maand buiten de afspraak. Afspraken staan na aanmaak vast. Kies bij een bekende looptijd de eindmaand meteen. Een bestaande afspraak achteraf inkorten is nog niet beschikbaar. Controleer per maand de voorstellen en bevestig ieder paar apart. Een blokkade bij C verhindert de verwerking van A en B niet. De maand eindigt voor deze route op de laatste kalenderdag. Er wordt niets automatisch verstuurd.

Binnenlandse prestaties tussen onderdelen van dezelfde btw-eenheid volgen de [toelichting van de Belastingdienst](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/hoe_werkt_de_btw/voor_wie_geldt_de_btw/fiscale_eenheid/gevolgen_fiscale_eenheid_voor_de_btw). FreeBird controleert voor deze route twee expliciet Nederlandse vestigingslanden en deelname in dezelfde btw-eenheid. Voor een losse prestatie geldt de prestatiedatum. Bij een maandvoorstel eist de software uit voorzorg dekking van de hele maand. De einddatum van een lidmaatschap is exclusief. De twee lidmaatschappen, bewijsverwijzingen en getoetste periode worden bij de boeking bewaard.

De interne prestatie maakt geen btw-regel of verkoopfactuur aan. Ook de code V0 wordt niet gebruikt. Alleen VPB-deelname, ontbrekende gegevens, een wisseling tijdens de maand of een buitenlandse vestiging laten de interne route geblokkeerd voor beoordeling. De gewone externe factuurroute blijft apart. De verkoop van de dinerrit en de analyse van de kwartaalsleutel blijven ongewijzigd.

## FB-13. Saldi, bank en correcties

Gebruik twee open, tegengestelde bankmutaties in euro met dezelfde boekdatum en elkaars IBAN als tegenrekening. Een mutatie moet in haar geheel aan één positie toegewezen kunnen worden. Een deelbetaling op een grotere vordering is mogelijk. Splitsingen van één bankregel, verschillende valutadata en verrekening zonder bankmutatie vragen afzonderlijke behandeling. Koppel deze mutaties vóór de gewone bankverwerking.

De saldomatrix vergelijkt de werkelijke rekeningregels met elk geboekt paar tot en met de maand. Rente staat apart van de overige rekening-courant. Ook een losse boeking op een groepsrekening, een ontbrekend voorstel of een onvolledig overzicht levert een controlepunt op. De functie `assertGroupReady` weigert bij een verschil van één cent al de vrijgave. Het overzicht is een controle. De definitieve groepsafsluiting en de gezamenlijke btw-aangifte volgen in fase 4. Een individuele maandafsluiting kan onderlinge boekingen blokkeren. Rond deze controle daarom eerst af.

Open een boekingspaar vanuit de oorspronkelijke leverancier en geef een reden en boekdatum op. Een tegenboeking legt twee nieuwe journaalposten vast met verwijzingen naar het origineel. Herstel eerst eventuele betalingen. Bij een bankkoppeling kan dat alleen op de oorspronkelijke open bankdatum. Voor een prestatie kan een latere open periode worden gekozen. Een eerder afgesloten tijdvak blijft dan ongewijzigd.

## Proeven met fictieve BV’s

De [integratietests](../../tests/phase3.test.ts) gebruiken de [referentiemaand](../../tests/fixtures/fase-0.json). De bedragen zijn geen productieafspraken.

| Controle | Verwacht resultaat |
|---|---|
| H aan A, B en C voor € 5.000, € 4.000 en € 3.000 | Drie paren, zes sluitende journaalposten en € 12.000 vorderingen bij H |
| Betaling van A voor € 2.000 | € 3.000 open aan beide kanten van H en A |
| € 1,01 verdeeld over twee gelijke delen | € 0,51 en € 0,50 |
| Fout aan de tweede zijde | Geen journaalpost of boekingspaar |
| Dezelfde opdracht gelijktijdig verstuurd | Eén paar met hetzelfde resultaat |
| Losse creditpost van € 0,01 op 1610 | Vrijgave geblokkeerd |

Gebruik uitsluitend een lege tijdelijke testdatabase. Voer `npm test`, `npm run build` en `npm run phase1:http` uit. De laatste proef gebruikt de gebouwde applicatie, een persoonlijke login en gescheiden databaseverbindingen. Vergelijk voor ingebruikname de groepsrekeningen en de onderliggende bankmutaties per BV met het werkelijke dossier.
