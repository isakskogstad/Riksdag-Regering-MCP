#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SERVER_NAME, SERVER_VERSION } from './lib/version.js';
import { createServer } from './server.js';

const args = process.argv.slice(2);

async function main(): Promise<void> {
  if (args.includes('--version') || args.includes('-v')) {
    console.log(SERVER_VERSION);
    return;
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        `${SERVER_NAME} ${SERVER_VERSION}`,
        '',
        'Användning:',
        '  riksdag-regering-mcp           Starta med stdio-transport (för Claude Desktop, Claude Code, Cursor m.fl.)',
        '  riksdag-regering-mcp --http    Starta som HTTP-server (Streamable HTTP på /mcp)',
        '',
        'Miljövariabler för --http:',
        '  PORT           Port, standard 3000',
        '  HOST           Adress att lyssna på, standard 127.0.0.1 (sätt 0.0.0.0 i container)',
        '  ALLOWED_HOSTS  Kommaseparerade värdnamn som godtas i Host-headern',
      ].join('\n'),
    );
    return;
  }

  if (args.includes('--http')) {
    const { startHttpServer } = await import('./http.js');
    startHttpServer(Number(process.env.PORT) || 3000, process.env.HOST || '127.0.0.1');
    return;
  }

  // stdout is reserved for the protocol in stdio mode, so nothing else may be written there.
  await createServer().connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error('Kunde inte starta servern:', error);
  process.exit(1);
});
