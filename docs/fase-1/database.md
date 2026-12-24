# Afzonderlijke databasegebruikers

Gebruik een **eigen FreeBird-database op PostgreSQL 16**. De migratiebeheerder maakt rollen aan en beheert de rechten. De migratie trekt het algemene CONNECT-recht op deze database in en geeft de vier runtimegebruikers expliciet toegang. Controleer vooraf of andere toepassingen van deze database afhankelijk zijn.

| Proces | Verbinding | Rechten |
|---|---|---|
| Migratie en inrichting | MIGRATION_DATABASE_URL | Eigenaar en rolbeheer, uitsluitend voor beheercommando’s |
| Webapp | DATABASE_URL met freebird_web | Na rolwissel alleen de actieve administratie. Kan een bunq-rekening laten opzoeken |
| Aanmelding | AUTH_DATABASE_URL met freebird_auth | Gebruikers, rechten en groepsstructuur lezen. De hash van één actieve login opvragen via een afgeschermde functie |
| Achtergrondtaken | DATABASE_URL met freebird_worker | Actieve administraties opzoeken en per administratie boeken. Geen aanmeldgegevens |
| Back-up | freebird_backup | Alle rijen lezen, ook voor een volledige dump. Geen schrijfrecht. Behandel back-ups als vertrouwelijk |

De boekhoudrollen erven geen rechten. Per transactie kiest de server de beperkte groepsrol `freebird_company` en stelt hij de gecontroleerde administratie lokaal in. Zonder die context zijn er geen boekhoudregels zichtbaar. De server blijft verantwoordelijk voor het controleren van de gebruiker en de gekozen administratie. Geef eindgebruikers geen directe databaseverbinding. De webapp heeft twee afzonderlijke pools voor aanmelding en boekhouding. De worker krijgt alleen zijn eigen verbinding.

De startcontrole vergelijkt de werkelijke gebruiker en rechten met de bedoelde rol en weigert een eigenaar, een superuser of een rol die de rijbeveiliging omzeilt. Bij een eigen procesmanager is de controle ook uitvoerbaar met `npm run prestart`. Zie de documentatie over [roltoekenning](https://www.postgresql.org/docs/16/role-membership.html) en [rijbeveiliging](https://www.postgresql.org/docs/16/ddl-rowsecurity.html).

## Docker Compose

1. Bewaar vóór de overstap een herstelbare kopie van database, bijlagen en applicatiesleutel. Leg de bestaande bronadministratie vast.
2. Gebruik de velden uit `.env.example`. De vier nieuwe wachtwoorden zijn elk 20–128 tekens, met letters, cijfers, liggende streepjes of underscores. Genereer ze afzonderlijk, bijvoorbeeld met `openssl rand -hex 32`. Gebruik voor een bestaand volume het actuele beheerderswachtwoord. Wijzig dit zo nodig vooraf in PostgreSQL. Het wijzigen van een Compose-variabele wijzigt het wachtwoord van een bestaand volume niet.
3. De taak `migrate` voert de migraties en het aanmaken van gebruikers uit. De overige diensten starten pas na een geslaagde migratie. De beheerverbinding gaat uitsluitend naar de migratietaak. Gebruik geen algemene env_file voor de web- of workercontainer.
4. Gebruik bij Coolify de afzonderlijke SERVICE_PASSWORD-variabelen uit het Compose-bestand en controleer de gegenereerde waarden op de bovengenoemde eisen. Gebruik per instantie een eigen PostgreSQL-cluster of unieke rolnamen. Bij gedeelde clusters is aanvullend beheer van verbindingsrechten voor alle databases nodig.
5. Bij rotatie van een rolwachtwoord voer je de migratietaak opnieuw uit en herstart je alle betrokken diensten. Een bestaande rol zonder passende installatiemarkering wordt geweigerd.

## Zonder Docker

Houd de beheerbestanden buiten de webomgeving. De bestandsnamen hieronder zijn bedoeld voor lokaal ontwikkelen. Zet geen gedeelde `.env` met beheerwachtwoorden in de Next-werkmap.

* `.env.migrate` bevat MIGRATION_DATABASE_URL, de vier FREEBIRD_…_PASSWORD-waarden, FREEBIRD_LEGACY_CODE, FREEBIRD_ADMIN_LOGIN en ADMIN_PASSWORD_HASH_B64. De beheerder moet schema’s, beveiligingsregels en rollen kunnen beheren, inclusief de back-uprol met BYPASSRLS. Draai `npm run db:migrate` en daarna zo nodig `npm run db:setup` met de twee invoerbestanden.
* `.env.local` bevat DATABASE_URL voor freebird_web, AUTH_DATABASE_URL voor freebird_auth, SESSION_SECRET, APP_ENCRYPTION_KEY, APP_URL en DATA_DIR. Beide URL’s wijzen naar dezelfde database. Gebruik `npm run build` en `npm start`.
* `.env.worker` bevat FREEBIRD_PROCESS=worker, DATABASE_URL voor freebird_worker, APP_ENCRYPTION_KEY, APP_URL en DATA_DIR. Draai `npm run worker`.
* Voorbeeld van een verbindingsstring met plaatsaanduidingen is `postgres://freebird_web:<wachtwoord>@<host>:5432/freebird`. Bewaar echte waarden buiten Git.

## Testen

Gebruik alleen een geïsoleerde lokale TEST_DATABASE_URL met beheerrechten. `npm run phase1:http -- --roles-only` maakt een unieke tijdelijke database en vier eigen logins. De proef controleert aan- en afwezigheid van rechten op een echte PostgreSQL-server. Na een build test `npm run phase1:http` ook de webapp. Beide ruimen hun eigen database en logins op. De gewone Vitest-fixtures gebruiken een aparte wegwerpdatabase en beheertoegang voor het herstellen van het schema.
