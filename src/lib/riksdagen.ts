import { fetchJson, InputError, NotFoundError, UpstreamError } from './http.js';
import { normalizeRiksmote, today } from './reference.js';
import { asArray, compact, excerpt, htmlToText, sliceText, toInt, type TextSlice } from './text.js';

const BASE = 'https://data.riksdagen.se';
const LIST_TTL = 60_000;
// Document responses carry the full HTML and can be several MB each, so they are only kept
// long enough to page through one document.
const ITEM_TTL = 2 * 60_000;

type Params = Record<string, string | number | boolean | string[] | undefined>;
type Raw = Record<string, any>;

export function buildUrl(path: string, params: Params): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item));
  }
  query.set('utformat', 'json');
  return `${BASE}/${path}?${query}`;
}

async function getList(path: string, params: Params, root: string): Promise<Raw> {
  const url = buildUrl(path, params);
  const data = await fetchJson<Raw>(url, { ttlMs: LIST_TTL });
  const list = data?.[root];
  if (!list) {
    // The API answers unknown codes and malformed values with an HTML page instead of JSON.
    throw new UpstreamError('Riksdagens API gav inget tolkbart svar. Det beror oftast på ett ogiltigt värde (t.ex. en okänd kod) – kontrollera parametrarna mot get_referensdata', url);
  }
  return list;
}

/** Human-readable page on riksdagen.se; the site redirects this short form to the canonical address. */
const pageUrl = (dokId: string | undefined) =>
  dokId ? `https://www.riksdagen.se/sv/dokument-och-lagar/dokument/_${dokId}/` : undefined;
const rm = (value: string | undefined) => (value ? normalizeRiksmote(value) : undefined);
const dateOnly = (value: string | undefined) => value?.slice(0, 10);

// ---------------------------------------------------------------------------
// Dokument
// ---------------------------------------------------------------------------

export interface DokumentQuery {
  sok?: string;
  doktyp?: string[];
  subtyp?: string;
  rm?: string;
  utskott?: string;
  beteckning?: string;
  nummer?: string;
  parti?: string;
  intressent_id?: string;
  from?: string;
  tom?: string;
  sortering?: 'relevans' | 'datum';
  ordning?: 'fallande' | 'stigande';
  sida?: number;
  antal?: number;
}

export async function searchDokument(query: DokumentQuery) {
  const sortByRelevance = (query.sortering ?? (query.sok ? 'relevans' : 'datum')) === 'relevans';
  const list = await getList(
    'dokumentlista/',
    {
      sok: query.sok,
      doktyp: query.doktyp?.join(','),
      subtyp: query.subtyp,
      rm: rm(query.rm),
      org: query.utskott,
      bet: query.beteckning,
      nr: query.nummer,
      parti: query.parti,
      iid: query.intressent_id,
      from: query.from,
      tom: query.tom,
      sort: sortByRelevance ? 'rel' : 'datum',
      sortorder: query.ordning === 'stigande' ? 'asc' : 'desc',
      p: query.sida ?? 1,
      sz: query.antal ?? 20,
    },
    'dokumentlista',
  );

  const sida = toInt(list['@sida'], 1);
  const sidor = toInt(list['@sidor']);
  return compact({
    traffar: toInt(list['@traffar']),
    sida,
    sidor,
    nasta_sida: sida < sidor ? sida + 1 : undefined,
    dokument: asArray<Raw>(list.dokument).map((doc) => ({
      dok_id: doc.dok_id,
      titel: doc.titel,
      undertitel: doc.undertitel,
      doktyp: doc.doktyp,
      subtyp: doc.subtyp !== doc.doktyp ? doc.subtyp : undefined,
      rm: doc.rm,
      beteckning: doc.beteckning,
      datum: dateOnly(doc.datum),
      organ: doc.organ,
      status: doc.status,
      sammanfattning: excerpt(doc.notis || doc.summary),
      url: pageUrl(doc.dok_id),
    })),
  });
}

export interface DokumentOptions {
  inkludera_text?: boolean;
  offset?: number;
  max_tecken?: number;
}

