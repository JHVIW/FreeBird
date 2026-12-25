# Fase 6 · Proefmigratie, vergelijking en overstap

Dit is een oefenomgeving. Vrijgave voor H, A, B en C blijft geblokkeerd totdat de echte bronnen, fiscale besluiten, herstelproef en ondertekende beoordelingen beschikbaar zijn. De commando’s zetten geen koppelingen aan en doen geen aangifte. Er gaan geen bestanden naar AI-diensten.

## FB-21 · Beginstanden per administratie

1. Maak voor iedere BV een definitieve, alleen-lezen export met bronmoment, systeem, administratie-ID en een unieke exportreferentie. Bewaar origineel, controletotalen, documentlijst en bestandscontroles afzonderlijk. Neem de goedgekeurde [aansluitstaat](../fase-0/aansluitstaat.json) als basis voor de [koppeltabel](koppeltabel.voorbeeld.json). Laat een tweede persoon de koppeling met iedere BV controleren.
2. Zet de exports om naar [het bronformaat](bron.voorbeeld.json). Eén bestand bevat alle actieve BV’s van één organisatie. Gebruik stabiele externe sleutels. Dezelfde administratiesleutel mag slechts eenmaal per bronsysteem voorkomen. Geef ook de administratie van de bronleverancier een eigen systeemcode als een nummer daar meermaals kan voorkomen.
3. Controleer het bestand zonder database. De controle gebruikt [dezelfde regels](../../scripts/phase6/source.ts) als de import. Deze stap toetst de bedragen, sleutels en koppeltabel. Bestanden en de werkelijke doeladministraties worden bij de import getoetst.
4. Maak met de [inrichting uit fase 1](../fase-1/README.md) een afzonderlijke, lege proefdatabase met naam eindigend op `_proef` of `_test`. Gebruik de migratierol in `.env.migrate`, met alleen de proefverbinding en een eigen `DATA_DIR`. Voer migratie 0011 en de inrichting van de BV’s uit. Controleer de actieve BV-codes en interne nummers. Houd webapp, worker, bank, mail, incasso en uitgaande taken uit tijdens de import.
5. Zet iedere PDF vooraf in `DATA_DIR/companies/<intern BV-nummer>/files/opening/<sha256>.pdf`. Gebruik de SHA-256 van het originele document, in kleine letters. Controleer de herkomst en inhoud apart. Het programma controleert pad, PDF-kop en hash. Een andere bestandsnaam of een verwijzing buiten de map wordt geweigerd. De fictieve documenten worden in de zelfstandige herstelproef gemaakt.
6. Importeer, bewaar het rapport afgeschermd en herhaal met exact dezelfde bron. De tweede uitvoering moet `skipped` geven. Controleer daarnaast de stand in de applicatie. Het herhalingsrapport toont de oorspronkelijke beginstanden, ook na latere betalingen. Bij afwijkende inhoud, een deelfout of een verkeerde bron een nieuwe proefomgeving maken. Corrigeer de bron en herhaal de controles.

```sh
npm run phase6:opening -- check docs/fase-6/koppeltabel.voorbeeld.json docs/fase-6/bron.voorbeeld.json
npm run --silent phase6:opening -- import .local/koppeltabel.json .local/bron.json > .local/import-01.json
npm run --silent phase6:opening -- import .local/koppeltabel.json .local/bron.json > .local/import-02.json
```

Houd bronbestanden en bewijs buiten Git. Schrijf steeds naar een nieuwe rapportnaam. De database bewaart een uniek migratieregister per BV en een logregel met de vingerafdruk van de hele groep. Webgebruikers hebben geen toegang tot het migratieregister. De bestaande BV-rechten blijven gelden op boekingen, bestanden en open posten.

### Wat de import boekt

