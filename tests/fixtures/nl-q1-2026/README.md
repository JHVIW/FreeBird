# Nederlandse proefadministratie, eerste kwartaal 2026

Alle relaties zijn fictief. Gebruik uitsluitend een lege proefadministratie. De test simuleert een positieve VIES-controle. Gebruik geen van deze gegevens voor een echte betaling, opgaaf of aangifte.

## Bestanden

| Bestand | Gebruik |
|---|---|
| [relaties.csv](relaties.csv) | Drie klanten en drie leveranciers. De consument en de onderaannemer zijn beschikbaar voor aanvullende proeven. |
| [boekingen.csv](boekingen.csv) | Negen regels voor één beginbalans, drie verkoopdocumenten inclusief creditnota en vier inkoopbonnen. De test bewaart de bronreferentie bij de eigen factuurnummering. |
| [afschrift.xml](afschrift.xml) | CAMT.053.001.02 met drie mutaties. Een tweede import levert drie overgeslagen regels op. |
| [afschrift.mt940](afschrift.mt940) | Onafhankelijke vergelijking van rekening, saldi, bedragen en referenties van hetzelfde afschrift. FreeBird heeft hier geen algemene MT940-importfunctie. |
| [proefbalans.xaf](proefbalans.xaf) | XAF 3.2 met veertien rekeningen en 28 journaalregels. Dit is het resultaat na verwerking van het afschrift. Tel de andere bestanden er niet bij op. |

Beide CSV-bestanden gebruiken UTF-8, een puntkomma als scheidingsteken en een decimale komma. De eerste kolom met een rekeningnummer bewaart de broncode, de tweede bevat de FreeBird-code. Importeer rekeningnummers als tekst om voorloopnullen te behouden. Het testprogramma leest de CSV-bestanden en maakt boekingen via de bestaande applicatiefuncties.

| Betekenis | Aangeleverd | FreeBird |
|---|---|---|
| Bank | 1100 | 1000 |
| Ondernemingsvermogen in het zelfstandige profiel | 0500 | 0900 |
| Omzet goederen EU | 8010 | 8110 |
| Kantoorartikelen | 4300 | 4610 |
| Hosting | 4400 | 4510 |
| Zakelijke lunch | 4500 | 4720 |

De bank staat in FreeBird op 1000. Rekening 1100 is voor debiteuren. De laptop staat voor € 1.500 op 0200 met een testduur van 60 maanden en € 0 restwaarde. Er is nog geen afschrijving geboekt. De niet-aftrekbare € 4,50 voor de lunch zit in de kosten van € 54,50.

## Verwachte uitkomsten

| Rubriek | Grondslag | Btw |
|---|---:|---:|
| 1a | € 800 | € 168 |
| 3b | € 2.500 | – |
| 4a | € 100 | € 21 |
| 5a | – | € 189 |
| 5b | – | € 357 |
| Terug te ontvangen | – | € 168 |

De aftrek bestaat uit € 21 voor kantoorartikelen, € 21 verlegde btw op hosting en € 315 voor de laptop. Het banksaldo is € 25.000 + € 968 + € 1.000 − € 15 = **€ 26.953**. De onbekende afschrijving staat als debetbedrag op 1900 voor beoordeling.

De creditnota verlaagt de vordering op klant A van € 1.210 naar € 968. Na de ontvangst staat alleen klant B als debiteur open voor **€ 1.500**. De vier leveranciersfacturen zijn nog niet betaald. Op 2 april simuleert de test een stornering van de netto-ontvangst van klant A. Dan gaat € 968 opnieuw open, zonder wijziging van de proefbalans van 31 maart. De stornering staat daarom buiten de bestanden van het eerste kwartaal.
