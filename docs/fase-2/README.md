# Fase 2 – vier zelfstandig werkende administraties

Werk vanuit [fase 1](../fase-1/README.md) met de [gescheiden PostgreSQL-rollen](../fase-1/database.md). De lokale tak is `fase-2/zelfstandige-administraties`. Migreer eerst een proefkopie. Migratie 0007 voegt de maandafsluitingen en de koppeling van grootboekrekeningen toe. De bestaande BV, de drie andere leden en de twee fiscale eenheden behouden ieder hun eigen identiteit.

## FB-07. Rekeningen en rechtsvorm

De rechtsvorm in de aansluitstaat bepaalt het profiel. Gebruik `BV` voor de holding en voor elk van de drie werkmaatschappijen. Andere rechtsvormen behouden de oorspronkelijke inrichting. De BV-pagina voor het jaar toont het resultaat, de activa en de balans. De invulhulp voor inkomstenbelasting blijft bij de oorspronkelijke inrichting.

Controleer de volgende voorgestelde rekeningen vóór de ingebruikname. De lijst staat in `src/lib/chart.ts`. Bestaande rekeningen worden tijdens de inrichting niet overschreven.

| Groep | Rekeningen |
|---|---|
| Deelnemingen en leningen | 0300, 0350, 0950 |
| Kapitaal, agio, reserves en dividend | 0800, 0810, 0820, 0850, 1760, 1770 |
| Onderlinge vorderingen en schulden | 1200, 1610 |
| Rekening-courant DGA | 1210 te ontvangen, 1620 te betalen |
| Lonen, premies en heffingen | 1700–1720, 4000–4020 |
| Managementkosten en -opbrengsten | 4400, 8500 |
| VPB en resultaat deelnemingen | 1220, 1750, 9100, 9900 |

Een voorgeschoten, al geboekte bon verlaagt de openstaande crediteuren en verhoogt 1620. De knop gaat uit van één DGA-rekening per BV. De boeking vereist een actieve schuldrekening 1620 met expliciete groepscode 1620. Bestond deze rekening al bij de migratie, controleer dan eerst de bestemming en bevestig de koppeling via Instellingen. Bij meerdere voorschieters is verdere uitsplitsing nodig. De oude codes 0910 en 0920 blijven voor historische inzage bestaan in een omgezette administratie.

Via **Instellingen → Grootboekrekeningen** kan de beheerder een groepscode wijzigen. De standaard is dezelfde code als lokaal. De proefbalans toont beide. Het overzicht signaleert conflicterende rekeningsoorten binnen een groepscode. De consolidatie en onderlinge eliminaties volgen later.

## FB-08. Facturen en correspondentie

Een lege serie behoudt de bestaande jaarreeks. Met bijvoorbeeld `TRAM` wordt het eerste nummer `TRAM-2026-0001`. Administratie, jaar en serie bepalen de teller. Terugschakelen naar een bestaande serie zet de teller voort. Een creditnota krijgt een eigen nummer. Een nieuwe serie is geen middel om een bestaand document te wijzigen.

Bij het definitief maken worden bedrijfs- en klantgegevens, afzender, serie en voettekst vastgelegd. De factuur, UBL en standaardmail gebruiken deze gegevens. De daadwerkelijke SMTP-verbinding en aanmeldgegevens blijven bij de actuele administratie. De opmaak kan bij handmatig opnieuw genereren van een PDF veranderen. Controleer daarom de originele bijlagen en de bevoegdheid van de mailserver voor historische afzenders.

## FB-09. Bank en terugkerende taken

Gebruik voor iedere BV een eigen bonnenmap of mailbox. Dezelfde bronverwijzing kan in twee BV’s voorkomen. Binnen één BV levert het opnieuw ophalen van dezelfde bijlage één bon op. Als herkenning uitstaat, blijven nieuwe bonnen klaarstaan voor handmatige verwerking. Bij het afletteren van betalingen en het herkennen van retourmeldingen blijft de factuurserie onderdeel van het nummer.

Voor bunq wordt een betaling opnieuw opgehaald. Nummer en actieve rekening moeten kloppen. De bestaande unieke sleutel per BV voorkomt dubbele mutaties bij herhaling. Een melding met meer dan één mogelijke administratie wordt overgeslagen. Instellingen, voortgang en taken blijven per BV gescheiden. Het transactieslot per BV voorkomt dat twee workers dezelfde ronde tegelijk afhandelen. Het aanmaken van een terugkerend concept en het opschuiven van de datum gebeuren in één transactie.

