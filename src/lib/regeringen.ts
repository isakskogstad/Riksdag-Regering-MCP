import { fetchJson, fetchText, InputError, NotFoundError, UpstreamError } from './http.js';
import { compact, excerpt, sliceText } from './text.js';

/**
 * Regeringskansliet has no public API. g0v.se mirrors regeringen.se as JSON lists per
 * document type plus a Markdown rendering of every page, refreshed daily.
 */
const G0V = 'https://g0v.se';
const WWW = 'https://www.regeringen.se';
const LIST_TTL = 30 * 60_000;
const CODES_TTL = 6 * 60 * 60_000;
const LOAD_CONCURRENCY = 4;

/** Document type key -> path on g0v.se/regeringen.se. All paths verified to exist. */
export const REGERING_TYPER: Record<string, { path: string; namn: string }> = {
  pressmeddelanden: { path: 'pressmeddelanden', namn: 'Pressmeddelanden' },
  propositioner: { path: 'rattsliga-dokument/proposition', namn: 'Propositioner' },
  skrivelser: { path: 'rattsliga-dokument/skrivelse', namn: 'Skrivelser' },
  lagradsremisser: { path: 'rattsliga-dokument/lagradsremiss', namn: 'Lagrådsremisser' },
  sou: { path: 'rattsliga-dokument/statens-offentliga-utredningar', namn: 'Statens offentliga utredningar (SOU)' },
  ds: { path: 'rattsliga-dokument/departementsserien-och-promemorior', namn: 'Departementsserien och promemorior (Ds)' },
  kommittedirektiv: { path: 'rattsliga-dokument/kommittedirektiv', namn: 'Kommittédirektiv' },
  forordningsmotiv: { path: 'rattsliga-dokument/forordningsmotiv', namn: 'Förordningsmotiv' },
  internationella_overenskommelser: {
    path: 'rattsliga-dokument/sveriges-internationella-overenskommelser',
    namn: 'Sveriges internationella överenskommelser',
  },
  remisser: { path: 'remisser', namn: 'Remisser' },
  regeringsuppdrag: { path: 'regeringsuppdrag', namn: 'Regeringsuppdrag' },
  regeringsarenden: { path: 'regeringsarenden', namn: 'Regeringsärenden' },
  rapporter: { path: 'rapporter', namn: 'Rapporter' },
  tal: { path: 'tal', namn: 'Tal' },
  uttalanden: { path: 'uttalanden', namn: 'Uttalanden' },
  debattartiklar: { path: 'debattartiklar', namn: 'Debattartiklar' },
  artiklar: { path: 'artiklar', namn: 'Artiklar' },
  overenskommelser: { path: 'overenskommelser-och-avtal', namn: 'Överenskommelser och avtal' },
  faktapromemorior: { path: 'faktapromemoria', namn: 'Faktapromemorior (EU-förslag)' },
  informationsmaterial: { path: 'informationsmaterial', namn: 'Informationsmaterial' },
  kommenterade_dagordningar: { path: 'kommenterade-dagordningar', namn: 'Kommenterade dagordningar (EU)' },
  ud_avrader: { path: 'ud-avrader', namn: 'UD:s reseavrådan' },
};

export const REGERING_TYP_KEYS = Object.keys(REGERING_TYPER) as [string, ...string[]];

/** Types searched when the caller does not pick any: the ones people usually mean by "regeringens dokument". */
export const DEFAULT_TYPER = [
  'pressmeddelanden',
  'propositioner',
  'skrivelser',
  'lagradsremisser',
  'sou',
  'ds',
  'kommittedirektiv',
  'remisser',
  'regeringsuppdrag',
  'tal',
  'debattartiklar',
  'artiklar',
];

/** The fields we use from a g0v.se list item. Attachments and shortcuts are dropped on load to keep memory down. */
interface G0vItem {
  title: string;
  url: string;
  published: string;
  updated?: string | null;
  senders?: string[];
  categories?: string[];
  summary?: string | null;
}

async function codes(): Promise<Record<string, string>> {
  const data = await fetchJson<Record<string, string>>(`${G0V}/api/codes.json`, { ttlMs: CODES_TTL });
  return data ?? {};
}

