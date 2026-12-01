import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache, InputError, NotFoundError } from '../src/lib/http.js';
import {
  clearRegeringCache,
  DEFAULT_TYPER,
  getRegeringDokument,
  REGERING_TYPER,
  regeringStatistik,
  searchRegering,
  toPath,
} from '../src/lib/regeringen.js';
import { mockFetch, requestedUrls } from './helpers.js';

const CODES = {
  '1285': 'Finansdepartementet',
  '1294': 'Utbildningsdepartementet',
  '1293': 'Statsrådsberedningen',
  '2608': 'Elisabeth Svantesson',
  '1274': 'Skatter',
};

const press = [
  { title: 'Ny skola i Kiruna', url: '/pressmeddelanden/2026/11/ny-skola/', published: '2026-11-20', senders: ['1294'], categories: [], summary: 'Regeringen satsar.', attachments: [{ name: 'stor.pdf' }] },
  { title: 'Sänkt skatt på arbete', url: '/pressmeddelanden/2026/10/sankt-skatt/', published: '2026-10-05', updated: '2026-10-06', senders: ['1285', '2608'], categories: ['1274'], summary: 'Förslaget gäller även skola och förskola.' },
  { title: 'Budgeten för 2025', url: '/pressmeddelanden/2025/09/budget/', published: '2025-09-20', senders: ['1285', '1293'], summary: null },
  { title: '', url: '/trasig/', published: '2026-01-01' },
];
const props = [
  { title: 'En ny skollag', url: '/rattsliga-dokument/proposition/2026/03/skollag/', published: '2026-03-10', senders: ['1294'], summary: '' },
];

function routes(extra: Record<string, unknown> = {}) {
  return {
    'api/codes.json': CODES,
    'pressmeddelanden.json': press,
    'rattsliga-dokument/proposition.json': props,
    ...extra,
  };
}

beforeEach(() => {
  clearCache();
  clearRegeringCache();
});
afterEach(() => vi.unstubAllGlobals());

const two = ['pressmeddelanden', 'propositioner'];

describe('type table', () => {
  it('only uses default types that exist', () => {
    for (const key of DEFAULT_TYPER) expect(REGERING_TYPER[key]).toBeDefined();
  });
});

describe('searchRegering', () => {
  it('requires every word, ranks title hits first and then newest first', async () => {
    mockFetch(routes());
    const result = await searchRegering({ sok: 'SKOLA', typer: two });
    expect(result.traffar).toBe(2);
    expect(result.dokument.map((doc) => doc.titel)).toEqual(['Ny skola i Kiruna', 'Sänkt skatt på arbete']);

    const narrower = await searchRegering({ sok: 'skola skatt', typer: two });
    expect(narrower.dokument.map((doc) => doc.titel)).toEqual(['Sänkt skatt på arbete']);
  });

  it('lists the newest documents across types when there is no search text', async () => {
    mockFetch(routes());
    const result = await searchRegering({ typer: two });
    expect(result.dokument.map((doc) => doc.publicerad)).toEqual(['2026-11-20', '2026-10-05', '2026-03-10', '2025-09-20']);
    expect(result.dokument[2].typ).toBe('propositioner');
  });

  it('resolves sender codes into departments, other senders and subjects', async () => {
    mockFetch(routes());
    const result = await searchRegering({ sok: 'sänkt', typer: ['pressmeddelanden'] });
    expect(result.dokument[0]).toEqual({
      titel: 'Sänkt skatt på arbete',
      typ: 'pressmeddelanden',
      publicerad: '2026-10-05',
      uppdaterad: '2026-10-06',
      departement: ['Finansdepartementet'],
      avsandare: ['Elisabeth Svantesson'],
      amnen: ['Skatter'],
      sammanfattning: 'Förslaget gäller även skola och förskola.',
      url: 'https://www.regeringen.se/pressmeddelanden/2026/10/sankt-skatt/',
    });
  });

  it('filters on department name fragment and date range', async () => {
    mockFetch(routes());
    const byDepartment = await searchRegering({ departement: 'finans', typer: two });
    expect(byDepartment.dokument.map((doc) => doc.titel)).toEqual(['Sänkt skatt på arbete', 'Budgeten för 2025']);

    const byDate = await searchRegering({ from: '2026-01-01', tom: '2026-10-31', typer: two });
    expect(byDate.dokument.map((doc) => doc.publicerad)).toEqual(['2026-10-05', '2026-03-10']);
  });

  it('pages with offset and reports when there is more', async () => {
    mockFetch(routes());
    const first = await searchRegering({ typer: two, antal: 3 });
    expect(first).toMatchObject({ traffar: 4, visar: 3, nasta_offset: 3 });
    const second = await searchRegering({ typer: two, antal: 3, offset: 3 });
    expect(second.visar).toBe(1);
    expect(second.nasta_offset).toBeUndefined();
  });

  it('returns an explicit empty list when nothing matches', async () => {
    mockFetch(routes());
    const result = await searchRegering({ sok: 'finnsinte', typer: two });
    expect(result).toMatchObject({ traffar: 0, dokument: [] });
  });

  it('downloads each type once and reuses it for later searches', async () => {
    const mock = mockFetch(routes());
    await searchRegering({ sok: 'skola', typer: two });
    await searchRegering({ sok: 'skatt', typer: two });
    await regeringStatistik({ typer: two }, 'typ');
    expect(requestedUrls(mock).filter((url) => url.endsWith('pressmeddelanden.json'))).toHaveLength(1);
  });

  it('searches the default types when none are given', async () => {
    const mock = mockFetch(routes());
    await searchRegering({ sok: 'skola' });
    const paths = requestedUrls(mock).filter((url) => !url.includes('codes.json'));
    expect(paths).toHaveLength(DEFAULT_TYPER.length);
  });

  it('still answers when one source fails, and says which', async () => {
    mockFetch(routes({ 'rattsliga-dokument/proposition.json': { status: 400 } }));
    const result = await searchRegering({ sok: 'skola', typer: two });
    expect(result.kunde_inte_hamtas).toEqual(['propositioner']);
    expect(result.traffar).toBe(2);
  });

  it('rejects unknown types with the list of valid ones', async () => {
    mockFetch(routes());
    await expect(searchRegering({ typer: ['hittepa'] })).rejects.toThrow(InputError);
    await expect(searchRegering({ typer: ['hittepa'] })).rejects.toThrow(/pressmeddelanden/);
  });
});

