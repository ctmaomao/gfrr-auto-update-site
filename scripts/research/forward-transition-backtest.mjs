// Offline research script for the frozen pre-registration plan
// deliverables/engineering-assurance/forward-research-preregistration-2026-12-08.md (ADR-0124).
// It writes nothing under data/, is not wired into any workflow, and publishes nothing.
//
// Usage:
//   node scripts/research/forward-transition-backtest.mjs --self-test
//   node scripts/research/forward-transition-backtest.mjs --ofr fsi.csv --revisions FSI_Revision_History.xlsx \
//        --t10y2y T10Y2Y.csv --walcl WALCL.csv --brent DCOILBRENTEU.csv --out report.json
//
// Implementation choices the plan leaves open, fixed here before any candidate data was read:
//   - random numbers: mulberry32 seeded with 20261208;
//   - percentiles of the 10,000 resampled values, sorted ascending: index floor(0.05*(N-1)) and ceil(0.95*(N-1));
//   - a training input with zero standard deviation, or a singular Newton step, counts as non-convergence;
//   - a week whose reading is missing is "not above 0" when counting transitions.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DAY = 86400000;
const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => toIso(toMs(iso) + n * DAY);
// Friday that ends the Monday-to-Friday week containing the date (Saturday and Sunday roll forward).
export const weekFriday = (iso) => { const d = new Date(toMs(iso)); return addDays(iso, (5 - d.getUTCDay() + 7) % 7); };

// ---------- inputs ----------
export function parseDatedCsv(text) {
  const out = new Map();
  for (const line of text.trim().split(/\r?\n/).slice(1)) {
    let [d, v] = line.split(',');
    const us = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (us) d = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    if (/^\d{4}-\d\d-\d\d$/.test(d) && v !== undefined && v.trim() !== '' && Number.isFinite(Number(v))) out.set(d, Number(v));
  }
  return out;
}

function unzipEntries(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e -= 1;
  if (e < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const files = new Map();
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28); const xlen = buf.readUInt16LE(p + 30); const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42); const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    files.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

const excelDate = (serial) => toIso(Date.UTC(1899, 11, 30) + Math.round(Number(serial)) * DAY);

// Reads the official OFR revision-history workbook. Returns [{ date, old: Map(day -> value before the revision) }].
export function parseRevisionWorkbook(buf) {
  const files = unzipEntries(buf);
  const wb = files.get('xl/workbook.xml').toString('utf8');
  const rels = files.get('xl/_rels/workbook.xml.rels').toString('utf8');
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/Id="([^"]+)"/)[1], m[0].match(/Target="([^"]+)"/)[1]]));
  const revisions = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = m[0].match(/name="([^"]+)"/)[1];
    const date = name.match(/^Revision (\d{4}-\d\d-\d\d)$/)?.[1];
    if (!date) continue;
    const xml = files.get(`xl/${target.get(m[0].match(/r:id="([^"]+)"/)[1])}`).toString('utf8');
    const old = new Map();
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cell = (col) => row[1].match(new RegExp(`<c r="${col}\\d+"(?![^>]*t="s")[^>]*>\\s*<v>([^<]+)</v>`))?.[1];
      const a = cell('A'); const b = cell('B');
      if (a !== undefined && b !== undefined && Number(a) > 30000 && Number.isFinite(Number(b))) old.set(excelDate(a), Number(b));
    }
    if (old.size === 0) throw new Error(`no old values read from sheet ${name}`);
    revisions.push({ date, old });
  }
  return revisions.sort((x, y) => (x.date < y.date ? -1 : 1));
}

