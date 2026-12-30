import { spawnSync } from 'node:child_process';
import calibration from '../../config/world-order-structural-channels.json' with { type: 'json' };
import { formatTimestamp } from '../../scripts/gdelt/events-candidate.mjs';
import { expectedFreshnessFromSources, expectedSourceMode } from '../../scripts/review-world-order-stress.mjs';
import { eventsSourceFromWindow } from '../../scripts/world-order/gdelt-events-score.mjs';
import { STRUCTURAL_KEYS, structuralScore } from '../../scripts/world-order/structural-channels.mjs';

// Three valid daily readings at the given clock, each at its reference (score 50).
export function dailyChannels(nowMs) {
  const day = back => new Date(nowMs - back * 86400000).toISOString().slice(0, 10);
  return Object.fromEntries(STRUCTURAL_KEYS.map(key => {
    const value = calibration.references[key], bloc = key === 'blocFormation';
    return [key, { status: 'ok', reason: null, calibrationId: calibration.id, reference: value, value, score: structuralScore(key, value),
      lastFetchedAt: new Date(nowMs).toISOString(), windowStart: day(bloc ? 7 : 30), windowEnd: day(1),
      ...(bloc ? { days: Array.from({ length: 7 }, (_, i) => ({ day: day(i + 1), friction: Math.round(value * 100), cross: 100000 })) } : {}) }];
  }));
}

// A complete free Events window ending the day before the given clock. Tests use this instead of
// the published reading, which may be a stale one on any given day.
export function eventsSource(nowMs) {
  const DAY = 86400000, today = Math.floor(nowMs / DAY) * DAY, day = back => formatTimestamp(today - back * DAY).slice(0, 8);
  return eventsSourceFromWindow({ startDay: day(7), endDay: day(1), downloadedFiles: 672, quarantinedRows: 0, conflictingIds: 0, ambiguousIds: 0,
    statisticallyQualified: true, validSubsetCounts: { violence: 40000, verbal: 1000, broadMaterial: 1000, unknownCountry: 10, countries: { USA: 100 } } },
  { latestTimestamp: formatTimestamp(Math.floor(nowMs / 900000) * 900000), acquiredAt: new Date(nowMs).toISOString(), nowMs });
}

// The published snapshot with new readings and scores, and the freshness those readings imply.
export function withReadings(world, scored, nowMs, readings) {
  const externalSources = { ...world.externalSources, ...readings }, freshness = expectedFreshnessFromSources(externalSources);
  return structuredClone({ ...world, ...scored, updatedAt: new Date(nowMs).toISOString(), externalSources, freshness, sourceMode: expectedSourceMode(freshness) });
}

// Runs one check script as if the given snapshot were the published one. Nothing is written.
export function checkPublished(script, snapshot) {
  const child = `import fs from 'node:fs'; import path from 'node:path'; import { syncBuiltinESMExports } from 'node:module';
    const payload = fs.readFileSync(0, 'utf8'), original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) { return typeof file === 'string' && path.resolve(file) === path.resolve('data/world-order-stress.json') ? payload : original.call(this, file, ...args); };
    syncBuiltinESMExports(); await import('./scripts/${script}');`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', child], { input: JSON.stringify(snapshot), encoding: 'utf8', windowsHide: true });
}
