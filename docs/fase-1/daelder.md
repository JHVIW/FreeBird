# Wat Daelder aan FreeBird kan toevoegen

De uitgangssituatie is een holding H met A, B en C, met een fiscale eenheid voor de btw en een voor de VPB. Elke BV houdt haar eigen boeken. De twee deelnemerslijsten en de eigendomsverhoudingen kunnen op verschillende datums wijzigen.

Ik heb de [broncode van Daelder](https://github.com/JelmerIJff/daelder/tree/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70) bekeken. De [README](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/README.md) beschrijft ondersteuning voor de eenmanszaak. Vooral de controles rond de boekingen zijn bruikbaar. De inrichting van de BV’s, de twee fiscale eenheden en de groepsaangifte blijven eigen werk in FreeBird. Er is geen broncode overgenomen.

## Nu toegepast in fase 1

De [rechten per tabel](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/db/app-privileges.ts) van Daelder zijn een bruikbaar controlemodel. FreeBird heeft een eigen rechtenlijst en vergelijkt die in de tests met de werkelijke PostgreSQL-rechten op alle 38 tabellen. Een nieuwe tabel zonder expliciete keuze laat de test falen. Gebruikers mogen geen journaalregels, btw-regels of logregels overschrijven. Een correctie krijgt een eigen boeking, met de oorspronkelijke post en reden in het log.

Een uitzondering blijft nodig voor de bestaande functie om een Moneybird-overname ongedaan te maken. Alleen de beheercontext mag geïmporteerde posten en bijbehorende Moneybird-perioden verwijderen. De database begrenst deze uitzondering per BV. Bij het verwijderen van een import kunnen gekoppelde regels via de bestaande databaseverwijzingen mee verdwijnen.

## Uitwerking per fase

De [jaarafsluiting uit fase 5](../fase-5/README.md) past het afsluitprincipe uit Daelder toe op de gehele groep. De database bewaart een versie per besluit en beschermt alle deelnemende boeken. Bij heropening legt FreeBird de reden en de tegenboekingen vast. De controle op het oorspronkelijke versienummer voorkomt een dubbele VPB-last bij gelijktijdige verzoeken.

De [gezamenlijke btw-aangifte uit fase 4](../fase-4/README.md) bewaart de bronregels en bedragen per BV. Bij opnieuw indienen met dezelfde invoer blijft de eerdere registratie staan. De databasetest controleert dat een fout in de laatste BV alle boekingen van die stap terugdraait. De VPB en de volledige jaarafsluiting volgen afzonderlijk.

De [bankimport en maandafsluiting uit fase 2](../fase-2/README.md) en de [gekoppelde journaalposten uit fase 3](../fase-3/README.md) passen deze controles toe. De rechtenproef omvat ook de nieuwe tabellen. De onderlinge route bewaart een verzoek per BV-paar en de twee journaalverwijzingen samen met het resultaat. De volledige groepsafsluiting volgt in een latere fase.

| Moment | Ontwerp voor deze groep | Acceptatieproef |
|---|---|---|
| Uitgevoerd in fase 1, FB-06 | Splits de [databaseverbindingen](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/db/migrations/0001_security.sql) voor migraties, aanmelding en gewone boekingen. Controleer bij de start of de webrol eigenaar is of de rijbeveiliging kan omzeilen. De nieuwe [database-inrichting](database.md) bevat ook aparte rollen voor de worker en back-ups. | De webapp start niet met beheerrechten. De boekhoudverbinding kan zonder BV-context geen gegevens lezen of wijzigen, ook buiten de normale helper. |
| Fase 2 en 3, FB-08 en FB-11 | Geef elke definitieve handeling een [unieke aanvraagsleutel](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/services/run.ts). Bewaar invoercontrole, resultaat en auditregel in dezelfde transactie. Gebruik voor managementfees één sleutel per contract, BV-paar en periode. | Twee gelijktijdige verzoeken leveren één factuur of één intern paar op. Dezelfde sleutel met een ander bedrag wordt geweigerd. Een fout bij B laat ook bij H geen boeking achter. |
| Fase 2, FB-09 | Voeg [CAMT.053 en dubbele-importcontrole](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/db/migrations/0004_bank.sql) toe als tweede route naast bunq. Controleer BV, rekening, begin- en eindsaldo, bankreferenties en overlap met de API. | Twee gelijke betalingen met verschillende bankreferenties blijven bestaan. Hetzelfde afschrift via twee routes levert geen dubbele posten op. Een rekening van B mag niet in A geïmporteerd worden. |
| Fase 4, FB-15 | Maak elke bijdrage in de [btw-rubrieken](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/docs/beslissingen.md) herleidbaar. Ga van groep naar BV, boeking, factuurregel en bewijsstuk. Tel de bedragen in centen op vóór de afronding van de aangifte. | Vier bijdragen sluiten exact aan op het groepsbedrag. Een gebruiker met alleen groepsrechten kan geen factuur of bijlage van een BV openen. |
| Fase 4 en 5, FB-16 en FB-19 | Maak een [btw-slot en een volledig boekjaarsslot](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/db/migrations/0006_closing.sql) in PostgreSQL. Leg deelnemers, bedragen en akkoord vast. Laat alle deelnemende administraties in één transactie sluiten. Leg [heropening](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/src/db/migrations/0012_reopen_periods.sql) apart vast met reden, verantwoordelijke en nieuwe versie. | Een nagekomen boeking via de worker kan een afgesloten aangifte niet wijzigen. Bij een fout bij C blijven alle vier de BV’s open. Een latere wijziging van VPB-deelname verandert de btw-historie niet. |
| Fase 6, FB-21 | Gebruik [XAF 3.2 en 4.0](https://github.com/JelmerIJff/daelder/blob/1b7a93dc63976e0b8ed8955a727c5455e9d3ce70/PLAN.md) eerst als onafhankelijke broncontrole wanneer het oude pakket deze export biedt. Bewaar per BV het importverslag, de proefbalans, open posten en verwijzingen naar bijlagen. | Een proefimport vergelijkt de oude en nieuwe saldi per BV. Een ontbrekende bon of onverklaard verschil staat in het verslag en blokkeert definitieve overname. |

## Toepassing op de dinerrit

De nuttigste uitbreiding voor de dinerrit is een controleerbaar kwartaaldossier. Een prijs voor de gast kan meerdere boekingsregels hebben. Bewaar per kwartaal afzonderlijk de relevante betaalde inkoop-btw voor eten en wijn, de onderliggende betalingen, eventuele creditnota’s en de keuze welke BV’s en kosten meetellen. Houd ook de verwerking van vervoer en andere onderdelen als aparte keuze bij.

Bij € 800 en € 200 aan betaalde inkoop-btw toont de analyse 80% en 20%. Dat is een waarneming. De software mag hieruit geen verkoopverdeling of gemiddeld tarief afleiden zonder een vastgelegde, gecontroleerde methode. Bewaar de gekozen grondslag, verdeelsleutel, afrondingsverschillen, geldigheidsduur en goedkeurder per versie. Laat een creditnota de verdeling van de oorspronkelijke verkoop volgen. Als de inkoopbasis ontbreekt of nul is, blijft het voorstel leeg.

**Beslispunt vóór automatisering** — De definitieve cijfers van een kwartaal zijn tijdens de verkoop nog onbekend. Leg vast hoe tussentijdse verkopen en eventuele correcties na afloop worden verwerkt. Laat de methode en de behandeling van het vervoer fiscaal beoordelen. Wijzig reeds uitgereikte facturen nooit stilzwijgend.

## Later

Stel MCP en AI uit. Als er later een koppeling komt, begin met alleen lezen per administratie, afzonderlijke rechten en logging. Houd vrije SQL, afsluiten, beheer en het definitief boeken van interne paren buiten die toegang. Houd voor de VPB berekenen, goedkeuren en definitief boeken gescheiden.
