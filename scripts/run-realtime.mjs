import { parseObservationTimestamp } from './daily/source-observation.mjs';
import { isFutureTimestampAge } from './health/timestamp-policy.mjs';
import { observeBrentReceipt } from './realtime/brent-receipt-metadata.mjs';
import { ODP_BRENT_FRED, buildOdpBrentSpotPair, matchesOdpBrentSpotPair, validOdpBrentSpotPair } from './realtime/odp-brent-spot-pair.mjs';
import { goldQuoteRows, sourceTimestampAgeSeconds } from './realtime/gold-quote.mjs';
import { ICE_BRENT_CONTRACT_DATA_URL, parseIceBrentCandidate } from './realtime/ice-brent-candidate.mjs';
import { parseFredCsv, parseFredApiObservations } from './lib/fred-observations.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const rulesPath = path.join(root, 'config', 'rules.json');
const RULES = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
const realtimePath = path.join(root, 'realtime', 'market.json');

const now = new Date().toISOString();
const cosd = new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString().slice(0, 10);
const FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const FRED_API_BASE = 'https://api.stlouisfed.org/fred/series/observations';
const FRED_API_KEY = (process.env.FRED_API_KEY || '').trim();

const REQUEST_TIMEOUT_MS = 8000;
const REQUEST_RETRIES = 2;
const RETRY_DELAY_MS = 500;
const RELEASE_VERSION = 'v28.0.10';
const USER_AGENT = `gfrr-${RELEASE_VERSION}-realtime/1.0`;
const FRESHNESS_WINDOWS = RULES.freshnessWindows;
const BRENT_VALIDATION_SOURCES = ['ice', 'barchart', 'stooq', 'marketwatch', 'oilprice', 'yahoo'];
const BRENT_SOURCE_PREFERENCE = ['ice', 'barchart', 'stooq', 'marketwatch', 'oilprice', 'yahoo'];
const BRENT_SOURCE_QUALITY = {
  ice: 'high',
  barchart: 'high',
  stooq: 'high',
  marketwatch: 'high',
  oilprice: 'medium',
  yahoo: 'weak',
  'fred-anchor': 'anchor'
};
const BRENT_CONSENSUS_MAX_AGE_MINUTES = 120;
const BRENT_CONSENSUS_DIVERGENCE_PCT = 2;
const BRENT_WEAK_CONFIRMATION_DIVERGENCE_PCT = 1;
const BRENT_REASONABLE_MIN = 30;
const BRENT_REASONABLE_MAX = 150;
const BRENT_PROMOTION_ANCHOR_STALE_HOURS = 72;

const sourceSpecs = {
  brent: {
    critical: true,
    primary: { kind: 'fred', id: 'DCOILBRENTEU', source: 'fred:DCOILBRENTEU' }
  },
  dxy: {
    critical: true,
    primary: { kind: 'fred', id: 'DTWEXBGS', source: 'fred:DTWEXBGS' }
  },
  hyOas: {
    critical: true,
    primary: { kind: 'fred', id: 'BAMLH0A0HYM2', source: 'fred:BAMLH0A0HYM2' }
  },
  vix: {
    critical: true,
    primary: { kind: 'fred', id: 'VIXCLS', source: 'fred:VIXCLS' }
  },
  spx: {
    critical: false,
    primary: { kind: 'fred', id: 'SP500', source: 'fred:SP500' }
    // Dead Stooq alternate removed 2026-06-01: Stooq's daily-history CSV endpoint
    // (/q/d/l/) now API-key-gates this symbol ("Get your apikey:"), so the
    // fallback never produced a value. SP500 FRED primary is the source.
  },
  us10y: {
    critical: true,
    primary: { kind: 'fred', id: 'DGS10', source: 'fred:DGS10' }
  },
  us2y: {
    critical: false,
    primary: { kind: 'fred', id: 'DGS2', source: 'fred:DGS2' }
  },
  real10y: {
    critical: true,
    primary: { kind: 'fred', id: 'DFII10', source: 'fred:DFII10' }
  },
  breakeven10y: {
    critical: false,
    primary: { kind: 'fred', id: 'T10YIE', source: 'fred:T10YIE' }
  },
  gold: {
    critical: false,
    primary: { kind: 'goldapi', symbol: 'XAU', source: 'goldapi:XAU' }
    // Dead Stooq alternate removed 2026-06-01: Stooq's daily-history CSV endpoint
    // (/q/d/l/) now API-key-gates this symbol ("Get your apikey:"), so the
    // fallback never produced a value. Gold is a non-critical display value;
    // gold-api is the sole source (owner-confirmed: no new gold source added).
  }
};

function buildFredApiUrl(seriesId, observationStart, apiKey = FRED_API_KEY) {
  const params = new URLSearchParams({
    series_id: seriesId,
    api_key: apiKey,
    file_type: 'json',
    observation_start: observationStart,
    sort_order: 'asc'
  });
  return `${FRED_API_BASE}?${params.toString()}`;
}

function parseStooqCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const out = [];
  for (const line of lines.slice(1)) {
    const [date, , , , close] = line.split(','); // date, open, high, low, close
    const value = Number(close);
    if (!date || !Number.isFinite(value)) continue;
    out.push({ date, value });
  }
  return out;
}

function latest(rows, idx = 0) {
  return rows[rows.length - 1 - idx]?.value;
}

function buildSeriesPayload(rows) {
  const curr = latest(rows);
  const prev = latest(rows, 1);
  return {
    value: Number.isFinite(curr) ? curr : null,
    change: Number.isFinite(curr) && Number.isFinite(prev) ? +(curr - prev).toFixed(4) : 0,
    timestamp: rows[rows.length - 1]?.date ?? null
  };
}

function readPrev() {
  try {
    return JSON.parse(fs.readFileSync(realtimePath, 'utf8'));
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stringifyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 160);
}

function classifyFetchFailure(error) {
  const msg = stringifyError(error);
  const httpMatch = msg.match(/HTTP\s*(\d{3})/i);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    if (code === 403) return 'fetch-failed:http-403';
    if (code === 404) return 'fetch-failed:http-404';
    if (code === 429) return 'fetch-failed:http-429';
    if (code >= 500 && code < 600) return 'fetch-failed:http-5xx';
    return `fetch-failed:http-${code}`;
  }
  if (/timeout|abort/i.test(msg)) return 'fetch-failed:timeout';
  return `fetch-failed:${msg}`;
}

function safeNumber(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/,/g, '').trim();
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

function extractValueByPatterns(text, patterns) {
  const raw = firstMatch(text, patterns);
  return safeNumber(raw);
}

function globalPattern(pattern) {
  return pattern.global ? pattern : new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
}

function extractAllValuesByPatterns(text, patterns) {
  const values = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(globalPattern(pattern))) {
      const value = safeNumber(match?.[1]);
      if (Number.isFinite(value)) values.push(value);
    }
  }
  return values;
}

function isReasonableBrentValue(value) {
  return Number.isFinite(value) && value >= BRENT_REASONABLE_MIN && value <= BRENT_REASONABLE_MAX;
}

