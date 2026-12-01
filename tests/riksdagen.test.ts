import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache, InputError, NotFoundError, UpstreamError } from '../src/lib/http.js';
import {
  buildUrl,
  getAnforande,
  getDokument,
  getKalender,
  getLedamot,
  getVotering,
  searchAnforanden,
  searchDokument,
  searchLedamoter,
  searchVoteringar,
} from '../src/lib/riksdagen.js';
import { mockFetch, requestedUrls } from './helpers.js';

beforeEach(() => clearCache());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const query = (url: string) => new URL(url).searchParams;

describe('buildUrl', () => {
  it('skips empty values, repeats arrays and always asks for JSON', () => {
    const url = buildUrl('kalender/', { org: ['kamm', 'FiU'], akt: undefined, sz: 5, tom: '' });
    expect(url).toBe('https://data.riksdagen.se/kalender/?org=kamm&org=FiU&sz=5&utformat=json');
  });
});

describe('searchDokument', () => {
  const page = {
    dokumentlista: {
      '@traffar': '62',
      '@sida': '1',
      '@sidor': '13',
      dokument: [
        {
          dok_id: 'HD0239',
          titel: 'Fleråriga ingenjörsutbildningar inom kärnkraft',
          undertitel: 'av Josef Fransson (SD)',
          doktyp: 'mot',
          subtyp: 'Enskild motion',
          rm: '2025/26',
          beteckning: '39',
          datum: '2025-09-10',
          organ: 'UbU',
          notis: 'Motion till <mark>riksdagen</mark>\n 2025/26:39',
          dokument_url_html: '//data.riksdagen.se/dokument/HD0239.html',
        },
      ],
    },
  };

  it('maps parameters to the names the API actually honours', async () => {
    const mock = mockFetch({ 'dokumentlista/': page });
    await searchDokument({
      sok: 'kärnkraft',
      doktyp: ['mot', 'prop'],
      rm: '2025/2026',
      utskott: 'UbU',
      beteckning: 'UbU3',
      nummer: '39',
      intressent_id: '123',
      from: '2025-09-01',
      tom: '2025-12-31',
      sida: 2,
      antal: 5,
    });
    const params = query(requestedUrls(mock)[0]);
    expect(Object.fromEntries(params)).toEqual({
      sok: 'kärnkraft',
      doktyp: 'mot,prop',
      rm: '2025/26',
      org: 'UbU',
      bet: 'UbU3',
      nr: '39',
      iid: '123',
      from: '2025-09-01',
      tom: '2025-12-31',
      sort: 'rel',
      sortorder: 'desc',
      p: '2',
      sz: '5',
      utformat: 'json',
    });
  });

  it('sorts by date when there is no search text', async () => {
    const mock = mockFetch({ 'dokumentlista/': page });
    await searchDokument({ doktyp: ['bet'], ordning: 'stigande' });
    const params = query(requestedUrls(mock)[0]);
    expect(params.get('sort')).toBe('datum');
    expect(params.get('sortorder')).toBe('asc');
  });

  it('returns a compact list with paging information and clean summaries', async () => {
    mockFetch({ 'dokumentlista/': page });
    const result = await searchDokument({ sok: 'kärnkraft' });
    expect(result).toMatchObject({ traffar: 62, sida: 1, sidor: 13, nasta_sida: 2 });
    expect(result.dokument[0]).toEqual({
      dok_id: 'HD0239',
      titel: 'Fleråriga ingenjörsutbildningar inom kärnkraft',
      undertitel: 'av Josef Fransson (SD)',
      doktyp: 'mot',
      subtyp: 'Enskild motion',
      rm: '2025/26',
      beteckning: '39',
      datum: '2025-09-10',
      organ: 'UbU',
      sammanfattning: 'Motion till riksdagen 2025/26:39',
      url: 'https://www.riksdagen.se/sv/dokument-och-lagar/dokument/_HD0239/',
    });
  });

  it('handles zero hits and the last page', async () => {
    mockFetch({ 'dokumentlista/': { dokumentlista: { '@traffar': '0', '@sida': '1', '@sidor': '0' } } });
    const result = await searchDokument({ sok: 'finnsinte' });
    expect(result.traffar).toBe(0);
    expect(result.nasta_sida).toBeUndefined();
    expect(result.dokument).toEqual([]);
  });

  it('raises UpstreamError when the API answers with something that is not a document list', async () => {
    mockFetch({ 'dokumentlista/': '<html>fel</html>' });
    await expect(searchDokument({ sok: 'x' })).rejects.toBeInstanceOf(UpstreamError);
  });
});

