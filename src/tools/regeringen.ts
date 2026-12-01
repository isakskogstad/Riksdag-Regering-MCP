import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getRegeringDokument, REGERING_TYP_KEYS, regeringStatistik, searchRegering } from '../lib/regeringen.js';
import { datum, READ_ONLY, run } from './shared.js';

const typer = z
  .array(z.enum(REGERING_TYP_KEYS))
  .max(REGERING_TYP_KEYS.length)
  .optional()
  .describe(
    'Dokumenttyper att söka i. Standard: pressmeddelanden, propositioner, skrivelser, lagrådsremisser, SOU, Ds, kommittédirektiv, remisser, regeringsuppdrag, tal, debattartiklar och artiklar.',
  );

const departement = z
  .string()
  .max(60)
  .optional()
  .describe('Departement, hela eller del av namnet, t.ex. "Finansdepartementet" eller "utbildning".');

const sok = z
  .string()
  .max(200)
  .optional()
  .describe('Sökord som alla måste finnas i titel eller sammanfattning, t.ex. "skola betyg". Sökningen är ordagrann, så pröva flera böjningsformer vid få träffar.');

export function registerRegeringenTools(server: McpServer): void {
  server.registerTool(
    'search_regering',
    {
      title: 'Sök regeringens dokument',
      description:
        'Sök bland dokument och nyheter från regeringen och Regeringskansliet (regeringen.se): pressmeddelanden, propositioner, SOU, Ds, kommittédirektiv, lagrådsremisser, remisser, regeringsuppdrag, tal, debattartiklar m.m. ' +
        'Filtrera på typ, departement och datum. Utan sok listas de senaste dokumenten. Träffar i titeln rankas först, därefter nyast först. ' +
        'Svaret ger url som används i get_regering_dokument för hela texten. Data uppdateras en gång per dygn.',
      inputSchema: {
        sok,
        typer,
        departement,
        from: datum('Tidigaste publiceringsdatum, ÅÅÅÅ-MM-DD.'),
        tom: datum('Senaste publiceringsdatum, ÅÅÅÅ-MM-DD.'),
        antal: z.number().int().min(1).max(100).optional().describe('Max antal träffar, standard 20.'),
        offset: z.number().int().min(0).optional().describe('Hoppa över så här många träffar (för nästa sida).'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchRegering(args)),
  );

  server.registerTool(
    'get_regering_dokument',
    {
      title: 'Hämta regeringsdokument',
      description:
        'Hämta hela innehållet på en sida från regeringen.se som Markdown – t.ex. ett pressmeddelande, en proposition, en SOU eller en remiss, inklusive länkar till PDF-bilagor. ' +
        'Långa sidor levereras i delar: finns next_offset i svaret, skicka det som offset för att läsa vidare.',
      inputSchema: {
        url: z.string().min(5).max(400).describe('Adressen från search_regering, t.ex. "https://www.regeringen.se/pressmeddelanden/2026/11/…/".'),
        offset: z.number().int().min(0).optional().describe('Teckenposition att börja läsa från. Standard 0.'),
        max_tecken: z.number().int().min(500).max(50000).optional().describe('Max antal tecken per anrop. Standard 8000.'),
      },
      annotations: READ_ONLY,
    },
    ({ url, offset, max_tecken }) => run(() => getRegeringDokument(url, offset, max_tecken)),
  );

  server.registerTool(
    'regering_statistik',
    {
      title: 'Räkna regeringens dokument',
      description:
        'Räkna regeringens dokument per departement, dokumenttyp, månad eller år, med samma filter som search_regering. ' +
        'Använd för frågor som "hur många propositioner lämnade varje departement 2025?" eller "hur har antalet pressmeddelanden om skola utvecklats per år?".',
      inputSchema: {
        gruppering: z.enum(['departement', 'typ', 'manad', 'ar']).describe('Vad antalen ska delas upp på.'),
        sok,
        typer,
        departement,
        from: datum('Tidigaste publiceringsdatum, ÅÅÅÅ-MM-DD.'),
        tom: datum('Senaste publiceringsdatum, ÅÅÅÅ-MM-DD.'),
      },
      annotations: READ_ONLY,
    },
    ({ gruppering, ...query }) => run(() => regeringStatistik(query, gruppering)),
  );
}