// ---------- target ----------
// vintages[v] = weekly readings as known when exactly v revisions had been published.
export function buildTarget(daily, revisions) {
  const days = [...daily.keys()].sort();
  const first = weekFriday(days[0]); const last = weekFriday(days.at(-1));
  const fridays = []; for (let f = first; f <= last; f = addDays(f, 7)) fridays.push(f);
  const index = new Map(fridays.map((f, i) => [f, i]));
  const vintages = [];
  for (let v = 0; v <= revisions.length; v += 1) {
    const weekly = new Array(fridays.length).fill(null);
    for (const d of days) {
      let value = daily.get(d);
      for (let r = v; r < revisions.length; r += 1) if (revisions[r].old.has(d)) { value = revisions[r].old.get(d); break; }
      weekly[index.get(weekFriday(d))] = value; // days ascend, so the last day of the week wins
    }
    vintages.push(weekly);
  }
  // If the file ends mid-week, that week's reading is not final: drop it.
  const lastDay = days.at(-1);
  const complete = new Date(toMs(lastDay)).getUTCDay() === 5 ? fridays.length : fridays.length - 1;
  return { fridays: fridays.slice(0, complete), vintages: vintages.map((w) => w.slice(0, complete)), revisionDates: revisions.map((r) => r.date) };
}
const issueDate = (friday) => addDays(friday, 5); // the Wednesday after
const vintageAt = (target, date) => target.revisionDates.filter((r) => r <= date).length;

export function eventLabel(weekly, i) {
  const up = (k) => weekly[k] !== null && weekly[k] !== undefined && weekly[k] > 0;
  return (up(i + 1) && up(i + 2)) || (up(i + 2) && up(i + 3)) || (up(i + 3) && up(i + 4)) ? 1 : 0;
}
export function onsetWeeks(weekly, uptoInclusive) {
  const up = (k) => k >= 0 && weekly[k] !== null && weekly[k] > 0; const out = [];
  for (let k = 1; k + 1 <= uptoInclusive; k += 1) if (!up(k - 1) && up(k) && up(k + 1)) out.push(k);
  return out;
}

// ---------- candidates (current values throughout, as the plan fixes) ----------
function lastInRange(series, sortedDays, from, to) {
  let value = null; for (const d of sortedDays) { if (d > to) break; if (d >= from) value = series.get(d); } return value;
}
export function buildCandidates(fridays, { t10y2y, walcl, brent }) {
  const dT = [...t10y2y.keys()].sort(); const dW = [...walcl.keys()].sort(); const dB = [...brent.keys()].sort();
  const weeklyBrent = fridays.map((f) => lastInRange(brent, dB, addDays(f, -4), addDays(f, -1)));
  return fridays.map((f, i) => {
    const c1 = lastInRange(t10y2y, dT, addDays(f, -4), f);
    let k = -1; for (let j = 0; j < dW.length && dW[j] <= addDays(f, -2); j += 1) k = j;
    const c2 = k >= 4 ? (walcl.get(dW[k]) / walcl.get(dW[k - 4]) - 1) * 100 : null;
    const now = weeklyBrent[i]; const then = i >= 4 ? weeklyBrent[i - 4] : null;
    const c3 = now !== null && then !== null && now > 0 && then > 0 ? Math.abs(Math.log(now / then)) : null;
    return [c1, c2, c3];
  });
}

// ---------- ridge logistic regression ----------
function solve(A, b) {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c += 1) {
    let p = c; for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r += 1) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / M[i][i]);
}
const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

// Minimises sum(log-loss) + 0.5 * sum(beta_j^2) on inputs standardised with the training mean and n-1 standard deviation.
export function fitLogistic(X, y) {
  const n = X.length; const p = X[0].length;
  const mean = Array.from({ length: p }, (_, j) => X.reduce((s, r) => s + r[j], 0) / n);
  const sd = mean.map((m, j) => Math.sqrt(X.reduce((s, r) => s + (r[j] - m) ** 2, 0) / (n - 1)));
  if (n < 2 || sd.some((s) => !(s > 0))) return null;
  const Z = X.map((r) => [1, ...r.map((v, j) => (v - mean[j]) / sd[j])]);
  let beta = new Array(p + 1).fill(0);
  for (let step = 0; step < 200; step += 1) {
    const g = new Array(p + 1).fill(0); const H = Array.from({ length: p + 1 }, () => new Array(p + 1).fill(0));
    for (let i = 0; i < n; i += 1) {
      const pr = sigmoid(Z[i].reduce((s, v, j) => s + v * beta[j], 0)); const w = pr * (1 - pr);
      for (let a = 0; a <= p; a += 1) { g[a] += (pr - y[i]) * Z[i][a]; for (let b = 0; b <= p; b += 1) H[a][b] += w * Z[i][a] * Z[i][b]; }
    }
    for (let a = 1; a <= p; a += 1) { g[a] += beta[a]; H[a][a] += 1; }
    const delta = solve(H, g);
    if (!delta || delta.some((d) => !Number.isFinite(d))) return null;
    beta = beta.map((b, j) => b - delta[j]);
    if (delta.every((d) => Math.abs(d) < 1e-10)) return { beta, mean, sd, predict: (x) => sigmoid(beta[0] + x.reduce((s, v, j) => s + beta[j + 1] * (v - mean[j]) / sd[j], 0)) };
  }
  return null;
}

