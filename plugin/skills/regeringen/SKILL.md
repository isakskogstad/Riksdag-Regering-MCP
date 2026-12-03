---
name: regeringen
description: Söker och läser regeringens och Regeringskansliets dokument från regeringen.se via g0v.se – pressmeddelanden, propositioner, skrivelser, SOU, Ds, kommittédirektiv, remisser, lagrådsremisser, regeringsuppdrag, tal och debattartiklar – räknar dem per departement, typ eller tid, följer ett lagstiftningsärende från direktiv till SFS och söker ärenden från regeringssammanträdena. Används för frågor som "vad har regeringen gjort om skolan den senaste månaden", "hur många propositioner lämnade varje departement 2025", "vad hände med utredningen om …" och "vilka ärenden tog Finansdepartementet upp förra veckan". Riksdagens behandling, voteringar och ledamöter hör till skillen riksdagen.
---

# Regeringen

Regeringskansliet har inget eget API. Skriptet `scripts/regeringen.py` läser [g0v.se](https://g0v.se), som speglar regeringen.se och uppdateras en gång per dygn. Det använder bara Pythons standardbibliotek, läser data och ändrar ingenting. Varje kommando skriver ett kompakt JSON-objekt till stdout.

```bash
python3 ${CLAUDE_SKILL_DIR}/scripts/regeringen.py <kommando> [flaggor]
```

`python3 ${CLAUDE_SKILL_DIR}/scripts/regeringen.py <kommando> --help` visar alla flaggor.

## Arbetsgång

| Frågan gäller | Kommando |
| --- | --- |
| Regeringens dokument om ett ämne, från ett departement eller under en period | `sok --sok "skola" --fran 2026-11-01` · `sok --typ propositioner --departement Finans` |
| Ett dokument med beteckning | `sok --sok "Prop. 2025/26:195"` · `sok --sok "SOU 2025:44"` |
| Hela texten på en sida | `hamta <url från sok>` (`--offset` för att läsa vidare) |
| Antal dokument per departement, typ, månad eller år | `statistik --typ propositioner --fran 2025-01-01 --till 2025-12-31 --gruppering departement` |
| Ett ärendes gång: direktiv → SOU/Ds → remiss → lagrådsremiss → proposition → riksdagsbeslut → SFS | `kedja <url till ett dokument i kedjan>` |
| Ärenden vid regeringssammanträden (från hösten 2024) | `arenden --departement Finans --fran 2026-11-24` |
| Dokumenttyper, departement och när källan senast uppdaterades | `koder` |

## Bra att veta

- **Sökningen är ordagrann** och görs i titel, beteckning och sammanfattning, inte i hela texten. Prova flera ord eller synonymer (`--sok "skola"`, `--sok "skolan"`, `--sok "grundskola"`) om det blir få träffar. Alla ord i `--sok` måste finnas.
- **Utan `--typ`** söks de vanligaste typerna. Ange `--typ` (kan upprepas) för att begränsa eller för ovanligare typer; `koder` listar alla.
- **Lagstiftningskedjor** finns främst för direktiv, SOU, Ds, remisser, lagrådsremisser och propositioner. Träffar som ingår i en kedja har `har_lagstiftningskedja: true`.
- **Regeringsärendena** innehåller rubriker och diarienummer, inte själva besluten.
- **Färskhet:** källan uppdateras en gång per dygn, så dagens nyheter kan saknas. `koder` visar senaste uppdatering.
- **Propositioner finns hos båda källorna:** regeringen.se har pressmeddelanden och bakgrund, riksdagen (skillen riksdagen) har behandlingen och beslutet.
- Första anropet för en dokumenttyp laddar ner en stor lista och kan ta en stund. En förenklad kopia sparas i 30 minuter i datorns tillfälliga mapp, så följande anrop går snabbt.
- **Källa:** ange alltid `url` när du återger uppgifter. Pluginen är inofficiell.

## Om ett anrop misslyckas

Svaret blir `{"fel": "..."}` med en förklaring. Säger felet att g0v.se inte kunde nås körs skriptet utan internetåtkomst till den adressen. Be då användaren tillåta `g0v.se` och `data.riksdagen.se` under Inställningar > Funktioner (på Team och Enterprise gör administratören det) och försök igen. `kunde_inte_hamtas` i ett svar betyder att några dokumenttyper inte gick att ladda – säg det när du redovisar resultatet.
