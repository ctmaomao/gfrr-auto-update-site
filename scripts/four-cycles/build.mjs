import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from './catalog.mjs';
import { normalize } from './periods.mjs';
import { assess } from './rules.mjs';
import { render } from './render.mjs';
import { collect } from './sources.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = join(root, 'data', 'four-cycles');
const page = join(root, 'four-cycles.html');
const digest = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
const serialize = obj => JSON.stringify(obj, null, 2).replace(/\[\n\s*("[-\dQ]+"),\n\s*(-?[\d.e+-]+)\n\s*\]/g, '[$1, $2]') + '\n';
const fileName = (r, bytes) => r.asOf.replaceAll(':', '-').replace('.', '-') + '-' + digest(bytes) + '.json';

function summarize(r, file) {
  return { asOf: r.asOf, file, headline: r.assessment.headline, phases: r.assessment.layers.map(l => l.name + '：' + l.phase) };
}

function archives() {
  const editions = [];
  let latest = null;
  for (const file of (existsSync(directory) ? readdirSync(directory) : []).sort()) {
    if (!file.endsWith('.json')) continue;
    const bytes = readFileSync(join(directory, file), 'utf8').replaceAll('\r\n', '\n');
    const report = JSON.parse(bytes);
    if (file !== fileName(report, bytes)) throw new Error('Archive name or fingerprint mismatch: ' + file);
    editions.push(summarize(report, file));
    latest = report;
  }
  return { editions, latest };
}

export function validate(r) {
  if (r.schema !== 1 || new Date(r.asOf).toISOString() !== r.asOf) throw new Error('Invalid cycle edition');
  for (const [id, meta] of Object.entries(catalog)) {
    const s = r.series[id];
    if (!s || !['missing', 'cached', 'ok'].includes(s.status) || !Array.isArray(s.points)) throw new Error('Invalid source state: ' + id);
    if (s.status === 'missing' ? s.points.length || s.fetchedAt !== null : !s.points.length || !Number.isFinite(Date.parse(s.fetchedAt)) || s.fetchedAt > r.asOf) throw new Error('Invalid source timestamp: ' + id);
    if (s.points.length && JSON.stringify(normalize(id, s.points, r.asOf)) !== JSON.stringify(s.points)) throw new Error('Unordered observation: ' + id);
    if (s.url !== meta.url && !/^https:\/\//.test(s.url)) throw new Error('Invalid source URL: ' + id);
    if (s.published && (!/^\d{4}-\d\d-\d\d$/.test(s.published) || s.published > r.asOf.slice(0, 10))) throw new Error('Invalid publication date: ' + id);
  }
  if (JSON.stringify(r.assessment) !== JSON.stringify(assess(r.series, r.asOf))) throw new Error('Judgment differs from current rules');
}

function replacePage(html) {
  const temp = page + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, html, { flag: 'wx' });
  try { renameSync(temp, page); }
  finally { if (existsSync(temp)) unlinkSync(temp); }
}

function sameCut(a, b) {
  if (!a || a.asOf.slice(0, 10) !== b.asOf.slice(0, 10)) return false;
  const facts = r => JSON.stringify([r.catalog, r.assessment, Object.values(r.series).map(s => ({ ...s, fetchedAt: null }))]);
  return facts(a) === facts(b);
}

async function run(mode) {
  const { latest, editions } = archives();
  if (mode === '--check' || mode === '--render') {
    if (!latest) throw new Error('Missing first edition');
    validate(latest);
    const html = render(latest, editions);
    if (mode === '--render') replacePage(html);
    else if (readFileSync(page, 'utf8').replaceAll('\r\n', '\n') !== html) throw new Error('Generated cycle page differs from the source edition');
    console.log('Cycle editions verified: ' + editions.length);
    return;
  }
  if (!['--dry-run', '--refresh'].includes(mode)) throw new Error('Use --dry-run, --refresh, --render or --check');
  const asOf = new Date().toISOString();
  const series = await collect(latest?.series, asOf);
  const report = { schema: 1, asOf, catalog, series, assessment: assess(series, asOf) };
  validate(report);
  if (!latest && !Object.values(series).some(s => s.status === 'ok')) throw new Error('No real observations for the first edition');
  const counts = Object.values(series).reduce((out, s) => ({ ...out, [s.status]: (out[s.status] || 0) + 1 }), {});
  console.log(asOf, JSON.stringify(counts), report.assessment.headline);
  if (mode === '--dry-run') return;
  if (sameCut(latest, report)) { replacePage(render(latest, editions)); return; }
  const bytes = serialize(report), file = fileName(report, bytes);
  const html = render(report, [...editions, summarize(report, file)]);
  mkdirSync(directory, { recursive: true });
  const temp = join(directory, '.' + randomUUID() + '.tmp');
  writeFileSync(temp, bytes, { flag: 'wx' });
  try { linkSync(temp, join(directory, file)); }
  finally { unlinkSync(temp); }
  replacePage(html);
  console.log('Recorded ' + file);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run(process.argv[2]);
}