// ---------- walk-forward ----------
const SUBSETS = { ofrOnly: [0, 1], full: [0, 1, 2, 3, 4], plusC1: [0, 1, 2], plusC2: [0, 1, 3], plusC3: [0, 1, 4] };

export function walkForward(target, candidates) {
  const { fridays, vintages } = target; const rows = []; const skipped = [];
  const features = (weekly, j) => {
    const level = weekly[j]; const back = j >= 4 ? weekly[j - 4] : null; const c = candidates[j];
    if (level === null || back === null || c.some((v) => v === null || !Number.isFinite(v))) return null;
    return [level, level - back, ...c];
  };
  for (let i = 0; i < fridays.length; i += 1) {
    const weekly = vintages[vintageAt(target, issueDate(fridays[i]))];
    if (weekly[i] === null || !(weekly[i] < 0)) continue; // no forecast when the reading is not below 0
    if (onsetWeeks(weekly, i).length < 8) continue; // not yet 8 transitions on record
    const x = features(weekly, i);
    if (!x) { skipped.push({ week: fridays[i], reason: 'missing input' }); continue; }
    const X = []; const y = [];
    for (let j = 0; j <= i - 4; j += 1) {
      if (weekly[j] === null || !(weekly[j] < 0)) continue;
      const f = features(weekly, j); if (!f) continue;
      X.push(f); y.push(eventLabel(weekly, j));
    }
    const fits = Object.fromEntries(Object.entries(SUBSETS).map(([name, cols]) => [name, X.length ? fitLogistic(X.map((r) => cols.map((c) => r[c])), y) : null]));
    if (!fits.ofrOnly || !fits.full) { skipped.push({ week: fridays[i], reason: 'no convergence' }); continue; }
    const row = { week: fridays[i], issued: issueDate(fridays[i]), reading: weekly[i], trainingWeeks: X.length, x,
      base1: y.reduce((s, v) => s + v, 0) / y.length, base2: 0, base3: fits.ofrOnly.predict(SUBSETS.ofrOnly.map((c) => x[c])), model: fits.full.predict(x) };
    for (const name of ['plusC1', 'plusC2', 'plusC3']) row[name] = fits[name] ? fits[name].predict(SUBSETS[name].map((c) => x[c])) : null;
    if (i + 4 < fridays.length) row.outcome = eventLabel(vintages[vintageAt(target, issueDate(fridays[i + 4]))], i);
    rows.push(row);
  }
  return { rows, skipped };
}

// ---------- evaluation ----------
function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const brier = (rows, key) => rows.reduce((s, r) => s + (r[key] - r.outcome) ** 2, 0) / rows.length;
const skill = (rows, key, ref) => 1 - brier(rows, key) / brier(rows, ref);

