import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getLagstiftningskedja,
  getRegeringDokument,
  REGERING_TYP_KEYS,
  regeringStatistik,
  searchRegering,
  searchRegeringsarenden,
} from '../lib/regeringen.js';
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
  .describe('Sökord som alla måste finnas i titel, beteckning eller sammanfattning, t.ex. "skola betyg" eller "prop. 2025/26:195". Sökningen är ordagrann, så pröva flera böjningsformer vid få träffar.');

export function registerRegeringenTools(server: McpServer): void {
  server.registerTool(
    'search_regering',
    {
      title: 'Sök regeringens dokument',
      description:
        'Sök bland dokument och nyheter från regeringen och Regeringskansliet (regeringen.se): pressmeddelanden, propositioner, SOU, Ds, kommittédirektiv, lagrådsremisser, remisser, regeringsuppdrag, tal, debattartiklar m.m. ' +
        'Filtrera på typ, departement och datum. Utan sok listas de senaste dokumenten. Träffar i titeln rankas först, därefter nyast först. ' +
        'Svaret ger url som används i get_regering_dokument för hela texten, och har_lagstiftningskedja när get_lagstiftningskedja kan visa ärendets gång. Data uppdateras en gång per dygn.',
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

  server.registerTool(
    'get_lagstiftningskedja',
    {
      title: 'Följ ett lagstiftningsärende',
      description:
        'Visa hela lagstiftningskedjan som ett regeringsdokument ingår i: kommittédirektiv → SOU/Ds → remiss → lagrådsremiss → proposition → riksdagsbeslut → SFS, samt EU-steg när ärendet bygger på EU-rätt. ' +
        'Använd för frågor som "vad hände med utredningen?", "vilken SOU ligger bakom propositionen?" eller "har förslaget blivit lag?". ' +
        'Ange url från search_regering (träffar med har_lagstiftningskedja). Varje dokument i svaret har url för get_regering_dokument; riksdagens betänkanden länkas till riksdagen.se.',
      inputSchema: {
        url: z.string().min(5).max(400).describe('Adressen till ett dokument på regeringen.se, t.ex. en proposition, SOU eller remiss från search_regering.'),
      },
      annotations: READ_ONLY,
    },
    ({ url }) => run(() => getLagstiftningskedja(url)),
  );

  server.registerTool(
    'search_regeringsarenden',
    {
      title: 'Sök regeringsärenden',
      description:
        'Sök bland enskilda ärenden som regeringen beslutat om vid sina veckovisa regeringssammanträden (från hösten 2024): ärendets rubrik, departement, föredragande statsråd, diarienummer och sammanträdesdatum. ' +
        'Använd för frågor som "vilka ärenden tog Finansdepartementet upp förra veckan?" eller "när beslutade regeringen om uppdraget till Skolverket?". ' +
        'Förteckningen innehåller bara rubriker, inte själva besluten. Utan filter listas de senaste ärendena, nyast först. Äldre sammanträden finns som PDF via search_regering med typer=["arendeforteckningar"].',
      inputSchema: {
        sok: z.string().max(200).optional().describe('Ord som alla måste finnas i ärendets rubrik, t.ex. "uppdrag Skolverket". Sökningen är ordagrann.'),
        departement,
        statsrad: z.string().max(60).optional().describe('Föredragande statsråd, hela eller del av namnet, t.ex. "Svantesson".'),
        diarienummer: z.string().max(40).optional().describe('Diarienummer eller början av det, t.ex. "Fi2025/01893" eller "U2026/".'),
        from: datum('Tidigaste sammanträdesdatum, ÅÅÅÅ-MM-DD.'),
        tom: datum('Senaste sammanträdesdatum, ÅÅÅÅ-MM-DD.'),
        antal: z.number().int().min(1).max(200).optional().describe('Max antal ärenden, standard 20.'),
        offset: z.number().int().min(0).optional().describe('Hoppa över så här många ärenden (för nästa sida).'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchRegeringsarenden(args)),
  );
}