function parseObservedAtUtc(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw)
    .replace(/&nbsp;/gi, ' ')
    .replace(/\bat\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/^\d{13}$/.test(cleaned)) return new Date(Number(cleaned)).toISOString();
  if (/^\d{10}$/.test(cleaned)) return new Date(Number(cleaned) * 1000).toISOString();
  // Validate the date before any format conversion or missing-time fallback.
  const isoDay = /^\d{4}-\d{2}-\d{2}/.exec(cleaned)?.[0];
  if (isoDay && parseObservationTimestamp(isoDay) === null) throw new Error('observation_timestamp_invalid');
  if (cleaned === isoDay) return null;
  if (/^\d{4}-\d{2}-\d{2}[Tt]/.test(cleaned) || /^\d{4}-\d{2}-\d{2} \d/.test(cleaned)) {
    const timestamp = parseObservationTimestamp(cleaned);
    if (timestamp === null) throw new Error('observation_timestamp_invalid');
    return new Date(timestamp).toISOString();
  }
  if (!/\b\d{4}\b/.test(cleaned)) return null;
  const hasTimeZone = /(?:Z|GMT|UTC|EST|EDT|CST|CDT|MST|MDT|PST|PDT|[+-]\d{2}:?\d{2})$/i.test(cleaned);
  const utcTime = Date.parse(hasTimeZone ? cleaned : `${cleaned} UTC`);
  if (!Number.isFinite(utcTime)) return null;
  return new Date(utcTime).toISOString();
}

function extractObservedAtByPatterns(text, patterns) {
  for (const pattern of patterns) {
    for (const match of text.matchAll(globalPattern(pattern))) {
      const observedAt = parseObservedAtUtc(match?.[1]);
      if (observedAt) return observedAt;
    }
  }
  return null;
}

function buildUnavailableCandidate(source, fetchedAt, delayClass, reason) {
  return {
    source,
    value: null,
    observedAt: null,
    fetchedAt,
    delayClass,
    available: false,
    reason
  };
}

function summarizeWebReason(consensusCandidates, recommendedSource, selectedPair, divergencePct) {
  if (consensusCandidates.length < 2) {
    return '无足够可用候选源，暂不形成 Brent 推荐值；FRED 仅作低频锚点参考。';
  }
  if (!selectedPair) {
    const suffix = Number.isFinite(divergencePct) ? `，最大偏差 ${divergencePct}%` : '';
    return `候选源偏差过大${suffix}，暂不形成 Brent 推荐值；FRED 仅作低频锚点参考。`;
  }
  const pairSources = selectedPair.map((item) => item.source).join('/');
  if (selectedPair.some((item) => item.weakConfirmation)) {
    return `${pairSources} 基本一致；Oilprice 缺少 observedAt，仅作为弱确认源参与，推荐优先采用 ${recommendedSource}；FRED 仅作低频锚点参考。`;
  }
  return `${pairSources} 基本一致，推荐优先采用 ${recommendedSource}；FRED 仅作低频锚点参考。`;
}

function sourcePreferenceIndex(source) {
  const index = BRENT_SOURCE_PREFERENCE.indexOf(source);
  return index === -1 ? BRENT_SOURCE_PREFERENCE.length : index;
}

function pickRecommendedCandidate(webCandidates) {
  if (webCandidates.length === 0) return null;
  return webCandidates
    .slice()
    .sort((a, b) => {
      return sourcePreferenceIndex(a.source) - sourcePreferenceIndex(b.source);
    })[0];
}

function computePairDivergencePct(a, b) {
  const avg = (a + b) / 2;
  if (!Number.isFinite(avg) || avg === 0) return null;
  return Math.abs(a - b) / avg * 100;
}

function isFreshEnoughForConsensus(candidate, fetchedAt) {
  if (candidate?.source === 'fred-anchor') return false;
  const ageMinutes = computeAgeMinutes(candidate?.observedAt, fetchedAt);
  if (ageMinutes === null) return false;
  // Preserve the existing Stooq daily-date exception, but not invalid/future clocks.
  return candidate?.source === 'stooq' || ageMinutes <= BRENT_CONSENSUS_MAX_AGE_MINUTES;
}

function annotateBrentCandidateForConsensus(candidate, fetchedAt) {
  const quality = BRENT_SOURCE_QUALITY[candidate.source] ?? 'unknown';
  const isDateOnlyObservedAt = typeof candidate.observedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(candidate.observedAt);
  const ageMinutes = candidate.observedAt && !isDateOnlyObservedAt ? computeAgeMinutes(candidate.observedAt, fetchedAt) : null;
  const base = {
    ...candidate,
    quality,
    ageMinutes,
    weakConfirmation: false,
    participatesInConsensus: false,
    consensusRole: null,
    staleForConsensus: false,
    excludedFromConsensus: null
  };

  if (candidate.source === 'fred-anchor') {
    return { ...base, excludedFromConsensus: 'fred-anchor' };
  }
  if (!BRENT_VALIDATION_SOURCES.includes(candidate.source)) {
    return { ...base, excludedFromConsensus: 'unknown-source' };
  }
  if (!candidate.available) {
    return { ...base, excludedFromConsensus: 'unavailable' };
  }
  if (!isReasonableBrentValue(candidate.value)) {
    return { ...base, excludedFromConsensus: 'out-of-range' };
  }
  if (!candidate.observedAt || parseTimestamp(candidate.observedAt) === null) {
    return { ...base, staleForConsensus: true, excludedFromConsensus: 'observedAt-missing' };
  }
  if (computeAgeMinutes(candidate.observedAt, fetchedAt) === null) {
    return { ...base, staleForConsensus: true, excludedFromConsensus: 'observedAt-invalid-or-future' };
  }
  if (!isFreshEnoughForConsensus(candidate, fetchedAt)) {
    return {
      ...base,
      staleForConsensus: true,
      excludedFromConsensus: `observedAt-stale(${ageMinutes}m)`
    };
  }
  return { ...base, participatesInConsensus: true, consensusRole: 'primary' };
}

function applyOilpriceWeakConfirmation(annotatedCandidates) {
  const strongHighQualityCandidates = annotatedCandidates.filter((item) => (
    item.participatesInConsensus &&
    item.quality === 'high' &&
    item.source !== 'yahoo' &&
    item.source !== 'oilprice'
  ));
  if (strongHighQualityCandidates.length >= 2) return annotatedCandidates;
  return annotatedCandidates.map((candidate) => {
    if (
      candidate.source !== 'oilprice' ||
      candidate.available !== true ||
      candidate.observedAt !== null ||
      candidate.excludedFromConsensus !== 'observedAt-missing' ||
      !isReasonableBrentValue(candidate.value)
    ) {
      return candidate;
    }
    const closeHighQualitySource = strongHighQualityCandidates.find((item) => {
      const pct = computePairDivergencePct(candidate.value, item.value);
      return pct !== null && pct < BRENT_WEAK_CONFIRMATION_DIVERGENCE_PCT;
    });
    if (!closeHighQualitySource) return candidate;
    return {
      ...candidate,
      weakConfirmation: true,
      participatesInConsensus: true,
      consensusRole: 'weak-confirmation',
      staleForConsensus: false,
      excludedFromConsensus: null,
      weakConfirmationWith: closeHighQualitySource.source
    };
  });
}