describe('getDokument', () => {
  const status = {
    dokumentstatus: {
      dokument: {
        dok_id: 'HC01FiU1',
        titel: 'Statens budget 2025 – Rambeslutet',
        doktyp: 'bet',
        subtyp: 'bet',
        rm: '2024/25',
        beteckning: 'FiU1',
        datum: '2024-11-22 00:00:00',
        organ: 'FiU',
        html: `<p>${'Betänkandets text. '.repeat(100)}</p>`,
      },
      dokuppgift: { uppgift: [{ kod: 'x', namn: 'Riksdagens beslut', text: 'Kammaren biföll utskottets förslag.' }, { kod: 'tom', namn: 'Tom', text: '' }] },
      // A single proposal arrives as an object, not an array.
      dokutskottsforslag: {
        utskottsforslag: {
          punkt: '1',
          rubrik: 'Riktlinjer',
          forslag: 'Riksdagen godk&auml;nner riktlinjerna.<BR/>',
          beslutstyp: 'röstning',
          votering_id: 'f465e9ee-4af1-4afd-a5b4-4ed263b53f89',
          motforslag_partier: '"S"',
        },
      },
      dokbilaga: { bilaga: { titel: 'Betänkandet', filtyp: 'pdf', fil_url: 'https://data.riksdagen.se/fil/X' } },
    },
  };

  it('returns decisions, attachments and the first window of text', async () => {
    mockFetch({ 'dokumentstatus/HC01FiU1.json': status });
    const result = await getDokument('HC01FiU1', { max_tecken: 500 });
    expect(result.datum).toBe('2024-11-22');
    expect(result.subtyp).toBeUndefined();
    expect(result.uppgifter).toEqual({ 'Riksdagens beslut': 'Kammaren biföll utskottets förslag.' });
    expect(result.utskottsforslag).toEqual([
      {
        punkt: '1',
        rubrik: 'Riktlinjer',
        forslag: 'Riksdagen godkänner riktlinjerna.',
        beslutstyp: 'röstning',
        votering_id: 'f465e9ee-4af1-4afd-a5b4-4ed263b53f89',
        reservation_partier: 'S',
      },
    ]);
    expect(result.bilagor).toEqual([{ titel: 'Betänkandet', filtyp: 'pdf', url: 'https://data.riksdagen.se/fil/X' }]);
    expect(result.text!.text.length).toBeLessThanOrEqual(500);
    expect(result.text!.next_offset).toBeGreaterThan(0);
    expect(result.text!.text).not.toContain('<p>');
  });

  it('omits the text when asked to', async () => {
    mockFetch({ 'dokumentstatus/HC01FiU1.json': status });
    const result = await getDokument('HC01FiU1', { inkludera_text: false });
    expect(result.text).toBeUndefined();
    expect(result.text_saknas).toBeUndefined();
  });

  it('says so when a document has no text in the API', async () => {
    mockFetch({ 'dokumentstatus/PDFONLY.json': { dokumentstatus: { dokument: { dok_id: 'PDFONLY', titel: 'Bara pdf' } } } });
    const result = await getDokument('PDFONLY');
    expect(result.text_saknas).toMatch(/bilagor/);
  });

  it('explains how to find a valid id when the document does not exist', async () => {
    mockFetch({});
    await expect(getDokument('FINNSINTE')).rejects.toThrow(NotFoundError);
    await expect(getDokument('FINNSINTE')).rejects.toThrow(/search_dokument/);
  });
});

