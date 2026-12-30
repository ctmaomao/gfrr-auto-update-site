// Three free daily inputs, one for each World Order dimension below (ADR-0132):
//   blocFormation         how much of the day's cross-country news events is friction between the two blocs
//   economicWeaponization how often US newspapers report trade-policy uncertainty
//   capitalControlRisk    how many people and companies the UK government newly froze out of its financial system
import calibration from '../../config/world-order-structural-channels.json' with { type: 'json' };
import { DAILY_EVENTS_LIMITS, downloadCapped, downloadDailyEvents } from '../gdelt/events-download.mjs';
import { readEventsZip } from '../gdelt/events-zip.mjs';

export const STRUCTURAL_KEYS = Object.freeze(['blocFormation', 'economicWeaponization', 'capitalControlRisk']);
export const TRADE_POLICY_URL = 'https://www.policyuncertainty.com/media/All_Daily_TPU_Data.csv';
export const UK_SANCTIONS_URL = 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml';
const DAY = 86400000;
const NOTICE_AFTER_DAYS = 14;
const MIN_CROSS_ROWS = 3000;
// How far behind its download a reading may end and still count as current. The UK list ends on its own date;
// its longest quiet spell since 2021 is 53 days.
const MAX_LAG_DAYS = Object.freeze({ blocFormation: 3, economicWeaponization: 10, capitalControlRisk: 60 });
export const CHANNEL_EVIDENCE_SOURCES = Object.freeze({ blocFormation: 'gdeltDaily', economicWeaponization: 'tradePolicy', capitalControlRisk: 'ukSanctions' });
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
const compactDay = ms => isoDay(ms).replaceAll('-', '');
const dayMs = value => (/^\d{4}-\d{2}-\d{2}$/u.test(value ?? '') && isoDay(Date.parse(value)) === value ? Date.parse(value) : NaN);
const today = nowMs => Math.floor(nowMs / DAY) * DAY;

// Membership, not a judgement on any single dispute. The event files hardly ever name Romania, Slovenia or
// Montenegro, so those three codes add nothing in practice.
const BLOC_A = new Set(calibration.blocs.a), BLOC_B = new Set(calibration.blocs.b);
// CAMEO 10-17: demand, disapprove, reject, threaten, protest, show force, cut ties, coerce.
// 18-20 (assault, fight, mass violence) already feed two other dimensions and must not be counted here.
const FRICTION_ROOT = /^1[0-7]$/u;

export function countBlocFriction(text) {
  let rows = 0, malformed = 0, cross = 0, friction = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    rows++;
    const field = line.split('\t'), first = field[7], second = field[17], root = field[28];
    if (field.length !== 58 || !/^(?:0[1-9]|1\d|20)$/u.test(root)) { malformed++; continue; }
    if (!first || !second || first === second) continue;
    cross++;
    if (FRICTION_ROOT.test(root) && ((BLOC_A.has(first) && BLOC_B.has(second)) || (BLOC_B.has(first) && BLOC_A.has(second)))) friction++;
  }
  // The quietest of 309 sampled days since 2021 still had 9,831 cross-country rows.
  if (cross < MIN_CROSS_ROWS || malformed > rows * 0.01) throw new Error('event file is incomplete or has a new layout');
  return { friction, cross };
}

const goodDay = item => Number.isFinite(dayMs(item?.day)) && Number.isSafeInteger(item.friction) && Number.isSafeInteger(item.cross)
  && item.friction >= 0 && item.friction <= item.cross && item.cross >= MIN_CROSS_ROWS;
const blocShare = days => {
  const total = key => days.reduce((sum, item) => sum + item[key], 0);
  return Number((1000 * total('friction') / total('cross')).toFixed(2));
};

async function readBlocFriction({ previous, nowMs, fetchImpl }) {
  const cached = new Map((previous?.days ?? []).map(item => [item.day, item]));
  const days = []; let lastError = null;
  // Up to two of the last nine days may be missing: GDELT has skipped single days before.
  for (let back = 1; back <= 9 && days.length < 7; back++) {
    const ms = today(nowMs) - back * DAY, day = isoDay(ms);
    if (cached.has(day)) { days.push(cached.get(day)); continue; }
    try {
      const stamp = compactDay(ms);
      days.push({ day, ...countBlocFriction(readEventsZip(await downloadDailyEvents(stamp, { fetchImpl }), stamp, DAILY_EVENTS_LIMITS)) });
    } catch (error) { lastError = error; }
    if (back === 3 && days.length === 0) throw lastError;
  }
  if (days.length < 5) throw lastError ?? new Error('too few event days');
  return { value: blocShare(days), windowStart: days.at(-1).day, windowEnd: days[0].day, days };
}

export function averageTradePolicy(text, nowMs) {
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  if (lines[0] !== 'day,month,year,daily_tpu_index') throw new Error('trade-policy file has a new layout');
  const values = new Map();
  for (const line of lines.slice(1)) {
    const [day, month, year, value, ...rest] = line.split(',');
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (rest.length === 0 && value?.trim() && Number(value) >= 0 && dayMs(date) < today(nowMs)) values.set(date, Number(value));
  }
  if (values.size < 10000) throw new Error('trade-policy file is incomplete');
  const end = Math.max(...[...values.keys()].map(dayMs));
  const recent = Array.from({ length: 30 }, (_, index) => values.get(isoDay(end - index * DAY))).filter(Number.isFinite);
  if (recent.length < 24) throw new Error('trade-policy file has too many gaps');
  return { value: recent.reduce((sum, item) => sum + item, 0) / recent.length, windowStart: isoDay(end - 29 * DAY), windowEnd: isoDay(end) };
}