const typeCache = new Map<string, { expires: number; items: Promise<G0vItem[]> }>();

export function clearRegeringCache(): void {
  typeCache.clear();
}

/** The per-type lists are large (up to 30 MB of JSON), so only a slimmed copy is kept in memory. */
function loadType(key: string): Promise<G0vItem[]> {
  const type = REGERING_TYPER[key];
  if (!type) return Promise.reject(new InputError(`Okänd dokumenttyp "${key}". Giltiga: ${REGERING_TYP_KEYS.join(', ')}.`));

  const cached = typeCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.items;

  const url = `${G0V}/${type.path}.json`;
  const items = fetchJson<G0vItem[]>(url, { timeoutMs: 60_000 }).then((data) => {
    if (!Array.isArray(data)) throw new UpstreamError(`g0v.se gav inget tolkbart svar för ${type.namn}`, url);
    return data
      .filter((item) => item?.title && item.url && item.published)
      .map(({ title, url: path, published, updated, senders, categories, summary }) => ({
        title,
        url: path,
        published,
        updated,
        senders,
        categories,
        summary,
      }));
  });
  typeCache.set(key, { expires: Date.now() + LIST_TTL, items });
  items.catch(() => {
    if (typeCache.get(key)?.items === items) typeCache.delete(key);
  });
  return items;
}

const isDepartment = (name: string) => /departementet$|^Statsrådsberedningen$/.test(name);

function present(item: G0vItem, typ: string, codeNames: Record<string, string>) {
  const senders = (item.senders ?? []).map((code) => codeNames[code]).filter(Boolean);
  return {
    titel: item.title,
    typ,
    publicerad: item.published,
    uppdaterad: item.updated ?? undefined,
    departement: senders.filter(isDepartment),
    avsandare: senders.filter((name) => !isDepartment(name)),
    amnen: (item.categories ?? []).map((code) => codeNames[code]).filter(Boolean),
    sammanfattning: excerpt(item.summary),
    url: `${WWW}${item.url}`,
  };
}

export interface RegeringQuery {
  sok?: string;
  typer?: string[];
  departement?: string;
  from?: string;
  tom?: string;
  antal?: number;
  offset?: number;
}

interface Match {
  item: G0vItem;
  typ: string;
  titleHit: boolean;
}

async function collect(query: RegeringQuery): Promise<{ matches: Match[]; codeNames: Record<string, string>; failed: string[] }> {
  const typer = query.typer?.length ? query.typer : DEFAULT_TYPER;
  const tokens = (query.sok ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const departement = query.departement?.toLowerCase();

  const codeNames = await codes();
  // The lists are large, so download a few at a time to keep peak memory down.
  const lists: Array<G0vItem[] | null> = [];
  for (let index = 0; index < typer.length; index += LOAD_CONCURRENCY) {
    const batch = typer.slice(index, index + LOAD_CONCURRENCY).map((typ) =>
      loadType(typ).catch((error: unknown) => (error instanceof InputError ? Promise.reject(error) : null)),
    );
    lists.push(...(await Promise.all(batch)));
  }

  const failed: string[] = [];
  const matches: Match[] = [];
  lists.forEach((list, index) => {
    const typ = typer[index];
    if (!list) {
      failed.push(typ);
      return;
    }
    for (const item of list) {
      if (query.from && item.published < query.from) continue;
      if (query.tom && item.published > query.tom) continue;
      if (departement) {
        const names = (item.senders ?? []).map((code) => (codeNames[code] ?? '').toLowerCase());
        if (!names.some((name) => name.includes(departement))) continue;
      }
      const title = item.title.toLowerCase();
      let titleHit = tokens.length > 0;
      if (tokens.length > 0) {
        const haystack = `${title} ${(item.summary ?? '').toLowerCase()}`;
        if (!tokens.every((token) => haystack.includes(token))) continue;
        titleHit = tokens.every((token) => title.includes(token));
      }
      matches.push({ item, typ, titleHit });
    }
  });
  return { matches, codeNames, failed };
}

export async function searchRegering(query: RegeringQuery) {
  const { matches, codeNames, failed } = await collect(query);
  // Title matches first, then newest first.
  matches.sort(
    (a, b) => Number(b.titleHit) - Number(a.titleHit) || b.item.published.localeCompare(a.item.published),
  );

  const offset = query.offset ?? 0;
  const antal = query.antal ?? 20;
  const page = matches.slice(offset, offset + antal);
  return compact({
    traffar: matches.length,
    visar: page.length,
    offset,
    nasta_offset: offset + antal < matches.length ? offset + antal : undefined,
    kunde_inte_hamtas: failed,
    dokument: page.map(({ item, typ }) => present(item, typ, codeNames)),
  });
}

export type Gruppering = 'departement' | 'typ' | 'manad' | 'ar';

export async function regeringStatistik(query: RegeringQuery, gruppering: Gruppering) {
  const { matches, codeNames, failed } = await collect(query);
  const counts = new Map<string, number>();
  const bump = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);

  for (const { item, typ } of matches) {
    if (gruppering === 'typ') bump(typ);
    else if (gruppering === 'manad') bump(item.published.slice(0, 7));
    else if (gruppering === 'ar') bump(item.published.slice(0, 4));
    else {
      const departments = (item.senders ?? []).map((code) => codeNames[code]).filter((name) => name && isDepartment(name));
      // A document sent by two departments counts once for each.
      if (departments.length === 0) bump('(inget departement angivet)');
      for (const name of departments) bump(name);
    }
  }

  const chronological = gruppering === 'manad' || gruppering === 'ar';
  const grupper = [...counts.entries()]
    .sort(([aKey, aCount], [bKey, bCount]) => (chronological ? aKey.localeCompare(bKey) : bCount - aCount || aKey.localeCompare(bKey, 'sv')))
    .map(([grupp, antal]) => ({ grupp, antal }));

  return compact({
    antal_dokument: matches.length,
    gruppering,
    kunde_inte_hamtas: failed,
    grupper,
  });
}

