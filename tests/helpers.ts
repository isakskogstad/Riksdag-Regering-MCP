import { vi } from 'vitest';

type Reply = unknown | { status: number; body?: string } | Error;

/**
 * Replace global fetch with a stub that answers from the first route whose key is contained in the URL.
 * Returns the mock so tests can inspect which URLs were requested.
 */
export function mockFetch(routes: Record<string, Reply | (() => Reply)>) {
  const mock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const key = Object.keys(routes).find((candidate) => url.includes(candidate));
    if (!key) return new Response('not found', { status: 404 });
    const route = routes[key];
    const reply = typeof route === 'function' ? (route as () => Reply)() : route;
    if (reply instanceof Error) throw reply;
    if (reply && typeof reply === 'object' && 'status' in reply && typeof reply.status === 'number') {
      return new Response((reply as { body?: string }).body ?? '', { status: reply.status });
    }
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status: 200 });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

export const requestedUrls = (mock: ReturnType<typeof mockFetch>) => mock.mock.calls.map((call) => String(call[0]));