| Bron | Controle en verwerking |
| --- | --- |
| `balances` | Beginbalans op 1 januari in eurocenten. Debet positief, credit negatief. Beide totalen moeten afzonderlijk overeenkomen met de bron. Gebruik actieve balansrekeningen met dezelfde groepscode. |
| `banks` | De som van de aangeleverde banksaldi moet op 1000 staan. Een IBAN mag maar één keer voorkomen. Controleer rekeninghouders met originele afschriften. |
| `items` | Verkoop en inkoop van vóór de openingsdatum, inclusief factuurdatum, vervaldatum, relatie, document, btw, positief totaal en eerder betaald bedrag. Controle op aantallen en open bedragen tegen 1100 en 1600. Geen nieuwe omzet, kosten of btw. |
| `assets` | Aanschaf, restwaarde, looptijd in maanden en een bedrag per historische maand vanaf de aankoop. Aansluiting op 0200 en 0210. Alleen nieuwe maanden leveren afschrijvingsboekingen op. |
| `current` | Voor elk positief bedrag op 1200 staat bij de andere BV hetzelfde kenmerk met tegengesteld bedrag op 1610. Elke positie krijgt twee gekoppelde boekingen. 1998 moet per BV op nul eindigen. De normale groepscontrole en eliminatie nemen de paren mee. |
| `controls.vat` | Getekende som van de 15xx-rekeningen. Neem afgewikkelde kwartalen mee via het open aangiftesaldo op 1550. Sluit oude btw-rekeningen vóór de overgang aan op de ingediende aangiften. |
| `series`, `next` | Nieuwe serie en eerstvolgende volgnummer per BV. Vergelijk met het onafhankelijk vastgestelde `controls.nextInvoice`. Controleer ook de laatst uitgegeven factuur. |

De importer ondersteunt BV’s met een kalenderjaar, één actieve verkoopserie per BV en één bankgrootboekrekening. Onderlinge leningen op 0350 en 0950, open creditnota’s, vreemde valuta, andere boekjaren en afwijkende activaschema’s vragen een afzonderlijke uitwerking. Laat dergelijke gegevens in de bron staan en blokkeer de overstap. De import is onafhankelijk van de deelname aan btw of VPB. De vergelijkingsproef hieronder gaat uit van de huidige gezamenlijke deelname van alle vier BV’s.

### Zelfstandige herstelproef

Gebruik Node 22, de projectafhankelijkheden en PostgreSQL 16 met `initdb`, `postgres` en `pg_ctl` op het zoekpad. Gebruik een bestaand afgeschermd uitvoermapje en een nieuwe rapportnaam.

```sh
npm run phase6:restore -- .local/herstelproef.json
```

Het commando maakt een tijdelijke lokale cluster met een willekeurig wachtwoord en uitsluitend proefgegevens. Het stopt de eigen server, kopieert de gesloten database, bestanden en proefconfiguratie en vergelijkt alle bestandscontroles. De oorspronkelijke omgeving krijgt vervolgens een extra betaling. De teruggezette database start afzonderlijk. De proef ontsleutelt een testinstelling, opent acht PDF’s, controleert de inhoud en de afscherming tussen BV’s, vergelijkt de beginstanden en rapporten, en speelt de betaling tweemaal af. Alleen de eerste keer verandert het saldo. De eindstand moet exact gelijk zijn aan die in de oorspronkelijke omgeving.

Het JSON-rapport bevat afzonderlijke tijden voor kopiëren en controleren, starten en de totale herstelproef inclusief nacontrole en terugvaltest. Een fout geeft geen geslaagd rapport. De tijdelijke omgeving wordt opgeruimd. Bewaar voor echte gegevens de back-up, sleutel en noodzakelijke configuratie afzonderlijk en afgeschermd. Oefen ook herstel van de echte back-up met eigen rollen, sleutelbeheer, bestanden, versies en afgesproken hersteltijd. De proef meet uitsluitend de kleine fictieve dataset.

## FB-22 · Afgesloten kwartaal en boekjaar

Gebruik in de proefadministratie een door boekhouder en accountant gekozen afgesloten kwartaal binnen een afgesloten boekjaar. Leg onderliggende boekingen, paren en afschrijvingen vast en volg [fase 4](../fase-4/README.md) en [fase 5](../fase-5/README.md). Neem geen nieuwe externe aangifte of betaling in behandeling. Vergelijk de vier BV’s en de groep met onafhankelijke broncijfers. [Het voorbeeld](controle.voorbeeld.json) toont per btw-rubriek de grondslag en btw in centen, het afgeronde saldo in centen, het jaarresultaat en de groepscijfers. `pairs` is een aantal. Een ontbrekend veld verschilt van een expliciete nul.