export function evaluate(allRows, { resamples = 10000, seed = 20261208 } = {}) {
  const rows = allRows.filter((r) => r.outcome === 0 || r.outcome === 1);
  if (rows.length === 0) return { scored: 0, verdict: 'no scored forecasts' };
  const byYear = new Map(); for (const r of rows) { const y = r.week.slice(0, 4); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(r); }
  const years = [...byYear.keys()].sort(); const rand = mulberry32(seed); const draws = [];
  for (let b = 0; b < resamples; b += 1) {
    const sample = []; for (let k = 0; k < years.length; k += 1) sample.push(...byYear.get(years[Math.floor(rand() * years.length)]));
    const s = skill(sample, 'model', 'base3'); if (Number.isFinite(s)) draws.push(s);
  }
  draws.sort((a, b) => a - b);
  const interval = [draws[Math.floor(0.05 * (draws.length - 1))], draws[Math.ceil(0.95 * (draws.length - 1))]];
  const frequency = rows.reduce((s, r) => s + r.outcome, 0) / rows.length; const meanForecast = rows.reduce((s, r) => s + r.model, 0) / rows.length;
  const vs = { base1: skill(rows, 'model', 'base1'), base2: skill(rows, 'model', 'base2'), base3: skill(rows, 'model', 'base3') };
  const calibrated = frequency > 0 && meanForecast >= frequency / 2 && meanForecast <= frequency * 2;
  const verdict = interval[0] > 0 && vs.base1 > 0 && vs.base2 > 0 && calibrated ? 'pass' : interval[1] < 0 ? 'worse than baseline' : 'inconclusive';
  const bins = [[0, 0.05], [0.05, 0.15], [0.15, 1.0000001]].map(([lo, hi]) => { const g = rows.filter((r) => r.model >= lo && r.model < hi); return { from: lo, to: Math.min(hi, 1), forecasts: g.length, meanForecast: g.length ? g.reduce((s, r) => s + r.model, 0) / g.length : null, observed: g.length ? g.reduce((s, r) => s + r.outcome, 0) / g.length : null }; });
  const single = Object.fromEntries(['plusC1', 'plusC2', 'plusC3'].map((k) => { const g = rows.filter((r) => r[k] !== null); return [k, g.length ? { forecasts: g.length, skillVsBase3: skill(g, k, 'base3') } : null]; }));
  const segment = rows.filter((r) => r.week >= '2022-01-01' && r.week <= '2023-06-26');
  return { scored: rows.length, events: rows.reduce((s, r) => s + r.outcome, 0), years: years.length, yearsWithEvents: years.filter((y) => byYear.get(y).some((r) => r.outcome === 1)).length,
    brier: { model: brier(rows, 'model'), base1: brier(rows, 'base1'), base2: brier(rows, 'base2'), base3: brier(rows, 'base3') }, skill: vs, interval90: interval, resamplesUsed: draws.length,
    frequency, meanForecast, calibrated, verdict, bins, single,
    revisedSegment2022to2023: segment.length ? { forecasts: segment.length, events: segment.reduce((s, r) => s + r.outcome, 0), brierModel: brier(segment, 'model'), brierBase3: brier(segment, 'base3') } : null };
}

export function beforeTransitions(target, rows) {
  const weekly = target.vintages.at(-1); const byWeek = new Map(rows.map((r) => [r.week, r]));
  return onsetWeeks(weekly, weekly.length - 1).map((k) => ({ onset: target.fridays[k], weeks: [4, 3, 2, 1].map((back) => { const r = byWeek.get(target.fridays[k - back]); return r ? { week: r.week, model: r.model, base3: r.base3, outcome: r.outcome ?? null } : { week: target.fridays[k - back] ?? null, forecast: false }; }) })).filter((t) => t.weeks.some((w) => w.forecast !== false));
}

// ---------- self-test on made-up series ----------
function syntheticWorld(seed, mode) {
  const rand = mulberry32(seed); const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const days = []; for (let d = '2000-01-03'; d <= '2026-11-27'; d = addDays(d, 1)) if (![0, 6].includes(new Date(toMs(d)).getUTCDay())) days.push(d);
  const weeks = Math.ceil(days.length / 5) + 2; const driver = []; let s = 0; for (let w = 0; w < weeks; w += 1) { s = 0.9 * s + gauss(); driver.push(s); }
  // The index mean-reverts around -1 and is pushed up three weeks after the driver was high, so the driver leads it.
  const daily = new Map(); let x = -1;
  days.forEach((d, i) => { const w = Math.floor(i / 5); const push = w >= 3 ? Math.max(0, driver[w - 3] - 1.5) : 0; x = 0.97 * x + 0.03 * (-1 + 4 * push) + 0.12 * gauss(); daily.set(d, Math.round(x * 1000) / 1000); });
  const series = (fn) => new Map(days.map((d, i) => [d, fn(Math.floor(i / 5), i)]));
  const t10y2y = series((w) => (mode === 'signal' ? driver[w] : gauss()));
  const brent = series(() => 50 * Math.exp(0.05 * gauss()));
  const walcl = new Map(days.filter((d) => new Date(toMs(d)).getUTCDay() === 3).map((d, i) => [d, 1000 + i + 5 * gauss()]));
  return { daily, t10y2y, walcl, brent };
}
const runWorld = (w, revisions = []) => { const target = buildTarget(w.daily, revisions); return { target, ...walkForward(target, buildCandidates(target.fridays, w)) }; };

