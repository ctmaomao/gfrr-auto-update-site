import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const base = 'https://www.imf.org/external/datamapper/api/v1/';
const file = fileURLToPath(new URL('../../data/world-outlook.json', import.meta.url));
export const indicators = { growth: 'NGDP_RPCH', inflation: 'PCPIPCH', debt: 'GGXWDG_NGDP' };
const units = { growth:'Annual percent change', inflation:'Annual percent change', debt:'Percent of GDP' };
const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const known = {
  '2026-10': { published: '2026-10-13', projectionsFrom: 2026, report: 'https://www.imf.org/en/Publications/WEO/Issues/2026/10/13/world-economic-outlook-october-2026' },
};

function vintage(metadata) {
  const rows = Object.values(indicators).map(code => metadata.indicators?.[code]);
  const label = rows[0]?.source;
  const match = /^World Economic Outlook \(([A-Za-z]+) (\d{4})\)$/.exec(label || '');
  if (!match || !months.includes(match[1]) || !rows.every(r => r?.dataset === 'WEO' && r.source === label)) throw Error('IMF release is missing or inconsistent');
  return match[2] + '-' + String(months.indexOf(match[1]) + 1).padStart(2, '0');
}

export function worldValues(payload, code) {
  const world = payload.values?.[code]?.WEOWORLD;
  if (!world || typeof world !== 'object') throw Error('Missing official world aggregate ' + code);
  const entries = Object.entries(world).filter(([year, value]) => /^\d{4}$/.test(year) && Number.isFinite(value)).sort(([a],[b]) => a.localeCompare(b));
  if (!entries.length) throw Error('No numeric world observations for ' + code);
  return Object.fromEntries(entries);
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw Error('IMF HTTP ' + response.status);
  return response.json();
}

export async function collectOutlook(get = fetchJson, now = new Date().toISOString()) {
  const first = await get(base + 'indicators');
  const edition = vintage(first);
  const series = {};
  await Promise.all(Object.entries(indicators).map(async ([name, code]) => {
    const url = base + code + '/WEOWORLD';
    const meta = first.indicators[code];
    if (meta.unit !== units[name]) throw Error('Unexpected IMF unit for ' + code);
    series[name] = { code, unit: meta.unit, source: url, modified: meta['last-modified'] || null, values: worldValues(await get(url), code) };
  }));
  const last = await get(base + 'indicators');
  if (vintage(last) !== edition || Object.values(indicators).some(code => last.indicators[code]['last-modified'] !== first.indicators[code]['last-modified'])) throw Error('WEO changed during collection');
  return { edition, obtained: now, published: null, projectionsFrom: null, report: 'https://data.imf.org/en/datasets/IMF.RES:WEO', ...known[edition],
    series: Object.fromEntries(Object.keys(indicators).map(name => [name, series[name]])) };
}

export function validateOutlook(archive) {
  if (archive.schema !== 1 || !archive.editions?.length) throw Error('Missing archived WEO edition');
  if (archive.lastFailure && !Number.isFinite(Date.parse(archive.lastFailure))) throw Error('Invalid WEO update date');
  let previous = '';
  for (const cut of archive.editions) {
    if (!/^\d{4}-\d{2}$/.test(cut.edition) || !Number.isFinite(Date.parse(cut.obtained)) || cut.obtained <= previous) throw Error('Invalid WEO edition order');
    previous = cut.obtained;
    for (const [name, code] of Object.entries(indicators)) {
      const row = cut.series[name];
      if (row?.code !== code || row.unit !== units[name] || row.source !== base + code + '/WEOWORLD' || !Object.keys(row.values).length ||
          Object.entries(row.values).some(([year,v])=> !/^\d{4}$/.test(year) || !Number.isFinite(v))) throw Error('Invalid WEO series: ' + name);
    }
  }
}

function writeArchive(archive) {
  validateOutlook(archive);
  const temp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(archive, null, 2) + '\n', { flag: 'wx' });
  renameSync(temp, file);
}

async function run(mode) {
  let archive;
  try { archive = JSON.parse(readFileSync(file, 'utf8')); validateOutlook(archive); }
  catch (error) { if (error.code !== 'ENOENT') throw error; archive = { schema: 1, editions: [] }; }
  if (mode === '--check') { validateOutlook(archive); return; }
  if (!['--dry-run','--refresh'].includes(mode)) throw Error('Choose --dry-run, --refresh or --check');
  let cut;
  try { cut = await collectOutlook(); }
  catch (error) {
    if (!archive.editions.length) throw error;
    console.warn('WEO candidate retained at ' + archive.editions.at(-1).obtained + ': ' + error.message);
    if (mode === '--refresh') {
      archive.lastFailure = new Date().toISOString();
      writeArchive(archive);
    }
    return;
  }
  console.log('WEO', cut.edition, 'world series', Object.keys(cut.series).length);
  const prior = archive.editions.at(-1);
  if (prior && cut.edition < prior.edition) {
    console.warn('Earlier IMF edition returned, keeping ' + prior.edition);
    if (mode === '--refresh') { archive.lastFailure = cut.obtained; writeArchive(archive); }
    return;
  }
  const changed = !prior || JSON.stringify([prior.edition, prior.series]) !== JSON.stringify([cut.edition, cut.series]);
  if (!changed && !archive.lastFailure) return;
  if (changed) archive.editions.push(cut);
  delete archive.lastFailure;
  if (mode === '--refresh') writeArchive(archive);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run(process.argv[2]);