function prepareBrentCandidatesForConsensus(candidates, fetchedAt) {
  return applyOilpriceWeakConfirmation(
    candidates.map((item) => annotateBrentCandidateForConsensus(item, fetchedAt))
  );
}

function pairIsEligibleForConsensus(left, right, pct) {
  if (pct === null) return false;
  const pair = [left, right];
  const hasWeakConfirmation = pair.some((item) => item.weakConfirmation);
  if (hasWeakConfirmation) {
    const hasOilpriceWeakConfirmation = pair.some((item) => item.source === 'oilprice' && item.weakConfirmation);
    const hasHighQualitySource = pair.some((item) => item.quality === 'high' && !item.weakConfirmation);
    const hasYahoo = pair.some((item) => item.source === 'yahoo');
    return hasOilpriceWeakConfirmation && hasHighQualitySource && !hasYahoo && pct < BRENT_WEAK_CONFIRMATION_DIVERGENCE_PCT;
  }
  return pct < BRENT_CONSENSUS_DIVERGENCE_PCT;
}

function findBestClosePair(consensusCandidates) {
  let bestPair = null;
  let bestDivergence = null;
  for (let i = 0; i < consensusCandidates.length; i += 1) {
    for (let j = i + 1; j < consensusCandidates.length; j += 1) {
      const left = consensusCandidates[i];
      const right = consensusCandidates[j];
      const pct = computePairDivergencePct(left.value, right.value);
      if (!pairIsEligibleForConsensus(left, right, pct)) continue;
      const pair = [left, right].sort((a, b) => sourcePreferenceIndex(a.source) - sourcePreferenceIndex(b.source));
      if (
        bestPair === null ||
        pct < bestDivergence ||
        (pct === bestDivergence && sourcePreferenceIndex(pair[0].source) < sourcePreferenceIndex(bestPair[0].source))
      ) {
        bestPair = pair;
        bestDivergence = pct;
      }
    }
  }
  return { bestPair, bestDivergence };
}

function buildBrentConsensus(candidates) {
  const annotatedCandidates = candidates;
  const consensusCandidates = annotatedCandidates.filter((item) => item.participatesInConsensus);
  let divergencePct = null;

  if (consensusCandidates.length >= 2) {
    const divergences = [];
    for (let i = 0; i < consensusCandidates.length; i += 1) {
      for (let j = i + 1; j < consensusCandidates.length; j += 1) {
        const pct = computePairDivergencePct(consensusCandidates[i].value, consensusCandidates[j].value);
        if (pct === null) continue;
        divergences.push(pct);
      }
    }
    if (divergences.length) {
      divergencePct = Number(Math.max(...divergences).toFixed(3));
    }
  }

  const { bestPair, bestDivergence } = findBestClosePair(consensusCandidates);
  const recommended = bestPair ? pickRecommendedCandidate(bestPair) : null;
  const selectedDivergencePct = Number.isFinite(bestDivergence) ? Number(bestDivergence.toFixed(3)) : null;

  let confidence = 'none';
  if (bestPair) {
    const highQualityCount = bestPair.filter((item) => item.quality === 'high').length;
    const hasWeakConfirmation = bestPair.some((item) => item.weakConfirmation);
    confidence = highQualityCount >= 2 && !hasWeakConfirmation ? 'high' : 'medium';
  } else if (consensusCandidates.length === 1) {
    confidence = 'low';
  }
  const canRecommend = confidence === 'high' || confidence === 'medium';

  return {
    recommendedValue: canRecommend ? recommended.value : null,
    recommendedSource: canRecommend ? recommended.source : null,
    confidence,
    reason: summarizeWebReason(consensusCandidates, recommended?.source ?? null, bestPair, divergencePct),
    divergencePct: selectedDivergencePct ?? divergencePct,
    canPromoteToPrimary: confidence === 'high',
    excludedFromConsensus: annotatedCandidates
      .filter((item) => item.excludedFromConsensus !== null)
      .map((item) => ({
        source: item.source,
        reason: item.excludedFromConsensus,
        ageMinutes: item.ageMinutes
      }))
  };
}

function parseTimestamp(value) {
  return parseObservationTimestamp(value);
}

function computeAgeMinutes(asOf, reference = now) {
  const asOfTime = parseTimestamp(asOf);
  const referenceTime = parseTimestamp(reference);
  if (asOfTime === null || referenceTime === null) return null;
  const ageMinutes = (referenceTime - asOfTime) / 60000;
  if (isFutureTimestampAge(ageMinutes)) return null;
  return Math.max(0, Math.round(ageMinutes));
}