export function selfTest() {
  const results = []; const ok = (name, pass, detail = '') => { results.push({ name, pass: Boolean(pass), detail }); };
  ok('week ends on Friday', weekFriday('2026-12-07') === '2026-12-11' && weekFriday('2026-12-11') === '2026-12-11' && weekFriday('2026-12-12') === '2026-12-18');
  ok('event needs two consecutive weeks above 0 within four', eventLabel([-1, 1, -1, 1, 1], 0) === 1 && eventLabel([-1, 1, -1, 1, -1, 1], 0) === 0 && eventLabel([-1, -1, -1, -1, 1, 1], 0) === 0 && eventLabel([-1, 0, 0, 1, null], 0) === 0);
  ok('transitions counted once known', JSON.stringify(onsetWeeks([-1, 1, 1, 1, -1, 1, -1, 1, 1], 8)) === '[1,7]' && onsetWeeks([-1, 1, 1], 1).length === 0);
  // logistic solver: gradient is zero at the answer, and the answer matches plain gradient descent
  { const r = mulberry32(7); const X = Array.from({ length: 300 }, () => [r() * 4 - 2, r() * 10]); const y = X.map((v) => (r() < sigmoid(-1 + 1.2 * v[0] - 0.1 * v[1]) ? 1 : 0)); const fit = fitLogistic(X, y);
    const Z = X.map((v) => [1, (v[0] - fit.mean[0]) / fit.sd[0], (v[1] - fit.mean[1]) / fit.sd[1]]);
    const grad = (b) => [0, 1, 2].map((a) => Z.reduce((s, z, i) => s + (sigmoid(z[0] * b[0] + z[1] * b[1] + z[2] * b[2]) - y[i]) * z[a], 0) + (a ? b[a] : 0));
    let b = [0, 0, 0]; for (let k = 0; k < 20000; k += 1) { const g = grad(b); b = b.map((v, j) => v - 0.002 * g[j]); }
    ok('logistic fit has zero gradient', Math.max(...grad(fit.beta).map(Math.abs)) < 1e-7);
    ok('logistic fit matches gradient descent', Math.max(...b.map((v, j) => Math.abs(v - fit.beta[j]))) < 1e-5, JSON.stringify(fit.beta.map((v) => +v.toFixed(4))));
    ok('constant input is refused', fitLogistic(X.map((v) => [v[0], 3]), y) === null); }
  // a world where one candidate leads the index must be detected; a world of pure noise must not pass
  const signal = runWorld(syntheticWorld(11, 'signal')); const eSignal = evaluate(signal.rows, { resamples: 2000 });
  ok('made-up leading signal is detected', eSignal.verdict === 'pass', `skill ${eSignal.skill?.base3?.toFixed(3)} interval ${eSignal.interval90?.map((v) => v.toFixed(3))} n=${eSignal.scored} events=${eSignal.events}`);
  let noisePass = 0; const noiseSkills = [];
  for (const seed of [21, 22, 23, 24, 25, 26]) { const e = evaluate(runWorld(syntheticWorld(seed, 'noise')).rows, { resamples: 1000 }); if (e.verdict === 'pass') noisePass += 1; noiseSkills.push(e.skill?.base3?.toFixed(3)); }
  ok('pure-noise candidates do not pass', noisePass === 0, `skills ${noiseSkills.join(' ')}`);
  // no look-ahead: cutting the data off later must not change any forecast already issued
  { const full = syntheticWorld(11, 'signal'); const cut = '2019-06-28'; const trim = (m) => new Map([...m].filter(([d]) => d <= cut));
    const part = runWorld({ daily: trim(full.daily), t10y2y: trim(full.t10y2y), walcl: trim(full.walcl), brent: trim(full.brent) });
    const fullByWeek = new Map(signal.rows.map((r) => [r.week, r]));
    const same = part.rows.length > 50 && part.rows.every((r) => { const f = fullByWeek.get(r.week); return f && f.model === r.model && f.base3 === r.base3 && f.base1 === r.base1 && (r.outcome === undefined || r.outcome === f.outcome); });
    ok('forecasts do not depend on later data', same, `${part.rows.length} forecasts compared`); }
  // revisions: a forecast issued before a revision uses the old values; training afterwards uses the new ones
  { const w = syntheticWorld(11, 'signal'); const revDate = '2015-07-01'; const old = new Map();
    for (const [d, v] of w.daily) if (d >= '2014-01-01' && d < revDate) old.set(d, v - 0.6);
    const revised = runWorld(w, [{ date: revDate, old }]); const base = new Map(signal.rows.map((r) => [r.week, r]));
    const before = revised.rows.filter((r) => r.issued < revDate && r.week >= '2014-02-01'); const after = revised.rows.filter((r) => r.week > '2015-09-01');
    ok('old values are used before a revision', before.length > 0 && before.every((r) => { const k = revised.target.fridays.indexOf(r.week); return r.reading === revised.target.vintages[0][k] && r.reading !== revised.target.vintages[1][k]; }), `${before.length} forecasts`);
    ok('current values are used after a revision', after.length > 0 && after.every((r) => base.get(r.week)?.model === r.model), `${after.length} forecasts`); }
  // revision workbook reader, on a workbook built here
  { const sheet = (rows) => `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => `<c r="${'ABC'[j]}${i + 1}"${typeof v === 'string' ? ' t="s"' : ''}><v>${typeof v === 'string' ? 0 : v}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
    const entries = [['xl/workbook.xml', '<workbook><sheets><sheet name="List of Revisions" sheetId="1" r:id="rId1"/><sheet name="Revision 2018-05-18" sheetId="2" r:id="rId2"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'],
      ['xl/worksheets/sheet1.xml', sheet([['x']])], ['xl/worksheets/sheet2.xml', sheet([['Date', 'Old', 'New'], [43010, -3.605, -3.455], [43011, -3.7, -3.545]])]];
    const parts = []; const central = []; let offset = 0;
    for (const [name, text] of entries) { const data = zlib.deflateRawSync(Buffer.from(text)); const n = Buffer.from(name); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
      parts.push(h, n, data); central.push(c, n); offset += 30 + n.length + data.length; }
    const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    const revs = parseRevisionWorkbook(Buffer.concat([...parts, cd, end]));
    ok('revision workbook is read', revs.length === 1 && revs[0].date === '2018-05-18' && revs[0].old.get('2017-10-02') === -3.605 && revs[0].old.get('2017-10-03') === -3.7); }
  return results;
}

