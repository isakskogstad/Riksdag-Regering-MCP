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
  arendeforteckningar: { path: 'arendeforteckningar', namn: 'Ärendeförteckningar (regeringssammanträden t.o.m. 2024)' },
  bistandsstrategier: { path: 'strategier-for-internationellt-bistand', namn: 'Strategier för internationellt bistånd' },
  mr_granskningar: { path: 'internationella-mr-granskningar-av-sverige', namn: 'Internationella MR-granskningar av Sverige' },
  sakrad: { path: 'sakrad', namn: 'Sakråd' },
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
  /** Official designation, e.g. "Prop. 2026/27:20", "SOU 2025:113" or "Dir. 2025:62". */
  id?: string | null;
  /** Ids of the legislative chains (api/chains.json) the document is part of. */
  chains?: string[];
}

async function codes(): Promise<Record<string, string>> {
  const data = await fetchJson<Record<string, string>>(`${G0V}/api/codes.json`, { ttlMs: CODES_TTL });
  return data ?? {};
}

const typeCache = new Map<string, { expires: number; items: Promise<G0vItem[]> }>();

export function clearRegeringCache(): void {
  typeCache.clear();
  derivedCache.clear();
}

const derivedCache = new Map<string, { expires: number; value: Promise<unknown> }>();

/** Cache a slimmed, derived structure instead of the raw download. A failed load is not kept. */
function derived<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = derivedCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as Promise<T>;
  const value = load();
  derivedCache.set(key, { expires: Date.now() + ttlMs, value });
  value.catch(() => {
    if (derivedCache.get(key)?.value === value) derivedCache.delete(key);
  });
  return value;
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
      .map(({ title, url: path, published, updated, senders, categories, summary, id, chains }) => ({
        title,
        url: path,
        published,
        updated,
        senders,
        categories,
        summary,
        id,
        chains: chains?.length ? chains : undefined,
      }));
  });
  typeCache.set(key, { expires: Date.now() + LIST_TTL, items });
  items.catch(() => {
    if (typeCache.get(key)?.items === items) typeCache.delete(key);
  });
  return items;
}

/** "Prop.  2025/26:7" and "prop 2025/26:7" compare equal. */
const designationKey = (value: string) => value.toLowerCase().replace(/[\s.]+/g, '');

const isDepartment = (name: string) => /departementet$|^Statsrådsberedningen$/.test(name);

