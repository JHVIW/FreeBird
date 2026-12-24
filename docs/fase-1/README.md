# Fase 1 – administraties, groepsstructuur en rechten

Dit is een ontwikkelversie. Beproef de overgang op een herstelde kopie in een afzonderlijke omgeving. De voorbeelden gebruiken H, A, B en C. H is alleen in het voorbeeld de bron. Stel eerst vast van welke BV de bestaande FreeBird-gegevens werkelijk zijn. Een vermengde database kan met deze migratie niet automatisch worden uitgesplitst.

## Inrichten

1. Stop voor een overgang de webapp en de worker. Bewaar database, bijlagen en de bijbehorende sleutel als één herstelset. Controleer of het herstel werkt. Bewaar de saldi en controletotalen uit [fase 0](../fase-0/README.md).
2. Gebruik Node 22, PostgreSQL 16 en de instellingen in `.env.example`. De migratieverbinding moet tabellen, rollen en beveiligingsregels kunnen aanmaken. Gebruik de [gescheiden databasegebruikers](database.md). De beheercommando’s lezen `.env.migrate`, de webapp `.env.local` en de worker `.env.worker`. Docker Compose verdeelt de waarden uit `.env` per dienst.
3. Stel vóór de eerste migratie `FREEBIRD_LEGACY_CODE` in op de aangewezen broncode, ook bij een nieuwe installatie die straks de voorbeeldgroep gebruikt. Een volledig lege installatie zonder keuze krijgt de code `START`. Een bestaande administratie zonder keuze breekt af. Wijzigingen achteraf aan de variabele herverdelen geen data.
4. Kies voor de eerste persoonlijke gebruiker `FREEBIRD_ADMIN_LOGIN` en een bcrypt-hash in `ADMIN_PASSWORD_HASH_B64`. Zonder gekozen login is de naam `beheerder`. De eerste gebruiker krijgt alle rechten op de enige bronadministratie. Groepsrechten worden afzonderlijk toegekend. Een latere migratie herstelt geen ingetrokken rechten.
5. Draai `npm ci` en `npm run db:migrate`. Controleer organisatie-id en broncode. Maak afgeschermde lokale kopieën van de [aansluitstaat](../fase-0/aansluitstaat.json) en het [rechtenvoorbeeld](rechten.voorbeeld.json). Overschrijf geen al ingevulde bestanden.

```powershell
New-Item -ItemType Directory -Force .local | Out-Null
if (-not (Test-Path .local/aansluitstaat.json)) {
  Copy-Item docs/fase-0/aansluitstaat.json .local/aansluitstaat.json
}
if (-not (Test-Path .local/rechten.json)) {
  Copy-Item docs/fase-1/rechten.voorbeeld.json .local/rechten.json
}
```

6. Pas `organizationId`, `sourceCode`, groepsnaam, gebruikers en rechten aan. Het voorbeeld kent de beheerder rechten op alle vier administraties toe. Voer de inrichting uitsluitend met de gecontroleerde bestanden uit.

```powershell
npm run db:setup -- .local/aansluitstaat.json .local/rechten.json
```

7. Vergelijk de oude en nieuwe journaalregels, bankstanden, facturen, bijlagen, nummerreeksen, aangifterubrieken en periodevergrendelingen. Test met een lezer en een boeker. Houd echte bank-, mail- en importkoppelingen in de proefomgeving uit. Bij een afwijking stop je de overgang en herstel je de hele herstelset.

## Rechten en historie

