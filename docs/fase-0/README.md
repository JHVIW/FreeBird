# Fase 0 – uitgangspunten en nulmeting

De eerste toepassing is een holding met drie werkmaatschappijen. De vier BV’s nemen volgens de opdrachtgever deel aan zowel de btw-eenheid als de VPB-eenheid. Het product is een dinerrit met de tram. De verhouding tussen betaalde inkoop-btw op eten en op wijn wordt per kwartaal bepaald.

Fase 0 levert een controleerbare beschrijving en tests op. De huidige FreeBird-applicatie voert nog één administratie per installatie. De scripts lezen geen productieboekhouding en veranderen geen boekingen, factuurregels, btw-codes of aangiften.

| Taak | Technisch beschikbaar | Nog nodig voor de werkelijke administratie |
|---|---|---|
| FB-01 | Invulbare [aansluitstaat](aansluitstaat.json), controle op datums en dubbele deelname, alternatieve scenario’s | Namen, bronverwijzingen, ingangsdata, bevoegdheden en verdeling van kosten en belasting bevestigen |
| FB-02 | Herhaalbare [nulmeting](nulmeting.md) met een aparte database en fictieve voorbeelden | Eén gecontroleerde maand, een afgesloten btw-kwartaal en een boekjaar per BV vergelijken |
| Dinerrit | [Kwartaalanalyse](dinerrit.md) van betaalde inkoop-btw en aparte factuurproef | Reikwijdte, ritcomponent en onderbouwing van de verdeling van de verkoopprijs vaststellen |

## FB-01. Vul een privé-exemplaar in

Bewaar de lege voorbeeldstaat in Git. Zet de werkelijke gegevens in een lokale kopie of in een afgeschermd dossier daarbuiten. De map `.local/` in de projectmap is uitgesloten van Git en Docker. Vermeld geen wachtwoorden of API-sleutels. Gebruik dossierverwijzingen voor bewijsstukken.

Na `npm ci` werkt dit in PowerShell vanuit de projectmap. Kopieer de staat alleen de eerste keer.

```powershell
New-Item -ItemType Directory -Force .local | Out-Null
if (-not (Test-Path .local/aansluitstaat.json)) {
    Copy-Item docs/fase-0/aansluitstaat.json .local/aansluitstaat.json
}
npm run phase0:check -- .local/aansluitstaat.json
npm run phase0:check -- .local/aansluitstaat.json --strict
```

De gewone controle accepteert een geldig concept en toont ontbrekende velden. Een ongeldige structuur geeft afsluitcode 1. De strikte controle geeft code 2 zolang verplichte invulvelden openstaan. Code 0 bewijst alleen structurele volledigheid. Een datum of dossierverwijzing moet nog inhoudelijk worden gecontroleerd. De volgorde in de uitvoer is die van `entities`, met index 0 voor de eerste administratie.

| Veld | Betekenis |
|---|---|
| `asOf` | Peildatum voor beide deelnamelijsten, in de vorm JJJJ-MM-DD. |
| `entities` | Stabiele interne codes H, A, B en C zijn voorbeelden. Vul per administratie de rechtsvorm, statutaire naam, KvK, btw-id, bank, mailbox en start van het te vergelijken boekjaar in. |
| `source` | Bronsysteem, vindplaats van de export, importmethode en open uitzonderingen. Noteer ‘geen’ alleen nadat dit is gecontroleerd. |
| `ownership` | Moeder, dochter en belang in basispunten. 10.000 betekent 100%. De percentages staan nog open. |
| `units` | Per belasting afzonderlijk de vertegenwoordiger, het relevante aangiftenummer, tijdvak, betaler en de afspraken over interne verrekening. |
| `members` | Administratiecode, eerste geldige dag, eerste dag buiten de eenheid en dossierverwijzing. Een lege einddatum betekent doorlopend. |
| `roles` | Per administratie de boeker en controleur. Per eenheid de controleur, indiener en betaler. Leg vast wie bevoegd is, liefst via functiecodes. Het betreft een inventarisatie van rechten. |
| `costSharing` | Grondslag en document voor onderlinge kostendoorbelasting. Gebruik bij een losse administratie zo nodig ‘niet van toepassing’. |

### Voorstel voor de taakverdeling

| Handeling | Voorgestelde rol | Reikwijdte |
|---|---|---|
| Boeken | Boekhouder | Alleen toegewezen administraties. Onderlinge paren vereisen toegang tot beide BV’s. |
| Controleren | Controller of accountant | Individuele aansluiting en groepscontrole, met een beoordeling van de fiscale correcties door de fiscalist. |
| Indienen | Aangewezen gemachtigde per belastingsoort | Alleen de gecontroleerde versie van de betreffende eenheid. |
| Betalen | Bankbevoegde van de betalende BV | Uitsluitend het vrijgegeven bedrag met betalingskenmerk. |

De directie bevestigt de daadwerkelijke bevoegdheden. De holding is de beoogde moeder voor de VPB. Dat bepaalt niet automatisch wie de btw betaalt.

### Alternatieve situaties

Bij de [btw-eenheid](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/hoe_werkt_de_btw/voor_wie_geldt_de_btw/fiscale_eenheid/gevolgen_fiscale_eenheid_voor_de_btw) en [VPB-eenheid](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/fiscale_eenheid_vennootschapsbelasting/fiscale_eenheid_vennootschapsbelasting) horen afzonderlijke deelnemers en tijdvakken. Eigendom alleen bepaalt geen fiscale deelname.

- Beide eenheden, alleen btw, alleen VPB en geen eenheid zijn afzonderlijk getest. Verschillende ledenlijsten en een losse eenmanszaak zonder holding zijn mogelijk.
- `units: []` betekent dat er geen deelname is opgegeven. Laat bij onbekende start of onderbouwing de deelnameregel staan met `null`. De uitkomst wordt dan ‘onbekend’ binnen de mogelijke periode. Hiervoor mag later geen automatische fiscale behandeling worden gekozen.
- Een wijziging kan ingaan op de exclusieve einddatum van de vorige deelname. De controle weigert overlappende gedateerde deelnames aan dezelfde belastingsoort.
- Voor interne btw-behandeling moeten beide partijen op de relevante datum lid zijn van **dezelfde** btw-eenheid. De VPB-deelname staat daar los van. De externe verkoop van de dinerrit blijft een afzonderlijke beoordeling.

## Naar fase 1

Gebruik de aangetoonde scenario’s bij FB-03 om organisaties, administraties, eigendom en beide soorten fiscale deelname afzonderlijk vast te leggen. Bouw geen vast aantal BV’s, vaste holdingcode of vaste btw-verdeling in de boekingskern in. De fiscale controle hoort op de transactiedatum opnieuw te worden uitgevoerd. De peildatum in dit dossier is alleen voor de inventarisatie.

Er is nog geen migratie van bedrijfsgegevens uitgevoerd. Voor een echte proefimport moeten bronbestanden per BV herleidbaar zijn en moeten de open punten in de [nulmeting](nulmeting.md) worden beoordeeld.
