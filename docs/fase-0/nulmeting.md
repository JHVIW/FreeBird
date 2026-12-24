# FB-02 – nulmeting van FreeBird

Uitgevoerd op 24 december 2026 op Windows. Het vertrekpunt is [revisie f387b2e](https://github.com/AmsterTram/FreeBird/commit/f387b2eacf5d1c2401b588a1374113e0877bc5d7). De proef gebruikte Node.js 22.24.0, npm 10.9.9, PostgreSQL 16.16 en een nieuw lokaal testcluster. De tests werken met fictieve contacten, documenten en transacties.

## Technische resultaten

| Onderdeel | Vertrekpunt | Met fase 0 |
|---|---|---|
| Installatie | 193 pakketten uit het lockbestand geïnstalleerd | Geen nieuwe afhankelijkheden |
| Migratie en startgegevens | Geslaagd, zes bestaande migraties | Geslaagd, geen wijziging aan het databaseschema |
| TypeScript | Geslaagd | Geslaagd |
| Bestaande tests | 74 geslaagd en 13 mislukt in 9 bestanden | 87 van 87 geslaagd |
| Extra tests | Niet aanwezig | 8 voor deelnames, 4 voor referentiecijfers en 3 voor de dinerrit |
| Volledige testsuite | 87 tests | 102 van 102 geslaagd in 12 bestanden |
| Productiebuild | Geslaagd met waarschuwingen bij de eerste compilatie | Geslaagd |

Het vaste pad `/tmp/freebird-test-data` leidde op Windows tot een poging om `C:\tmp` te maken. Dit veroorzaakte fouten in de agent-API, factuurinbox en Moneybird-proeven, inclusief vervolgcontroles die van opgeslagen bestanden afhingen. Vitest gebruikt nu `os.tmpdir()`. De afzonderlijke overschrijving in de inboxproef is verwijderd. De productieopslag is ongewijzigd.

De eerste Next.js-build meldde waarschuwingen over CompressionStream en DecompressionStream via de bestaande afhankelijkheid `jose` in de Edge Runtime. Dit blijft een aandachtspunt bij de wijziging van de authenticatie. Geen van de proefstappen start de worker of activeert een echte mailbox, bankkoppeling of betaling.

## Nulmeting herhalen

Gebruik een schone ontwikkelkopie zonder productie-instellingen. Gebruik een eigen lokaal PostgreSQL 16-testcluster en een testgebruiker die databases mag aanmaken en de migraties kan uitvoeren. De voorbeeld-URL hieronder veronderstelt lokaal ingestelde authenticatie. Gebruik geen echte boekhouding als doel.

```powershell
npm ci
$env:TEST_DATABASE_URL = "postgres://freebird@127.0.0.1:5432/postgres"
npm run phase0:baseline
```

[Het script](../../scripts/phase0/baseline.ts) controleert dat een lokale verbinding is opgegeven, maakt een nieuwe willekeurig benoemde database en gebruikt die zowel voor `DATABASE_URL` als voor `TEST_DATABASE_URL`. Achtereenvolgens draaien `npm run db:migrate`, `npm run typecheck`, `npm test` en `npm run build`. Bij afronding of een mislukte stap verwijdert het script uitsluitend zijn eigen aangemaakte database. De bestaande migratie voor de leesrol kan in het testcluster een rol aanmaken die na het verwijderen van de database blijft bestaan.

**Let op bij los testen.** In de bestaande testcode wist `resetDb()` de schema’s `public` en `drizzle`. Het losse commando `npm test` biedt geen aparte tijdelijke database. Gebruik voor de nulmeting het bovenstaande script.

## Financiële referenties

De [referentiebestanden](../../tests/fixtures/fase-0.json) bevatten drie gescheiden fictieve datasets in gehele centen. Per BV is er één externe kwartaalregel en één jaarregel. De holding heeft in de maandproef drie verkoopboekingen tegenover één kostenboeking per werkmaatschappij. Voor de kwartaalproef speelt de test de vier BV’s **achtereenvolgens** af via het bestaande grootboek en de rapportage, steeds met een geresette testdatabase.

| BV | Managementfee maart | Btw-saldo Q1 vóór afronding | Jaarresultaat vóór belasting |
|---|---:|---:|---:|
| Holding | € 12.000 | − € 42,00 | € 44.000 |
| A | − € 5.000 | € 210,63 | € 90.000 |
| B | − € 4.000 | € 105,63 | € 52.000 |
| C | − € 3.000 | − € 21,00 | − € 16.000 |
| Totaal | € 0 | € 253,26 | € 170.000 |

- Voor de proef met één btw-aangifte is rubriek 1a € 1.506 omzet en € 316,26 btw. Rubriek 5b bedraagt € 63. Na [afronding op hele euro’s](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/facturen_maken/btw-bedrag_afronden) in het voordeel van de groep is € 253 verschuldigd. De som van vier afzonderlijk afgeronde aangiften is € 252.
- De jaarproef bevat € 600.000 externe omzet, € 430.000 externe kosten en € 144.000 interne fees aan beide zijden. Bij één fictieve bijtelling van € 2.000 is de fiscale winst vóór verliesverrekening € 172.000.
- De groepsuitkomsten zijn controletotalen voor latere fasen. De proeven leveren nog geen geconsolideerde aangifte of automatische onderlinge journaalposten op.
- De [dinerrit](dinerrit.md) heeft eigen fictieve betaalregels. De aparte factuurproef controleert twee verkooptarieven via de bestaande facturatie en aangifte.

## Vergelijking met echte bronnen

Kopieer [broncontrole.csv](broncontrole.csv) naar het privédossier. Vul per BV en per periode de werkelijke bron, peildatum, importwijze, aantallen en controletotalen in. Een leeg bedrag betekent onbekend. Een nul is een gecontroleerde nul. Bewaar onderliggende saldi per rekening, btw per rubriek en afwijkingen bij de dossierverwijzing. Zet geen productie-export of persoonsnamen in Git.

| Nog te controleren | Gevolg voor de raming |
|---|---|
| Bank en importmethode per BV | Bestaande bunq-koppeling of handmatige proef past in de basis. Begroot een andere bank of bestandsimport afzonderlijk na beoordeling van een voorbeeldbestand. |
| Beschikbaarheid en kwaliteit van de vier exports | Zonder saldi, open posten en vergelijkbare perioden kan de daadwerkelijke aansluiting niet worden geaccepteerd. Begroot conversie van historie pas na de proefimport. |
| ICP, OSS en beperkt aftrekbare voorbelasting | Leg per BV vast of deze situaties voorkomen. Voeg bij toepasselijkheid referenties en extra controlewerk toe vóór fase 4. |
| Dinerrit | De kwartaalsplitsing van betaalde btw is als analyse opgenomen. Automatische toepassing op verkochte arrangementen, correcties en de behandeling van de rit zijn aanvullende keuzes voor fase 2 en 4. |

De eerdere bandbreedte van 360–560 ontwikkeluren blijft een planningsraming voor de beschreven basis. Het ontbreken van brongegevens laat nog geen betrouwbare herbegroting van de uitbreidingen toe. De technische nulmeting vervangt de inhoudelijke vergelijking per BV niet.
