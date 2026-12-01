#!/usr/bin/env node
// Live smoke test: starts the built server over stdio and calls every tool against the real APIs.
// Usage: npm run build && npm run smoke [-- --verbose]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const verbose = process.argv.includes('--verbose');
const transport = new StdioClientTransport({ command: 'node', args: ['dist/index.js'], stderr: 'inherit' });
const client = new Client({ name: 'smoke', version: '1.0.0' });
await client.connect(transport);

let failures = 0;
const state = {};

async function call(name, args, check) {
  const started = Date.now();
  let label = `${name} ${JSON.stringify(args)}`;
  try {
    const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
    const text = response.content?.[0]?.text ?? '';
    if (response.isError) throw new Error(`tool error: ${text}`);
    const data = JSON.parse(text);
    const problem = check(data);
    if (problem) throw new Error(problem);
    console.log(`ok    ${label}  (${Date.now() - started} ms, ${text.length} B)`);
    if (verbose) console.log(`      ${text.slice(0, 600)}`);
    return data;
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${label}\n      ${error.message.slice(0, 500)}`);
    return undefined;
  }
}

async function expectError(name, args, pattern) {
  const response = await client.callTool({ name, arguments: args }).catch((error) => ({ isError: true, content: [{ text: error.message }] }));
  const text = response.content?.[0]?.text ?? '';
  if (response.isError && pattern.test(text)) console.log(`ok    ${name} ${JSON.stringify(args)} → fel som väntat`);
  else {
    failures += 1;
    console.log(`FAIL  ${name} ${JSON.stringify(args)} borde ge fel som matchar ${pattern}\n      ${text.slice(0, 300)}`);
  }
}

const { tools } = await client.listTools();
console.log(`${tools.length} verktyg: ${tools.map((tool) => tool.name).join(', ')}\n`);

const ref = await call('get_referensdata', {}, (d) => (!d.aktuellt_riksmote || !d.regeringen?.departement?.length ? 'saknar riksmöte eller departement' : null));
const rm = ref?.aktuellt_riksmote;
const previousRm = rm ? `${Number(rm.slice(0, 4)) - 1}/${rm.slice(2, 4)}` : '2025/26';

const docs = await call('search_dokument', { sok: 'kärnkraft', doktyp: ['mot'], rm: previousRm, antal: 5 }, (d) =>
  d.traffar > 0 && d.dokument.length === 5 && d.dokument.every((x) => x.doktyp === 'mot' && x.rm === previousRm) ? null : 'fel filter eller antal',
);
await call('search_dokument', { doktyp: ['bet'], utskott: 'FiU', rm: previousRm, antal: 5 }, (d) =>
  d.dokument.every((x) => x.organ === 'FiU') ? null : 'utskottsfiltret fungerar inte',
);
await call('search_dokument', { doktyp: ['prop'], from: '2026-10-01', tom: '2026-11-30', antal: 5 }, (d) =>
  d.dokument.every((x) => x.datum >= '2026-10-01' && x.datum <= '2026-11-30') ? null : 'datumfiltret fungerar inte',
);
const page2 = await call('search_dokument', { sok: 'kärnkraft', doktyp: ['mot'], rm: previousRm, antal: 5, sida: 2 }, (d) => (d.sida === 2 ? null : 'fel sida'));
if (docs && page2 && docs.dokument[0].dok_id === page2.dokument[0].dok_id) {
  failures += 1;
  console.log('FAIL  paginering: sida 2 gav samma dokument som sida 1');
}

if (docs) {
  await call('get_dokument', { dok_id: docs.dokument[0].dok_id, max_tecken: 1500 }, (d) =>
    d.text?.text?.length > 200 && !/<[a-z]+[ >]/i.test(d.text.text) ? null : 'saknar text eller innehåller HTML',
  );
}
const bet = await call('get_dokument', { dok_id: 'HC01FiU1', inkludera_text: false }, (d) =>
  d.utskottsforslag?.some((x) => x.votering_id) && !d.text ? null : 'saknar utskottsförslag med votering_id',
);
state.voteringId = bet?.utskottsforslag?.find((x) => x.votering_id)?.votering_id;

const people = await call('search_ledamoter', { parti: 'L' }, (d) => (d.traffar > 5 && d.traffar < 60 && d.ledamoter.every((x) => x.parti === 'L') ? null : `orimligt antal tjänstgörande L-ledamöter: ${d.traffar}`));
await call('search_ledamoter', { namn: 'Stefan Löfven', inkludera_tidigare: true }, (d) => (d.ledamoter?.[0]?.namn === 'Stefan Löfven' ? null : 'hittade inte Stefan Löfven'));
await call('search_ledamoter', { namn: 'Ulf Kristersson' }, (d) => (d.ledamoter?.[0]?.namn === 'Ulf Kristersson' ? null : 'hittade inte ett statsråd via namnsökning'));
await call('search_ledamoter', { utskott: 'FiU', antal: 100 }, (d) => (d.traffar >= 10 && d.traffar < 80 ? null : `orimligt antal i FiU: ${d.traffar}`));
if (people) {
  await call('get_ledamot', { intressent_id: people.ledamoter[0].intressent_id }, (d) => (d.namn && d.uppdrag?.length ? null : 'saknar namn eller uppdrag'));
}

const speeches = await call('search_anforanden', { rm, parti: 'MP', antal: 5 }, (d) =>
  d.anforanden.length === 5 && d.anforanden.every((x) => x.parti === 'MP') ? null : 'fel parti eller antal',
);
if (speeches) {
  const first = speeches.anforanden[0];
  await call('get_anforande', { dok_id: first.dok_id, anforande_nummer: first.anforande_nummer }, (d) =>
    d.text?.length > 50 && !/<p>/.test(d.text) ? null : 'saknar text',
  );
}

await call('search_voteringar', { rm: '2024/25', beteckning: 'FiU1', gruppering: 'parti' }, (d) =>
  d.grupper.reduce((sum, g) => sum + g.ja + g.nej + g.avstar + g.franvarande, 0) % 349 === 0 && d.grupper.some((g) => g.ja > 0) ? null : 'summan är inte en multipel av 349',
);
await call('search_voteringar', { rm: '2024/25', beteckning: 'FiU1', gruppering: 'votering_id' }, (d) => (d.grupper.length >= 1 && d.grupper[0].votering_id ? null : 'saknar votering_id'));
await call('search_voteringar', { rm: '2024/25', beteckning: 'FiU1', punkt: '1', parti: 'S', antal: 5 }, (d) => (d.roster.length === 5 && d.roster.every((x) => x.parti === 'S') ? null : 'fel parti'));
if (state.voteringId) {
  await call('get_votering', { votering_id: state.voteringId }, (d) => {
    const t = d.totalt;
    return t.ja + t.nej + t.avstar + t.franvarande === 349 && d.per_parti.length >= 8 ? null : 'totalen är inte 349';
  });
}

await call('get_kalender', { antal: 10 }, (d) => (d.handelser?.length > 0 && d.handelser.every((x) => x.start.slice(0, 10) >= ref.idag) ? null : 'inga kommande händelser eller fel datum'));
await call('get_kalender', { organ: ['FiU'], antal: 5 }, (d) => (d.handelser?.every((x) => /FiU/.test(x.kategorier)) ? null : 'organfiltret fungerar inte'));

const gov = await call('search_regering', { sok: 'skola', antal: 5 }, (d) => (d.traffar > 10 && d.dokument.every((x) => x.url.startsWith('https://www.regeringen.se/')) ? null : 'för få träffar'));
await call('search_regering', { typer: ['pressmeddelanden'], departement: 'Finansdepartementet', from: '2026-01-01', antal: 5 }, (d) =>
  d.dokument.length > 0 && d.dokument.every((x) => x.typ === 'pressmeddelanden' && x.departement.includes('Finansdepartementet') && x.publicerad >= '2026-01-01') ? null : 'filter fungerar inte',
);
if (gov) {
  await call('get_regering_dokument', { url: gov.dokument[0].url, max_tecken: 1500 }, (d) => (d.text?.length > 100 && d.titel ? null : 'saknar text'));
}
await call('regering_statistik', { gruppering: 'departement', typer: ['propositioner'], from: '2025-01-01', tom: '2025-12-31' }, (d) =>
  d.antal_dokument > 50 && d.grupper.some((g) => /departementet$/.test(g.grupp)) ? null : 'inga departement i statistiken',
);
await call('regering_statistik', { gruppering: 'ar', typer: ['sou'], from: '2020-01-01' }, (d) => (d.grupper.length >= 6 ? null : 'för få år'));

await call('search_regering', { typer: ['arendeforteckningar', 'bistandsstrategier', 'mr_granskningar', 'sakrad'], antal: 50 }, (d) =>
  !d.kunde_inte_hamtas?.length && d.traffar > 1000 ? null : 'de nya dokumenttyperna gick inte att hämta',
);
const prop = await call('search_regering', { typer: ['propositioner'], from: '2025-01-01', tom: '2025-12-31', antal: 100 }, (d) =>
  d.dokument.some((x) => x.har_lagstiftningskedja) && d.dokument.filter((x) => /^Prop/i.test(x.beteckning ?? '')).length > 80 ? null : 'saknar beteckning eller kedjemarkering',
);
const chained = prop?.dokument.find((x) => x.har_lagstiftningskedja);
if (chained) {
  await call('search_regering', { sok: chained.beteckning, typer: ['propositioner'] }, (d) => (d.dokument[0]?.url === chained.url ? null : 'sökning på beteckning hittar inte dokumentet'));
  await call('get_lagstiftningskedja', { url: chained.url }, (d) => {
    const docs = d.kedjor.flatMap((k) => k.faser.flatMap((f) => f.aktorer.flatMap((a) => a.steg.flatMap((s) => s.dokument.map((x) => ({ ...x, steg: s.steg }))))));
    if (!docs.some((x) => x.efterfragat)) return 'det efterfrågade dokumentet saknas i kedjan';
    if (docs.some((x) => !x.steg || /^\d+$/.test(x.steg))) return 'steg utan namn';
    return docs.filter((x) => x.titel).length >= docs.length * 0.7 ? null : 'för många dokument utan titel';
  });
}
await call('search_regeringsarenden', { antal: 5 }, (d) => (d.traffar > 5000 && d.arenden.every((x) => x.arende && x.departement && x.sammantrade) ? null : 'för få ärenden eller saknade fält'));
await call('search_regeringsarenden', { departement: 'Finansdepartementet', from: '2026-01-01', sok: 'uppdrag', antal: 5 }, (d) =>
  d.arenden.length > 0 && d.arenden.every((x) => x.departement === 'Finansdepartementet' && x.sammantrade >= '2026-01-01' && /uppdrag/i.test(x.arende)) ? null : 'filter fungerar inte',
);

await expectError('get_lagstiftningskedja', { url: 'https://www.regeringen.se/pressmeddelanden/2026/11/finns-inte/' }, /ingår inte i någon lagstiftningskedja/);
await expectError('get_dokument', { dok_id: 'FINNSINTE123' }, /Hittade inget riksdagsdokument/);
await expectError('get_votering', { votering_id: '00000000-0000-0000-0000-000000000000' }, /Hittade ingen votering/);
await expectError('get_regering_dokument', { url: 'https://example.com/x' }, /regeringen\.se/);
await expectError('search_dokument', { from: '1 december' }, /ÅÅÅÅ-MM-DD|Invalid/i);

await client.close();
console.log(failures === 0 ? '\nAlla anrop lyckades.' : `\n${failures} anrop misslyckades.`);
process.exit(failures === 0 ? 0 : 1);
