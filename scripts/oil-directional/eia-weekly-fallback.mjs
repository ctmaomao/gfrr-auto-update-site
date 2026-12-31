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

export function publishedEiaWindow(now) {
  if (!Number.isFinite(now) || now >= expires) return null;
  const index = releases.findLastIndex(([, at]) => Date.parse(at) <= now);
  if (index < 0) return null;
  const [week, releaseAt] = releases[index];
  return {week, releaseAt, validUntil: releases[index + 1]?.[1] ?? new Date(expires).toISOString()};
}

// Only a complete, consistent refresh can replace the initial API snapshot.
// A short response must not erase the history used for changes and seasonality.
function validRefresh(previous, result, week) {
  const rows = result?.series;
  if (!result?.ok || !Array.isArray(rows) || rows.length < 14 || rows.at(-1).period !== week) return false;
  const values = new Map(rows.map(({period, value}) => [period, value]));
  if (values.size !== rows.length || previous?.series?.some(row => values.get(row.period) !== row.value)) return false;
  return rows.slice(-14).every(({period}, i) => Date.parse(period) === Date.parse(week) - (13 - i) * 7 * DAY_MS);
}

export async function selectEiaWeeklyCohort(api, ids, now, probe, {refresh, wpsr, report = () => {}} = {}) {
  const primary = {seriesById: api, fallback: null};
  const pin = publishedEiaWindow(now);
  if (!pin) return primary;
  const {week, releaseAt} = pin;
  const latest = id => api[id]?.series?.at(-1)?.period ?? '';
  // No downgrade if any API series is newer, or fetch if API has the whole week.
  const pending = ids.filter(id => latest(id) !== week);
  report(`target=${week} API aligned=${ids.length - pending.length}/${ids.length}` +
    pending.map(id => ` ${id}=${latest(id) || api[id]?.reason || 'missing'}`).join(''));
  if (!pending.length || ids.some(id => latest(id) > week)) return primary;

  // One revalidation per lagging/transient series, with one shared time budget.
  // Do not retry authentication, throttling or invalid data. Never splice weeks.
  const checked = {...api};
  let conflict = false;
  // An incomplete response can veto an older snapshot, never supply a missing row.
  const vetoRows = {};
  function onValidated(id, rows) {
    const prior = new Map(checked[id]?.series?.map(row=>[row.period,row.value]));
    if (rows.some(row=>row.period > week || (prior.has(row.period) && prior.get(row.period) !== row.value))) conflict = true;
    (vetoRows[id] ??= []).push(...rows.slice(-14));
  }
  if (refresh && pending.every(id => api[id]?.ok || /^(timeout|network_error|http_50[0234])$/.test(api[id]?.reason))) {
    const signal = AbortSignal.timeout(15_000);
    for (const id of pending) {
      if (signal.aborted) break;
      let result;
      try {
        result = await refresh(id, signal);
      } catch {
        report(`API recheck ${id} failed`);
        break;
      }
      if (!validRefresh(api[id], result, week)) {
        if (result?.ok && Array.isArray(result.series)) {
          onValidated(id, result.series);
        }
        report(`API recheck ${id} rejected=${result?.reason || 'week_or_history_mismatch'}`);
        break;
      }
      checked[id] = result;
    }
    if (pending.every(id => checked[id]?.series?.at(-1)?.period === week)) {
      report(`API recheck aligned=${ids.length}/${ids.length} target=${week}`);
      return {seriesById: checked, fallback: null};
    }
  }

  if (wpsr && !conflict) {
    try {
      const result = await wpsr(pin,checked,vetoRows);
      report('WPSR verified 8/8 '+result.ingestion.channel+' target='+week);
      return result;
    } catch (error) {
      const reason = /^(csv_[a-z]+|history_gap|invalid_history|http_[0-9]{3})$/.test(error?.message)
        ? error.message : 'unavailable';
      report('WPSR rejected='+reason);
      if (reason === 'csv_conflict') return {...primary,checked,conflict:true,vetoRows,rejection:reason};
    }
  }
  const reject = reason => {
    report(`DNav target=${week} rejected=${reason}`);
    return {...primary, checked, conflict, vetoRows, rejection:reason};
  };
  try {
    const {byId} = probe
      ? await probe(week, releaseAt, {now, project: true})
      : await probeDnavCohort(week, releaseAt, {now, project: true, report, onValidated});
    if (Object.keys(byId).length !== ids.length) return reject('incomplete_cohort');
    const seriesById = {};
    for (const id of ids) {
      const row = byId[id];
      const backup = row?.observations;
      if (!backup || backup.at(-1)?.period !== week || !/^[a-f0-9]{64}$/.test(row.sha256)) return reject('invalid_series ' + id);
      // Refuse conflicting vintages, including older observations used by seasonality.
      const comparable = new Map(backup.map(({period, value}) => [period, value]));
      const conflict = checked[id]?.series?.find(({period,value}) => comparable.has(period) && comparable.get(period) !== value);
      if (conflict) return reject(`overlap_conflict ${id} ${conflict.period}`);
      seriesById[id] = {ok: true, series: backup, dnavSha256: row.sha256};
    }
    if (conflict) return reject('observation_conflict');
    report(`DNav aligned=${ids.length}/${ids.length} target=${week}`);
    return {seriesById, fallback: {asOfDate: week, scheduledReleaseAt: releaseAt}};
  } catch (error) {
    return reject(error?.dnavReason || 'probe_failed');
  }
}