// ---------- command line ----------
function main(argv) {
  const args = Object.fromEntries(argv.map((a, i) => (a.startsWith('--') ? [a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true] : null)).filter(Boolean));
  const self = fileURLToPath(import.meta.url); const scriptSha256 = crypto.createHash('sha256').update(fs.readFileSync(self)).digest('hex');
  if (args['self-test']) {
    const results = selfTest(); for (const r of results) console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
    console.log(`script sha256 ${scriptSha256}`); process.exitCode = results.every((r) => r.pass) ? 0 : 1; return;
  }
  for (const k of ['ofr', 'revisions', 't10y2y', 'walcl', 'brent', 'out']) if (typeof args[k] !== 'string') throw new Error(`missing --${k}`);
  const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const target = buildTarget(parseDatedCsv(fs.readFileSync(args.ofr, 'utf8')), parseRevisionWorkbook(fs.readFileSync(args.revisions)));
  const series = Object.fromEntries(['t10y2y', 'walcl', 'brent'].map((k) => [k, parseDatedCsv(fs.readFileSync(args[k], 'utf8'))]));
  const { rows, skipped } = walkForward(target, buildCandidates(target.fridays, series));
  const report = { plan: 'deliverables/engineering-assurance/forward-research-preregistration-2026-12-08.md', scriptSha256, inputs: Object.fromEntries(['ofr', 'revisions', 't10y2y', 'walcl', 'brent'].map((k) => [k, hash(args[k])])),
    revisionDates: target.revisionDates, weeks: target.fridays.length, forecasts: rows.length, skipped, evaluation: evaluate(rows), beforeTransitions: beforeTransitions(target, rows), rows };
  fs.writeFileSync(args.out, `${JSON.stringify(report, null, 1)}\n`);
  console.log(JSON.stringify({ scriptSha256, forecasts: rows.length, skipped: skipped.length, evaluation: report.evaluation }, null, 1));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main(process.argv.slice(2));
