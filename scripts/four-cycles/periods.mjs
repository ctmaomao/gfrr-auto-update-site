import { catalog } from './catalog.mjs';

export const days = 86400000;
export function periodEnd(period) {
  const text = String(period);
  if (/^\d{4}$/.test(text)) return text + '-12-31';
  const q = /^(\d{4})-Q([1-4])$/.exec(text);
  const m = /^(\d{4})-(0[1-9]|1[012])$/.exec(text);
  if (q || m) {
    const [, year, number] = q || m;
    return new Date(Date.UTC(+year, +number * (q ? 3 : 1), 0)).toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) &&
      new Date(text).toISOString().slice(0, 10) === text) return text;
  throw new Error('Invalid observation period: ' + text);
}

export function shiftPeriod(period, steps) {
  const end = new Date(periodEnd(period));
  if (period.length === 4) return String(end.getUTCFullYear() + steps);
  const quarterly = period.includes('Q');
  const shifted = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + steps * (quarterly ? 3 : 1), 1));
  return quarterly ? shifted.getUTCFullYear() + '-Q' + (1 + Math.floor(shifted.getUTCMonth() / 3)) : shifted.toISOString().slice(0, 7);
}

export function limitDays(id) {
  if (['shortRate','longRate'].includes(id)) return 14;
  if (catalog[id].provider === 'bis') return 215; // BIS normally releases five months after quarter end.
  if (catalog[id].provider === 'industry') return 780; // Annual industry accounts can lag two years.
  return { A: 440, Q: 160, M: 100, T: 120 }[catalog[id].frequency];
}

export const tail = series => series?.points?.at(-1) ?? [null, null];

export function formatPeriod(period) {
  if (!period) return '观察期待确认';
  if (period.includes('Q')) return period.replace('-Q', ' 年第 ') + ' 季度';
  if (period.length === 4) return period + ' 年';
  return period;
}

export function expires(id, period) {
  return new Date(Date.parse(periodEnd(period)) + limitDays(id) * days).toISOString().slice(0, 10);
}

export function qualifies(id, series, asOf) {
  const [p, v] = tail(series);
  return p !== null && Number.isFinite(v) && series.status !== 'missing' &&
    asOf.slice(0, 10) <= expires(id, p);
}

export function normalize(id, points, asOf) {
  const expected = { A: /^\d{4}$/, Q: /^\d{4}-Q[1-4]$/, M: /^\d{4}-\d{2}$/, T: /^\d{4}-\d{2}-\d{2}$/ }[catalog[id].frequency];
  const seen = new Map();
  for (const [period, value] of points) {
    if (!expected.test(period) || !Number.isFinite(value)) throw new Error('Unexpected series values: ' + id);
    const end = periodEnd(period);
    if (catalog[id].frequency === 'A' ? period > asOf.slice(0, 4) : end > asOf.slice(0, 10)) continue;
    if (seen.has(period) && seen.get(period) !== value) throw new Error('Conflicting observations: ' + id);
    seen.set(period, value);
  }
  if (!seen.size) throw new Error('No observations: ' + id);
  return [...seen].sort(([a], [b]) => a.localeCompare(b)).slice(-({ A: 15, Q: 48, M: 120, T: 48 }[catalog[id].frequency]));
}