Onder **Bank → Bankafschrift importeren** kan de boekhouder ook één CAMT.053-afschrift verwerken. De eerste versie ondersteunt het ingestelde bedrijfs-IBAN, euro’s, geboekte enkelvoudige mutaties, één OPBD en CLBD en een unieke bankreferentie per mutatie. Het maximum is 5 MB. Beginstand plus mutaties moet op de eindstand uitkomen. Een bekende referentie met andere gegevens blokkeert de import. Een gekoppelde bunq-rekening en verzamelboekingen worden geweigerd. Geïmporteerde mutaties staan eerst open voor controle en aflettering. Bewaar het bronbestand in het dossier.

## FB-10. Maandafsluiting

Open **Maandafsluiting** en kies een afgelopen maand. Controleer de saldi, open bankmutaties, gedateerde bonnen, afschrijvingen en de aansluiting met de bank. De proefbalans gebruikt bedragen in centen. Het banksaldo is het geboekte grootboeksaldo. Debiteuren en crediteuren tonen de saldi van 1100 en 1600. Controleer ook ongedateerde bonnen afzonderlijk.

De afsluitbevoegde legt het overzicht één keer vast. Twee identieke verzoeken geven dezelfde vastlegging terug. De boekingsstop geldt tot en met de maand en uitsluitend voor die administratie. PostgreSQL bewaakt ook rechtstreekse journaalregels, btw-regels en het verwijderen van een oude Moneybird-boeking. Nieuwe import kan nog openstaande bankmutaties laten zien. De historische proefbalans blijft ongewijzigd.

**Belangrijk voor de kwartaalgrens.** Het interne slot maakt geen btw-aangifte. Ook een boeking voor een btw-afsluiting op een reeds gesloten datum wordt geweigerd. Rond dus de vereiste kwartaalposten af vóór de interne sluiting. Gecontroleerd heropenen, een groepsslot en de gezamenlijke aangifte volgen in een latere fase. Gebruik dit in de proefomgeving tot de groepsprocedure is vastgesteld.

## Voorbereiding op lokale modellen

Onder **Instellingen** kunnen de modelnaam en ondersteuning voor afbeeldingen per administratie worden bewaard. De adapter in `src/lib/model-provider.ts` beschrijft een OpenAI-compatibel JSON-verzoek aan een lokale server. Er is geen netwerktransport aangesloten. De tests gebruiken een gesimuleerd antwoord. Geen prompt, factuur of bon gaat naar een model. De agent-API en vrije SQL blijven geblokkeerd.

Voor activering zijn afzonderlijke autorisatie per taak en BV, een expliciet gekozen transport, gegevensminimalisatie en een controleerbare bevestiging van voorstellen nodig. Een lokale storing mag nooit leiden tot een extern verzoek. In een container verwijst localhost naar die container. Een apart modelproces buiten die container vraagt later een expliciete netwerkkeuze.

## Acceptatie

Gebruik de tijdelijke PostgreSQL-omgeving uit fase 1 en voer `npm test`, `npm run build` en `npm run phase1:http` uit. De proeven in `tests/phase2.test.ts` gebruiken vier fictieve administraties, een gesimuleerde mailserver en bunq-antwoorden. Voor de werkelijke vier BV’s is nog een vergelijking met een gecontroleerde referentiemaand nodig.

De proef voor maart 2026 uit de [nulmeting](../fase-0/nulmeting.md) gebruikt de drie managementfees uit het [referentiebestand](../../tests/fixtures/fase-0.json). De test boekt de twee kanten afzonderlijk en leest de vier maandrapporten uit dezelfde database. Het koppelen van de boekingen in één transactie volgt in fase 3.

| Administratie | Verandering resultaat door de proef | Eindsaldo onderlinge rekening |
|---|---:|---:|
| Holding H | € 12.000 | € 12.000 debet op 1200 |
| Werkmaatschappij A | −€ 5.000 | € 5.000 credit op 1610 |
| Werkmaatschappij B | −€ 4.000 | € 4.000 credit op 1610 |
| Werkmaatschappij C | −€ 3.000 | € 3.000 credit op 1610 |

Gebruik voor de eigen controle een afgeschermde kopie van [broncontrole.csv](../fase-0/broncontrole.csv). Kies in elke BV dezelfde afgesloten bronmaand en vergelijk per rekening de mutatie en de eindstand. Controleer ook bankafschriften, de specificaties van open posten, activa en het maandresultaat. Leg afwijkingen en een verwijzing naar het bewijs vast. Een sluitende proefbalans alleen bewijst nog geen volledige overname.

De [aanbevelingen uit Daelder](../fase-1/daelder.md) voor databasecontroles, herhaalde opdrachten en bankimport zijn hierbij toegepast. Een volledige XAF-proefimport, het groepsdossier per btw-rubriek en de versiegeschiedenis van heropeningen horen bij latere fasen. De kwartaalsleutel van de dinerrit blijft een analyse. Deze fase wijzigt de verkoop-btw niet.