describe('searchLedamoter', () => {
  const person = (tilltalsnamn: string, efternamn: string, parti = 'S') => ({
    intressent_id: `${tilltalsnamn}-${efternamn}`,
    tilltalsnamn,
    efternamn,
    sorteringsnamn: `${efternamn},${tilltalsnamn}`,
    parti,
    valkrets: 'Stockholms län',
    status: 'Tjänstgörande riksdagsledamot',
    personuppdrag: { uppdrag: [] },
  });

  it('lists current members by default and sorts them by surname', async () => {
    const mock = mockFetch({ 'personlista/': { personlista: { person: [person('Örjan', 'Öberg'), person('Anna', 'Ahl')] } } });
    const result = await searchLedamoter({ parti: 'S', utskott: 'FiU' });
    const params = query(requestedUrls(mock)[0]);
    expect(params.get('rdlstatus')).toBeNull();
    expect(params.get('org')).toBe('FiU');
    expect(result.urval).toMatch(/tjänstgör i kammaren nu/);
    expect(result.ledamoter.map((p) => p.namn)).toEqual(['Anna Ahl', 'Örjan Öberg']);
  });

  it('searches on surname and filters on the remaining name parts', async () => {
    const mock = mockFetch({
      'enamn=andersson': { personlista: { person: [person('Magdalena', 'Andersson'), person('Johan', 'Andersson')] } },
    });
    const result = await searchLedamoter({ namn: 'Magdalena Andersson' });
    expect(requestedUrls(mock)).toHaveLength(1);
    expect(result.ledamoter.map((p) => p.namn)).toEqual(['Magdalena Andersson']);
  });

  it('falls back to first name when the surname search finds nothing', async () => {
    const mock = mockFetch({
      'enamn=ulrika': { personlista: { '@hits': '0' } },
      // One hit comes back as a bare object.
      'fnamn=ulrika': { personlista: { person: person('Ulrika', 'Westerlund', 'MP') } },
    });
    const result = await searchLedamoter({ namn: 'Ulrika' });
    expect(requestedUrls(mock)).toHaveLength(2);
    expect(result.ledamoter[0].namn).toBe('Ulrika Westerlund');
    expect(result.notering).toBeUndefined();
  });

  it('widens a name search to ministers and former members when nobody serving matches', async () => {
    const mock = mockFetch({
      'rdlstatus=samtliga&enamn=kristersson': { personlista: { person: { ...person('Ulf', 'Kristersson', 'M'), status: 'Statsminister' } } },
      'personlista/': { personlista: { '@hits': '0' } },
    });
    const result = await searchLedamoter({ namn: 'Kristersson' });
    expect(result.ledamoter).toMatchObject([{ namn: 'Ulf Kristersson', status: 'Statsminister' }]);
    expect(result.urval).toMatch(/statsråd och tidigare/);
    expect(result.notering).toMatch(/utökades/);
    // Serving members by surname, then by first name, then everyone by surname.
    expect(requestedUrls(mock)).toHaveLength(3);
  });

  it('does not widen a search that has no name', async () => {
    const mock = mockFetch({ 'personlista/': { personlista: { '@hits': '0' } } });
    const result = await searchLedamoter({ parti: 'XX' });
    expect(result).toMatchObject({ traffar: 0, ledamoter: [] });
    expect(requestedUrls(mock)).toHaveLength(1);
  });

  it('refuses to download every member since 1990', async () => {
    const mock = mockFetch({});
    await expect(searchLedamoter({ inkludera_tidigare: true })).rejects.toBeInstanceOf(InputError);
    expect(mock).not.toHaveBeenCalled();
  });

  it('respects the limit but reports the full count', async () => {
    mockFetch({ 'personlista/': { personlista: { person: [person('A', 'A'), person('B', 'B'), person('C', 'C')] } } });
    const result = await searchLedamoter({ antal: 2 });
    expect(result).toMatchObject({ traffar: 3, visar: 2 });
    expect(result.ledamoter).toHaveLength(2);
  });
});

describe('getLedamot', () => {
  const lofven = {
    personlista: {
      person: {
        intressent_id: '0218878014918',
        tilltalsnamn: 'Stefan',
        efternamn: 'Löfven',
        parti: 'S',
        bild_url_192: 'small.jpg',
        bild_url_max: 'max.jpg',
        personuppdrag: {
          uppdrag: [
            { organ_kod: 'kam', roll_kod: 'Riksdagsledamot', typ: 'kammaruppdrag', from: '2014-09-29', tom: '2018-09-24', uppgift: [''] },
            { organ_kod: 'FiU', roll_kod: 'Ledamot', typ: 'uppdrag', from: '2026-10-01', tom: '2099-01-01 23:59:00', uppgift: ['Finansutskottet'] },
          ],
        },
        personuppgift: {
          uppgift: [
            { kod: 'HarBild', typ: 'bilder', uppgift: ['true'] },
            { kod: 'Utbildning', typ: 'biografi', uppgift: ['Svetsutbildning.'] },
          ],
        },
      },
    },
  };

  it('shows only ongoing assignments by default and hints at the rest', async () => {
    mockFetch({ 'personlista/': lofven });
    const result = await getLedamot('0218878014918');
    expect(result.namn).toBe('Stefan Löfven');
    expect(result.bild_url).toBe('max.jpg');
    expect(result.biografi).toEqual({ Utbildning: 'Svetsutbildning.' });
    expect(result.uppdrag).toEqual([
      { organ: 'FiU', roll: 'Ledamot', typ: 'uppdrag', from: '2026-10-01', tom: '2099-01-01', beskrivning: 'Finansutskottet' },
    ]);
    expect(result.antal_uppdrag_totalt).toBe(2);
    expect(result.tips).toMatch(/alla_uppdrag/);
  });

  it('includes history on request, newest first', async () => {
    mockFetch({ 'personlista/': lofven });
    const result = await getLedamot('0218878014918', true);
    expect(result.uppdrag!.map((item) => item.from)).toEqual(['2026-10-01', '2014-09-29']);
    expect(result.tips).toBeUndefined();
  });

  it('looks among former members too', async () => {
    const mock = mockFetch({ 'personlista/': lofven });
    await getLedamot('0218878014918');
    expect(query(requestedUrls(mock)[0]).get('rdlstatus')).toBe('samtliga');
  });

  it('raises NotFoundError for an unknown id', async () => {
    mockFetch({ 'personlista/': { personlista: { '@hits': '0' } } });
    await expect(getLedamot('000')).rejects.toThrow(/search_ledamoter/);
  });
});