function classifyFreshnessLevel(ageMinutes, hasRealtime) {
  if (!hasRealtime || !Number.isFinite(ageMinutes) || ageMinutes < 0) return 'unavailable';
  if (ageMinutes <= FRESHNESS_WINDOWS.fresh) return 'fresh';
  if (ageMinutes <= FRESHNESS_WINDOWS.aging) return 'aging';
  if (ageMinutes <= FRESHNESS_WINDOWS.stale) return 'stale';
  return 'unavailable';
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  // Research is opt-in through an in-memory observer, never through workflow/env.
  const observer = options.researchObserver ?? null;
  const clock = () => { try { return (options.clock ?? (() => new Date().toISOString()))(); } catch { return null; } };
  const requestStartedAt = observer ? clock() : null;
  let recorded = false;
  const capture = (outcome, httpStatus, text = null, bodyReceivedAt = null) => {
    recorded = true;
    if (!observer) return;
    // Neither metadata construction nor observer failures may enter source retry logic.
    try { observeBrentReceipt(observer, { series: 'DCOILBRENTEU', transport: options.researchTransport,
      requestStartedAt, bodyReceivedAt, classifiedAt: clock(), httpStatus, outcome, text }); } catch { /* isolated */ }
  };
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) },
      signal: controller.signal
    });
    if (!response.ok) {
      capture('http_error', response.status);
      throw new Error(`HTTP ${response.status}`);
    }
    const text = await response.text();
    const bodyReceivedAt = observer || options.onBody ? clock() : null;
    try { options.onBody?.(response.redirected || (response.url && response.url !== url) ? null : text, bodyReceivedAt); }
    catch { /* Optional ODP evidence must never change source retry or selection. */ }
    capture('body', response.status, text, bodyReceivedAt);
    return text;
  } catch (error) {
    if (!recorded) capture('network_error', null);
    if (error?.name === 'AbortError') {
      throw new Error(`timeout after ${options.timeoutMs ?? REQUEST_TIMEOUT_MS}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function retryTask(fn, { label, retries = REQUEST_RETRIES, sleepImpl = sleep } = {}) {
  let attempt = 0;
  let lastError = null;
  while (attempt <= retries) {
    try {
      return await fn({ attempt });
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await sleepImpl(RETRY_DELAY_MS * (attempt + 1));
      attempt += 1;
    }
  }
  throw new Error(`${label} failed after ${retries + 1} attempts: ${stringifyError(lastError)}`);
}

export async function fetchRows(descriptor, dependencies = {}) {
  if (descriptor.kind === 'fred') {
    const apiKey = dependencies.apiKey ?? FRED_API_KEY;
    const transportOptions = transport => ({ timeoutMs: REQUEST_TIMEOUT_MS,
      fetchImpl: dependencies.fetchImpl, clock: dependencies.clock,
      researchObserver: descriptor.id === 'DCOILBRENTEU' ? dependencies.researchObserver : null,
      researchTransport: transport,
      onBody: descriptor.id === 'DCOILBRENTEU' && descriptor.source === ODP_BRENT_FRED && dependencies.onOdpBrentPair
        ? (text, receivedAt) => dependencies.onOdpBrentPair(buildOdpBrentSpotPair(text,transport,receivedAt)) : null });
    if (apiKey) {
      try {
        const apiText = await fetchWithTimeout(buildFredApiUrl(descriptor.id, cosd, apiKey), transportOptions('api'));
        const apiRows = parseFredApiObservations(apiText);
        if (apiRows.length < 2) throw new Error(`${descriptor.source} API returned insufficient rows`);
        return apiRows;
      } catch (error) {
        console.warn(`[fred-api-fallback] ${descriptor.source}: ${stringifyError(error)}`);
      }
    }

    const text = await retryTask(
      () => fetchWithTimeout(`${FRED}?cosd=${cosd}&id=${descriptor.id}`, transportOptions('csv')),
      { label: descriptor.source, sleepImpl: dependencies.sleepImpl }
    );
    const rows = parseFredCsv(text);
    if (rows.length < 2) throw new Error(`${descriptor.source} returned insufficient rows`);
    return rows;
  }

  const url = descriptor.kind === 'goldapi'
    ? `https://api.gold-api.com/price/${descriptor.symbol}`
    : `https://stooq.com/q/d/l/?s=${encodeURIComponent(descriptor.symbol)}&i=d`;

  const text = await retryTask(
    () => fetchWithTimeout(url, { timeoutMs: REQUEST_TIMEOUT_MS }),
    { label: descriptor.source }
  );

  if (descriptor.kind === 'goldapi') {
    return goldQuoteRows(JSON.parse(text));
  }
  const rows = parseStooqCsv(text);
  if (rows.length < 2) throw new Error(`${descriptor.source} returned insufficient rows`);
  return rows;
}

async function fetchBrentIceCandidate(fetchedAt) {
  try {
    // Same structured source already used by the Daily ICE curve. One bounded
    // request; access/rate-limit failures are unavailable, not retried here.
    const text = await fetchWithTimeout(ICE_BRENT_CONTRACT_DATA_URL, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      headers: { Accept: 'application/json' }
    });
    let rows;
    try { rows = JSON.parse(text); }
    catch { return buildUnavailableCandidate('ice', fetchedAt, 'delayed-15m', 'parse-failed:non-json'); }
    return parseIceBrentCandidate(rows, fetchedAt);
  } catch (error) {
    return buildUnavailableCandidate('ice', fetchedAt, 'delayed-15m', classifyFetchFailure(error));
  }
}

async function fetchBrentYahooCandidate(fetchedAt) {
  const source = 'yahoo';
  const delayClass = 'delayed-15m';
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/BZ%3DF?interval=1d&range=5d';
  try {
    const text = await retryTask(
      () => fetchWithTimeout(url, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        headers: {
          Accept: 'application/json,text/plain,*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: 'https://finance.yahoo.com/quote/BZ=F/'
        }
      }),
      { label: 'yahoo:brent' }
    );
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch (parseError) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:non-json');
    }
    const meta = payload?.chart?.result?.[0]?.meta;
    const rawValue = meta?.regularMarketPrice;
    const value = Number.isFinite(rawValue) ? Number(rawValue) : null;
    if (!Number.isFinite(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:value');
    }
    if (!isReasonableBrentValue(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, `parse-failed:out-of-range(${value})`);
    }
    const marketTime = Number(meta?.regularMarketTime);
    const observedAt = Number.isFinite(marketTime) && marketTime > 0
      ? new Date(marketTime * 1000).toISOString()
      : null;
    return {
      source,
      value,
      observedAt,
      fetchedAt,
      delayClass,
      available: true,
      reason: null
    };
  } catch (error) {
    return buildUnavailableCandidate(source, fetchedAt, delayClass, classifyFetchFailure(error));
  }
}

async function fetchBrentHtmlCandidate({
  source,
  delayClass,
  url,
  headers,
  valuePatterns,
  observedAtPatterns,
  parseFailureReason = 'parse-failed:value'
}, fetchedAt) {
  try {
    const text = await retryTask(
      () => fetchWithTimeout(url, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        headers
      }),
      { label: `${source}:brent` }
    );
    if (!text || typeof text !== 'string') {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:page-structure');
    }
    const value = extractValueByPatterns(text, valuePatterns);
    if (!Number.isFinite(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, parseFailureReason);
    }
    if (!isReasonableBrentValue(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, `parse-failed:out-of-range(${value})`);
    }
    return {
      source,
      value,
      observedAt: extractObservedAtByPatterns(text, observedAtPatterns),
      fetchedAt,
      delayClass,
      available: true,
      reason: null
    };
  } catch (error) {
    return buildUnavailableCandidate(source, fetchedAt, delayClass, classifyFetchFailure(error));
  }
}

async function fetchBrentBarchartCandidate(fetchedAt) {
  return fetchBrentHtmlCandidate({
    source: 'barchart',
    delayClass: 'delayed-10m',
    url: 'https://www.barchart.com/futures/quotes/CB*0/overview',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://www.barchart.com/futures/major-commodities'
    },
    valuePatterns: [
      /"lastPrice"\s*:\s*"?([\d.,]+)"?/i,
      /"lastPriceRaw"\s*:\s*"?([\d.,]+)"?/i,
      /"lastPriceValue"\s*:\s*"?([\d.,]+)"?/i,
      /"last"\s*:\s*"?([\d.,]+)"?/i,
      /"settlementPrice"\s*:\s*"?([\d.,]+)"?/i,
      /Last Price[\s\S]{0,240}?>([\d.,]+)</i,
      /data-ng-bind="symbol\.lastPrice"[^>]*>([\d.,]+)</i
    ],
    observedAtPatterns: [
      /"tradeTime"\s*:\s*"?([^",}]{4,80})"?/i,
      /"lastTradeTime"\s*:\s*"?([^",}]{4,80})"?/i,
      /"lastUpdate"\s*:\s*"?([^",}]{4,80})"?/i,
      /"lastUpdated"\s*:\s*"?([^",}]{4,80})"?/i,
      /"quoteTime"\s*:\s*"?([^",}]{4,80})"?/i,
      /"quoteTimestamp"\s*:\s*"?(\d{10,13})"?/i,
      /"serverTime"\s*:\s*"?([^",}]{4,80})"?/i,
      /"serverTimestamp"\s*:\s*"?([^",}]{4,80})"?/i,
      /"timestamp"\s*:\s*"?(\d{10,13})"?/i,
      /"lastPrice"[\s\S]{0,300}?"(?:tradeTime|lastTradeTime|lastUpdate|quoteTime|timestamp)"\s*:\s*"?([^",}]{4,80})"?/i,
      /(?:As of|Last Updated)\s*:?\s*([^<]{8,80})/i
    ],
    parseFailureReason: 'parse-failed:page-structure'
  }, fetchedAt);
}

