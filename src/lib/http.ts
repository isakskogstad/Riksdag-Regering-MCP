import { REPO_URL, SERVER_NAME, SERVER_VERSION } from './version.js';

/** Error raised when an upstream API (Riksdagen or g0v.se) fails or returns something unusable. */
export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'UpstreamError';
  }
}

/** Error raised when the arguments cannot be used as given; the message tells the model how to fix the call. */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

/** Error raised when the caller asked for something that does not exist. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface FetchOptions {
  /** Cache lifetime in milliseconds. 0 disables caching. */
  ttlMs?: number;
  timeoutMs?: number;
  retries?: number;
}

const USER_AGENT = `${SERVER_NAME}/${SERVER_VERSION} (+${REPO_URL})`;
const MAX_CACHE_ENTRIES = 150;
const DEFAULT_TIMEOUT_MS = 25_000;

interface CacheEntry {
  expires: number;
  value: Promise<unknown>;
}

const cache = new Map<string, CacheEntry>();

export function clearCache(): void {
  cache.clear();
}

function remember<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  if (ttlMs <= 0) return load();
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.value as Promise<T>;

  const value = load();
  cache.set(key, { expires: now + ttlMs, value });
  // Never keep a failed request around.
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url: string, accept: string, options: FetchOptions): Promise<Response> {
  const retries = options.retries ?? 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(400 * 2 ** (attempt - 1));
    try {
      const response = await fetch(url, {
        headers: { Accept: accept, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new UpstreamError(`Källan svarade ${response.status}`, url, response.status);
        await response.body?.cancel().catch(() => undefined);
        continue;
      }
      return response;
    } catch (error) {
      const reason = error instanceof Error && error.name === 'TimeoutError' ? 'tog för lång tid' : 'kunde inte nås';
      lastError = new UpstreamError(`Källan ${reason}`, url);
    }
  }
  throw lastError;
}

/** Fetch a URL as text. Returns null on 404 so callers can give a specific message. */
export function fetchText(url: string, options: FetchOptions = {}): Promise<string | null> {
  return remember(`text:${url}`, options.ttlMs ?? 0, async () => {
    const response = await request(url, 'text/plain, text/markdown, text/html, */*', options);
    if (response.status === 404) return null;
    if (!response.ok) throw new UpstreamError(`Källan svarade ${response.status}`, url, response.status);
    return response.text();
  });
}

/** Fetch a URL as JSON. Returns null on 404 or when the body is not JSON (Riksdagen answers some bad queries with HTML). */
export function fetchJson<T = unknown>(url: string, options: FetchOptions = {}): Promise<T | null> {
  return remember(`json:${url}`, options.ttlMs ?? 0, async () => {
    const response = await request(url, 'application/json', options);
    if (response.status === 404) return null;
    if (!response.ok) throw new UpstreamError(`Källan svarade ${response.status}`, url, response.status);
    const body = await response.text();
    try {
      return JSON.parse(body) as T;
    } catch {
      return null;
    }
  });
}
