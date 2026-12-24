# Dinerrit met de tram – controle van de kwartaalverdeling

De onderneming verkoopt een dinerrit met eten en wijn. Zij vergelijkt **per kwartaal de betaalde inkoop-btw per tarief**. De huidige verhouding is volgens de opdrachtgever ongeveer 80% laag en 20% hoog. De analyse toont die verhouding. Zij schrijft geen verdeelsleutel naar de verkoopadministratie.

## Voer de proef uit

```powershell
npm run phase0:mix
npm run phase0:mix -- .local/dinerrit.json
```

Zonder argument gebruikt het script de [fictieve betaalregels](../../tests/fixtures/dinerrit.json). Gebruik voor eigen gegevens een privébestand met dezelfde opbouw. Bedragen staan in centen. Het bestand bevat geen leveranciersnamen of bankrekeningnummers.

| Kenmerk | Afspraak in de proef |
|---|---|
| `entity`, `product` | Selecteer één inkopende administratie en één product. A is een fictieve keuze. Andere BV’s en niet-toegerekende inkopen tellen niet mee. |
| `year`, `quarter` | Het kalenderkwartaal van `paidOn`. De eerste en laatste dag tellen mee. Deze datumkeuze geldt voor de analyse en bepaalt geen aangiftetijdstip. |
| `lineId` | Unieke identificatie van een betalingsdeel per tarief. Verdeel één betaling met beide tarieven over twee regels. Gebruik bij deelbetalingen afzonderlijke sleutels. |
| `rate`, `vatCents` | 9 of 21 en het werkelijk betaalde, aan dit product toegerekende btw-bedrag. Neem een terugbetaling één keer negatief op. Sluit bijvoorbeeld onderhoud van de tram uit de selectie voor eten en wijn. |

De invoer is een voorbereid overzicht. Een koppeling met betaalde inkoopregels uit FreeBird volgt pas na verduidelijking van de toerekening. De controle stopt bij dubbele regels in de selectie, een onbekend tarief, een negatief tariefsaldo of een totaal van nul. Een kwartaal zonder gegevens neemt geen percentage van een vorig kwartaal over.

## Cijfers waarmee de proef moet sluiten

| Proef | Betaalde btw laag | Betaalde btw hoog | Totaal | Aandeel laag | Aandeel hoog |
|---|---:|---:|---:|---:|---:|
| Q1, drie geselecteerde regels | € 756 | € 189 | € 945 | 80,00% | 20,00% |
| Q2, twee geselecteerde regels | € 189 | € 63 | € 252 | 75,00% | 25,00% |
| Q1 met € 21 terugbetaling hoog | € 756 | € 168 | € 924 | 81,82% | 18,18% |

De teller is het saldo aan betaalde btw per tarief. De noemer is het totaal van beide btw-saldi. Pas bij weergave wordt op 0,01 procentpunt afgerond. De [tests](../../tests/phase0-dinerrit.test.ts) bewaken de selectie, grensdatums, terugbetaling en foutgevallen.

## Waarom de verkoop apart wordt beoordeeld

In Q1 kan € 756 inkoop-btw bij 9% afkomstig zijn van € 8.400 netto inkoop. Bij 21% hoort bij € 189 inkoop-btw een netto inkoop van € 900. Dezelfde cijfers geven dan 80% en 20% van de **btw**, maar ongeveer 90,32% en 9,68% van de **netto inkoop**. Geen van beide uitkomsten bewijst vanzelf de verdeling van de verkoopprijs.

Voor [eten in de horeca](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/tarieven_en_vrijstellingen/goederen_9_btw/voedingsmiddelen/) geldt doorgaans 9%. Voor [alcoholhoudende wijn](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/tarieven_en_vrijstellingen/goederen_9_btw/voedingsmiddelen/dranken) geldt 21%, ook bij een all-inprijs voor eten en drinken. De Belastingdienst beschrijft voor [combinaties van goederen en diensten](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_berekenen_aan_uw_klanten/waarover_btw_berekenen/combinatie_goederen_en_diensten/) eerst de beoordeling van de prestaties. Bij splitsing vormen gangbare prijzen het uitgangspunt. Een verdeling op kosten kan als die aantoonbaar een beter beeld geeft.

Een aparte [factuurproef](../../tests/phase0-reference.test.ts) gebruikt fictieve, vooraf vastgestelde verkoopbedragen van € 70 voor eten en € 30 voor wijn, exclusief btw. De bestaande boekingskern verwerkt € 6,30 in rubriek 1b en € 6,30 in 1a. De test maakt geen gemiddeld btw-tarief aan en doet geen uitspraak over de prijs van een echte dinerrit.

### Besluiten vóór automatische verwerking

1. **Fiscalist.** Leg de kwalificatie van de rit zelf, de onderdelen van het arrangement en eventuele schriftelijke afspraken over de verdeelmethode vast. Beoordeel of de gebruikte btw-verhouding de verkoopsplitsing mag onderbouwen. De [regels voor personenvervoer](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/tarieven_en_vrijstellingen/diensten_9_btw/personenvervoer) geven op zichzelf geen definitieve kwalificatie van dit arrangement.
2. **Boekhouder.** Leg vast welke BV inkoopt en verkoopt, welke betalingen aan de rit zijn toe te rekenen, hoe gedeelde inkoop en retouren worden verdeeld en of voorraadverschuivingen een rol spelen.
3. **Directie en fiscalist.** Bepaal voor welk verkoopkwartaal een gemeten verdeling geldt, hoe vóór kwartaalafsluiting wordt gefactureerd en hoe een afwijking achteraf wordt gecorrigeerd. Bevestig of een goedgekeurde sleutel op een netto- of brutoprijs ziet.
4. **Ontwikkelaar.** Bewaar later per goedgekeurde versie de bronregels, periode, product, betrokken BV’s, methode, onderbouwing en beoordelaar. Houd reeds definitieve facturen intact en laat correcties naar de oorspronkelijke versie verwijzen. Een externe ritverkoop en een interne verrekening binnen de btw-eenheid volgen verschillende boekingsroutes.