function extractMarketWatchBrentValue(text) {
  const directValues = extractAllValuesByPatterns(text, [
    /<bg-quote[^>]+field=["']Last["'][^>]*>\s*([\d.,]+)\s*<\/bg-quote>/i,
    /<bg-quote[^>]+channel=["'][^"']*\/futures\/quotes\/BRN00[^"']*["'][^>]+field=["']Last["'][^>]*>\s*([\d.,]+)\s*<\/bg-quote>/i
  ]);
  const directValue = directValues.find((value) => isReasonableBrentValue(value));
  if (Number.isFinite(directValue)) return { value: directValue, reason: null };

  const contextBlocks = text.match(/(?:Brent|BRN00|BRN\d{2}|futures\/quotes\/BRN00)[\s\S]{0,900}/gi) ?? [];
  const contextValues = [];
  for (const block of contextBlocks) {
    contextValues.push(...extractAllValuesByPatterns(block, [
      /field=["']Last["'][^>]*>\s*([\d.,]+)\s*</i,
      /(?:last|lastPrice|regularMarketPrice)"?\s*[:=]\s*"?([\d.,]+)"?/i,
      /(?:Last|Price)[^0-9]{0,80}([\d]{2,3}\.\d{1,4})/i
    ]));
  }
  const contextValue = contextValues.find((value) => isReasonableBrentValue(value));
  if (Number.isFinite(contextValue)) return { value: contextValue, reason: null };
  if (directValues.some((value) => Number.isFinite(value))) {
    return { value: null, reason: 'parse-failed:value-context' };
  }
  if (contextValues.some((value) => Number.isFinite(value))) {
    return { value: null, reason: 'parse-failed:value-context' };
  }
  return { value: null, reason: 'parse-failed:page-structure' };
}

async function fetchBrentMarketWatchCandidate(fetchedAt) {
  const source = 'marketwatch';
  const delayClass = 'delayed-10m';
  const url = 'https://www.marketwatch.com/investing/future/brn00';
  try {
    const text = await retryTask(
      () => fetchWithTimeout(url, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: 'https://www.marketwatch.com/markets/futures'
        }
      }),
      { label: 'marketwatch:brent' }
    );
    if (!text || typeof text !== 'string') {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:page-structure');
    }
    const { value, reason } = extractMarketWatchBrentValue(text);
    if (!Number.isFinite(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, reason ?? 'parse-failed:value-context');
    }
    if (!isReasonableBrentValue(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, `parse-failed:out-of-range(${value})`);
    }
    const observedAt = extractObservedAtByPatterns(text, [
      /<span[^>]+class="[^"]*timestamp[^"]*"[^>]*>\s*([^<]{8,80})\s*<\/span>/i,
      /(?:As of|Last Updated)\s*:?\s*([^<]{8,80})/i,
      /"timestamp"\s*:\s*"?([^",}]{4,80})"?/i,
      /"quoteTime"\s*:\s*"?([^",}]{4,80})"?/i,
      /"lastUpdate"\s*:\s*"?([^",}]{4,80})"?/i
    ]);
    return {
      source,
      value,
      observedAt,
      fetchedAt,
      delayClass,
      available: true,
      reason: null
    };
  } catch (error) {
    return buildUnavailableCandidate(source, fetchedAt, delayClass, classifyFetchFailure(error));
  }
}

async function fetchBrentOilpriceCandidate(fetchedAt) {
  return fetchBrentHtmlCandidate({
    source: 'oilprice',
    delayClass: 'delayed-web',
    url: 'https://oilprice.com/oil-price-charts/',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://oilprice.com/'
    },
    valuePatterns: [
      /Brent\s+Crude[\s\S]{0,500}?"price"\s*:\s*"?([\d.,]+)"?/i,
      /Brent\s+Crude[\s\S]{0,500}?data-price=["']([\d.,]+)["']/i,
      /Brent\s+Crude[\s\S]{0,260}?<td[^>]*>\s*([\d.,]+)\s*<\/td>/i,
      /"Brent Crude"[\s\S]{0,260}?([\d]{2,3}\.\d{1,2})/i
    ],
    observedAtPatterns: [
      /Last Updated\s*:?\s*([^<]{8,80})/i,
      /Updated\s*:?\s*([^<]{8,80})/i,
      /"last_updated"\s*:\s*"([^"]{4,60})"/i
    ],
    parseFailureReason: 'parse-failed:page-structure'
  }, fetchedAt);
}

async function fetchBrentStooqCandidate(fetchedAt) {
  const source = 'stooq';
  const delayClass = 'delayed-eod';
  const url = 'https://stooq.com/q/l/?s=cb.f&f=sd2t2c&h&e=csv';
  try {
    const text = await retryTask(
      () => fetchWithTimeout(url, {
        timeoutMs: REQUEST_TIMEOUT_MS,
        headers: {
          Accept: 'text/csv,text/plain,*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: 'https://stooq.com/'
        }
      }),
      { label: 'stooq:brent' }
    );
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:empty-csv');
    }
    const fields = lines[1].split(',');
    if (fields.length < 4) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:csv-structure');
    }
    const [, date, , close] = fields; // second: date, third: time (not used), fourth: close
    if (!close || /N\/?D/i.test(close) || /N\/?D/i.test(date ?? '')) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:symbol-no-data');
    }
    const value = safeNumber(close);
    if (!Number.isFinite(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, 'parse-failed:value');
    }
    if (!isReasonableBrentValue(value)) {
      return buildUnavailableCandidate(source, fetchedAt, delayClass, `parse-failed:out-of-range(${value})`);
    }
    let observedAt = null;
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const fetchedMs = Date.parse(fetchedAt);
      const dateMs = Date.parse(`${date}T00:00:00Z`);
      if (Number.isFinite(fetchedMs) && Number.isFinite(dateMs) && dateMs <= fetchedMs) {
        observedAt = date;
      }
    }
    return {
      source,
      value,
      observedAt,
      fetchedAt,
      delayClass,
      available: true,
      reason: null
    };
  } catch (error) {
    return buildUnavailableCandidate(source, fetchedAt, delayClass, classifyFetchFailure(error));
  }
}

// The cash fixing behind a Brent result. A carried futures quote is not one: it only knows the fixing it replaced.
function brentCashFixing(result) {
  return Number.isFinite(result?.anchorValue)
    ? { source: result.anchorSource, value: result.anchorValue, timestamp: result.anchorObservedAt }
    : result;
}

function buildFredAnchorCandidate(brentResult, fetchedAt) {
  const source = 'fred-anchor';
  const delayClass = 'daily-anchor';
  const fixing = brentCashFixing(brentResult);
  if (!Number.isFinite(fixing?.value)) {
    return buildUnavailableCandidate(source, fetchedAt, delayClass, 'missing-fred-value');
  }
  return {
    source,
    value: fixing.value,
    observedAt: typeof fixing.timestamp === 'string' ? fixing.timestamp : null,
    fetchedAt,
    delayClass,
    available: true,
    reason: null
  };
}

