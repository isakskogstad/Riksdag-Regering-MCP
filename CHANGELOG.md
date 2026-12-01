# Changelog

Alla betydande ändringar i detta projekt dokumenteras i denna fil.

Formatet baseras på [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
och detta projekt följer [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.1.0] - 2026-12-01

Servern använder nu all data som [g0v.se](https://g0v.se) erbjuder. Inga brytande ändringar.

### Nytt

- `get_lagstiftningskedja` – följer ett lagstiftningsärende från kommittédirektiv och utredning via remiss, lagrådsremiss och proposition till riksdagsbeslut och SFS, inklusive EU-steg.
- `search_regeringsarenden` – söker bland enskilda ärenden från regeringssammanträdena (från hösten 2024) på rubrik, departement, statsråd, diarienummer och datum.
- Fyra nya dokumenttyper i `search_regering` och `regering_statistik`: `arendeforteckningar`, `bistandsstrategier`, `mr_granskningar` och `sakrad`.
- `search_regering` visar dokumentets `beteckning` (t.ex. "Prop. 2025/26:195", "SOU 2025:44") och går att söka på den, oavsett hur beteckningen stavats i källan.
- `search_regering` markerar dokument som ingår i en lagstiftningskedja med `har_lagstiftningskedja`.

---

## [3.0.0] - 2026-12-01

Omskrivning av hela servern. Verktygen är färre, tydligare beskrivna och kontrollerade mot hur API:erna faktiskt svarar. **Versionen bryter kompatibiliteten med 2.x** – se tabellen nedan.

### Rättat

Flera verktyg i 2.x gav fel eller tomma svar utan att det märktes:

- **Gruppering av voteringar** gav noll röster för alla partier. `search_voteringar` med `gruppering` ger nu riktiga summor.
- **Kalendern** returnerade rå HTML. API:et svarar bara med JSON när organ eller aktivitet anges, och ignorerar datumparametrar; `get_kalender` hanterar båda.
- **Utskottsfilter** (`organ`) och **dokumentnummer** (`nummer`) ignorerades av API:et, som heter `org` och `nr`. Filtren fungerar nu.
- **Departement** blev alltid "Okänt departement". Avsändarkoderna från g0v.se översätts nu till namn.
- **Ledamotssökning** returnerade alla ledamöter sedan 1990 och tog flera sekunder. Nuvarande ledamöter är nu standard.
- **Textsökning i anföranden** fungerade aldrig, eftersom API:et saknar den. Parametern är borttagen och beskrivningen hänvisar till protokollsökning.
- **Fulltext** levererades som rå XML/HTML på över 100 kB. Text levereras nu som ren text i fönster.
- Resursen `riksdagen://ledamoter` var 30 MB stor. Resurserna är borttagna.

### Nytt

- `get_anforande` – hela texten till ett anförande.
- `get_votering` – resultatet av en votering med utfall och röster per parti.
- `regering_statistik` – räknar regeringens dokument per departement, typ, månad eller år.
- `get_dokument` visar motionsyrkanden med beslut, utskottets förslagspunkter med `votering_id`, reservationer och bilagor.
- Fler dokumenttyper från regeringen: skrivelser, lagrådsremisser, förordningsmotiv, faktapromemorior m.fl.
- Serverinstruktioner som beskriver arbetsgången för klienten, och `readOnlyHint` på alla verktyg.
- Fel returneras som verktygsfel (`isError`) med besked om vad som kan göras, i stället för protokollfel.
- HTTP-läget använder Streamable HTTP från MCP-SDK:n (`--http`), tillståndslöst och med skydd mot DNS-rebinding.

### Ändrat

- Ett paket i repots rot i stället för en workspace med underkatalogen `mcp/`.
- `@modelcontextprotocol/sdk` 1.32, Zod 4, Express 5, TypeScript 7. Kräver Node.js 22 eller senare.
- Beroendena `winston`, `node-fetch`, `node-cache`, `uuid`, `dotenv`, `cors`, `express-rate-limit` och `zod-to-json-schema` är borttagna. `npm audit` är utan anmärkning.
- Enhetstesterna körs utan nätverk (Vitest). Ett dagligt röktest anropar alla verktyg mot de riktiga API:erna.

### Borttaget

- De egna HTTP-ändpunkterna (`/mcp/list-tools`, `/mcp/call-tool`, `/sse` m.fl.) och `API_KEY`. Använd `POST /mcp` och lägg autentisering i en proxy.
- Alla resurser (`riksdagen://…`, `regeringen://…`, `docs://…`). Motsvarande uppgifter finns i `get_referensdata`.
- `fetch_report`, `list_reports` och `get_sync_status`, som pekade på ändpunkter som inte längre finns eller saknade funktion.

### Uppgradera från 2.x

| 2.x | 3.0 |
| --- | --- |
| `search_dokument_fulltext` | `search_dokument` med `sok` |
| `get_motioner`, `get_propositioner`, `get_betankanden`, `get_fragor`, `get_interpellationer` | `search_dokument` med `doktyp` (`mot`, `prop`, `bet`, `fr`, `ip`) |
| `fetch_paginated_documents`, `batch_fetch_documents` | `search_dokument` med `sida` och `antal` |
| `get_dokument_innehall` | `get_dokument` |
| `fetch_paginated_anforanden` | `search_anforanden` med `sida` och `antal` |
| `get_voting_group` | `search_voteringar` med `gruppering` |
| `get_calendar_events` | `get_kalender` |
| `get_utskott`, `get_data_dictionary`, `get_g0v_document_types`, `get_g0v_category_codes`, `get_g0v_latest_update` | `get_referensdata` |
| `get_regering_document`, `get_g0v_document_content`, `summarize_regering_document` | `get_regering_dokument` |
| `analyze_g0v_by_department` | `regering_statistik` med `gruppering="departement"` |
| `enhanced_government_search` | `search_dokument` och `search_regering` var för sig |

Parametrar som bytt namn: `titel` → `sok`, `organ` → `utskott`, `bet` → `beteckning`, `iid` → `intressent_id`, `from_date`/`to_date` och `dateFrom`/`dateTo` → `from`/`tom`, `limit` → `antal`, `page` → `sida`, `groupBy` → `gruppering`, `title` → `sok`, `type` → `typer`.

---

## [2.2.1] - 2025-01-23

### 🐛 KRITISKA BUGGFIXAR

#### Fixade verktyg (4 st)

1. **`get_pressmeddelande` & `summarize_pressmeddelande`**
   - **Problem:** URL-matchning misslyckades för pressmeddelanden från `search_regering`
   - **Fix:**
     - Stöd för full regeringen.se URL direkt
     - Förbättrad URL-slug matching (både exakt och partiell)
     - Kräver minst 4 tecken för fritext-sökning
     - Bättre felmeddelanden med användbar vägledning
   - **Exempel:** Nu fungerar både `hojda-anslag-till-forskningsfinansiarerna` och full URL

2. **`get_calendar_events`**
   - **Problem:** Kraschade när Riksdagens API returnerade HTML istället för JSON
   - **Fix:** Graceful error handling - returnerar informativt felmeddelande istället
   - **Notering:** Detta är ett känt problem med Riksdagens externa API

3. **`get_voting_group`**
   - **Problem:** Ignorerade alla parametrar (rm, bet, punkt) och returnerade hårdkodat data från 2009/10
   - **Fix:**
     - Använder nu korrekt response key: `voteringlistagrupp` (inte `voteringlista`)
     - Explicit parameter-filtrering för att undvika undefined values
     - Korrekt mappning av parametrar till API-anrop

### 📊 DATAKVALITETSFÖRBÄTTRINGAR

#### Fixade (3 st)

1. **`get_dokument` - Dubbel URL-prefix**
   - **Problem:** URL-fältet kunde få `https:https://...` (dubbel prefix)
   - **Fix:** Kontrollerar nu om URL redan har protocol prefix

2. **`enhanced_government_search` - Ledamöter alltid tom**
   - **Problem:** Sökte på `fnamn` OCH `enamn` samtidigt (AND-logik), hittade aldrig någon
   - **Fix:** Gör nu två separata API-anrop (förnamn + efternamn) och kombinerar unika resultat
   - **Resultat:** Ledamöter-sökning fungerar nu korrekt

3. **`get_data_dictionary` - Felaktiga verktygs-referenser**
   - **Problem:** Refererade till icke-existerande verktyg från v1.0
   - **Fix:** Uppdaterade alla `usage`-fält till faktiskt tillgängliga verktyg
   - **Borttagna referenser:**
     - `analyze_partifordelning`, `compare_ledamoter`
     - `analyze_dokument_statistik`, `global_search`
     - `analyze_parti_activity`
     - `analyze_votering`, `compare_parti_rostning`
     - `get_votering_roster_summary`
     - `compare_riksdag_regering`
   - **Nya referenser:** `enhanced_government_search`, `fetch_paginated_documents`, etc.

### 🔄 Kompatibilitet

- ✅ Alla ändringar är bakåtkompatibla
- ✅ Inga breaking changes
- ✅ Befintliga verktyg fungerar som förut, men nu med fixade buggar

### 📋 Migration Guide

**Inget behövs** - v2.2.1 är en drop-in replacement för v2.2.0.

**Rekommendationer för användare:**

1. **Pressmeddelanden:**
   - Använd full URL från `search_regering` resultat
   - Alternativt: använd hela URL-sluggen (inte bara korta fragment)

2. **Kalender:**
   - `get_calendar_events` kan returnera fel p.g.a. Riksdagens API
   - Använd `search_dokument` som alternativ för kommande debatter

3. **Voteringar:**
   - `get_voting_group` fungerar nu korrekt med alla parametrar
   - Tidigare versioner returnerade felaktig data - uppdatera!

---

## [2.2.0] - 2025-11-23

### 🔒 SÄKERHET & OPTIMERING

#### Borttagen (Removed)

- **KRITISK:** Tog bort `fetchAllG0vDocuments()` från `g0vApi.ts`
  - Funktionen kunde hämta 10,000+ dokument vilket orsakar:
    - Minnesbrist
    - Timeout på klienter
    - Potentiell DOS av LLM-klienter
  - **Migration:** Använd `fetchG0vDocuments()` med specifik typ och limit istället
  - **Stora dataset:** Använd paginering via `search_regering` verktyget

#### Tillagd (Added)

**Response Safety System**

- Ny utility: `src/utils/responseSafety.ts`
  - `validateResponseSize()` - Validerar total JSON-storlek (max 5MB)
  - `sanitizeToolResponse()` - Saniterar och trunkerar responses
  - `truncateArray()` - Smart array-trunkning med metadata
  - `createSafeErrorResponse()` - MCP-kompatibel felformatering
  - `processBatchSafe()` - Säker batch-processering

**Response-gränser:**

- Max total response: 5MB
- Max array items (standard): 500 objekt
- Max array items (absolut): 2000 objekt
- Max string-längd: 100,000 tecken

**Logging System**

- Ny utility: `src/utils/logger.ts`
  - Centraliserad loggning
  - Log levels: debug, info, warn, error
  - Strukturerad loggning med metadata

#### Ändrad (Changed)

**MCP Server (`mcpServer.ts`)**

- **Förbättrad error handling:**
  - Detaljerade felresponser med JSON-RPC felkoder
  - Valideringsfelsdetaljer för debugging
  - Response size error handling
  - Tool execution logging

- **Uppdaterade capabilities:**
  - Lade till `logging` capability
  - Version uppdaterad till 2.2.0
  - Förbättrad server metadata

- **Tool execution:**
  - Alla tool responses valideras och saniteras
  - Automatisk trunkning av för stora responses
  - Varningsmetadata vid trunkning
  - Performance-loggning för alla tool-anrop

**Error Response Format**
Alla fel följer nu MCP-specifikationen:

```json
{
  "code": -32603,
  "message": "Error description",
  "data": {
    "tool": "tool_name",
    "reason": "Detailed reason",
    "hint": "Suggestion for fixing",
    "context": {}
  }
}
```

**Felkoder:**

- `-32603` - Internal error
- `-32602` - Invalid params (Zod validation)
- `-32001` - Resource not found
- `-32002` - Rate limit exceeded
- `-32000` - Response too large

### 📊 Prestanda

- Response validation: Minimal overhead (<1ms för typiska responses)
- Trunkning: Smart trunkning bevarar mest användbar data
- Loggning: Debug logs endast i development mode

### 🔄 Breaking Changes

**Inga** - Detta är en bakåtkompatibel release. Alla befintliga verktyg fungerar som förut, men nu med ökad säkerhet.

### 🧪 Testning

Rekommenderat att testa före produktion:

1. **Testa response sizes:**

   ```bash
   curl -X POST http://localhost:3000/mcp/call-tool \
     -H "Content-Type: application/json" \
     -d '{"name": "search_dokument", "arguments": {"limit": 1000}}'
   ```

2. **Testa error handling:**
   ```bash
   curl -X POST http://localhost:3000/mcp/call-tool \
     -H "Content-Type: application/json" \
     -d '{"name": "search_dokument", "arguments": {"invalid": "param"}}'
   ```

### 🔗 Kompatibilitet

**Testad med:**

- ✅ Claude Desktop (STDIO & HTTP)
- ✅ ChatGPT Web
- ✅ Claude Code
- ⏳ Gemini CLI (när MCP-support finns)

**MCP Protocol Version:** 2024-11-05
**MCP SDK Version:** ^1.0.4

### 📋 Migration Guide

Om du använde `fetchAllG0vDocuments()`:

**Före (BORTTAGEN):**

```typescript
const allDocs = await fetchAllG0vDocuments(); // ❌ Finns ej längre
```

**Efter (REKOMMENDERAT):**

```typescript
// Alternativ 1: Specifik typ med limit
const docs = await fetchG0vDocuments("propositioner", {
  limit: 100,
  dateFrom: "2024-01-01",
});

// Alternativ 2: Sök med paginering
const results = await searchRegering({
  type: "propositioner",
  limit: 100,
});
```

---

## [2.0.0] - 2025-11-19

### ⚠️ BREAKING CHANGES

- Version 2.0 med omfattande förbättringar och nya funktioner
- Uppdaterad arkitektur med säkerhetsvalidering

### Tillagd

#### Säkerhet och Validering

- **Tabellvalidering**: Ny `validation.ts` modul som säkerställer att MCP servern ENDAST använder data från Riksdagen och Regeringskansliet
- Lista över 48 tillåtna tabeller (20 för Riksdagen, 28 för Regeringskansliet)
- `validateTable()` funktion som blockerar åtkomst till icke-auktoriserade tabeller
- `safeQuery()` helper för säkra databasanrop

#### Nya Verktygsgrupper (13 nya verktyg)

**Hämtningsverktyg (Fetch Tools) - 8 st:**

- `get_dokument`: Hämta specifikt dokument med alla detaljer
- `get_ledamot`: Hämta fullständig information om ledamot inkl. uppdrag
- `get_motioner`: Hämta motioner från Riksdagen
- `get_propositioner`: Hämta propositioner från Riksdagen
- `get_betankanden`: Hämta betänkanden från utskotten
- `get_fragor`: Hämta frågor (muntliga och skriftliga)
- `get_interpellationer`: Hämta interpellationer
- `get_utskott`: Hämta lista över alla utskott

**Aggregeringsverktyg (Aggregate Tools) - 5 st:**

- `get_data_summary`: Sammanställning av all data i systemet
- `analyze_parti_activity`: Detaljerad partiaktivitetsanalys över tid
- `analyze_riksmote`: Analysera specifikt riksmöte
- `get_top_lists`: Toplistor för talare, partier, utskott, dokumenttyper
- `global_search`: Sök över alla tabeller samtidigt

#### Förbättrade Funktioner

- Automatisk fallback till `riksdagen_dokument` för specialiserade tabeller
- Bättre felhantering med specifika felmeddelanden
- Utökad statistik och aggregering
- Support för fler dokumenttyper från båda källor

### Ändrad

#### Arkitekturförbättringar

- Uppdaterad `index.ts` med stöd för totalt 27 verktyg (från 14)
- Förbättrad modulär struktur med separata filer för olika verktygstyper
- Bättre typsäkerhet genom hela kodbasen
- Utökad dokumentation i kodfiler

#### Prestanda

- Optimerade databas-queries
- Bättre hantering av stora datamängder
- Reducerad minnesanvändning

### Statistik

**Kodstorlek:**

- Totalt: ~2200 rader kompilerad TypeScript
- 5 verktygsmoduler
- 3 utils-moduler
- 1 resources-modul

**Verktyg:**

- 5 sökverktyg
- 5 analysverktyg
- 4 jämförelseverktyg
- 8 hämtningsverktyg
- 5 aggregeringsverktyg
  = **27 verktyg totalt**

**Resources:**

- 5 tillgängliga resurser

**Databastabeller:**

- 48 tillåtna tabeller
- 20 Riksdagen-tabeller
- 28 Regeringskansliet-tabeller

### Säkerhet

- ✅ Validering av alla tabellåtkomster
- ✅ Endast data från Riksdagen och Regeringskansliet tillåts
- ✅ Blockering av icke-auktoriserade datakällor
- ✅ Förbättrad error handling

---

## [1.0.0] - 2025-11-19

### Tillagd

#### Core funktionalitet

- Initial release av Riksdag-Regering MCP Server
- Komplett TypeScript implementation
- Tidig datalagringsintegration för dataåtkomst (numera borttagen)

#### Sökverktyg (Search Tools)

- `search_ledamoter` - Sök efter ledamöter med filter för namn, parti, valkrets och status
- `search_dokument` - Sök efter Riksdagsdokument med stöd för dokumenttyp, riksmöte, organ och datum
- `search_anforanden` - Sök efter anföranden med filter för talare, parti och text
- `search_voteringar` - Sök efter voteringar med filter för titel, riksmöte och datum
- `search_regering` - Sök i Regeringskansliets dokument (pressmeddelanden, propositioner, SOU, etc.)

#### Analysverktyg (Analysis Tools)

- `analyze_partifordelning` - Analysera fördelning av ledamöter per parti
- `analyze_votering` - Detaljerad analys av röstningsresultat med partifördelning
- `analyze_ledamot` - Analysera en ledamots aktivitet och röstningsstatistik
- `analyze_dokument_statistik` - Statistisk analys av dokument per typ och organ
- `analyze_trend` - Trendanalys över tid med gruppering per dag, vecka, månad eller år

#### Jämförelseverktyg (Comparison Tools)

- `compare_ledamoter` - Jämför två ledamöters aktivitet och röstningsstatistik
- `compare_parti_rostning` - Jämför partiernas röstbeteende mellan två voteringar
- `compare_riksdag_regering` - Jämför dokument från Riksdagen och Regeringen om samma ämne
- `compare_partier` - Jämför aktivitet och statistik mellan två partier

#### Resources

- `riksdagen://ledamoter` - Lista över alla ledamöter
- `riksdagen://partier` - Översikt över alla partier med antal ledamöter
- `riksdagen://dokument/typer` - Lista över dokumenttyper med antal dokument
- `regeringen://departement` - Lista över departement med antal dokument
- `riksdagen://statistik` - Sammanställd statistik över all data

#### Dokumentation

- Omfattande README.md med installation och användning
- USAGE_GUIDE.md med praktiska exempel och användarfall
- INSTALL_GUIDE.md med steg-för-steg installation
- Inline JSDoc kommentarer i all kod

---

## [Unreleased]

### Planerat

- Caching för bättre prestanda
- Webhooks för realtidsuppdateringar
- Export-funktionalitet (CSV, Excel, PDF)
- Visualiseringsverktyg
- AI-driven sammanfattning av dokument
- Sentiment-analys av anföranden
- Prediktiv analys av röstningar
- GraphQL API
- WebSocket support för realtidsdata
- Multispråksstöd (Svenska/Engelska)

### Under utveckling

- Rate limiting
- Advanced logging och monitoring
- Comprehensive test suite
- Performance benchmarks
- API usage analytics

---

## Versionshistorik Format

### [Version] - YYYY-MM-DD

#### Tillagd (Added)

För ny funktionalitet

#### Ändrad (Changed)

För ändringar i befintlig funktionalitet

#### Föråldrad (Deprecated)

För funktioner som snart kommer tas bort

#### Borttagen (Removed)

För borttagna funktioner

#### Fixad (Fixed)

För buggfixar

#### Säkerhet (Security)

För säkerhetsuppdateringar

## 2.1.0 - 2025-11-21

- 🔥 Rensade bort samtliga externa databasberoenden. Servern använder nu endast öppna API:er.
- ✨ Omskriven verktygslista (21 verktyg) baserad på direkta anrop.
- 🧹 Dokumentation och exempel uppdaterade för den nya arkitekturen.
