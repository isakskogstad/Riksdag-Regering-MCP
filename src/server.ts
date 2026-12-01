import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SERVER_NAME, SERVER_VERSION } from './lib/version.js';
import { registerReferensTools } from './tools/referens.js';
import { registerRegeringenTools } from './tools/regeringen.js';
import { registerRiksdagenTools } from './tools/riksdagen.js';

function instructions(): string {
  return [
    'Öppna data från Sveriges riksdag (data.riksdagen.se) och från regeringen/Regeringskansliet (regeringen.se via g0v.se).',
    '',
    'Arbetsgång: sök först (search_*), hämta sedan detaljer med id:t från svaret (get_*).',
    '- Riksdagsdokument: search_dokument → get_dokument (dok_id). get_dokument ger även beslut och votering_id.',
    '- Voteringar: search_voteringar (gruppering="votering_id") eller get_dokument → get_votering.',
    '- Ledamöter: search_ledamoter → get_ledamot (intressent_id). intressent_id fungerar som filter i övriga riksdagsverktyg.',
    '- Anföranden: search_anforanden → get_anforande. Ämnessökning i debatter görs via search_dokument med doktyp=["prot"].',
    '- Regeringen: search_regering → get_regering_dokument (url). regering_statistik räknar dokument.',
    '- Ett lagstiftningsärendes gång från direktiv och utredning till proposition, riksdagsbeslut och lag: get_lagstiftningskedja (url).',
    '- Enskilda beslutsärenden vid regeringssammanträden: search_regeringsarenden.',
    '- Koder, dagens datum och aktuellt riksmöte: get_referensdata.',
    '',
    'Propositioner finns hos båda källorna: riksdagen har ärendets gång och beslut, regeringen.se har pressmeddelanden och bakgrund.',
    'Ange alltid källa (url eller dok_id) när du återger uppgifter.',
  ].join('\n');
}

export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, title: 'Riksdag & Regering', version: SERVER_VERSION },
    { instructions: instructions() },
  );
  registerRiksdagenTools(server);
  registerRegeringenTools(server);
  registerReferensTools(server);
  return server;
}