async function buildBrentValidation(results, fetchedAt) {
  const brentResult = results.find((item) => item.key === 'brent');
  const [iceCandidate, barchartCandidate, stooqCandidate, marketWatchCandidate, oilpriceCandidate, yahooCandidate] = await Promise.all([
    fetchBrentIceCandidate(fetchedAt),
    fetchBrentBarchartCandidate(fetchedAt),
    fetchBrentStooqCandidate(fetchedAt),
    fetchBrentMarketWatchCandidate(fetchedAt),
    fetchBrentOilpriceCandidate(fetchedAt),
    fetchBrentYahooCandidate(fetchedAt)
  ]);
  const candidates = [
    iceCandidate,
    barchartCandidate,
    stooqCandidate,
    marketWatchCandidate,
    oilpriceCandidate,
    yahooCandidate,
    buildFredAnchorCandidate(brentResult, fetchedAt)
  ];
  const preparedCandidates = prepareBrentCandidatesForConsensus(candidates, fetchedAt);
  return {
    candidates: preparedCandidates,
    consensus: buildBrentConsensus(preparedCandidates)
  };
}

function computeAgeHours(observedAt, reference = now) {
  const minutes = computeAgeMinutes(observedAt, reference);
  return Number.isFinite(minutes) ? Number((minutes / 60).toFixed(2)) : null;
}

function buildBrentPromotionDecision(results, brentValidation, reference = now) {
  const brentResult = brentCashFixing(results.find((item) => item.key === 'brent'));
  const consensus = brentValidation?.consensus || null;
  const anchorValue = Number(brentResult?.value);
  const anchorObservedAt = typeof brentResult?.timestamp === 'string' ? brentResult.timestamp : null;
  const anchorAgeHours = computeAgeHours(anchorObservedAt, reference);
  const recommendedValue = Number(consensus?.recommendedValue);
  const recommendedSource = typeof consensus?.recommendedSource === 'string' ? consensus.recommendedSource : null;
  const base = {
    applied: false,
    reason: null,
    selectedValue: null,
    selectedSource: null,
    selectedObservedAt: null,
    selectedCandidateObservedAt: null,
    anchorSource: brentResult?.source || 'fred:DCOILBRENTEU',
    anchorValue: Number.isFinite(anchorValue) ? anchorValue : null,
    anchorObservedAt,
    anchorAgeHours,
    anchorStaleHoursThreshold: BRENT_PROMOTION_ANCHOR_STALE_HOURS,
    anchorDivergencePct: null,
    consensusConfidence: consensus?.confidence || null,
    consensusDivergencePct: Number.isFinite(Number(consensus?.divergencePct)) ? Number(consensus.divergencePct) : null,
    promotionMode: null,
    selectedPairSources: [],
    selectedPairDivergencePct: null
  };

  if (!brentValidation || !consensus) return { ...base, reason: 'brent-validation-missing' };
  if (!Number.isFinite(anchorValue)) return { ...base, reason: 'fred-anchor-missing' };
  if (anchorAgeHours === null) return { ...base, reason: 'fred-anchor-age-missing' };
  if (anchorAgeHours <= BRENT_PROMOTION_ANCHOR_STALE_HOURS) {
    return { ...base, reason: 'fred-anchor-fresh-enough' };
  }
  if (!isReasonableBrentValue(recommendedValue) || !recommendedSource) {
    return { ...base, reason: 'consensus-recommended-value-invalid' };
  }

  const participatingCandidates = (brentValidation.candidates || []).filter((candidate) => (
    candidate?.source !== 'fred-anchor' &&
    candidate?.participatesInConsensus === true &&
    candidate?.weakConfirmation !== true &&
    isReasonableBrentValue(candidate?.value)
  ));
  const { bestPair, bestDivergence } = findBestClosePair(participatingCandidates);
  const bestPairSources = Array.isArray(bestPair) ? bestPair.map((candidate) => candidate.source) : [];
  const selectedPairDivergencePct = Number.isFinite(bestDivergence) ? Number(bestDivergence.toFixed(3)) : null;
  const highConfidencePromotable = consensus.canPromoteToPrimary === true && consensus.confidence === 'high';
  const staleAnchorGuardedPromotable = consensus.confidence === 'medium' &&
    Array.isArray(bestPair) &&
    bestPair.length >= 2 &&
    selectedPairDivergencePct !== null &&
    selectedPairDivergencePct <= 0.5 &&
    bestPair.some((candidate) => candidate.quality === 'high') &&
    !bestPair.some((candidate) => candidate.weakConfirmation === true);

  if (!highConfidencePromotable && !staleAnchorGuardedPromotable) {
    return {
      ...base,
      reason: 'consensus-not-promotable',
      selectedPairSources: bestPairSources,
      selectedPairDivergencePct
    };
  }

  const selectedCandidate = participatingCandidates.find((candidate) => (
    candidate?.source === recommendedSource &&
    isReasonableBrentValue(candidate?.value)
  ));
  if (!selectedCandidate) {
    return {
      ...base,
      reason: 'recommended-candidate-not-found',
      selectedPairSources: bestPairSources,
      selectedPairDivergencePct
    };
  }

  const anchorDivergencePct = computePairDivergencePct(anchorValue, recommendedValue);
  const candidateObservedAt = selectedCandidate.observedAt || null;
  const selectedObservedAt = candidateObservedAt && !/^\d{4}-\d{2}-\d{2}$/.test(candidateObservedAt)
    ? candidateObservedAt
    : (selectedCandidate.fetchedAt || reference);
  return {
    ...base,
    applied: true,
    reason: highConfidencePromotable
      ? 'promoted-stale-fred-anchor-with-fresh-public-consensus'
      : 'promoted-stale-fred-anchor-with-guarded-two-source-consensus',
    selectedValue: Number(recommendedValue.toFixed(4)),
    selectedSource: recommendedSource,
    selectedObservedAt,
    selectedCandidateObservedAt: candidateObservedAt,
    anchorDivergencePct: Number.isFinite(anchorDivergencePct) ? Number(anchorDivergencePct.toFixed(3)) : null,
    promotionMode: highConfidencePromotable ? 'high-confidence-consensus' : 'stale-anchor-guarded-medium-consensus',
    selectedPairSources: bestPairSources,
    selectedPairDivergencePct
  };
}

function normalizeLiveResult(key, descriptor, rows, { critical, fallbackUsed = false } = {}) {
  const payload = buildSeriesPayload(rows);
  const ageSeconds = sourceTimestampAgeSeconds(payload.timestamp);
  if (ageSeconds === null) throw new Error(`${descriptor.source} returned invalid or future observation timestamp`);
  return {
    key,
    ok: true,
    value: payload.value,
    change: descriptor.kind === 'goldapi' ? null : payload.change,
    source: descriptor.source,
    timestamp: payload.timestamp,
    timestampKind: descriptor.kind === 'goldapi' ? 'provider_acquisition' : 'observation_date',
    fallbackUsed,
    error: null,
    critical,
    freshnessPrepared: true,
    ageSeconds,
    sourceStatusLabel: fallbackUsed ? `${descriptor.source}:secondary` : descriptor.source
  };
}