/** Accept a regeringen.se URL, a g0v.se URL or a bare path and return the site-relative path without trailing slash. */
export function toPath(input: string): string {
  let path = input.trim();
  const match = path.match(/^https?:\/\/(?:www\.)?(?:regeringen\.se|g0v\.se)(\/.*)$/i);
  if (match) path = match[1];
  else if (/^https?:\/\//i.test(path)) {
    throw new InputError('Endast adresser på regeringen.se stöds. Ange url-fältet från search_regering.');
  }
  path = path.split(/[?#]/)[0].replace(/\.(md|json)$/i, '').replace(/\/+$/, '');
  if (!path.startsWith('/')) path = `/${path}`;
  if (path === '/' || path.includes('..')) {
    throw new InputError('Ange hela adressen till dokumentet, t.ex. url-fältet från search_regering.');
  }
  return path;
}

export async function getRegeringDokument(urlOrPath: string, offset = 0, maxTecken = 8000) {
  const path = toPath(urlOrPath);
  const markdown = await fetchText(`${G0V}${path}.md`, { ttlMs: LIST_TTL });
  if (!markdown || /^\s*<!doctype html/i.test(markdown)) {
    throw new NotFoundError(
      `Hittade inget dokument på ${WWW}${path}/. Kontrollera adressen – använd url-fältet från search_regering. Mycket nya sidor kan saknas eftersom g0v.se uppdateras en gång per dygn.`,
    );
  }

  const titleMatch = markdown.match(/^#\s+(.+)$/m);
  return compact({
    titel: titleMatch?.[1].trim(),
    url: `${WWW}${path}/`,
    format: 'markdown',
    ...sliceText(markdown.trim(), offset, maxTecken),
  });
}

export async function regeringReferens() {
  const codeNames = await codes();
  const departement = [...new Set(Object.values(codeNames).filter(isDepartment))].sort((a, b) => a.localeCompare(b, 'sv'));
  const status = await fetchJson<{ latest_updated?: string; items?: number }>(`${G0V}/api/latest_updated.json`, {
    ttlMs: 10 * 60_000,
  });
  return {
    typer: Object.fromEntries(Object.entries(REGERING_TYPER).map(([key, value]) => [key, value.namn])),
    standardtyper_vid_sokning: DEFAULT_TYPER,
    departement,
    senast_uppdaterad: status?.latest_updated,
    antal_dokument: status?.items,
  };
}
