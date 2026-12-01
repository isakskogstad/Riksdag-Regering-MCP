import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache, fetchJson, fetchText, UpstreamError } from '../src/lib/http.js';
import { mockFetch } from './helpers.js';

beforeEach(() => {
  clearCache();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Run a promise to completion while fast-forwarding the retry back-off timers. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const guarded = promise.catch((error: unknown) => {
    throw error;
  });
  guarded.catch(() => undefined);
  await vi.runAllTimersAsync();
  return guarded;
}

describe('fetchJson', () => {
  it('parses JSON and identifies itself with a User-Agent', async () => {
    const mock = mockFetch({ '/ok': { hello: 'world' } });
    await expect(settle(fetchJson('https://example.test/ok'))).resolves.toEqual({ hello: 'world' });
    const headers = (mock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/^riksdag-regering-mcp\/\d/);
  });

  it('returns null for 404 and for the HTML pages Riksdagen sends on bad queries', async () => {
    mockFetch({ '/html': '<form>inte json</form>' });
    await expect(settle(fetchJson('https://example.test/missing'))).resolves.toBeNull();
    await expect(settle(fetchJson('https://example.test/html'))).resolves.toBeNull();
  });

  it('retries on server errors and then succeeds', async () => {
    let attempts = 0;
    const mock = mockFetch({ '/flaky': () => (++attempts < 3 ? { status: 503 } : { ok: true }) });
    await expect(settle(fetchJson('https://example.test/flaky'))).resolves.toEqual({ ok: true });
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('gives up with an UpstreamError that carries the status and URL', async () => {
    const mock = mockFetch({ '/down': { status: 500 } });
    const error = await settle(fetchJson('https://example.test/down')).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(500);
    expect((error as UpstreamError).url).toBe('https://example.test/down');
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('reports network failures as UpstreamError', async () => {
    mockFetch({ '/net': new TypeError('fetch failed') });
    await expect(settle(fetchJson('https://example.test/net', { retries: 0 }))).rejects.toThrow(/kunde inte nås/);
  });

  it('does not retry client errors', async () => {
    const mock = mockFetch({ '/bad': { status: 400 } });
    await expect(settle(fetchJson('https://example.test/bad'))).rejects.toBeInstanceOf(UpstreamError);
    expect(mock).toHaveBeenCalledTimes(1);
  });
});

describe('caching', () => {
  it('serves repeated requests from cache within the TTL and refetches after it', async () => {
    const mock = mockFetch({ '/cached': { n: 1 } });
    await settle(fetchJson('https://example.test/cached', { ttlMs: 1000 }));
    await settle(fetchJson('https://example.test/cached', { ttlMs: 1000 }));
    expect(mock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1500);
    await settle(fetchJson('https://example.test/cached', { ttlMs: 1000 }));
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('never caches a failure', async () => {
    let fail = true;
    mockFetch({ '/recover': () => (fail ? { status: 400 } : { ok: true }) });
    await expect(settle(fetchJson('https://example.test/recover', { ttlMs: 60_000 }))).rejects.toBeInstanceOf(UpstreamError);
    fail = false;
    await expect(settle(fetchJson('https://example.test/recover', { ttlMs: 60_000 }))).resolves.toEqual({ ok: true });
  });

  it('does not cache when no TTL is given', async () => {
    const mock = mockFetch({ '/fresh': 'text' });
    await settle(fetchText('https://example.test/fresh'));
    await settle(fetchText('https://example.test/fresh'));
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