* Een vermelde administratie geeft leesrecht. `book`, `close`, `export` en `manage` gelden onafhankelijk per administratie. Een exportrecht dekt CSV, archief en expliciete downloads. Documenten kunnen met leesrecht in de browser bekeken worden.
* `group: null` geeft geen groepsinzage. Een groepsvermelding geeft recht op het alleen-lezenoverzicht van de fiscale deelnames op een peildatum. `pair` vereist ook boekrechten in beide administraties. Het feitelijk maken van interne boekingsparen volgt in fase 3. Groepsbeheer geeft geen automatische BV-rechten.
* De inrichting vervangt de rechten van **alleen de opgegeven gebruikers binnen de aangegeven organisatie**. Gebruik `companies: []` en `group: null` om alle rechten daar in te trekken. Weglaten van een gebruiker laat diens rechten ongemoeid. Vermelde gebruikers moeten na uitvoering opnieuw inloggen. Het beheer verloopt in deze fase via het lokale commando.
* Voor een nieuwe gebruiker verwijs je met bijvoorbeeld `"passwordEnv": "BOEKER_HASH_B64"` naar de omgevingsvariabele met diens persoonlijke hash. Bij een bestaande gebruiker vervangt dit het wachtwoord voor alle organisaties van dat account. Laat de sleutel weg om het wachtwoord te behouden. Bewaar hashes en echte bedrijfsgegevens buiten Git.
* De aansluitstaat kan ook één onderneming, andere rechtsvormen en nul, één of meerdere fiscale eenheden bevatten. Een deelname zonder begindatum of bewijs wordt gemeld en overgeslagen. Vul bij eigendom ook `from`, eventueel `until` en `shareBp` in. Een belang van 100% is 10000 basispunten. Een onbekend belang krijgt geen standaardwaarde.
* De ingangsdag telt mee, de einddag niet. De database voorkomt overlap per belasting en per eigendomsrelatie. De inrichting voegt bevestigde tijdvakken toe. Exact dezelfde tijdvakken worden herkend. Het weglaten van historie sluit een tijdvak niet. Het gecontroleerd beëindigen van bestaande intervallen vereist in deze fase een aparte databasewijziging.

## Technische grens

De 29 administratiegebonden tabellen hebben een verplichte BV-sleutel, toegang via PostgreSQL-rijbeveiliging en samengestelde relaties. Eén gedeelde tabel bevat de btw-codes. Acht tabellen beschrijven organisaties, gebruikers, eigendom en deelname. Het beheer van deze gegevens loopt via `src/db/control.ts`. Gebruik in boekhoudcode alleen `src/db/index.ts`. Elke boekhoudtransactie controleert de bevoegdheid opnieuw, schakelt naar `freebird_company` en zet BV, actor, herkomst en bevoegdheid lokaal voor die transactie. De webapp, identiteitscontrole, worker, beheerder en back-up gebruiken afzonderlijke databasegebruikers. De webapp weigert een beheerverbinding bij het opstarten.

De BV staat in het pad `/c/<id>`. Twee tabbladen delen de persoonlijke sessie en behouden hun eigen BV. De middleware vervangt de BV-header van de client. De worker behandelt actieve administraties afzonderlijk. Een bunq-melding zonder precies één passende actieve rekening wordt overgeslagen. Bestaande bijlagen behouden hun pad. Nieuwe bijlagen komen onder de eigen administratiemap.

## Controle en vervolg

`npm run phase0:baseline` gebruikt een tijdelijke database op een lokale PostgreSQL-server via `TEST_DATABASE_URL`. De gewone tests wissen de schema’s van hun testdatabase. Gebruik daarvoor uitsluitend een wegwerpdatabase met een naam die eindigt op `_test`. De migratieproef vergelijkt alle bestaande tabellen vóór en na twee migratieruns. De andere proeven staan in [phase1.test.ts](../../tests/phase1.test.ts).

Na een geslaagde build controleert `npm run phase1:http` de persoonlijke login, twee URL’s in dezelfde sessie, het klantformulier, de export en het intrekken van toegang tegen een lokale server. Deze proef maakt een eigen tijdelijke database en verwijdert die na afloop.

De bestaande btw- en jaarpagina’s zijn per administratie. Ze vormen nog geen gezamenlijke aangifte of VPB-dossier. De analyse van de dinerrit wijzigt geen facturen. Zie [verbeteringen op basis van Daelder](daelder.md) voor de prioriteiten en acceptatieproeven.

### Uitgevoerde proef op 24 december 2026

* Met Node 22.24.0 en PostgreSQL 16.16 slaagden de TypeScript-controle en alle 114 tests in 14 bestanden. De databaseproef gebruikt synthetische gegevens. Er is geen klantadministratie gemigreerd.
* De Next-build slaagde met gesimuleerde Google Fonts-antwoorden. De echte lettertypebestanden en de visuele weergave zijn bij deze proef niet beoordeeld.
* De HTTP-proef logde in, opende A en B tegelijk en verstuurde het klantformulier van A met een afwijkende BV-code. De klant bleef bij A. De export van A gaf eerst HTTP 200 en na intrekking HTTP 403. De klantpagina verwees daarna terug naar de administratiekeuze. De server logde daarbij ook de geweigerde leesquery van de parallel geladen pagina. De agent-API gaf HTTP 503.
* De eindcontrole met eigen administraties, bankafschriften, bijlagen en machtigingen moet nog plaatsvinden.
