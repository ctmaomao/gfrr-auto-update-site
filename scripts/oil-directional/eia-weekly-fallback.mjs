import { probeDnavCohort } from '../../tools/oil-directional/replay-eia-dnav-weekly.mjs';

// Official schedule, read on 2026-12-27; it covers all of 2027:
// https://www.eia.gov/petroleum/supply/weekly/schedule.php
// Standard release: Wednesday 10:30 Eastern. Listed holiday weeks: Thursday 12:00 Eastern.
// The backup stops before the first release that has not been read from that page. Extend it by
// reading the page again: replace the holiday list and the last week, never extrapolate.
const HOLIDAY_WEEKS = new Set([
  '2027-01-15', '2027-02-12', '2027-05-28', '2027-07-02', '2027-09-03', '2027-10-08'
]);
const FIRST_WEEK = '2026-11-20';
const LAST_WEEK = '2027-12-24';
const DAY_MS = 86_400_000;
// US daylight time in the covered period: 2027-03-14 to 2027-11-07 (no release on either day).
const easternOffsetHours = day => (day > '2027-03-14' && day < '2027-11-07' ? 4 : 5);

export function eiaReleaseAt(week) {
  const holiday = HOLIDAY_WEEKS.has(week);
  const day = new Date(Date.parse(week) + (holiday ? 6 : 5) * DAY_MS).toISOString().slice(0, 10);
  const minutes = (holiday ? 12 * 60 : 10 * 60 + 30) + easternOffsetHours(day) * 60;
  return new Date(Date.parse(day) + minutes * 60_000).toISOString();
}

const releases = [];
for (let ms = Date.parse(FIRST_WEEK); ms <= Date.parse(LAST_WEEK); ms += 7 * DAY_MS) {
  const week = new Date(ms).toISOString().slice(0, 10);
  releases.push([week, eiaReleaseAt(week)]);
}
const expires = Date.parse('2028-01-05T15:30:00.000Z');

export async function selectEiaWeeklyCohort(api, ids, now, probe = probeDnavCohort) {
  const primary = {seriesById: api, fallback: null};
  if (!Number.isFinite(now) || now >= expires) return primary;
  const pin = releases.findLast(([, releaseAt]) => Date.parse(releaseAt) <= now);
  if (!pin) return primary;
  const [week, releaseAt] = pin;
  const latest = id => api[id]?.series?.at(-1)?.period ?? '';
  // No downgrade if any API series is newer, or fetch if API has the whole week.
  if (ids.some(id => latest(id) > week) || ids.every(id => latest(id) === week)) return primary;
  try {
    const {byId} = await probe(week, releaseAt, {now, project: true});
    if (Object.keys(byId).length !== ids.length) return primary;
    const seriesById = {};
    for (const id of ids) {
      const row = byId[id];
      const backup = row?.observations;
      if (!backup || backup.at(-1)?.period !== week || !/^[a-f0-9]{64}$/.test(row.sha256)) return primary;
      // Refuse conflicting vintages, including older observations used by seasonality.
      const comparable = new Map(backup.map(({period, value}) => [period, value]));
      if (api[id]?.series?.some(({period,value}) => comparable.has(period) && comparable.get(period) !== value)) return primary;
      seriesById[id] = {ok: true, series: backup, dnavSha256: row.sha256};
    }
    return {seriesById, fallback: {asOfDate: week, scheduledReleaseAt: releaseAt}};
  } catch {
    return primary;
  }
}