describe('anföranden', () => {
  const speech = (nr: string) => ({
    dok_id: 'HD09157',
    anforande_nummer: nr,
    dok_datum: '2026-08-13',
    talare: 'Camilla Hansén (MP)',
    parti: 'MP',
    avsnittsrubrik: 'Skärpta villkor för friskolesektorn',
    replik: nr === '2' ? 'Y' : 'N',
  });

  it('signals a next page only when the page is full', async () => {
    mockFetch({ 'anforandelista/': { anforandelista: { anforande: [speech('1'), speech('2')] } } });
    const full = await searchAnforanden({ antal: 2 });
    expect(full.nasta_sida).toBe(2);
    expect(full.anforanden.map((item) => item.replik)).toEqual([false, true]);

    clearCache();
    const partial = await searchAnforanden({ antal: 5 });
    expect(partial.nasta_sida).toBeUndefined();
  });

  it('passes filters and maps exkludera_repliker to anftyp=Nej', async () => {
    const mock = mockFetch({ 'anforandelista/': { anforandelista: { anforande: speech('1') } } });
    await searchAnforanden({ rm: '2025/26', parti: 'MP', intressent_id: '42', exkludera_repliker: true, sida: 3 });
    expect(Object.fromEntries(query(requestedUrls(mock)[0]))).toEqual({
      rm: '2025/26',
      parti: 'MP',
      iid: '42',
      anftyp: 'Nej',
      p: '3',
      sz: '20',
      utformat: 'json',
    });
  });

  it('fetches the full text of one speech as plain text', async () => {
    const mock = mockFetch({
      'anforande/HD09157-121/json': {
        anforande: { ...speech('121'), anforande_id: 'abc', anforandetext: '<p>Herr talman!</p><p>Tack.</p>' },
      },
    });
    const result = await getAnforande('HD09157', 121);
    expect(result.text).toBe('Herr talman!\nTack.');
    expect(requestedUrls(mock)[0]).toContain('/anforande/HD09157-121/json');
  });

  it('raises NotFoundError when the speech does not exist', async () => {
    mockFetch({ 'anforande/': { anforande: {} } });
    await expect(getAnforande('HD09157', '999')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('voteringar', () => {
  it('returns summed votes when grouping, with empty counts read as zero', async () => {
    const mock = mockFetch({
      'voteringlista/': {
        voteringlista: {
          votering: [
            { parti: 'C', Ja: '', Nej: '', Frånvarande: '6', Avstår: '42' },
            { parti: 'M', Ja: '118', Nej: '', Frånvarande: '18', Avstår: '' },
          ],
        },
      },
    });
    const result = await searchVoteringar({ rm: '2024/25', beteckning: 'FiU1', gruppering: 'parti' });
    expect('grupper' in result && result.grupper).toEqual([
      { parti: 'C', ja: 0, nej: 0, avstar: 42, franvarande: 6 },
      { parti: 'M', ja: 118, nej: 0, avstar: 0, franvarande: 18 },
    ]);
    const params = query(requestedUrls(mock)[0]);
    expect(params.get('bet')).toBe('FiU1');
    expect(params.get('gruppering')).toBe('parti');
    expect(params.get('sz')).toBe('500');
  });

  it('returns individual votes without grouping', async () => {
    mockFetch({
      'voteringlista/': {
        voteringlista: {
          votering: { votering_id: 'V1', rm: '2024/25', beteckning: 'FiU1', punkt: '1', namn: 'Kenneth G Forslund', parti: 'S', rost: 'Frånvarande', systemdatum: '2024-11-27 16:18:18' },
        },
      },
    });
    const result = await searchVoteringar({ intressent_id: '1' });
    expect('roster' in result && result.roster).toEqual([
      { votering_id: 'V1', rm: '2024/25', beteckning: 'FiU1', punkt: '1', datum: '2024-11-27', namn: 'Kenneth G Forslund', parti: 'S', rost: 'Frånvarande' },
    ]);
  });

  const ballot = (parti: string, rost: string, namn = 'X') => ({
    dok_id: 'HC01FiU1', votering_id: 'F465', punkt: '1', rm: '2024/25', beteckning: 'FiU1', avser: 'sakfrågan', datum: '2024-11-27 00:00:00', parti, rost, namn,
  });

  it('summarises one vote in total and per party', async () => {
    mockFetch({
      'votering/F465/json': {
        votering: {
          dokument: { titel: 'Statens budget 2025' },
          dokvotering: { votering: [ballot('M', 'Ja'), ballot('M', 'Ja'), ballot('S', 'Nej'), ballot('C', 'Avstår'), ballot('S', 'Frånvarande')] },
        },
      },
    });
    const result = await getVotering('f465');
    expect(result.titel).toBe('Statens budget 2025');
    expect(result.utfall).toBe('Ja');
    expect(result.totalt).toEqual({ ja: 2, nej: 1, avstar: 1, franvarande: 1 });
    expect(result.per_parti).toEqual([
      { parti: 'C', ja: 0, nej: 0, avstar: 1, franvarande: 0 },
      { parti: 'M', ja: 2, nej: 0, avstar: 0, franvarande: 0 },
      { parti: 'S', ja: 0, nej: 1, avstar: 0, franvarande: 1 },
    ]);
    expect(result).not.toHaveProperty('ledamoter');
  });

  it('lists every member only when asked', async () => {
    mockFetch({ 'votering/F465/json': { votering: { dokvotering: { votering: [ballot('S', 'Nej', 'Anna')] } } } });
    const result = await getVotering('F465', true);
    expect(result.utfall).toBe('Nej');
    expect(result.ledamoter).toEqual([{ namn: 'Anna', parti: 'S', valkrets: undefined, rost: 'Nej', intressent_id: undefined }]);
  });

  it('raises NotFoundError for an unknown vote', async () => {
    mockFetch({ 'votering/': { votering: { dokvotering: null } } });
    await expect(getVotering('00000000')).rejects.toThrow(/Hittade ingen votering/);
  });
});

describe('getKalender', () => {
  const event = (start: string, summary: string) => ({
    DTSTART: start,
    DTEND: start,
    SUMMARY: summary,
    LOCATION: 'Kammaren',
    CATEGORIES: 'kammaren,votering',
    DESCRIPTION: ['Efter debattens slut', 'Rad ett\\nStatssekreterare A\\, Finansdepartementet'],
  });
  const calendar = {
    kalenderlista: { kalender: [event('20261210T090000', 'Senare'), event('20261101T090000', 'Passerad'), event('20261202T143000', 'Tidigare')] },
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  });

  it('filters on dates itself, defaults to today onwards and sorts chronologically', async () => {
    mockFetch({ 'kalender/': calendar });
    const result = await getKalender({}, ['kamm', 'FiU']);
    expect(result.period).toEqual({ from: '2026-12-01' });
    expect(result.handelser.map((item) => item.titel)).toEqual(['Tidigare', 'Senare']);
    expect(result.handelser[0].start).toBe('2026-12-02 14:30');
    expect(result.handelser[0].beskrivning).toBe('Efter debattens slut Rad ett Statssekreterare A, Finansdepartementet');
  });

  it('applies an end date and a limit', async () => {
    mockFetch({ 'kalender/': calendar });
    const result = await getKalender({ from: '2026-11-01', tom: '2026-12-05', antal: 1 }, ['kamm']);
    expect(result).toMatchObject({ traffar: 2, visar: 1 });
    expect(result.handelser[0].titel).toBe('Passerad');
  });

  it('asks for every organ unless the caller narrows the query', async () => {
    const mock = mockFetch({ 'kalender/': calendar });
    await getKalender({}, ['kamm', 'FiU']);
    await getKalender({ organ: ['UbU'] }, ['kamm', 'FiU']);
    await getKalender({ aktivitet: ['vo'] }, ['kamm', 'FiU']);
    const [all, narrowed, byActivity] = requestedUrls(mock).map(query);
    expect(all.getAll('org')).toEqual(['kamm', 'FiU']);
    expect(narrowed.getAll('org')).toEqual(['UbU']);
    expect(byActivity.getAll('org')).toEqual([]);
    expect(byActivity.getAll('akt')).toEqual(['vo']);
  });
});
