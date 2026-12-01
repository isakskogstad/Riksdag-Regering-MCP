import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  DOKUMENTTYPER,
  KALENDER_AKTIVITETER,
  KALENDER_ORGAN,
  PARTIER,
  riksmoteFor,
  today,
  UTSKOTT,
} from '../lib/reference.js';
import { regeringReferens } from '../lib/regeringen.js';
import { READ_ONLY, run } from './shared.js';

export function registerReferensTools(server: McpServer): void {
  server.registerTool(
    'get_referensdata',
    {
      title: 'Koder och referensdata',
      description:
        'Slå upp koder som de andra verktygen använder: dokumenttyper, utskott, partier, kalenderkoder, regeringens dokumenttyper och departement, samt dagens datum och aktuellt riksmöte. ' +
        'Anropa när du är osäker på en kod eller behöver veta vilket riksmöte som pågår.',
      inputSchema: {
        omrade: z
          .enum(['riksdagen', 'regeringen', 'alla'])
          .optional()
          .describe('Vilken del som ska visas. Standard: alla.'),
      },
      annotations: READ_ONLY,
    },
    ({ omrade = 'alla' }) =>
      run(async () => ({
        idag: today(),
        aktuellt_riksmote: riksmoteFor(),
        ...(omrade !== 'regeringen'
          ? {
              riksdagen: {
                dokumenttyper: DOKUMENTTYPER,
                utskott: UTSKOTT,
                partier: PARTIER,
                kalender_organ: KALENDER_ORGAN,
                kalender_aktiviteter: KALENDER_AKTIVITETER,
              },
            }
          : {}),
        ...(omrade !== 'riksdagen' ? { regeringen: await regeringReferens() } : {}),
      })),
  );
}