export async function getDokument(dokId: string, options: DokumentOptions = {}) {
  const id = dokId.trim();
  const data = await fetchJson<Raw>(`${BASE}/dokumentstatus/${encodeURIComponent(id)}.json`, { ttlMs: ITEM_TTL });
  const status = data?.dokumentstatus;
  if (!status?.dokument) {
    throw new NotFoundError(
      `Hittade inget riksdagsdokument med dok_id "${id}". Använd search_dokument för att hitta rätt dok_id (t.ex. "HD024126").`,
    );
  }

  const doc: Raw = status.dokument;
  const uppgifter: Record<string, string> = {};
  for (const item of asArray<Raw>(status.dokuppgift?.uppgift)) {
    if (item.text) uppgifter[item.namn || item.kod] = excerpt(item.text, 600) ?? '';
  }

  let text: TextSlice | undefined;
  let textNote: string | undefined;
  if (options.inkludera_text !== false) {
    const full = htmlToText(doc.html);
    if (full) text = sliceText(full, options.offset ?? 0, options.max_tecken ?? 8000);
    else textNote = 'Dokumentet saknar text i API:et – se bilagor (ofta PDF).';
  }

  return compact({
    dok_id: doc.dok_id,
    titel: doc.titel,
    undertitel: doc.subtitel,
    typrubrik: doc.typrubrik,
    doktyp: doc.doktyp,
    subtyp: doc.subtyp !== doc.doktyp ? doc.subtyp : undefined,
    rm: doc.rm,
    beteckning: doc.beteckning,
    datum: dateOnly(doc.datum),
    organ: doc.organ,
    status: doc.status,
    url: pageUrl(doc.dok_id),
    undertecknare: asArray<Raw>(status.dokintressent?.intressent).map((person) => ({
      namn: person.namn,
      parti: person.partibet,
      roll: person.roll,
      intressent_id: person.intressent_id,
    })),
    uppgifter,
    // Motions: the individual proposals (yrkanden) and how the committee and chamber decided.
    forslag: asArray<Raw>(status.dokforslag?.forslag).map((item) => ({
      nummer: item.nummer,
      lydelse: excerpt(item.lydelse, 500),
      utskottet: item.utskottet,
      kammaren: item.kammaren,
      behandlas_i: item.behandlas_i,
    })),
    // Committee reports: one entry per decision point, with the votering_id when the chamber voted.
    utskottsforslag: asArray<Raw>(status.dokutskottsforslag?.utskottsforslag).map((item) => ({
      punkt: item.punkt,
      rubrik: item.rubrik,
      forslag: excerpt(item.forslag, 500),
      beslutstyp: item.beslutstyp,
      votering_id: item.votering_id || undefined,
      reservation_partier: String(item.motforslag_partier ?? '').replace(/"/g, '') || undefined,
    })),
    aktiviteter: asArray<Raw>(status.dokaktivitet?.aktivitet).map((item) => ({
      namn: item.namn,
      datum: dateOnly(item.datum),
      status: item.status,
    })),
    bilagor: asArray<Raw>(status.dokbilaga?.bilaga).map((item) => ({
      titel: item.titel || item.filnamn,
      filtyp: item.filtyp,
      url: item.fil_url,
    })),
    relaterade_dokument: asArray<Raw>(status.dokreferens?.referens)
      .slice(0, 25)
      .map((item) => ({
        typ: item.referenstyp,
        dok_id: item.ref_dok_id,
        doktyp: item.ref_dok_typ,
        titel: item.ref_dok_titel,
        undertitel: item.ref_dok_subtitel,
      })),
    text,
    text_saknas: textNote,
  });
}

// ---------------------------------------------------------------------------
// Ledamöter
// ---------------------------------------------------------------------------

export interface LedamotQuery {
  namn?: string;
  parti?: string;
  valkrets?: string;
  utskott?: string;
  inkludera_tidigare?: boolean;
  antal?: number;
}

const fullName = (person: Raw) => `${person.tilltalsnamn} ${person.efternamn}`.trim();

function summarisePerson(person: Raw) {
  return {
    intressent_id: person.intressent_id,
    namn: fullName(person),
    parti: person.parti,
    valkrets: person.valkrets,
    status: person.status,
    fodd_ar: person.fodd_ar,
    kon: person.kon,
    bild_url: person.bild_url_192,
  };
}

async function personlista(params: Params): Promise<Raw[]> {
  const list = await getList('personlista/', params, 'personlista');
  return asArray<Raw>(list.person);
}

export async function searchLedamoter(query: LedamotQuery) {
  if (query.inkludera_tidigare && !query.namn && !query.parti && !query.valkrets && !query.utskott) {
    throw new InputError(
      'inkludera_tidigare=true utan andra filter skulle hämta flera tusen personer. Ange även namn, parti, valkrets eller utskott.',
    );
  }

  const tokens = (query.namn ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const matchesAll = (person: Raw) => {
    const name = fullName(person).toLowerCase();
    return tokens.every((token) => name.includes(token));
  };

  const find = async (everyone: boolean): Promise<Raw[]> => {
    const base: Params = {
      parti: query.parti,
      valkrets: query.valkrets,
      org: query.utskott,
      // Without rdlstatus the API returns the 349 members currently serving in the chamber.
      // "samtliga" adds ministers on leave from their seat and everyone who has left.
      rdlstatus: everyone ? 'samtliga' : undefined,
    };
    if (tokens.length === 0) return personlista(base);
    // The API only matches first name and last name separately, so query on one and filter on the rest.
    const bySurname = (await personlista({ ...base, enamn: tokens[tokens.length - 1] })).filter(matchesAll);
    if (bySurname.length > 0) return bySurname;
    return (await personlista({ ...base, fnamn: tokens[0] })).filter(matchesAll);
  };

  let everyone = query.inkludera_tidigare ?? false;
  let people = await find(everyone);
  let widened = false;
  if (people.length === 0 && tokens.length > 0 && !everyone) {
    // A named person who is not serving right now is most often a minister or a former member.
    everyone = true;
    widened = true;
    people = await find(true);
  }

  people.sort((a, b) => String(a.sorteringsnamn).localeCompare(String(b.sorteringsnamn), 'sv'));
  const limit = query.antal ?? 50;
  return compact({
    traffar: people.length,
    visar: Math.min(limit, people.length),
    urval: everyone
      ? 'tjänstgörande ledamöter, statsråd och tidigare ledamöter'
      : 'ledamöter som tjänstgör i kammaren nu (statsråd och tidigare ledamöter ingår inte)',
    notering: widened && people.length > 0 ? 'Ingen tjänstgörande ledamot matchade namnet, så sökningen utökades.' : undefined,
    ledamoter: people.slice(0, limit).map(summarisePerson),
  });
}

export async function getLedamot(intressentId: string, allaUppdrag = false) {
  const id = intressentId.trim();
  const people = await personlista({ iid: id, rdlstatus: 'samtliga' });
  const person = people[0];
  if (!person) {
    throw new NotFoundError(
      `Hittade ingen ledamot med intressent_id "${id}". Använd search_ledamoter för att slå upp rätt id.`,
    );
  }

  const now = today();
  const uppdrag = asArray<Raw>(person.personuppdrag?.uppdrag)
    .map((item) => ({
      organ: item.organ_kod,
      roll: item.roll_kod,
      typ: item.typ,
      status: item.status,
      from: dateOnly(item.from),
      tom: dateOnly(item.tom),
      beskrivning: asArray<string>(item.uppgift).filter(Boolean).join(' '),
    }))
    .sort((a, b) => String(b.from).localeCompare(String(a.from)));
  const current = uppdrag.filter((item) => !item.tom || item.tom >= now);

  const biografi: Record<string, string> = {};
  for (const item of asArray<Raw>(person.personuppgift?.uppgift)) {
    if (item.typ === 'bilder') continue;
    const value = asArray<string>(item.uppgift).filter(Boolean).join(' ');
    if (value) biografi[item.kod] = value;
  }

  return compact({
    ...summarisePerson(person),
    bild_url: person.bild_url_max,
    biografi,
    uppdrag: allaUppdrag ? uppdrag : current,
    antal_uppdrag_totalt: uppdrag.length,
    tips: !allaUppdrag && uppdrag.length > current.length ? 'Sätt alla_uppdrag=true för historiska uppdrag.' : undefined,
  });
}

// ---------------------------------------------------------------------------
// Anföranden
// ---------------------------------------------------------------------------

export interface AnforandeQuery {
  rm?: string;
  parti?: string;
  intressent_id?: string;
  exkludera_repliker?: boolean;
  sida?: number;
  antal?: number;
}

export async function searchAnforanden(query: AnforandeQuery) {
  const antal = query.antal ?? 20;
  const sida = query.sida ?? 1;
  const list = await getList(
    'anforandelista/',
    {
      rm: rm(query.rm),
      parti: query.parti,
      iid: query.intressent_id,
      anftyp: query.exkludera_repliker ? 'Nej' : undefined,
      p: sida,
      sz: antal,
    },
    'anforandelista',
  );
  const items = asArray<Raw>(list.anforande);
  return compact({
    visar: items.length,
    sida,
    // The API reports no total, so a full page means there may be more.
    nasta_sida: items.length === antal ? sida + 1 : undefined,
    anforanden: items.map((item) => ({
      dok_id: item.dok_id,
      anforande_nummer: item.anforande_nummer,
      datum: dateOnly(item.dok_datum),
      talare: item.talare,
      parti: item.parti,
      intressent_id: item.intressent_id,
      debatt: item.avsnittsrubrik,
      aktivitet: item.kammaraktivitet,
      replik: item.replik === 'Y',
      behandlat_dok_id: item.rel_dok_id,
      url: item.protokoll_url_www,
    })),
  });
}

export async function getAnforande(dokId: string, nummer: string | number) {
  const key = `${dokId.trim()}-${String(nummer).trim()}`;
  const data = await fetchJson<Raw>(`${BASE}/anforande/${encodeURIComponent(key)}/json`, { ttlMs: ITEM_TTL });
  const item = data?.anforande;
  if (!item?.anforande_id) {
    throw new NotFoundError(
      `Hittade inget anförande "${key}". dok_id ska vara protokollets id (t.ex. "HD09157") och anforande_nummer talarens nummer i protokollet – båda finns i svaret från search_anforanden.`,
    );
  }
  return compact({
    dok_id: item.dok_id,
    anforande_nummer: item.anforande_nummer,
    datum: dateOnly(item.dok_datum),
    protokoll: item.dok_titel,
    talare: item.talare,
    parti: item.parti,
    intressent_id: item.intressent_id,
    debatt: item.avsnittsrubrik,
    aktivitet: item.kammaraktivitet,
    replik: item.replik === 'Y',
    behandlat_dok_id: item.rel_dok_id,
    url: item.protokoll_url_www,
    text: htmlToText(item.anforandetext),
  });
}

// ---------------------------------------------------------------------------
// Voteringar
// ---------------------------------------------------------------------------

export interface VoteringQuery {
  rm?: string;
  beteckning?: string;
  punkt?: string;
  parti?: string;
  valkrets?: string;
  intressent_id?: string;
  rost?: 'Ja' | 'Nej' | 'Avstår' | 'Frånvarande';
  gruppering?: 'votering_id' | 'parti' | 'valkrets' | 'namn' | 'bet' | 'rm';
  antal?: number;
}

interface Tally {
  ja: number;
  nej: number;
  avstar: number;
  franvarande: number;
}

const tallyFromGroup = (row: Raw): Tally => ({
  ja: toInt(row.Ja),
  nej: toInt(row.Nej),
  avstar: toInt(row['Avstår']),
  franvarande: toInt(row['Frånvarande']),
});

export async function searchVoteringar(query: VoteringQuery) {
  const antal = query.antal ?? (query.gruppering ? 500 : 50);
  const list = await getList(
    'voteringlista/',
    {
      rm: rm(query.rm),
      bet: query.beteckning,
      punkt: query.punkt,
      parti: query.parti,
      valkrets: query.valkrets,
      iid: query.intressent_id,
      rost: query.rost,
      gruppering: query.gruppering,
      sz: antal,
    },
    'voteringlista',
  );
  const rows = asArray<Raw>(list.votering);

  if (query.gruppering) {
    const field = query.gruppering;
    return compact({
      gruppering: field,
      antal_grupper: rows.length,
      // Counts are number of individual votes cast, summed over every vote matching the filter.
      grupper: rows.map((row) => ({ [field]: row[field], ...tallyFromGroup(row) })),
    });
  }

  return compact({
    visar: rows.length,
    roster: rows.map((row) => ({
      votering_id: row.votering_id,
      rm: row.rm,
      beteckning: row.beteckning,
      punkt: row.punkt,
      datum: dateOnly(row.datum ?? row.systemdatum),
      namn: row.namn,
      parti: row.parti,
      valkrets: row.valkrets,
      intressent_id: row.intressent_id,
      rost: row.rost,
      avser: row.avser,
    })),
  });
}

export async function getVotering(voteringId: string, inkluderaLedamoter = false) {
  const id = voteringId.trim().toUpperCase();
  const data = await fetchJson<Raw>(`${BASE}/votering/${encodeURIComponent(id)}/json`, { ttlMs: ITEM_TTL });
  const votes = asArray<Raw>(data?.votering?.dokvotering?.votering);
  if (votes.length === 0) {
    throw new NotFoundError(
      `Hittade ingen votering med id "${voteringId}". votering_id fås från search_voteringar eller från utskottsforslag i get_dokument.`,
    );
  }

  const doc: Raw = data!.votering.dokument ?? {};
  const first = votes[0];
  const empty = (): Tally => ({ ja: 0, nej: 0, avstar: 0, franvarande: 0 });
  const keyFor = (rost: string): keyof Tally | undefined =>
    ({ Ja: 'ja', Nej: 'nej', Avstår: 'avstar', Frånvarande: 'franvarande' } as const)[rost];

  const totalt = empty();
  const perParti = new Map<string, Tally>();
  for (const vote of votes) {
    const key = keyFor(vote.rost);
    if (!key) continue;
    totalt[key] += 1;
    const party = perParti.get(vote.parti) ?? empty();
    party[key] += 1;
    perParti.set(vote.parti, party);
  }

  return {
    votering_id: first.votering_id,
    titel: doc.titel,
    behandlat_dok_id: first.dok_id,
    rm: first.rm,
    beteckning: first.beteckning,
    punkt: first.punkt,
    avser: first.avser,
    datum: dateOnly(first.datum),
    utfall: totalt.ja > totalt.nej ? 'Ja' : totalt.nej > totalt.ja ? 'Nej' : 'Lika',
    totalt,
    per_parti: [...perParti.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'sv'))
      .map(([parti, tally]) => ({ parti, ...tally })),
    ...(inkluderaLedamoter
      ? {
          ledamoter: votes.map((vote) => ({
            namn: vote.namn,
            parti: vote.parti,
            valkrets: vote.valkrets,
            rost: vote.rost,
            intressent_id: vote.intressent_id,
          })),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Kalender
// ---------------------------------------------------------------------------

export interface KalenderQuery {
  from?: string;
  tom?: string;
  organ?: string[];
  aktivitet?: string[];
  antal?: number;
}

/** "20261203T143000" -> "2026-12-03 14:30" */
function calendarTime(value: string | undefined): string | undefined {
  const match = value?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}` : undefined;
}

export async function getKalender(query: KalenderQuery, defaultOrgan: string[]) {
  const from = query.from ?? today();
  const tom = query.tom;
  // The endpoint answers with an HTML form unless at least one organ or activity is given,
  // and it ignores date parameters, so dates are filtered here.
  const organ = query.organ?.length || query.aktivitet?.length ? query.organ : defaultOrgan;
  const list = await getList('kalender/', { org: organ, akt: query.aktivitet }, 'kalenderlista');

  const events = asArray<Raw>(list.kalender)
    .map((event) => ({
      start: calendarTime(event.DTSTART),
      slut: calendarTime(event.DTEND),
      titel: event.SUMMARY,
      plats: event.LOCATION,
      kategorier: event.CATEGORIES,
      tidsangivelse: event.XRDDTSTARTSTATUS,
      beskrivning: excerpt(
        asArray<string>(event.DESCRIPTION).join('\n').replace(/\\n/g, '\n').replace(/\\([,;])/g, '$1'),
        400,
      ),
      rm: event.XRDRM,
    }))
    .filter((event) => {
      const day = event.start?.slice(0, 10);
      return day !== undefined && day >= from && (!tom || day <= tom);
    })
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));

  const limit = query.antal ?? 50;
  return compact({
    period: { from, tom },
    traffar: events.length,
    visar: Math.min(limit, events.length),
    handelser: events.slice(0, limit),
  });
}
