# Riksdag & Regering (inofficiell)

En plugin för Claude som söker och läser öppna data från Sveriges riksdag och regering: motioner, propositioner, betänkanden, voteringar, anföranden, ledamöter, kalender, pressmeddelanden, SOU, Ds, kommittédirektiv, remisser, regeringsuppdrag och lagstiftningskedjor från direktiv till lag.

_A Claude plugin for open data from the Swedish Parliament (Riksdagen) and the Government Offices of Sweden. The skills and their output are in Swedish._

Pluginen är inofficiell och har ingen koppling till Sveriges riksdag eller Regeringskansliet. Den har ingen MCP-server och kräver ingen inloggning eller API-nyckel.

## Vad den innehåller

| Skill | Vad den gör |
| --- | --- |
| `riksdagen` | Söker dokument, hämtar text, yrkanden, beslut och voteringar, slår upp ledamöter och utskott, listar anföranden och visar kammarens kalender. |
| `regeringen` | Söker regeringens dokument och nyheter, räknar dem per departement eller tid, följer lagstiftningskedjor och söker ärenden från regeringssammanträdena. |

Varje skill har ett Python-skript som Claude kör. Skripten använder bara Pythons standardbibliotek och installerar ingenting.

## Installera

**Claude på webben, i appen och i Cowork:** lägg till pluginen under Anpassa > Plugins, eller ladda upp pluginmappen som zip-fil.

**Claude Code:**

```
/plugin marketplace add isakskogstad/Riksdag-Regering-MCP
/plugin install riksdag-regering@riksdag-regering
```

## Exempel på frågor

- Vilka motioner om kärnkraft lämnade Moderaterna in under riksmötet 2025/26?
- Hur röstade partierna om statsbudgeten?
- Vad har regeringen skrivit om skolan den senaste månaden?
- Vilka sitter i finansutskottet, och vad händer i kammaren den här veckan?
- Hur många propositioner lämnade varje departement under 2025?
- Vad hände med utredningen om förbättrat stöd i skolan – blev den en proposition och ett riksdagsbeslut?

## Internetåtkomst som krävs

Skripten hämtar data direkt från källorna, så Claude behöver få nå dem:

- `data.riksdagen.se`
- `g0v.se`

**I Claude på webben, i appen och i Cowork:** slå på internetåtkomst för filer och kod under Inställningar > Funktioner och lägg till de två adresserna under tillåtna webbplatser, eller tillåt alla webbplatser. På Team och Enterprise sköter administratören detta under organisationsinställningarna.

**I Claude Code** körs skripten på din egen dator med ditt eget nätverk. Claude Code frågar innan ett skript körs.

## Vad pluginen skickar och sparar

- **Anrop:** skripten gör bara GET-anrop till `https://data.riksdagen.se` och `https://g0v.se`. Det enda som skickas är sökparametrarna (t.ex. sökord, parti, riksmöte, datum) och en User-Agent som namnger pluginen. Inga uppgifter om dig eller ditt samtal skickas.
- **Cache:** regeringsskriptet sparar en förenklad kopia av g0v.se:s dokumentlistor i 30 minuter i datorns tillfälliga mapp (`riksdag-regering-plugin` under t.ex. `/tmp`), så att varje fråga inte laddar ner allt på nytt. Inget annat sparas.
- **Länkar:** svaren innehåller länkar till `www.riksdagen.se` och `www.regeringen.se` som källhänvisning. Skripten hämtar inget från de adresserna.

## Datakällor och begränsningar

- **Riksdagen:** [data.riksdagen.se](https://data.riksdagen.se), riksdagens officiella öppna API, hämtas direkt vid varje fråga.
- **Regeringen:** Regeringskansliet har inget eget API. Pluginen använder [g0v.se](https://g0v.se), som speglar regeringen.se och uppdateras en gång per dygn. Dagsfärska sidor kan saknas.
- Riksdagens API saknar fritextsökning i anföranden; sök i protokollen i stället.
- Sökningen i regeringens dokument görs i titel, beteckning och sammanfattning, inte i hela texten.
- Lagstiftningskedjorna sammanställs av g0v.se och finns inte för alla dokument.

## Integritet

Pluginen samlar inte in, lagrar eller delar några personuppgifter om användaren. Den data som hämtas är offentlig, och kan innehålla namn och e-postadresser till riksdagsledamöter och statsråd så som källorna publicerar dem. Frågor och synpunkter: [GitHub Issues](https://github.com/isakskogstad/Riksdag-Regering-MCP/issues).

## Licens och tack

[MIT](LICENSE). Tack till Pierre som driver g0v.se – utan den tjänsten hade regeringens dokument inte gått att nå.
