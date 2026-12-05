import { readFile } from 'node:fs/promises';
import { parseFredCsv } from '../lib/fred-observations.mjs';
import { catalog } from './catalog.mjs';
import { normalize, tail } from './periods.mjs';

const base = new URL('../../', import.meta.url);
const months = 'January February March April May June July August September October November December'.split(' ');
const fetchText = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: '*/*' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.text();
};
const number = raw => typeof raw === 'number' ? raw : typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : null;

function fredPeriod(date, frequency) {
  if (frequency === 'T') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Invalid daily observation');
    return date;
  }
  if (frequency === 'Q') {
    if (!/-(01|04|07|10)-01$/.test(date)) throw new Error('Unexpected quarter');
    return date.slice(0, 4) + '-Q' + Math.ceil(+date.slice(5, 7) / 3);
  }
  if (!date.endsWith('-01')) throw new Error('Unexpected month');
  return date.slice(0, 7);
}

async function fred(s, get, asOf) {
  if (s.frequency === 'T') {
    const end = asOf.slice(0,10);
    const start = new Date(Date.parse(end) - 120 * 86400000).toISOString().slice(0,10);
    const csv = await get('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + s.code + '&cosd=' + start + '&coed=' + end);
    if (!csv.trimStart().startsWith('observation_date,' + s.code) && !csv.trimStart().startsWith('DATE,' + s.code)) throw Error('Wrong daily FRED series');
    const points = parseFredCsv(csv).map(row => [fredPeriod(row.date, 'T'), row.value]);
    const latest = points.at(-1)?.[0];
    if (!latest || Date.parse(end) - Date.parse(latest) > 14*86400000) throw Error('No recent daily observation');
    return { points };
  }
  const html = await get('https://fred.stlouisfed.org/data/' + s.code).catch(() => '');
  if (html.includes(s.code)) {
    const rows = [...html.matchAll(/<th\b[^>]*>\s*(\d{4}-\d\d-\d\d)\s*<\/th>\s*<td\b[^>]*>\s*([-\d.,]+)\s*<\/td>/gi)];
    const points = rows.map(([, d, v]) => [fredPeriod(d, s.frequency), number(v.replaceAll(',', ''))]).filter(([, v]) => v !== null);
    if (points.length) return { points, sourceUpdated: html.match(/Last Updated<\/th>\s*<td>(\d{4}-\d\d-\d\d)/)?.[1] ?? null };
  }
  const csv = await get('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + s.code);
  if (!new RegExp('^(observation_date|DATE),' + s.code + '\\r?\\n', 'i').test(csv)) throw new Error('Wrong FRED series');
  return { points: parseFredCsv(csv).map(row => [fredPeriod(row.date, s.frequency), row.value]) };
}

async function bis(s, get, asOf) {
  const start = Number(asOf.slice(0, 4)) - 12;
  const data = await get('https://stats.bis.org/api/v1/data/WS_SPP/Q.4T+5R+CN+HK+NZ+US+XW.R.771?detail=dataonly&format=csv&startPeriod=' + start + '-Q1');
  const [header, ...lines] = data.trim().split(/\r?\n/);
  const fields = header.split(',');
  const required = ['FREQ', 'REF_AREA', 'VALUE', 'UNIT_MEASURE', 'TIME_PERIOD', 'OBS_VALUE'];
  if (required.some(k => !fields.includes(k))) throw new Error('BIS columns changed');
  const points = [];
  for (const line of lines) {
    const cells = line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)?.map(x => x.replace(/,$/, '').replace(/^"|"$/g, '')) || [];
    const [freq, area, kind, unit, period, raw] = required.map(k => cells[fields.indexOf(k)]);
    if (freq === 'Q' && area === s.code && kind === 'R' && unit === '771' && number(raw) !== null) points.push([period, number(raw)]);
  }
  const period = points.map(([p]) => p).sort().at(-1);
  if (!period) throw new Error('BIS series missing');
  const [year, quarter] = period.split('-');
  const report = 'https://www.bis.org/publications/bis-residential-property-price-statistics-' + quarter.toLowerCase() + '-' + year;
  const html = await get(report).catch(() => '');
  const published = html.includes('property price statistics, ' + quarter + ' ' + year) ? html.match(/name="citation_publication_date" content="(\d{4}-\d\d-\d\d)"/)?.[1] : null;
  return { points, published: published ?? null, releaseUrl: published ? report : null };
}

async function euro(s, get) {
  const isIndustry = s.provider === 'industry';
  const table = isIndustry ? 'nama_10_a64_p5' : 'isoc_eb_ain2';
  const filters = isIndustry
    ? { geo: 'DE', unit: 'CLV20_MEUR', na_item: 'P51G', asset10: s.asset }
    : { geo: 'EU27_2020', unit: 'PC_ENT', size_emp: 'GE10', indic_is: 'E_AI_TANY' };
  const params = new URLSearchParams({ ...filters, nace_r2: s.code, freq: 'A' });
  const json = JSON.parse(await get('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/' + table + '?' + params));
  if (json.id?.at(-1) !== 'time' || !json.size.slice(0, -1).every(x => x === 1) ||
      [...params].some(([key, value]) => json.dimension[key]?.category?.index?.[value] !== 0)) throw new Error('Eurostat dimensions changed');
  const points = Object.entries(json.dimension.time.category.index).filter(([, i]) => Number.isFinite(json.value[i]))
    .map(([year, i]) => [year, json.value[i]]);
  // updated is dataset maintenance time, not the original survey publication.
  const firstRelease = !isIndustry && points.at(-1)?.[0] === '2025';
  return { points, sourceUpdated: json.updated?.slice(0, 10) ?? null,
    published: firstRelease ? '2025-12-11' : null,
    releaseUrl: firstRelease ? 'https://ec.europa.eu/eurostat/web/products-eurostat-news/w/ddn-20251211-2' : null };
}

export function parseChina(html, url) {
  const title = html.match(/name="ArticleTitle"\s+content="([^"]+)"/)?.[1] || '';
  const span = /(\d{4})年(?:1[—–\-至](\d{1,2})月份?|全年|全国)/.exec(title);
  if (!span || !title.includes('房地产市场基本情况')) throw new Error('Unexpected NBS release');
  const period = span[1] + '-' + (span[2] || '12').padStart(2, '0');
  const published = html.match(/name="PubDate"\s+content="(\d{4})\/(\d\d)\/(\d\d)/)?.slice(1).join('-');
  if (!published) throw new Error('NBS release date missing');
  const prose = html.replace(/<[^>]+>/g, '').replace(/&(?:nbsp|emsp|ensp|#160);|\s/g, '');
  const names = { chinaStarts: '住宅新开工面积', chinaInvestment: '住宅投资', chinaSales: '住宅销售面积', chinaResales: '二手房交易网签面积' };
  const out = {};
  for (const [id, name] of Object.entries(names)) {
    const m = new RegExp(name + '(?:（见附注\\d+）)?(?:[\\d.]+(?:万平方米|亿元)，)?(?:同比)?(下降|增长|上升)([\\d.]+)%').exec(prose);
    if (m) out[id] = { points: [[period, (m[1] === '下降' ? -1 : 1) * Number(m[2])]], published, url };
  }
  return out;
}

async function china(get) {
  const index = 'https://www.stats.gov.cn/sj/zxfb/';
  for (const suffix of ['', 'index_1.html', 'index_2.html']) {
    const html = await get(index + suffix);
    const found = [...html.matchAll(/href=["'](\.\/\d{6}\/t\d{8}_\d+\.html)["'][^>]*title=["']([^"']*房地产市场基本情况)["']/g)];
    if (!found.length) continue;
    const url = new URL(found[0][1], index).href;
    return parseChina(await get(url), url);
  }
  throw new Error('NBS release not found');
}

async function hongKong(get, asOf) {
  const year = Number(asOf.slice(0, 4));
  async function annual(y) {
    const url = 'https://www.landreg.gov.hk/datagovhk/consideration_' + y + '.json';
    const table = JSON.parse((await get(url)).replace(/^\uFEFF/, ''));
    const total = table.find(row => row['Range of Consideration ($ million)'] === 'Total');
    if (!total) throw new Error('Hong Kong registration total missing');
    return months.flatMap((name, i) => {
      const v = number(total[name.slice(0, 3)]?.replaceAll(',', ''));
      return v === null ? [] : [[y + '-' + String(i + 1).padStart(2, '0'), v]];
    });
  }
  const prior = await annual(year - 1).catch(() => []);
  let current;
  try { current = await annual(year); }
  catch (error) { if (!asOf.startsWith(year + '-01') || !prior.length) throw error; current = []; }
  return { points: [...prior, ...current] };
}

async function newZealand(get) {
  const topic = (await get('https://www.stats.govt.nz/topics/building/')).replaceAll('&quot;', '"').replaceAll('\\/', '/');
  const matches = [...topic.matchAll(/"PageLink":"(\/information-releases\/building-consents-issued-([a-z]+)-(\d{4})\/)","PageDate":"(\d{4}-\d\d-\d\d)/gi)]
    .filter(m => months.some(name => name.toLowerCase() === m[2].toLowerCase())).sort((a, b) => b[4].localeCompare(a[4]));
  if (!matches.length) throw new Error('NZ release missing');
  const [, path, month, year, published] = matches[0];
  const url = 'https://www.stats.govt.nz' + path;
  const html = (await get(url)).replaceAll('&quot;', '"');
  const graphEnd = html.indexOf('"GraphHeading":"New dwellings consented, monthly');
  const graph = html.slice(html.lastIndexOf('"GraphHeading":', graphEnd - 1) + 1, graphEnd);
  const match = /"Title":"Seasonally adjusted","ClassName":"SeriesGroup","Type":"timeseries","GraphCsvData":("(?:[^"\\]|\\.)*")/.exec(graph);
  if (graphEnd < 0 || !match) throw new Error('NZ monthly series changed');
  const points = parseFredCsv('date,value\n' + JSON.parse(match[1])).map(row => [row.date.slice(0, 7), row.value]);
  const expected = year + '-' + String(months.findIndex(x => x.toLowerCase() === month.toLowerCase()) + 1).padStart(2, '0');
  if (points.at(-1)?.[0] !== expected) throw new Error('NZ report period mismatch');
  return { points, published, url };
}

export function cloudSeries(s, bubble) {
  const card = bubble.indicators.find(row => row.id === s.code);
  const d = card?.provenance?.detail;
  const cash = s.code === 'mag4_fcf_yoy';
  const tickers = cash ? ['AMZN', 'GOOGL', 'META', 'MSFT', 'ORCL'] : ['AMZN', 'GOOGL', 'META', 'MSFT'];
  if (card?.stale !== false || card.provenance.mode !== 'auto' || !Array.isArray(d?.perCompany) ||
      d.perCompany.map(x => x.ticker).sort().join() !== tickers.join() || (cash && d.selfContractAudit?.status !== 'passed')) throw new Error('Company cash flows unqualified');
  const value = cash ? d.ratioPct : d.yoyPct;
  if (!Number.isFinite(value)) throw new Error('Missing company aggregate');
  const evidence = d.perCompany.flatMap(x => cash ? [x.sourceEvidence?.capex, x.sourceEvidence?.ocf] : [x.sourceEvidence]);
  const links = [...new Set(evidence.map(x => x?.source?.url).filter(x => typeof x === 'string' && /^https:\/\//.test(x)))];
  const dates = evidence.flatMap(x => x?.quarters?.flatMap(q => q.facts?.map(f => f.filed) || []) || []).filter(x => /^\d{4}-\d\d-\d\d$/.test(x)).sort();
  return { points: [[card.as_of, value]], fetchedAt: card.provenance.fetchedAt, sourceName: d.source, links, published: dates.at(-1) ?? null };
}

export async function collect(previous, asOf, fetcher = fetchText) {
  const requests = new Map();
  const memo = (id, call) => {
    if (!requests.has(id)) requests.set(id, Promise.resolve().then(call));
    return requests.get(id);
  };
  const get = url => memo(url, () => fetcher(url));
  const adapters = {
    fred, bis, eurostat: euro, industry: euro, hk: (_, g, day) => hongKong(g, day), nz: (_, g) => newZealand(g),
    nbs: async (_, g, day, id) => (await memo('nbs', () => china(g)))[id],
    bubble: async s => cloudSeries(s, await memo('bubble', async () => JSON.parse(await readFile(new URL('data/bubble-watch.json', base), 'utf8')))),
  };
  const series = {};
  // Bounded concurrency, one request per shared URL, isolated source failures.
  const entries = Object.entries(catalog);
  for (let i = 0; i < entries.length; i += 5) {
    await Promise.all(entries.slice(i, i + 5).map(async ([id, s]) => {
      const old = previous?.[id];
      try {
        const item = await adapters[s.provider](s, get, asOf, id);
        const points = normalize(id, item.points, asOf);
        if (old?.points?.length && tail(old)[0] > points.at(-1)[0]) throw new Error('Source period regressed');
        const fetchedAt = item.fetchedAt || asOf;
        if (!Number.isFinite(Date.parse(fetchedAt)) || fetchedAt > asOf || (item.published && item.published > asOf.slice(0, 10))) throw new Error('Invalid source date');
        const merged = new Map(old?.points ?? []);
        // Complete feeds replace their history (including withdrawals); release-only feeds accumulate.
        const append = ['bubble', 'nbs', 'hk'].includes(s.provider);
        for (const [p, v] of points) merged.set(p, v);
        series[id] = { points: append ? normalize(id, [...merged], asOf) : points, status: 'ok', fetchedAt,
          published: item.published ?? null, sourceUpdated: item.sourceUpdated ?? null,
          url: item.url ?? s.url, releaseUrl: item.releaseUrl ?? null, links: item.links ?? [], sourceName: item.sourceName ?? null };
      } catch (error) {
        console.warn(id + ': ' + error.message);
        series[id] = old?.points?.length ? { ...old, status: 'cached' } : {
          points: [], status: 'missing', fetchedAt: null, published: null, sourceUpdated: null, url: s.url, releaseUrl: null, links: [], sourceName: null,
        };
      }
    }));
  }
  return Object.fromEntries(Object.keys(catalog).map(id => [id, series[id]]));
}
