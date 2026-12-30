import calibration from '../../config/world-order-structural-channels.json' with { type: 'json' };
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