```sh
npm run phase6:compare -- .local/controle.json .local/besluit.json .local/verschillen-01.json
```

Dit leest de nieuwste opgeslagen btw- en jaarversie voor de opgegeven organisatie, btw-eenheid en periode in een proefdatabase. Een open, heropend of gecorrigeerd dossier, een afwijkend bedrag of ontbrekende deelnemer blokkeert de beoordeling. Exitcode 2 betekent dat het rapport blokkades bevat. De zelfstandige herstelproef vergelijkt de berekende proefcijfers en houdt de dossiers open.

Gebruik het [besluitformulier](besluit.voorbeeld.json). Vul per controle onder `checks` een resultaat met `passed` en een verwijzing naar het bewijs in `reference` in.

| Sleutel | Bewijs |
| --- | --- |
| source, replay | Bronmoment en aansluiting per BV, integrale herhaling zonder dubbeltellingen |
| restore, documents, fallback | Geslaagde herstelproef, controle van documenten en terugval inclusief alle nagekomen posten |
| rights, pairs | Positieve en negatieve rechtenproeven, elke onderlinge tegenpartij en eliminatie |
| taxReview | Aansluiting btw en VPB, onderbouwing van eten, wijn en vervoer bij de dinerrit, verdeling en eventuele correcties |
| suite, build | Testverslag en productiebuild van dezelfde softwareversie |
| training | Boekhouder heeft de werkwijze en terugval geoefend |

Registreer elke afwijking onder `issues` met oorzaak, eigenaar, oplossing en verwijzing naar de hertest. Los verschillen in de bron of verwerking op en maak een nieuw rapport. Gezamenlijke btw- en VPB-deelname, datumgrenzen en fiscale standpunten vereisen eigen bewijs. De kwartaalanalyse van betaalde inkoop-btw blijft apart van de verkoopverdeling.

Zet `synthetic` uitsluitend bij echte bronnen op `false`. Gebruik voor boekhouder, accountant en directie de velden `name`, `at` (ISO-datum met tijdzone) en `reference` naar het ondertekende akkoord. Het rapport controleert de aanwezigheid en volgorde. Beoordeel de bewijsstukken en handtekeningen zelf. Geen enkele uitkomst zet de productieomgeving aan.

## FB-23 · Overstap en terugval

- **Vooraf** — wijs per BV een verantwoordelijke aan. Oefen met de boekhouder de BV-keuze, een betaling, correctie, onderlinge afstemming en afsluiting. Noteer de versies, het laatste bronmoment en de uiterste beslissingstijd voor terugval.
- **Na akkoord** — pauzeer oude taken en invoer. Archiveer de eindexport en alle wijzigingen sinds de laatste proef. Vergelijk aantallen, saldi en factuurreeksen opnieuw. Houd de oude administratie alleen-lezen. Gebruik een afzonderlijk beoordeelde productieprocedure. De proefimport heeft geen productieoptie.
- **Koppelingen** — activeer per BV één koppeling tegelijk. Registreer starttijd, eerste extern kenmerk, eigenaar en resultaat. Controleer dat de oude omgeving geen betalingen, facturen of mail meer verstuurt.
- **Eerste zeven dagen** — vul het [controlelog](eerste-week.csv) per BV en voor de groep in. Vergelijk bank, open posten, eerste en laatste nummer, ontbrekende documenten, rekening-courant en dubbele mutaties. Laat boekhouder en accountant de eerste btw-aangifte vóór indiening beoordelen.
- **Bij terugval** — stop alle nieuwe invoer en taken. Bewaar een kopie en exporteer alle wijzigingen sinds de overstap inclusief documenten en externe sleutels. Herstel de oude omgeving apart. Verwerk alleen ontbrekende posten en markeer reeds verzonden facturen, betalingen en mail. Controleer per BV en voor de groep opnieuw bank, nummers, open posten, documenten en onderlinge saldi. Hervat pas na een nieuw vastgelegd akkoord. Bewaar beide versies en het verschiloverzicht.
