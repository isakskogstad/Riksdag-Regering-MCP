import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache } from '../src/lib/http.js';
import { clearRegeringCache } from '../src/lib/regeringen.js';
import { SERVER_VERSION } from '../src/lib/version.js';
import { createServer } from '../src/server.js';
import { mockFetch } from './helpers.js';
import packageJson from '../package.json' with { type: 'json' };
import serverJson from '../server.json' with { type: 'json' };

let client: Client;

beforeEach(async () => {
  clearCache();
  clearRegeringCache();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverTransport);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  vi.unstubAllGlobals();
});

const textOf = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as Array<{ text: string }>)[0].text;

describe('server metadata', () => {
  it('uses one version everywhere', () => {
    expect(client.getServerVersion()?.version).toBe(SERVER_VERSION);
    expect(packageJson.version).toBe(SERVER_VERSION);
    expect(serverJson.version).toBe(SERVER_VERSION);
    expect(serverJson.packages[0].version).toBe(SERVER_VERSION);
    expect(serverJson.packages[0].identifier).toBe(packageJson.name);
    expect(serverJson.name).toBe(packageJson.mcpName);
  });

  it('gives the model instructions that mention every tool by its real name', async () => {
    const instructions = client.getInstructions() ?? '';
    const { tools } = await client.listTools();
    const names = new Set(tools.map((tool) => tool.name));
    const mentioned = instructions.match(/\b(?:search|get|regering)_[a-z_]+/g) ?? [];
    expect(mentioned.length).toBeGreaterThan(8);
    for (const name of mentioned) expect(names, `instructions mention unknown tool ${name}`).toContain(name);
  });
});

describe('tools', () => {
  it('exposes the documented tool set', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        'get_anforande',
        'get_dokument',
        'get_kalender',
        'get_lagstiftningskedja',
        'get_ledamot',
        'get_referensdata',
        'get_regering_dokument',
        'get_votering',
        'regering_statistik',
        'search_anforanden',
        'search_dokument',
        'search_ledamoter',
        'search_regering',
        'search_regeringsarenden',
        'search_voteringar',
      ].sort(),
    );
  });

  it('describes every tool and parameter and marks all tools read-only', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description!.length, tool.name).toBeGreaterThan(60);
      expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true });
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, { description?: string }>;
      for (const [name, schema] of Object.entries(properties)) {
        expect(schema.description, `${tool.name}.${name}`).toBeTruthy();
      }
    }
  });

  it('keeps the tool list small enough to load cheaply', async () => {
    const { tools } = await client.listTools();
    expect(JSON.stringify(tools).length).toBeLessThan(25_000);
  });

  it('returns results as JSON text', async () => {
    mockFetch({
      'dokumentlista/': { dokumentlista: { '@traffar': '1', '@sida': '1', '@sidor': '1', dokument: { dok_id: 'HD0239', titel: 'Kärnkraft', doktyp: 'mot' } } },
    });
    const result = await client.callTool({ name: 'search_dokument', arguments: { sok: 'kärnkraft' } });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toMatchObject({ traffar: 1, dokument: [{ dok_id: 'HD0239' }] });
  });

  it('reports a missing document as a tool error with guidance, not a protocol error', async () => {
    mockFetch({});
    const result = await client.callTool({ name: 'get_dokument', arguments: { dok_id: 'FINNSINTE' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/search_dokument/);
  });

  it('reports an upstream outage as a tool error that names the source', async () => {
    mockFetch({ 'voteringlista/': { status: 400 } });
    const result = await client.callTool({ name: 'search_voteringar', arguments: { rm: '2025/26' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/data\.riksdagen\.se/);
    expect(textOf(result)).toMatch(/Felet kommer från datakällan/);
  });

  it('rejects malformed arguments before calling any API', async () => {
    const mock = mockFetch({});
    const badDate = await client.callTool({ name: 'search_dokument', arguments: { from: '1 december' } });
    expect(badDate.isError).toBe(true);
    const badRm = await client.callTool({ name: 'search_voteringar', arguments: { rm: 'i fjol' } });
    expect(badRm.isError).toBe(true);
    const badType = await client.callTool({ name: 'search_regering', arguments: { typer: ['hittepa'] } });
    expect(badType.isError).toBe(true);
    expect(mock).not.toHaveBeenCalled();
  });

  it('serves static reference data without any network access', async () => {
    const mock = mockFetch({});
    const result = await client.callTool({ name: 'get_referensdata', arguments: { omrade: 'riksdagen' } });
    const data = JSON.parse(textOf(result));
    expect(data.aktuellt_riksmote).toMatch(/^\d{4}\/\d{2}$/);
    expect(data.riksdagen.dokumenttyper.mot).toBe('Motion');
    expect(data.regeringen).toBeUndefined();
    expect(mock).not.toHaveBeenCalled();
  });
});
