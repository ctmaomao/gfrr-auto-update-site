import { execFileSync } from 'node:child_process';
import { ODP_BRENT_FRED, matchesOdpBrentSpotPair, validOdpBrentSpotPair } from '../realtime/odp-brent-spot-pair.mjs';

const BRANCH = 'realtime-data';
const REF = 'refs/remotes/origin/realtime-data';

// Follow the exact Daily input commit, not today's branch tip or a local cache.
export function readOdpBrentHistory(input, brentPrice, builtMs, git = args =>
  execFileSync('git',args,{encoding:'utf8',timeout:5000,maxBuffer:512*1024,stdio:['ignore','pipe','ignore']})) {
  const sha = input?.commitSha;
  const captured = Date.parse(input?.capturedAt);
  if (input?.branch !== BRANCH || !/^[a-f0-9]{40}$/u.test(sha || '') || !Number.isFinite(builtMs) || !Number.isFinite(captured)
    || new Date(captured).toISOString() !== input.capturedAt || captured > builtMs || brentPrice?.sourceStatus !== 'live' || brentPrice.quoteSource !== ODP_BRENT_FRED) return [];
  try {
    git(['merge-base','--is-ancestor',sha,REF]);
    const payload = JSON.parse(git(['show',`${sha}:realtime/market.json`]));
    const detail = payload?.sourceDetails?.brent;
    const pair = payload?.odpBrentSpotPair;
    if (payload?.updatedAt !== input.updatedAt || payload.sourceMode !== input.sourceMode
      || !['live','live-with-fallback'].includes(payload.sourceMode) || payload.cacheOnly !== false || payload.unavailable !== false
      || !validOdpBrentSpotPair(pair,payload.updatedAt,captured) || !matchesOdpBrentSpotPair(pair,detail,payload.values?.brent)
      || Date.parse(brentPrice.asOfDate) !== Date.parse(detail.timestamp) || brentPrice.value !== detail.value) return [];
    return pair.points.map(({date,value}) => ({brent:value, brentSource:ODP_BRENT_FRED, brentObservedAt:date}));
  } catch { return []; }
}