export function countAssetFreezes(text, nowMs) {
  const date = value => { const [, day, month, year] = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(value ?? '') ?? []; return dayMs(`${year}-${month}-${day}`); };
  const tag = (block, name) => new RegExp(`<${name}>([^<]*)</${name}>`, 'u').exec(block)?.[1];
  // The window ends on the list's own date. Ending it today would let a list that stopped updating drain to zero and look calm.
  const end = date(tag(text.slice(0, 2000), 'DateGenerated')), start = end - 90 * DAY;
  const entries = text.split('<Designation>').slice(1);
  // The list has held more than 5,000 entries since 2022.
  if (entries.length < 4000 || !text.trimEnd().endsWith('</Designations>')) throw new Error('UK sanctions list is incomplete');
  if (!(end <= nowMs)) throw new Error('UK sanctions list date is missing or in the future');
  let value = 0, undated = 0;
  for (const entry of entries) {
    const designated = date(tag(entry, 'DateDesignated'));
    if (!Number.isFinite(designated)) { undated++; continue; }
    if (designated > start && designated <= end && /asset freeze/iu.test(tag(entry, 'SanctionsImposed') ?? '')) value++;
  }
  if (undated > entries.length * 0.01) throw new Error('UK sanctions list has a new layout');
  return { value, windowStart: isoDay(start + DAY), windowEnd: isoDay(end) };
}

export function structuralScore(key, value) {
  const reference = calibration.references[key];
  if (!(reference > 0) || !(value >= 0) || !Number.isFinite(value)) throw new Error('structural_channel_value_invalid');
  return Math.round(100 * value / (value + reference));
}

export function validateStructuralChannels(channels, nowMs = Date.now()) {
  const fail = (key, why = '') => { throw new Error(`structural_channel_invalid:${key}${why}`); };
  if (!channels || typeof channels !== 'object' || Array.isArray(channels)) fail('shape');
  for (const [key, item] of Object.entries(channels)) {
    if (!STRUCTURAL_KEYS.includes(key) || !item || !['ok', 'stale'].includes(item.status)) fail(key);
    if (item.calibrationId !== calibration.id || item.reference !== calibration.references[key]) fail(key);
    if (typeof item.value !== 'number' || item.score !== structuralScore(key, item.value)) fail(key);
    const start = dayMs(item.windowStart), end = dayMs(item.windowEnd), fetched = Date.parse(item.lastFetchedAt);
    if (!(start < end) || !(end <= nowMs) || !(fetched <= nowMs) || !(end <= fetched)) fail(key);
    if (item.status === 'stale' && !item.reason) fail(key);
    if (dayMs(isoDay(fetched)) - end > MAX_LAG_DAYS[key] * DAY) fail(key, `: the source stops at ${item.windowEnd}`);
    if (key === 'blocFormation') {
      const days = item.days;
      if (!Array.isArray(days) || days.length < 5 || days.length > 7 || !days.every(goodDay)
        || days.some((entry, index) => index > 0 && !(entry.day < days[index - 1].day))
        || days[0].day !== item.windowEnd || days.at(-1).day !== item.windowStart || blocShare(days) !== item.value) fail(key, ': daily counts do not match');
    }
  }
  return channels;
}

// Scoring and publication need all three. A missing one stops the refresh, so the last published snapshot stays up.
export function requireStructuralChannels(channels, nowMs = Date.now()) {
  const missing = STRUCTURAL_KEYS.filter(key => !channels?.[key]);
  if (missing.length) throw new Error(`structural_channel_missing:${missing.join(',')}`);
  return validateStructuralChannels(channels, nowMs);
}

// A channel that cannot be read keeps its last reading and its own dates, and says so. One that has
// never been read is left out.
export async function fetchStructuralChannels({ config, previous, allowNetwork = true, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (!config?.enabled) return null;
  let kept = {};
  for (const key of STRUCTURAL_KEYS) {
    try { if (previous?.[key]) kept = { ...kept, ...validateStructuralChannels({ [key]: previous[key] }, now()) }; } catch { /* unusable: read afresh */ }
  }
  if (!allowNetwork) return kept;
  const nowMs = now();
  const text = async (url, maxBytes) => (await downloadCapped(url, { fetchImpl, maxBytes })).toString('utf8');
  const readers = {
    blocFormation: () => readBlocFriction({ previous: kept.blocFormation, nowMs, fetchImpl }),
    economicWeaponization: async () => averageTradePolicy(await text(TRADE_POLICY_URL, 4 * 1024 * 1024), nowMs),
    capitalControlRisk: async () => countAssetFreezes(await text(UK_SANCTIONS_URL, 96 * 1024 * 1024), nowMs)
  };
  const results = await Promise.all(STRUCTURAL_KEYS.map(async key => {
    let reason;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const reading = await readers[key]();
        reading.value = Number(reading.value.toFixed(2));
        const item = { status: 'ok', calibrationId: calibration.id, reference: calibration.references[key],
          score: structuralScore(key, reading.value), lastFetchedAt: new Date(now()).toISOString(), reason: null, ...reading };
        validateStructuralChannels({ [key]: item }, now());
        return [key, item];
      } catch (error) { reason = String(error?.message ?? error).slice(0, 160); }
    }
    return [key, kept[key] ? { ...kept[key], status: 'stale', reason } : null, reason];
  }));
  for (const [key, item, reason] of results) {
    if (item?.status === 'ok') continue;
    const age = item ? Math.floor((nowMs - dayMs(item.windowEnd)) / DAY) : null;
    const level = item && age <= NOTICE_AFTER_DAYS ? 'notice' : 'warning';
    console.log(`::${level}::World Order ${key} not updated (${reason}); ${item ? `keeping the reading that ends ${item.windowEnd}` : 'no earlier reading to keep'}.`);
  }
  return Object.fromEntries(results.filter(([, item]) => item).map(([key, item]) => [key, item]));
}