function normalizeFallbackResult(key, descriptor, prev, critical, error) {
  const detail = prev?.sourceDetails?.[key];
  const carriesFutures = Number.isFinite(detail?.anchorValue);
  const prevValue = prev?.values?.[key];
  const prevChange = carriesFutures ? null : prev?.changes?.[`${key}1d`];
  const prevTimestamp = detail?.timestamp ?? prev?.lastSuccessAt ?? null;
  return {
    key,
    ok: false,
    value: Number.isFinite(prevValue) ? prevValue : null,
    // A carried Brent quote without its own day move (e.g. a promoted futures quote) stays unknown, not flat.
    change: key === 'gold' ? null : (Number.isFinite(prevChange) ? prevChange : key === 'brent' ? null : 0),
    // The carried value keeps the source it was read from; sourceStatusLabel names the read that failed.
    source: detail?.source ?? descriptor.source,
    ...(carriesFutures ? { anchorSource: detail.anchorSource, anchorValue: detail.anchorValue, anchorObservedAt: detail.anchorObservedAt } : {}),
    timestamp: prevTimestamp,
    timestampKind: detail?.timestamp
      ? (detail.timestampKind || 'unknown')
      : (prevTimestamp ? 'snapshot_acquisition' : 'unknown'),
    fallbackUsed: true,
    error: stringifyError(error),
    critical,
    freshnessPrepared: true,
    ageSeconds: sourceTimestampAgeSeconds(prevTimestamp),
    sourceStatusLabel: `fallback:${descriptor.source}:${stringifyError(error)}`
  };
}

async function resolveMetric(key, spec, prev, dependencies = {}) {
  try {
    let spotPair;
    const onOdpBrentPair = key === 'brent' ? pair => { spotPair = pair; } : null;
    const rows = await fetchRows(spec.primary, { ...dependencies, onOdpBrentPair });
    const result = normalizeLiveResult(key, spec.primary, rows, { critical: spec.critical });
    return spotPair && matchesOdpBrentSpotPair(spotPair,result,result.value) ? { ...result, odpBrentSpotPair: spotPair } : result;
  } catch (primaryError) {
    const alternateErrors = [];
    for (const alternate of spec.alternates || []) {
      try {
        const rows = await fetchRows(alternate, { ...dependencies, onOdpBrentPair: null });
        return normalizeLiveResult(key, alternate, rows, { critical: spec.critical, fallbackUsed: true });
      } catch (alternateError) {
        alternateErrors.push(`${alternate.source}:${stringifyError(alternateError)}`);
      }
    }
    const combinedError = alternateErrors.length
      ? new Error(`${stringifyError(primaryError)} | ${alternateErrors.join(' | ')}`)
      : primaryError;
    return normalizeFallbackResult(key, spec.primary, prev, spec.critical, combinedError);
  }
}

function buildSourceDetails(results) {
  return Object.fromEntries(results.map((result) => [
    result.key,
    {
      ok: result.ok,
      value: result.value,
      source: result.source,
      timestamp: result.timestamp,
      timestampKind: result.timestampKind || 'unknown',
      fallbackUsed: result.fallbackUsed,
      error: result.error,
      freshnessPrepared: result.freshnessPrepared,
      ageSeconds: result.ageSeconds,
      ...(Number.isFinite(result.anchorValue)
        ? { anchorSource: result.anchorSource, anchorValue: result.anchorValue, anchorObservedAt: result.anchorObservedAt }
        : {})
    }
  ]));
}

function buildSourceStatus(results) {
  return Object.fromEntries(results.map((result) => [result.key, result.sourceStatusLabel]));
}

function buildNotes(results) {
  const notes = [];
  for (const result of results) {
    if (!result.ok) {
      notes.push(`${result.key} 数据源失败，已沿用上次有效值。`);
      continue;
    }
    if (result.fallbackUsed) {
      notes.push(`${result.key} 已切换到备用实时数据源。`);
    }
  }
  return notes.length ? notes : ['实时数据源刷新成功。'];
}

function buildFieldFreshness(sourceDetails) {
  const brentObservedAtRaw = sourceDetails?.brent?.timestamp;
  const brentObservedAt = typeof brentObservedAtRaw === 'string' && brentObservedAtRaw ? brentObservedAtRaw : null;
  const brentAgeMinutes = computeAgeMinutes(brentObservedAt, now);
  const brentFreshnessLevel = classifyFreshnessLevel(brentAgeMinutes, Number.isFinite(sourceDetails?.brent?.value));
  return {
    brent: {
      observedAt: brentObservedAt,
      ageMinutes: brentAgeMinutes,
      freshnessLevel: brentFreshnessLevel,
      isStale: brentFreshnessLevel === 'stale' || brentFreshnessLevel === 'unavailable'
    }
  };
}

function buildPayload(results, prev, brentValidation = null) {
  const values = {};
  const changes = {};
  for (const result of results) {
    values[result.key] = result.value;
    changes[`${result.key}1d`] = result.change;
  }
  const criticalMissing = results.filter((result) => result.critical && !result.ok).length;
  const fallbackCount = results.filter((result) => !result.ok).length;
  const secondarySourceCount = results.filter((result) => result.ok && result.fallbackUsed).length;
  const liveSuccessCount = results.filter((result) => result.ok).length;
  const cacheOnly = criticalMissing >= 4 || liveSuccessCount === 0;
  const degradedMode = cacheOnly || criticalMissing >= 2 || fallbackCount >= 3 || secondarySourceCount >= 2;
  const asOf = liveSuccessCount === 0 ? (prev?.asOf ?? prev?.lastSuccessAt ?? null) : now;
  const ageMinutes = computeAgeMinutes(asOf, now);
  const freshnessLevel = classifyFreshnessLevel(ageMinutes, liveSuccessCount > 0 || !!prev?.values);
  const unavailable = freshnessLevel === 'unavailable';
  const hs = RULES.healthScoring;
  const healthScore = Math.max(
    0,
    Math.min(100, 100 - criticalMissing * hs.criticalMissingPenalty - fallbackCount * hs.fallbackPenalty - secondarySourceCount * hs.secondarySourcePenalty)
  );
  const sourceDetails = buildSourceDetails(results);
  const sourceStatus = buildSourceStatus(results);
  const notes = buildNotes(results);
  const brentPromotion = buildBrentPromotionDecision(results, brentValidation, now);
  const brentValidationWithPromotion = brentValidation
    ? { ...brentValidation, promotion: brentPromotion }
    : brentValidation;
  if (brentPromotion.applied) {
    values.brent = brentPromotion.selectedValue;
    // The previous payload holds a cash fixing or an hours-old futures quote; neither gives this quote a one-day move.
    changes.brent1d = null;
    sourceDetails.brent = {
      ...sourceDetails.brent,
      ok: true,
      value: brentPromotion.selectedValue,
      source: `${brentPromotion.selectedSource}:public-consensus-promoted`,
      timestamp: brentPromotion.selectedObservedAt,
      timestampKind: 'reported_candidate_time',
      ageSeconds: Number.isFinite(computeAgeMinutes(brentPromotion.selectedObservedAt, now))
        ? computeAgeMinutes(brentPromotion.selectedObservedAt, now) * 60
        : null,
      promotionApplied: true,
      promotionReason: brentPromotion.reason,
      promotionMode: brentPromotion.promotionMode,
      anchorSource: brentPromotion.anchorSource,
      anchorValue: brentPromotion.anchorValue,
      anchorObservedAt: brentPromotion.anchorObservedAt,
      anchorAgeHours: brentPromotion.anchorAgeHours,
      anchorDivergencePct: brentPromotion.anchorDivergencePct,
      consensusDivergencePct: brentPromotion.consensusDivergencePct,
      selectedPairSources: brentPromotion.selectedPairSources,
      selectedPairDivergencePct: brentPromotion.selectedPairDivergencePct,
      selectedCandidateObservedAt: brentPromotion.selectedCandidateObservedAt
    };
    sourceStatus.brent = 'promoted:public-consensus';
    notes.push(`brent 已从滞后 FRED 锚点晋升为 ${brentPromotion.selectedSource} 多源共识值。`);
  }
  const spotPair = results.find(result => result.key === 'brent')?.odpBrentSpotPair;
  const odpBrentSpotPair = !cacheOnly && !unavailable && validOdpBrentSpotPair(spotPair,now,Date.now())
    && matchesOdpBrentSpotPair(spotPair,sourceDetails.brent,values.brent) ? spotPair : null;
  return {
    ...(odpBrentSpotPair ? { odpBrentSpotPair } : {}),
    updatedAt: now,
    asOf,
    ageMinutes,
    freshnessLevel,
    unavailable,
    sourceMode: cacheOnly ? 'cache-only' : degradedMode ? 'live-with-fallback' : 'live',
    degradedMode,
    cacheOnly,
    healthScore,
    criticalMissing,
    fallbackCount,
    secondarySourceCount,
    lastSuccessAt: cacheOnly ? (prev?.lastSuccessAt ?? now) : now,
    freshnessPreparedAt: now,
    freshnessPending: true,
    notes,
    values,
    changes,
    sourceStatus,
    sourceDetails,
    fieldFreshness: buildFieldFreshness(sourceDetails),
    brentValidation: brentValidationWithPromotion
  };
}