describe('regeringStatistik', () => {
  it('counts per department, once for each sending department', async () => {
    mockFetch(routes());
    const result = await regeringStatistik({ typer: two }, 'departement');
    expect(result.antal_dokument).toBe(4);
    expect(result.grupper).toEqual([
      { grupp: 'Finansdepartementet', antal: 2 },
      { grupp: 'Utbildningsdepartementet', antal: 2 },
      { grupp: 'Statsrådsberedningen', antal: 1 },
    ]);
  });

  it('counts per type, largest first', async () => {
    mockFetch(routes());
    const result = await regeringStatistik({ typer: two }, 'typ');
    expect(result.grupper).toEqual([
      { grupp: 'pressmeddelanden', antal: 3 },
      { grupp: 'propositioner', antal: 1 },
    ]);
  });

  it('counts per month and year in chronological order and honours filters', async () => {
    mockFetch(routes());
    const perYear = await regeringStatistik({ typer: two }, 'ar');
    expect(perYear.grupper).toEqual([
      { grupp: '2025', antal: 1 },
      { grupp: '2026', antal: 3 },
    ]);
    const perMonth = await regeringStatistik({ typer: two, sok: 'skola' }, 'manad');
    expect(perMonth.grupper).toEqual([
      { grupp: '2026-10', antal: 1 },
      { grupp: '2026-11', antal: 1 },
    ]);
  });

  it('groups documents without a department under an explicit label', async () => {
    mockFetch(routes({ 'pressmeddelanden.json': [{ title: 'Utan avsändare', url: '/x/', published: '2026-01-01' }] }));
    const result = await regeringStatistik({ typer: ['pressmeddelanden'] }, 'departement');
    expect(result.grupper).toEqual([{ grupp: '(inget departement angivet)', antal: 1 }]);
  });
});

describe('toPath', () => {
  it.each([
    ['https://www.regeringen.se/pressmeddelanden/2026/11/ny-skola/', '/pressmeddelanden/2026/11/ny-skola'],
    ['http://regeringen.se/pressmeddelanden/2026/11/ny-skola', '/pressmeddelanden/2026/11/ny-skola'],
    ['https://g0v.se/pressmeddelanden/2026/11/ny-skola.md', '/pressmeddelanden/2026/11/ny-skola'],
    ['/pressmeddelanden/2026/11/ny-skola/?utm=x#top', '/pressmeddelanden/2026/11/ny-skola'],
    ['pressmeddelanden/2026/11/ny-skola', '/pressmeddelanden/2026/11/ny-skola'],
  ])('normalises %s', (input, expected) => {
    expect(toPath(input)).toBe(expected);
  });

  it('rejects other sites, bare roots and path traversal', () => {
    expect(() => toPath('https://example.com/x')).toThrow(InputError);
    expect(() => toPath('https://www.regeringen.se/')).toThrow(InputError);
    expect(() => toPath('/../etc/passwd')).toThrow(InputError);
  });
});

describe('getRegeringDokument', () => {
  const markdown = `# Ny skola i Kiruna\n\n${'Brödtext med innehåll. '.repeat(60)}`;

  it('fetches the Markdown rendering and returns it in windows', async () => {
    const mock = mockFetch({ '/pressmeddelanden/2026/11/ny-skola.md': markdown });
    const result = await getRegeringDokument('https://www.regeringen.se/pressmeddelanden/2026/11/ny-skola/', 0, 500);
    expect(requestedUrls(mock)[0]).toBe('https://g0v.se/pressmeddelanden/2026/11/ny-skola.md');
    expect(result.titel).toBe('Ny skola i Kiruna');
    expect(result.url).toBe('https://www.regeringen.se/pressmeddelanden/2026/11/ny-skola/');
    expect(result.text.length).toBeLessThanOrEqual(500);
    expect(result.next_offset).toBeGreaterThan(0);

    const rest = await getRegeringDokument('/pressmeddelanden/2026/11/ny-skola/', result.next_offset!, 50_000);
    expect(result.text + rest.text).toBe(markdown.trim());
    expect(rest.next_offset).toBeUndefined();
  });

  it('raises NotFoundError for a missing page or an HTML error page', async () => {
    mockFetch({ '/finns/html.md': '<!DOCTYPE html><html>404</html>' });
    await expect(getRegeringDokument('/finns/inte')).rejects.toBeInstanceOf(NotFoundError);
    await expect(getRegeringDokument('/finns/html')).rejects.toBeInstanceOf(NotFoundError);
  });
});
