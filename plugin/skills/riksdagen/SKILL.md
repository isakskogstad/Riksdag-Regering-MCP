---
name: riksdagen
description: Söker och läser Sveriges riksdags öppna data via data.riksdagen.se – motioner, propositioner, betänkanden, interpellationer, skriftliga frågor, protokoll, voteringar och hur partierna röstade, anföranden i kammaren, ledamöter och utskott samt kammarens och utskottens kalender. Används för frågor som "vilka motioner om kärnkraft har M lagt i år", "hur röstade partierna om budgeten", "vad sa ministern i debatten", "vilka sitter i finansutskottet" och "vad händer i kammaren nästa vecka". Regeringens egna publiceringar (pressmeddelanden, SOU, remisser, lagstiftningskedjor) hör till skillen regeringen.
---

# Riksdagen

Hämta uppgifter ur riksdagens öppna data med skriptet `scripts/riksdagen.py`. Det använder bara Pythons standardbibliotek, läser data och ändrar ingenting. Varje kommando skriver ett kompakt JSON-objekt till stdout.

```bash
python3 ${CLAUDE_SKILL_DIR}/scripts/riksdagen.py <kommando> [flaggor]
```

`python3 ${CLAUDE_SKILL_DIR}/scripts/riksdagen.py <kommando> --help` visar alla flaggor.

## Arbetsgång

Sök först, hämta sedan detaljer med id:t från sökresultatet.

| Frågan gäller | Kommando |
| --- | --- |
| Dokument om ett ämne, av en typ, från ett parti eller en ledamot | `dokument --sok "kärnkraft" --doktyp mot --parti M --rm 2025/26` |
| Ett dokuments text, yrkanden, beslut, reservationer och bilagor | `hamta HD024126` (`--utan-text` för bara metadata och beslut; `--offset` för att läsa vidare) |
| Vem som sitter i riksdagen, ett utskott eller ett parti | `ledamoter --utskott FiU` · `ledamoter --namn "Magdalena Andersson"` |
| En ledamots profil, biografi och uppdrag | `ledamot <intressent_id>` |
| Anföranden per riksmöte, parti eller talare | `anforanden --rm 2025/26 --iid <intressent_id>` → `anforande <dok_id> <nummer>` |
| Hur partierna röstade | `voteringar --rm 2025/26 --beteckning FiU1 --gruppering parti` eller `hamta <bet>` → `votering <votering_id>` |
| Vad som händer i kammaren och utskotten | `kalender --fran 2026-12-07 --till 2026-12-11 --organ kamm` |
| Koder, dagens datum och aktuellt riksmöte | `koder` |

## Bra att veta

- **Riksmöte är inte kalenderår.** Ett riksmöte löper september till september, t.ex. `2025/26`. Kör `koder` om du är osäker på vilket som pågår.
- **Hur röstade riksdagen?** `hamta` på betänkandet ger `utskottsforslag` per beslutspunkt med `votering_id` och vilka partier som reserverade sig. `votering <id>` ger utfall och röster per parti. Ett betänkande kan ha flera punkter med liknande rubriker – välj rätt punkt och säg vilken.
- **Vad föreslår ett parti?** Sök motioner (`--doktyp mot --parti S --sok …`) och läs `forslag` (yrkandena) i `hamta`. Ämnet kan stå i motiveringen utan att finnas i ett eget yrkande – säg det i så fall.
- **Ingen fritextsökning i anföranden.** Sök i stället i protokollen: `dokument --doktyp prot --sok "…"`, och läs sedan anförandet.
- **Ledamöter:** utan flaggor visas de 349 som tjänstgör nu. Statsråd och tidigare ledamöter kräver `--tidigare` plus ett filter; namnsökning utökas automatiskt om ingen tjänstgörande ledamot matchar.
- **Långa texter** kommer i delar. Finns `next_offset` i `text`, kör samma kommando med `--offset <next_offset>`.
- **Källa:** ange alltid `url` eller `dok_id` när du återger uppgifter. Uppgifterna kommer från riksdagen men pluginen är inofficiell.

## Om ett anrop misslyckas

Svaret blir `{"fel": "..."}` med en förklaring av vad som behöver ändras. Säger felet att data.riksdagen.se inte kunde nås körs skriptet i en miljö utan internetåtkomst till den adressen. Be då användaren tillåta `data.riksdagen.se` och `g0v.se` under Inställningar > Funktioner (på Team och Enterprise gör administratören det) och försök igen. Hitta inte på uppgifter i stället.