function mockPayload() {
  const values = {
    brent: 89.8, dxy: 104.7, vix: 17.8, us10y: 4.31, us2y: 4.72,
    real10y: 1.96, breakeven10y: 2.35, spx: 5178.4, gold: 2384.7, hyOas: 3.92
  };
  const changes = {
    brent1d: 1.1, dxy1d: -0.08, vix1d: -0.5, us10y1d: 0.01, us2y1d: -0.02,
    real10y1d: 0.01, breakeven10y1d: 0.03, spx1d: 22.5, gold1d: 8.3, hyOas1d: -0.04
  };
  const sourceStatus = Object.fromEntries(Object.keys(sourceSpecs).map((key) => [key, 'mock']));
  const sourceDetails = Object.fromEntries(Object.keys(sourceSpecs).map((key) => [
    key,
    { ok: true, value: values[key], source: 'mock', timestamp: now, fallbackUsed: false, error: null, freshnessPrepared: true, ageSeconds: 0 }
  ]));
  const fieldFreshness = buildFieldFreshness(sourceDetails);
  return {
    updatedAt: now, asOf: now, ageMinutes: 0, freshnessLevel: 'fresh', unavailable: false,
    sourceMode: 'mock', degradedMode: false, cacheOnly: false, healthScore: 100,
    criticalMissing: 0, fallbackCount: 0, secondarySourceCount: 0, lastSuccessAt: now,
    freshnessPreparedAt: now, freshnessPending: true,
    notes: ['本地模拟模式：仅用于验证实时数据格式。'],
    values, changes, sourceStatus, sourceDetails, fieldFreshness,
    brentValidation: {
      candidates: [
        { source: 'ice', value: 89.82, observedAt: now, fetchedAt: now, delayClass: 'delayed-15m', available: true, reason: null, quality: 'high', ageMinutes: 0, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'barchart', value: 89.83, observedAt: now, fetchedAt: now, delayClass: 'delayed-10m', available: true, reason: null, quality: 'high', ageMinutes: 0, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'stooq', value: 89.85, observedAt: now.slice(0, 10), fetchedAt: now, delayClass: 'delayed-eod', available: true, reason: null, quality: 'high', ageMinutes: null, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'marketwatch', value: 89.81, observedAt: now, fetchedAt: now, delayClass: 'delayed-10m', available: true, reason: null, quality: 'high', ageMinutes: 0, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'oilprice', value: 89.84, observedAt: now, fetchedAt: now, delayClass: 'delayed-web', available: true, reason: null, quality: 'medium', ageMinutes: 0, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'yahoo', value: 89.79, observedAt: now, fetchedAt: now, delayClass: 'delayed-15m', available: true, reason: null, quality: 'weak', ageMinutes: 0, staleForConsensus: false, excludedFromConsensus: null },
        { source: 'fred-anchor', value: 89.8, observedAt: now.slice(0, 10), fetchedAt: now, delayClass: 'daily-anchor', available: true, reason: null, quality: 'anchor', ageMinutes: null, staleForConsensus: false, excludedFromConsensus: 'fred-anchor' }
      ],
      consensus: {
        recommendedValue: 89.82,
        recommendedSource: 'ice',
        confidence: 'high',
        reason: 'ice/barchart 基本一致，推荐优先采用 ice；FRED 仅作低频锚点参考。',
        divergencePct: 0.07,
        canPromoteToPrimary: true,
        excludedFromConsensus: [{ source: 'fred-anchor', reason: 'fred-anchor', ageMinutes: null }]
      }
    }
  };
}

async function main() {
  const prev = readPrev();
  const payload = process.env.GFR_USE_LOCAL_MOCK === '1'
    ? mockPayload()
    : await (async () => {
      const results = await Promise.all(
        Object.entries(sourceSpecs).map(([key, spec]) => resolveMetric(key, spec, prev))
      );
      const brentValidation = await buildBrentValidation(results, now).catch((error) => ({
        candidates: [buildUnavailableCandidate('ice', now, 'delayed-15m', `validation-failed:${stringifyError(error)}`),
          buildUnavailableCandidate('barchart', now, 'delayed-10m', 'validation-failed:skipped'),
          buildUnavailableCandidate('stooq', now, 'delayed-eod', 'validation-failed:skipped'),
          buildUnavailableCandidate('marketwatch', now, 'delayed-10m', 'validation-failed:skipped'),
          buildUnavailableCandidate('oilprice', now, 'delayed-web', 'validation-failed:skipped'),
          buildUnavailableCandidate('yahoo', now, 'delayed-15m', 'validation-failed:skipped'),
          buildUnavailableCandidate('fred-anchor', now, 'daily-anchor', 'validation-failed:skipped')],
        consensus: {
          recommendedValue: null,
          recommendedSource: null,
          confidence: 'none',
          reason: `brent 验证链路异常：${stringifyError(error)}`,
          divergencePct: null,
          canPromoteToPrimary: false
        }
      }));
      return buildPayload(results, prev, brentValidation);
    })();
  fs.mkdirSync(path.dirname(realtimePath), { recursive: true });
  fs.writeFileSync(realtimePath, JSON.stringify(payload, null, 2));
  console.log(`实时市场数据构建成功。(${RELEASE_VERSION})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

// Pure adapters are exported for offline tests; importing never runs main().
export { buildFredAnchorCandidate, parseObservedAtUtc, computeAgeMinutes, classifyFreshnessLevel, isFreshEnoughForConsensus, prepareBrentCandidatesForConsensus, buildBrentConsensus, buildBrentPromotionDecision, buildPayload, resolveMetric };
