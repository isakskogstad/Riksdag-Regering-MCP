# Säkerhet

## Vad servern gör

Servern läser öppna data från `data.riksdagen.se` och `g0v.se` och lämnar dem vidare. Den skriver ingenting, kräver inga nycklar, lagrar inga användardata och har ingen databas. Alla verktyg är markerade som skrivskyddade (`readOnlyHint`).

## Skydd i koden

- **Validering:** alla verktygsargument valideras med Zod innan något anrop görs.
- **Begränsade anrop utåt:** servern anropar bara de två datakällorna. `get_regering_dokument` godtar endast adresser på regeringen.se och avvisar andra värdar och `..` i sökvägen, så verktyget kan inte användas för att hämta godtyckliga adresser.
- **Begränsade svar:** listor har tak på antal rader och långa texter levereras i fönster (`offset`/`max_tecken`).
- **Tidsgränser:** varje anrop till en datakälla har timeout och högst två omförsök.

## HTTP-läge

- Lyssnar som standard på `127.0.0.1` med skydd mot DNS-rebinding (kontroll av `Host`-headern).
- Sätt `HOST=0.0.0.0` bara bakom en omvänd proxy eller i en container, och ange då `ALLOWED_HOSTS` med de värdnamn som ska godtas.
- Servern har ingen autentisering och ingen rate limiting. Den lämnar bara ut offentliga uppgifter, men vid publik drift bör autentisering och rate limiting läggas i proxyn framför.

## Rapportera en sårbarhet

Använd [GitHubs privata sårbarhetsrapportering](https://github.com/isakskogstad/Riksdag-Regering-MCP/security/advisories/new) eller mejla isak.skogstad@me.com. Öppna inte ett publikt ärende för säkerhetsproblem.
