<img width="1360" height="497" alt="Riksdag & Regering MCP" src="https://github.com/user-attachments/assets/2d1daf29-80f0-4404-b01a-4cc3705bcf69" />

# Riksdag & Regering MCP

[![CI](https://github.com/isakskogstad/Riksdag-Regering-MCP/actions/workflows/ci.yml/badge.svg)](https://github.com/isakskogstad/Riksdag-Regering-MCP/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@isak.skogstad/riksdag-regering-mcp)](https://www.npmjs.com/package/@isak.skogstad/riksdag-regering-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

En MCP-server som låter AI-assistenter söka och läsa öppna data från Sveriges riksdag och regering: motioner, propositioner, betänkanden, voteringar, anföranden, ledamöter, kalender, pressmeddelanden, SOU:er och remisser.

_An MCP server that gives AI assistants access to open data from the Swedish Parliament (Riksdagen) and the Government Offices of Sweden. Tool names and descriptions are in Swedish._

Servern behöver inga API-nycklar och läser bara – den ändrar ingenting.

## Kom igång

Det finns två sätt att använda servern: anslut till den färdiga, hostade servern (inget att installera) eller kör den själv på din dator.

### Hostad server

```
https://riksdag-regering-ai.onrender.com/mcp
```

Adressen fungerar i alla klienter som stöder fjärrservrar över Streamable HTTP. Ingen inloggning eller API-nyckel behövs – välj "ingen autentisering" om klienten frågar.

**Claude (webb, dator och mobil)** – öppna Inställningar → Kopplingar (_Connectors_) → Lägg till anpassad koppling (_Add custom connector_). Ange ett namn, klistra in adressen och spara. Slå sedan på kopplingen i en chatt via verktygsmenyn.

**ChatGPT** – gå till [chatgpt.com/plugins](https://chatgpt.com/plugins) på webben, välj plusknappen → **Add custom MCP server**. Ange ett namn, klistra in adressen som **Server URL**, välj **No authentication** och skapa pluginet. Installera det och anropa det i en chatt med `@`. Se [OpenAIs guide](https://developers.openai.com/api/docs/guides/developer-mode) om menyerna har ändrats.

**Claude Code**

```bash
claude mcp add --transport http riksdag-regering https://riksdag-regering-ai.onrender.com/mcp
```

**Codex CLI**

```bash
codex mcp add riksdag-regering --url https://riksdag-regering-ai.onrender.com/mcp
```

**Cursor** – i `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "riksdag-regering": {
      "url": "https://riksdag-regering-ai.onrender.com/mcp"
    }
  }
}
```

**VS Code** – i `.vscode/mcp.json`:

```json
{
  "servers": {
    "riksdag-regering": {
      "type": "http",
      "url": "https://riksdag-regering-ai.onrender.com/mcp"
    }
  }
}
```

Den hostade servern är gratis och drivs utan garantier. Efter en stunds inaktivitet somnar den, och första anropet kan då ta upp till en minut. Behöver du stabil drift – kör servern själv enligt nedan.

### Lokalt med npx

Kräver [Node.js](https://nodejs.org) 22 eller senare.

**Claude Desktop** – lägg till i `claude_desktop_config.json` (Inställningar → Utvecklare → Redigera konfiguration) och starta om appen:

```json
{
  "mcpServers": {
    "riksdag-regering": {
      "command": "npx",
      "args": ["-y", "@isak.skogstad/riksdag-regering-mcp"]
    }
  }
}
```

**Claude Code**

```bash
claude mcp add riksdag-regering -- npx -y @isak.skogstad/riksdag-regering-mcp
```

**Cursor, VS Code och andra MCP-klienter** – använd samma kommando (`npx`) och argument (`-y @isak.skogstad/riksdag-regering-mcp`) i klientens MCP-inställningar.

## Exempel på frågor

- Vilka motioner om kärnkraft lämnade Moderaterna in under riksmötet 2025/26?
- Hur röstade partierna om statsbudgeten för 2025?
- Vad har regeringen skrivit om skolan den senaste månaden?
- Vilka sitter i finansutskottet, och vad är på gång i kammaren den här veckan?
- Hur många propositioner lämnade varje departement under 2025?
- Vad hände med utredningen om förbättrat stöd i skolan – blev den en proposition och ett riksdagsbeslut?
- Vilka ärenden tog Finansdepartementet upp på regeringssammanträdet förra veckan?

## Verktyg

Arbetsgången är densamma överallt: sök först, hämta sedan detaljer med id:t från sökresultatet.

### Riksdagen

| Verktyg             | Vad det gör                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_dokument`   | Söker riksdagsdokument med fritext och filter: typ, riksmöte, utskott, parti, ledamot, datum.                                                           |
| `get_dokument`      | Hämtar ett dokument med text, undertecknare, motionsyrkanden och beslut, utskottets förslagspunkter med `votering_id`, bilagor och relaterade dokument. |
| `search_ledamoter`  | Söker ledamöter på namn, parti, valkrets eller utskott. Nuvarande ledamöter som standard.                                                               |
| `get_ledamot`       | Hämtar en ledamots profil, biografi och uppdrag.                                                                                                        |
| `search_anforanden` | Listar anföranden i kammaren per riksmöte, parti eller talare.                                                                                          |
| `get_anforande`     | Hämtar hela texten till ett anförande.                                                                                                                  |
| `search_voteringar` | Söker röster i voteringar, enskilda eller summerade per parti, valkrets, ledamot eller votering.                                                        |
| `get_votering`      | Hämtar resultatet av en votering: utfall, totalsiffror och röster per parti.                                                                            |
| `get_kalender`      | Visar kommande debatter, beslut, frågestunder och utskottssammanträden.                                                                                 |

### Regeringen

| Verktyg                   | Vad det gör                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search_regering`         | Söker bland regeringens dokument och nyheter: pressmeddelanden, propositioner, SOU, Ds, kommittédirektiv, remisser, regeringsuppdrag, tal m.m. Filter på typ, departement och datum. |
| `get_regering_dokument`   | Hämtar en sida från regeringen.se som Markdown.                                                                                                                                      |
| `regering_statistik`      | Räknar dokument per departement, typ, månad eller år.                                                                                                                                |
| `get_lagstiftningskedja`  | Följer ett lagstiftningsärende: kommittédirektiv → SOU/Ds → remiss → lagrådsremiss → proposition → riksdagsbeslut → SFS, samt EU-steg.                                               |
| `search_regeringsarenden` | Söker enskilda ärenden från regeringssammanträdena (från hösten 2024) på rubrik, departement, statsråd, diarienummer och datum.                                                      |

### Gemensamt

| Verktyg            | Vad det gör                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `get_referensdata` | Slår upp koder för dokumenttyper, utskott, partier, kalender och departement, samt dagens datum och aktuellt riksmöte. |

Långa texter levereras i delar. Finns `next_offset` i svaret skickar assistenten det som `offset` för att läsa vidare.

## Datakällor och begränsningar

- **Riksdagen:** [data.riksdagen.se](https://data.riksdagen.se), riksdagens officiella öppna API. Hämtas direkt vid varje fråga.
- **Regeringen:** Regeringskansliet har inget eget API. Servern använder [g0v.se](https://g0v.se), som speglar regeringen.se och uppdateras en gång per dygn. Dagsfärska sidor kan därför saknas.

Bra att känna till:

- Riksdagens API har ingen fritextsökning i anföranden. Sök i stället i protokollen: `search_dokument` med `doktyp=["prot"]`.
- Sökningen i regeringens dokument är ordagrann och görs i titel, beteckning (t.ex. "Prop. 2025/26:195") och sammanfattning, inte i hela texten.
- Lagstiftningskedjorna sammanställs av g0v.se och finns inte för alla dokument. Träffar som ingår i en kedja markeras med `har_lagstiftningskedja`.
- Regeringsärendena innehåller rubriker och diarienummer, inte själva besluten.
- Kalendern innehåller planerade händelser och ungefär en månad bakåt.

## Köra som HTTP-server

Servern kan också köras över Streamable HTTP, till exempel för att dela den inom en organisation:

```bash
npx -y @isak.skogstad/riksdag-regering-mcp --http
# lyssnar på http://127.0.0.1:3000/mcp
```

| Miljövariabel   | Standard    | Beskrivning                                           |
| --------------- | ----------- | ----------------------------------------------------- |
| `PORT`          | `3000`      | Port.                                                 |
| `HOST`          | `127.0.0.1` | Adress att lyssna på. Sätt `0.0.0.0` i en container.  |
| `ALLOWED_HOSTS` | –           | Kommaseparerade värdnamn som godtas i `Host`-headern. |

Med Docker:

```bash
docker build -t riksdag-regering-mcp .
docker run -p 3000:3000 -e ALLOWED_HOSTS=mcp.example.se riksdag-regering-mcp
```

HTTP-läget är tillståndslöst och har ingen autentisering. Läs [SECURITY.md](SECURITY.md) före publik drift.

## Utveckling

```bash
git clone https://github.com/isakskogstad/Riksdag-Regering-MCP.git
cd Riksdag-Regering-MCP
npm ci
npm test          # enhetstester, utan nätverk
npm run build
npm run smoke     # anropar alla verktyg mot de riktiga API:erna
```

Projektets struktur och konventioner beskrivs i [AGENTS.md](AGENTS.md). Testa verktygen interaktivt med MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

## Uppgradera från 2.x

Version 3 är en omskrivning med 13 verktyg i stället för 32. Flera verktyg har slagits ihop och några har bytt namn eller parametrar. Se [CHANGELOG.md](CHANGELOG.md) för en fullständig lista.

## Tack

Tack till Pierre som driver [g0v.se](https://g0v.se) – utan den tjänsten hade regeringens dokument inte gått att nå.

## Licens

[MIT](LICENSE)