function present(item: G0vItem, typ: string, codeNames: Record<string, string>) {
  const senders = (item.senders ?? []).map((code) => codeNames[code]).filter(Boolean);
  return {
    titel: item.title,
    beteckning: item.id ?? undefined,
    typ,
    publicerad: item.published,
    uppdaterad: item.updated ?? undefined,
    departement: senders.filter(isDepartment),
    avsandare: senders.filter((name) => !isDepartment(name)),
    amnen: (item.categories ?? []).map((code) => codeNames[code]).filter(Boolean),
    sammanfattning: excerpt(item.summary),
    url: `${WWW}${item.url}`,
    har_lagstiftningskedja: item.chains ? true : undefined,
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
  // Designations are written inconsistently upstream ("Prop. 2025/26:19", "Prop 2025/26:19", "prop.  2025/26:7").
  const designationQuery = designationKey(query.sok ?? '');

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
        const designationHit = designationQuery.length >= 5 && designationKey(item.id ?? '') === designationQuery;
        if (designationHit) {
          // An exact designation ("prop. 2025/26:195") is as precise as a title hit.
          titleHit = true;
        } else {
          const haystack = `${title} ${(item.id ?? '').toLowerCase()} ${(item.summary ?? '').toLowerCase()}`;
          if (!tokens.every((token) => haystack.includes(token))) continue;
          titleHit = tokens.every((token) => title.includes(token));
        }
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

// ---------------------------------------------------------------------------------------------
// Legislative chains: g0v.se links the documents of one legislative matter, from committee
// directive to act, including the Riksdag's decision and EU steps.
// ---------------------------------------------------------------------------------------------

interface ChainDocument {
  url: string;
  title?: string;
  date?: string;
  inferred?: boolean;
}
interface Chain {
  phases?: Array<{
    name?: string;
    ongoing?: boolean;
    actors?: Array<{ name?: string; stages?: Array<{ type?: string; name?: string; documents?: ChainDocument[] }> }>;
  }>;
}

/** Stage types that are not category codes in api/codes.json. */
const STAGE_NAMES: Record<string, string> = {
  riksdagsbeslut: 'Riksdagsbeslut',
  sfs: 'Svensk författningssamling (SFS)',
  'eu-direktiv': 'EU-direktiv',
  'eu-forordning': 'EU-förordning',
  'eu-rambeslut': 'EU-rambeslut',
};

const MAX_CHAINS = 5;
const isExternal = (url: string) => /^https?:\/\//i.test(url);
const chainKey = (url: string) => url.replace(/\/+$/, '').toLowerCase();

function loadChains(): Promise<{ chains: Record<string, Chain>; byPath: Map<string, string[]> }> {
  const url = `${G0V}/api/chains.json`;
  return derived('chains', CODES_TTL, async () => {
    const data = await fetchJson<{ chains?: Record<string, Chain> }>(url, { timeoutMs: 60_000 });
    const chains = data?.chains;
    if (!chains || typeof chains !== 'object') throw new UpstreamError('g0v.se gav inga tolkbara lagstiftningskedjor', url);
    const byPath = new Map<string, string[]>();
    for (const [id, chain] of Object.entries(chains)) {
      for (const phase of chain.phases ?? []) {
        for (const actor of phase.actors ?? []) {
          for (const stage of actor.stages ?? []) {
            for (const document of stage.documents ?? []) {
              if (!document?.url || isExternal(document.url)) continue;
              const key = chainKey(document.url);
              const ids = byPath.get(key);
              if (!ids) byPath.set(key, [id]);
              else if (!ids.includes(id)) ids.push(id);
            }
          }
        }
      }
    }
    return { chains, byPath };
  });
}

/** Which list a regeringen.se path belongs to, so titles can be looked up for chain documents. */
function typeOfPath(path: string): string | undefined {
  let best: string | undefined;
  for (const [key, type] of Object.entries(REGERING_TYPER)) {
    if (path.startsWith(`/${type.path}/`) && (!best || type.path.length > REGERING_TYPER[best].path.length)) best = key;
  }
  return best;
}

export async function getLagstiftningskedja(urlOrPath: string) {
  const path = toPath(urlOrPath);
  const { chains, byPath } = await loadChains();
  const ids = byPath.get(chainKey(path));
  if (!ids?.length) {
    throw new NotFoundError(
      `${WWW}${path}/ ingår inte i någon lagstiftningskedja. Kedjor finns främst för kommittédirektiv, SOU, Ds, remisser, lagrådsremisser och propositioner – i search_regering markeras de med har_lagstiftningskedja.`,
    );
  }
  const selected = ids.slice(0, MAX_CHAINS).map((id) => chains[id]);

  // The chains only carry URLs for regeringen.se documents, so titles come from the type lists.
  const needed = new Set<string>();
  for (const chain of selected) {
    for (const phase of chain.phases ?? []) {
      for (const actor of phase.actors ?? []) {
        for (const stage of actor.stages ?? []) {
          for (const document of stage.documents ?? []) {
            const typ = isExternal(document.url) ? undefined : typeOfPath(document.url);
            if (typ) needed.add(typ);
          }
        }
      }
    }
  }
  const lookup = new Map<string, G0vItem>();
  const codeNames = await codes();
  await Promise.all(
    [...needed].map(async (typ) => {
      const items = await loadType(typ).catch(() => [] as G0vItem[]);
      for (const item of items) lookup.set(chainKey(item.url), item);
    }),
  );

  const describe = (document: ChainDocument) => {
    if (isExternal(document.url)) {
      return { titel: document.title, datum: document.date, url: document.url, harledd: document.inferred || undefined };
    }
    const item = lookup.get(chainKey(document.url));
    return {
      titel: item?.title ?? document.title,
      beteckning: item?.id ?? undefined,
      datum: item?.published ?? document.date,
      url: `${WWW}${document.url.replace(/\/+$/, '')}/`,
      harledd: document.inferred || undefined,
      efterfragat: chainKey(document.url) === chainKey(path) || undefined,
    };
  };

  return compact({
    url: `${WWW}${path}/`,
    antal_kedjor: ids.length,
    visar: selected.length,
    kedjor: selected.map((chain) => ({
      faser: (chain.phases ?? []).map((phase) => ({
        fas: phase.name,
        pagaende: phase.ongoing || undefined,
        aktorer: (phase.actors ?? []).map((actor) => ({
          aktor: actor.name,
          steg: (actor.stages ?? []).map((stage) => ({
            steg: (stage.type && (codeNames[stage.type] ?? STAGE_NAMES[stage.type])) || stage.name || stage.type,
            dokument: (stage.documents ?? []).filter((document) => document?.url).map(describe),
          })),
        })),
      })),
    })),
  });
}

// ---------------------------------------------------------------------------------------------
// Government matters: the individual items on the agenda of the weekly government meetings.
// ---------------------------------------------------------------------------------------------

interface RawArende {
  source?: string;
  department?: string | null;
  minister?: string | null;
  title?: string | null;
  agenda_number?: string | null;
  journal_ids?: string[] | null;
  responsible_official?: string | null;
  meeting_date?: string | null;
}

export interface ArendeQuery {
  sok?: string;
  departement?: string;
  statsrad?: string;
  diarienummer?: string;
  from?: string;
  tom?: string;
  antal?: number;
  offset?: number;
}

function loadArenden(): Promise<RawArende[]> {
  const url = `${G0V}/api/regeringsarenden.json`;
  return derived('arenden', LIST_TTL, async () => {
    const data = await fetchJson<RawArende[]>(url, { timeoutMs: 60_000 });
    if (!Array.isArray(data)) throw new UpstreamError('g0v.se gav inga tolkbara regeringsärenden', url);
    return data
      .filter((item) => item?.title)
      .map(({ source, department, minister, title, agenda_number, journal_ids, responsible_official, meeting_date }) => ({
        source,
        department,
        minister,
        title,
        agenda_number,
        journal_ids,
        responsible_official,
        meeting_date,
      }));
  });
}

export async function searchRegeringsarenden(query: ArendeQuery) {
  const all = await loadArenden();
  const tokens = (query.sok ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const departement = query.departement?.toLowerCase();
  const statsrad = query.statsrad?.toLowerCase();
  const diarienummer = query.diarienummer?.toLowerCase().replace(/\s+/g, '');

  const matches = all.filter((item) => {
    const date = item.meeting_date ?? '';
    if (query.from && date < query.from) return false;
    if (query.tom && (!date || date > query.tom)) return false;
    if (departement && !(item.department ?? '').toLowerCase().includes(departement)) return false;
    if (statsrad && !(item.minister ?? '').toLowerCase().includes(statsrad)) return false;
    if (diarienummer && !(item.journal_ids ?? []).some((id) => id.toLowerCase().includes(diarienummer))) return false;
    if (tokens.length > 0) {
      const title = (item.title ?? '').toLowerCase();
      if (!tokens.every((token) => title.includes(token))) return false;
    }
    return true;
  });
  matches.sort((a, b) => (b.meeting_date ?? '').localeCompare(a.meeting_date ?? ''));

  const dates = all.map((item) => item.meeting_date ?? '').filter(Boolean);
  const offset = query.offset ?? 0;
  const antal = query.antal ?? 20;
  const page = matches.slice(offset, offset + antal);
  return compact({
    traffar: matches.length,
    visar: page.length,
    offset,
    nasta_offset: offset + antal < matches.length ? offset + antal : undefined,
    tacker_sammantraden: dates.length ? { from: dates.reduce((a, b) => (a < b ? a : b)), tom: dates.reduce((a, b) => (a > b ? a : b)) } : undefined,
    arenden: page.map((item) => ({
      arende: item.title,
      sammantrade: item.meeting_date,
      departement: item.department,
      statsrad: item.minister,
      arendenummer: item.agenda_number,
      diarienummer: item.journal_ids,
      handlaggare: item.responsible_official,
      forteckning: item.source ? `${WWW}${item.source}` : undefined,
    })),
  });
}
