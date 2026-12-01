import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { KALENDER_ORGAN } from '../lib/reference.js';
import {
  getAnforande,
  getDokument,
  getKalender,
  getLedamot,
  getVotering,
  searchAnforanden,
  searchDokument,
  searchLedamoter,
  searchVoteringar,
} from '../lib/riksdagen.js';
import { datum, parti, READ_ONLY, riksmote, run } from './shared.js';

export function registerRiksdagenTools(server: McpServer): void {
  server.registerTool(
    'search_dokument',
    {
      title: 'Sök riksdagsdokument',
      description:
        'Sök bland riksdagens dokument: motioner, propositioner, betänkanden, interpellationer, skriftliga frågor och svar, protokoll, SOU, lagar (SFS) m.m. ' +
        'Kombinera fritext (sok) med filter. Utan sok listas de senaste dokumenten som matchar filtren. ' +
        'Svaret innehåller dok_id som används i get_dokument för fulltext, beslut och voteringar. ' +
        'Exempel: motioner om kärnkraft från M → sok="kärnkraft", doktyp=["mot"], parti="M". ' +
        'Vad som sagts i kammaren om ett ämne → sok="…", doktyp=["prot"].',
      inputSchema: {
        sok: z.string().max(200).optional().describe('Fritext som söks i titel och innehåll, t.ex. "kärnkraft" eller "ISK skatt".'),
        doktyp: z
          .array(z.string().max(20))
          .max(10)
          .optional()
          .describe(
            'En eller flera dokumenttyper: mot (motion), prop (proposition), bet (betänkande), ip (interpellation), fr (skriftlig fråga), frs (svar på skriftlig fråga), prot (protokoll), rskr, sou, ds, dir, fpm, sfs, rir. Fler koder: get_referensdata.',
          ),
        subtyp: z.string().max(60).optional().describe('Undertyp, t.ex. "skr" (skrivelse, tillsammans med doktyp prop) eller "Kommittémotion".'),
        rm: riksmote,
        utskott: z.string().max(10).optional().describe('Utskott som behandlar dokumentet, t.ex. FiU, SoU, UbU, JuU.'),
        beteckning: z.string().max(20).optional().describe('Betänkandebeteckning, t.ex. "FiU1" (kombinera med rm).'),
        nummer: z.string().max(10).optional().describe('Dokumentnummer inom riksmötet, t.ex. "39" för motion 2025/26:39.'),
        parti,
        intressent_id: z.string().max(20).optional().describe('Ledamotens id (från search_ledamoter) för dokument som ledamoten står bakom.'),
        from: datum('Tidigaste datum, ÅÅÅÅ-MM-DD.'),
        tom: datum('Senaste datum, ÅÅÅÅ-MM-DD.'),
        sortering: z.enum(['relevans', 'datum']).optional().describe('Standard: relevans när sok anges, annars datum.'),
        ordning: z.enum(['fallande', 'stigande']).optional().describe('Standard: fallande (nyast/mest relevant först).'),
        sida: z.number().int().min(1).max(500).optional().describe('Sidnummer, börjar på 1.'),
        antal: z.number().int().min(1).max(100).optional().describe('Träffar per sida, standard 20.'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchDokument(args)),
  );

  server.registerTool(
    'get_dokument',
    {
      title: 'Hämta riksdagsdokument',
      description:
        'Hämta ett riksdagsdokument med metadata, text och ärendeinformation. Ger undertecknare, motionsyrkanden med utskottets och kammarens beslut, ' +
        'utskottets förslagspunkter med votering_id (använd i get_votering), reservationer, aktiviteter, bilagor (PDF) och relaterade dokument. ' +
        'Långa texter levereras i delar: finns text.next_offset i svaret, skicka det som offset för att läsa vidare.',
      inputSchema: {
        dok_id: z.string().min(3).max(40).describe('Dokumentets id från search_dokument, t.ex. "HD024126" eller "HC01FiU1".'),
        inkludera_text: z.boolean().optional().describe('Sätt false för enbart metadata och beslut. Standard true.'),
        offset: z.number().int().min(0).optional().describe('Teckenposition att börja läsa texten från. Standard 0.'),
        max_tecken: z.number().int().min(500).max(50000).optional().describe('Max antal tecken text per anrop. Standard 8000.'),
      },
      annotations: READ_ONLY,
    },
    ({ dok_id, ...options }) => run(() => getDokument(dok_id, options)),
  );

  server.registerTool(
    'search_ledamoter',
    {
      title: 'Sök riksdagsledamöter',
      description:
        'Sök riksdagsledamöter på namn, parti, valkrets eller utskott. Visar som standard de 349 ledamöter som tjänstgör i kammaren just nu. ' +
        'Statsråd (som är lediga från sin plats) och tidigare ledamöter kommer med när inkludera_tidigare=true; vid namnsökning utan träff utökas sökningen automatiskt. ' +
        'Svaret ger intressent_id som används i get_ledamot, search_anforanden, search_voteringar och search_dokument.',
      inputSchema: {
        namn: z.string().max(80).optional().describe('Hela eller delar av namnet, t.ex. "Magdalena Andersson" eller "Kristersson".'),
        parti,
        valkrets: z.string().max(60).optional().describe('Valkrets, t.ex. "Stockholms kommun" eller "Skåne läns södra".'),
        utskott: z.string().max(10).optional().describe('Utskott som ledamoten sitter i, t.ex. FiU eller UbU.'),
        inkludera_tidigare: z.boolean().optional().describe('Ta med statsråd och tidigare ledamöter. Kräver ytterligare ett filter (namn, parti, valkrets eller utskott).'),
        antal: z.number().int().min(1).max(400).optional().describe('Max antal ledamöter i svaret, standard 50.'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchLedamoter(args)),
  );

  server.registerTool(
    'get_ledamot',
    {
      title: 'Hämta ledamot',
      description:
        'Hämta en ledamots profil: parti, valkrets, status, biografi (utbildning, anställningar, tidigare uppdrag) och uppdrag i riksdag, utskott och regering. ' +
        'Visar pågående uppdrag som standard.',
      inputSchema: {
        intressent_id: z.string().min(5).max(20).describe('Ledamotens id från search_ledamoter, t.ex. "0218878014918".'),
        alla_uppdrag: z.boolean().optional().describe('Ta med avslutade uppdrag. Standard false.'),
      },
      annotations: READ_ONLY,
    },
    ({ intressent_id, alla_uppdrag }) => run(() => getLedamot(intressent_id, alla_uppdrag)),
  );

  server.registerTool(
    'search_anforanden',
    {
      title: 'Lista anföranden i kammaren',
      description:
        'Lista anföranden (tal) i riksdagens kammare, nyast först, filtrerat på riksmöte, parti eller talare. Svaret ger rubriken för debatten men inte själva texten – hämta den med get_anforande. ' +
        'Riksdagens API stöder inte fritextsökning i anföranden: för att hitta debatter om ett ämne, sök protokoll med search_dokument (sok="…", doktyp=["prot"]) eller filtrera här på talare och läs rubrikerna.',
      inputSchema: {
        rm: riksmote,
        parti,
        intressent_id: z.string().max(20).optional().describe('Talarens id från search_ledamoter.'),
        exkludera_repliker: z.boolean().optional().describe('Visa bara huvudanföranden, inte repliker. Standard false.'),
        sida: z.number().int().min(1).max(500).optional().describe('Sidnummer, börjar på 1.'),
        antal: z.number().int().min(1).max(200).optional().describe('Anföranden per sida, standard 20.'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchAnforanden(args)),
  );

  server.registerTool(
    'get_anforande',
    {
      title: 'Hämta anförande',
      description: 'Hämta hela texten till ett anförande i kammaren. Använd dok_id och anforande_nummer från search_anforanden.',
      inputSchema: {
        dok_id: z.string().min(3).max(40).describe('Protokollets id, t.ex. "HD09157".'),
        anforande_nummer: z.union([z.string().max(6), z.number().int().min(1)]).describe('Anförandets nummer i protokollet, t.ex. 121.'),
      },
      annotations: READ_ONLY,
    },
    ({ dok_id, anforande_nummer }) => run(() => getAnforande(dok_id, anforande_nummer)),
  );

  server.registerTool(
    'search_voteringar',
    {
      title: 'Sök röster i voteringar',
      description:
        'Sök i riksdagens voteringsdata. Varje rad är en ledamots röst i en votering. Sätt gruppering för att få summerade röster (ja/nej/avstår/frånvarande) i stället för enskilda röster. ' +
        'Vanliga användningar: hitta alla voteringar för ett betänkande → rm + beteckning + gruppering="votering_id", gå sedan vidare med get_votering. ' +
        'Hur en ledamot röstat → intressent_id (+ rm). Partiernas röster i ett ärende → rm + beteckning (+ punkt) + gruppering="parti". ' +
        'Ange alltid rm eller ett annat filter – utan filter blir svaret godtyckligt.',
      inputSchema: {
        rm: riksmote,
        beteckning: z.string().max(20).optional().describe('Betänkandets beteckning, t.ex. "FiU1" eller "SoU12".'),
        punkt: z.string().max(5).optional().describe('Förslagspunkt i betänkandet, t.ex. "1".'),
        parti,
        valkrets: z.string().max(60).optional().describe('Valkrets, t.ex. "Stockholms kommun".'),
        intressent_id: z.string().max(20).optional().describe('Ledamotens id från search_ledamoter.'),
        rost: z.enum(['Ja', 'Nej', 'Avstår', 'Frånvarande']).optional().describe('Visa bara röster av den här typen.'),
        gruppering: z
          .enum(['votering_id', 'parti', 'valkrets', 'namn', 'bet', 'rm'])
          .optional()
          .describe('Summera rösterna per votering, parti, valkrets, ledamot, betänkande eller riksmöte.'),
        antal: z.number().int().min(1).max(1000).optional().describe('Max antal rader. Standard 50 för enskilda röster, 500 vid gruppering.'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => searchVoteringar(args)),
  );

  server.registerTool(
    'get_votering',
    {
      title: 'Hämta voteringsresultat',
      description:
        'Hämta resultatet av en votering i kammaren: vad den gällde, utfall, totalsiffror och hur varje parti röstade. Sätt inkludera_ledamoter=true för alla 349 ledamöters röster. ' +
        'votering_id fås från search_voteringar (gruppering="votering_id") eller från utskottsforslag i get_dokument.',
      inputSchema: {
        votering_id: z.string().min(30).max(40).describe('Voteringens id (UUID), t.ex. "F465E9EE-4AF1-4AFD-A5B4-4ED263B53F89".'),
        inkludera_ledamoter: z.boolean().optional().describe('Ta med varje ledamots röst. Standard false.'),
      },
      annotations: READ_ONLY,
    },
    ({ votering_id, inkludera_ledamoter }) => run(() => getVotering(votering_id, inkludera_ledamoter)),
  );

  server.registerTool(
    'get_kalender',
    {
      title: 'Riksdagens kalender',
      description:
        'Kommande händelser i riksdagen: debatter, voteringar (beslut), frågestunder, interpellationsdebatter och utskottens sammanträden och utfrågningar. ' +
        'Visar händelser från och med i dag om inget annat anges. Kalendern innehåller planerade händelser och ungefär en månad bakåt – äldre händelser finns inte.',
      inputSchema: {
        from: datum('Första dag, ÅÅÅÅ-MM-DD. Standard: i dag.'),
        tom: datum('Sista dag, ÅÅÅÅ-MM-DD.'),
        organ: z
          .array(z.string().max(10))
          .max(20)
          .optional()
          .describe('Begränsa till kammaren ("kamm"), EU-nämnden ("eun") eller utskott, t.ex. ["FiU","UbU"]. Standard: alla.'),
        aktivitet: z
          .array(z.string().max(5))
          .max(20)
          .optional()
          .describe('Typ av händelse: vo (beslut/votering), ap (debatt om förslag), fs (frågestund), sf (statsministerns frågestund), ip (interpellationsdebatt), pd (partiledardebatt), ou (öppen utfrågning). Fler koder: get_referensdata.'),
        antal: z.number().int().min(1).max(300).optional().describe('Max antal händelser, standard 50.'),
      },
      annotations: READ_ONLY,
    },
    (args) => run(() => getKalender(args, Object.keys(KALENDER_ORGAN))),
  );
}
