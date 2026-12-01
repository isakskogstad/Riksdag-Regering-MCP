/** Static reference data: codes accepted by the upstream APIs, verified against data.riksdagen.se. */

export const DOKUMENTTYPER: Record<string, string> = {
  mot: 'Motion',
  prop: 'Proposition (skrivelser har subtyp "skr")',
  bet: 'Betänkande',
  ip: 'Interpellation',
  fr: 'Skriftlig fråga',
  frs: 'Svar på skriftlig fråga',
  prot: 'Protokoll från kammaren',
  rskr: 'Riksdagsskrivelse',
  yttr: 'Yttrande',
  sou: 'Statens offentliga utredningar',
  ds: 'Departementsserien',
  dir: 'Kommittédirektiv',
  fpm: 'Fakta-pm om EU-förslag',
  sfs: 'Svensk författningssamling',
  rir: 'Riksrevisionens granskningsrapport',
  rfr: 'Rapport från riksdagen',
  urf: 'Utredning från Riksdagsförvaltningen',
  'kf-lista': 'EU-nämndens kallelse och föredragningslista',
  eunprot: 'EU-nämndens uppteckningar',
};

export const UTSKOTT: Record<string, string> = {
  AU: 'Arbetsmarknadsutskottet',
  CU: 'Civilutskottet',
  FiU: 'Finansutskottet',
  FöU: 'Försvarsutskottet',
  JuU: 'Justitieutskottet',
  KU: 'Konstitutionsutskottet',
  KrU: 'Kulturutskottet',
  MJU: 'Miljö- och jordbruksutskottet',
  NU: 'Näringsutskottet',
  SkU: 'Skatteutskottet',
  SfU: 'Socialförsäkringsutskottet',
  SoU: 'Socialutskottet',
  TU: 'Trafikutskottet',
  UbU: 'Utbildningsutskottet',
  UU: 'Utrikesutskottet',
  UFöU: 'Sammansatta utrikes- och försvarsutskottet',
  EUN: 'EU-nämnden',
};

export const PARTIER: Record<string, string> = {
  S: 'Socialdemokraterna',
  M: 'Moderaterna',
  SD: 'Sverigedemokraterna',
  C: 'Centerpartiet',
  V: 'Vänsterpartiet',
  KD: 'Kristdemokraterna',
  L: 'Liberalerna',
  MP: 'Miljöpartiet',
  '-': 'Partilös (utan partibeteckning)',
};

/** Organ codes accepted by the calendar API (note: differs slightly from document organ codes). */
export const KALENDER_ORGAN: Record<string, string> = {
  kamm: 'Kammaren (alla händelser)',
  AU: 'Arbetsmarknadsutskottet',
  CU: 'Civilutskottet',
  eun: 'EU-nämnden',
  FiU: 'Finansutskottet',
  FöU: 'Försvarsutskottet',
  JuU: 'Justitieutskottet',
  KU: 'Konstitutionsutskottet',
  KrU: 'Kulturutskottet',
  MjU: 'Miljö- och jordbruksutskottet',
  NU: 'Näringsutskottet',
  SkU: 'Skatteutskottet',
  SfU: 'Socialförsäkringsutskottet',
  SoU: 'Socialutskottet',
  TU: 'Trafikutskottet',
  UbU: 'Utbildningsutskottet',
  UU: 'Utrikesutskottet',
  UFöU: 'Sammansatta utrikes- och försvarsutskottet',
};

export const KALENDER_AKTIVITETER: Record<string, string> = {
  ad: 'Aktuell debatt',
  al: 'Allmänpolitisk debatt',
  vo: 'Beslut (votering)',
  bl: 'Bordläggning av ärenden',
  bu: 'Budgetdebatt',
  ap: 'Debatt om förslag',
  dv: 'Debatt om vårpropositionen',
  fs: 'Frågestund',
  ar: 'Information från regeringen / återrapportering',
  ip: 'Interpellationsdebatt',
  pd: 'Partiledardebatt',
  rf: 'Regeringsförklaring',
  ro: 'Riksmötets öppnande',
  sf: 'Statsministerns frågestund',
  sd: 'Särskild debatt',
  ud: 'Utrikespolitisk debatt',
  va: 'Val',
  ou: 'Öppen utfrågning',
  st: 'Öppet sammanträde',
  os: 'Öppet samråd',
  se: 'Seminarium',
  pk: 'Presskonferens',
};

const stockholmDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });

/** Today's date in Sweden as YYYY-MM-DD, regardless of the time zone the server runs in. */
export function today(now: Date = new Date()): string {
  return stockholmDate.format(now);
}

/**
 * The riksmöte (parliamentary year) that a date belongs to, e.g. "2026/27".
 * A riksmöte opens in September, so January–August belong to the one that started the previous year.
 */
export function riksmoteFor(now: Date = new Date()): string {
  const [year, month] = today(now).split('-').map(Number);
  const start = month >= 9 ? year : year - 1;
  return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Accept "2025/26", "2025/2026", "202526" or "2025-26" and return the canonical "2025/26". */
export function normalizeRiksmote(input: string): string {
  const match = input.trim().match(/^(\d{4})\s*[/\-–]?\s*(\d{2}|\d{4})$/);
  if (!match) return input.trim();
  return `${match[1]}/${match[2].slice(-2)}`;
}
