import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { SERVER_NAME, SERVER_VERSION } from './lib/version.js';
import { createServer } from './server.js';

const methodNotAllowed = (_req: Request, res: Response) => {
  res.status(405).set('Allow', 'POST').json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. This server is stateless: use POST /mcp.' },
    id: null,
  });
};

/**
 * Streamable HTTP transport in stateless mode: every request gets a fresh server and transport,
 * so the service scales horizontally and needs no session storage.
 */
export function startHttpServer(port: number, host: string): void {
  const extraHosts = (process.env.ALLOWED_HOSTS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  // Loopback names stay allowed so the container health check keeps working when ALLOWED_HOSTS is set.
  const allowedHosts = extraHosts.length > 0 ? [...extraHosts, '127.0.0.1', 'localhost', '[::1]'] : undefined;
  const app = createMcpExpressApp({ host, allowedHosts });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', name: SERVER_NAME, version: SERVER_VERSION });
  });

  app.post('/mcp', async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP request failed:', error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  });
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  // Express passes a bind error (e.g. port in use) to this callback instead of throwing.
  const listener = app.listen(port, host, (error?: Error) => {
    if (error) {
      console.error(`Kunde inte lyssna på ${host}:${port}:`, error.message);
      process.exit(1);
    }
    console.error(`${SERVER_NAME} ${SERVER_VERSION} lyssnar på http://${host}:${port}/mcp`);
  });

  // Node runs as PID 1 in the container and would otherwise ignore the stop signal.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      listener.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }
}
