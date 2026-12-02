// Two date-labelled spots from one existing DCOILBRENTEU response; ODP only.
export const ODP_BRENT_FRED = 'fred:DCOILBRENTEU';
const DAY = 86_400_000;
const SCHEMA = 'odp-fred-brent-spot-pair-v1';
const MAX_ROWS = 64;
const MAX_BYTES = 32_768;
function dateMs(input, timestamp = false) {
  const pattern = timestamp ? /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u : /^\d{4}-\d\d-\d\d$/u;
  if (typeof input !== 'string' || !pattern.test(input)) return NaN;
  const ms = Date.parse(input);
  return Number.isFinite(ms) && (timestamp ? new Date(ms).toISOString() : new Date(ms).toISOString().slice(0, 10)) === input ? ms : NaN;
}
function exactKeys(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => 'value' in (Object.getOwnPropertyDescriptor(value, key) ?? {}));
}

function responseRows(text, transport) {
  if (transport === 'api') {
    const body = JSON.parse(text);
    if (body?.units !== 'lin' || (body.series_id !== undefined && body.series_id !== 'DCOILBRENTEU')
      || !Array.isArray(body.observations) || (body.count !== undefined && body.count !== body.observations.length)) return null;
    return body.observations.map(row => [row?.date, row?.value]);
  }
  if (transport !== 'csv') return null;
  const rows = text.trim().split(/\r?\n/u);
  if (!['DATE,DCOILBRENTEU','observation_date,DCOILBRENTEU'].includes(rows.shift())) return null;
  const split = rows.map(row => row.split(','));
  return split.every(row => row.length === 2) ? split : null;
}

export function buildOdpBrentSpotPair(text, transport, receivedAt) {
  const received = dateMs(receivedAt, true);
  if (!Number.isFinite(received) || typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_BYTES) return null;
  let rows;
  try { rows = responseRows(text,transport); } catch { return null; }
  if (!rows || rows.length > MAX_ROWS) return null;
  const points = new Map();
  for (const [date, raw] of rows) {
    const observed = dateMs(date);
    if (!Number.isFinite(observed) || observed > received) return null;
    const missing = raw === '.' || raw === '';
    if (!missing && typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/u.test(raw))) return null;
    const value = missing ? null : Number(raw);
    if (!missing && (!Number.isFinite(value) || value <= 0)) return null;
    if (points.has(date) && points.get(date) !== value) return null;
    points.set(date,value);
  }
  const observations = [...points].filter(([,value]) => value !== null).sort(([a],[b]) => a.localeCompare(b));
  const end = observations.pop();
  if (!end) return null;
  const target = dateMs(end[0]) - 28 * DAY;
  const start = observations.sort(([a],[b]) => Math.abs(dateMs(a)-target) - Math.abs(dateMs(b)-target))[0];
  if (!start || Math.abs(dateMs(start[0])-target) > 10 * DAY) return null;
  return { schema: SCHEMA, source: ODP_BRENT_FRED, receivedAt, points:[start,end].map(([date,value]) => ({date,value})) };
}

export function validOdpBrentSpotPair(pair, realtimeUpdatedAt, builtMs) {
  if (!exactKeys(pair,['schema','source','receivedAt','points']) || pair.schema !== SCHEMA || pair.source !== ODP_BRENT_FRED
    || !Array.isArray(pair.points) || pair.points.length !== 2 || !Number.isFinite(builtMs)) return false;
  const startOfRun = dateMs(realtimeUpdatedAt,true);
  const received = dateMs(pair.receivedAt,true);
  if (!Number.isFinite(startOfRun) || !Number.isFinite(received) || received < startOfRun || received > builtMs) return false;
  if (![pair.points[0],pair.points[1]].every(point => exactKeys(point,['date','value']) && Number.isFinite(dateMs(point.date))
    && dateMs(point.date) <= received && Number.isFinite(point.value) && point.value > 0)) return false;
  const days = (dateMs(pair.points[1].date) - dateMs(pair.points[0].date)) / DAY;
  return days >= 18 && days <= 38;
}

export function matchesOdpBrentSpotPair(pair, detail, value) {
  const end = pair?.points?.[1];
  return !!end && detail?.ok === true && detail.fallbackUsed === false && (detail.promotionApplied === undefined || detail.promotionApplied === false)
    && detail.source === ODP_BRENT_FRED && detail.timestampKind === 'observation_date'
    && detail.timestamp === end.date && detail.value === end.value && value === end.value;
}
