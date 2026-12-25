#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertGdeltWebNgramsDisplayFallbackCache,
  buildGdeltWebNgramsAutomatedDisplayCache,
  buildGdeltWebNgramsDisplayFallbackCache
} from './oil-directional/gdelt-web-ngrams-display-fallback-cache.mjs';

const FIXTURE = 'docs/fixtures/oil-news/gdelt-web-ngrams-automated-display-cache-v2.json';
const PRODUCTION = 'data/oil-news-event-watch.json';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

function readText(path) {
  return readFileSync(resolve(path), 'utf8');
}

function assertRejected(cache, message) {
  let rejected = false;
  try {
    assertGdeltWebNgramsDisplayFallbackCache(cache);
  } catch {
    rejected = true;
  }
  assert(rejected, message);
}

const diagnosis = readJson(FIXTURE);
const live = buildGdeltWebNgramsAutomatedDisplayCache({
  diagnosis,
  generatedAt: '2026-07-31T14:10:00.000Z'
});
assertGdeltWebNgramsDisplayFallbackCache(live);
assert(live.contractVersion === 'gdelt-web-ngrams-display-fallback-cache-v2', 'Automated cache contract mismatch.');
assert(live.status === 'live', 'Fresh diagnosis must produce live automated cache.');
assert(live.workflowAutomationApproved === true && live.liveFetchApproved === true, 'Automated cache approvals missing.');
assert(live.apiKeyReadApproved === false, 'Automated cache must remain keyless.');
assert(live.aggregate.totalHitCount === 18 && live.aggregate.uniqueDocCount === 14, 'Automated aggregate mismatch.');
assert(live.automation.selectedFileTimestamp === '20260731140200', 'Automated selected timestamp mismatch.');

const unavailableDiagnosis = {
  ...diagnosis,
  generatedAt: '2026-07-31T20:00:00.000Z',
  status: 'source_unavailable',
  selectedFile: null,
  summary: {
    totalHitCount: 0,
    totalMentionCount: 0,
    uniqueDocCount: 0,
    bucketCounts: {},
    terms: []
  }
};
const stale = buildGdeltWebNgramsAutomatedDisplayCache({
  diagnosis: unavailableDiagnosis,
  previousCache: live,
  generatedAt: unavailableDiagnosis.generatedAt
});
assertGdeltWebNgramsDisplayFallbackCache(stale);
assert(stale.status === 'stale', 'Recent prior observation must degrade to stale.');
assert(stale.aggregate.totalHitCount === live.aggregate.totalHitCount, 'Stale cache must preserve compact aggregate.');
assert(stale.usedForCurrentOilNewsSignal === false, 'Stale automated cache must not affect current signal.');

// More than the 36-hour window after the selected file (2026-07-31 14:02 UTC).
const unavailable = buildGdeltWebNgramsAutomatedDisplayCache({
  diagnosis: {
    ...unavailableDiagnosis,
    generatedAt: '2026-08-02T03:30:00.000Z'
  },
  previousCache: live,
  generatedAt: '2026-08-02T03:30:00.000Z'
});
assertGdeltWebNgramsDisplayFallbackCache(unavailable);
assert(unavailable.status === 'source_unavailable', 'Expired prior observation must fail closed.');
assert(unavailable.aggregate.totalHitCount === 0, 'Expired automated cache must not preserve active aggregate.');

assertRejected(
  {
    ...live,
    sourceHealth: { ...live.sourceHealth, state: 'unavailable' }
  },
  'Automated cache must reject status/source-health mismatches.'
);
assertRejected(
  {
    ...live,
    staleAfterHours: 72
  },
  'Automated cache must reject a widened stale threshold.'
);
assertRejected(
  {
    ...live,
    sampleGate: { ...live.sampleGate, usableSampleCount: 0 }
  },
  'Automated cache must retain the reviewed sample-count gate.'
);
assertRejected(
  {
    ...unavailable,
    automation: {
      ...unavailable.automation,
      selectedFileTimestamp: live.automation.selectedFileTimestamp,
      selectedFileAgeHours: live.automation.selectedFileAgeHours
    },
    aggregate: { ...live.aggregate }
  },
  'Unavailable automated cache must reject retained active timestamps and aggregates.'
);

const production = readJson(PRODUCTION);
assertGdeltWebNgramsDisplayFallbackCache(production.sourceCaches?.gdeltWebNgramsFallback);

// The cache helper only reshapes a diagnosis it is handed; the one download is in the integrated build.
const CACHE_HELPER = 'scripts/oil-directional/gdelt-web-ngrams-display-fallback-cache.mjs';
for (const forbidden of ['fetch(', 'process.env', 'node:https', 'node:http', 'axios']) {
  assert(!readText(CACHE_HELPER).includes(forbidden), `${CACHE_HELPER} must stay free of network and environment reads: ${forbidden}`);
}

const workflow = readText('.github/workflows/refresh-oil-news-event-watch.yml');
for (const marker of [
  'npm run build:oil-news-event-watch',
  'Upload sanitized Web NGrams article shadow observation',
  'gdelt-web-ngrams-article-shadow-latest.json',
  'retention-days: 35'
]) {
  assert(workflow.includes(marker), `Oil News workflow missing marker: ${marker}`);
}
assert(
  !workflow.includes('Refresh automated Web NGrams display cache'),
  'Oil News workflow must not perform a second Web NGrams download after the integrated build.'
);

const integratedBuild = readText('scripts/oil-directional/build-oil-news-event-watch.mjs');
for (const marker of [
  'buildGdeltWebNgramsArticleShadow',
  'gdeltWebNgramsArticleShadow',
  'webNgramsShadow.diagnosis',
  'gdelt-web-ngrams-article-shadow-latest.json'
]) {
  assert(integratedBuild.includes(marker), `Integrated Oil News build missing marker: ${marker}`);
}

for (const path of [
  'scripts/oil-directional/build-oil-directional-pressure.mjs',
  'data/oil-directional-pressure.json',
  'data/radar-data.json',
  '.github/workflows/refresh-oil-news-event-watch.yml'
]) {
  // The prefix covers every contract and stage id of this fallback (cache v1 and v2, P50-P56).
  for (const marker of ['gdeltWebNgramsFallback', 'gdelt-web-ngrams-display-fallback', 'GDELT Web NGrams fallback cache']) {
    assert(!readText(path).includes(marker), `${path} must not consume the Web NGrams fallback cache: ${marker}`);
  }
}

// The v1 builder is still live: it supplies the reviewed sample gate of every v2 cache, and the build
// falls back to it when there is neither a live diagnosis nor a saved v2 cache.
const reviewed = buildGdeltWebNgramsDisplayFallbackCache({ generatedAt: '2026-07-06T00:00:00.000Z' });
assert(
  JSON.stringify(reviewed) === JSON.stringify(readJson('docs/fixtures/oil-news/gdelt-web-ngrams-display-fallback-production-display-write-p56.json')),
  'The reviewed v1 fallback cache must match its approved fixture.'
);

for (const path of ['docs/GDELT_SOURCE_POLICY.md', 'docs/DATA_SOURCES.md', 'docs/OPERATIONS.md']) {
  const text = readText(path);
  // The cache contract version id is no longer pinned in these documents (ADR-0122 section 3,
  // 2026-12-07 amendment, point 2); the live cache's contractVersion is still asserted above.
  for (const marker of [
    'automated display-only',
    'not a current Oil News signal'
  ]) {
    assert(text.includes(marker), `${path} missing automated-cache marker: ${marker}`);
  }
}

// Use limits that the living authority documents must keep stating. They were asserted by the
// staged P46-P56 checks, which were removed together with the tools they covered.
for (const path of [
  'docs/DATA_SOURCES.md',
  'docs/DATA_CONTRACT.md',
  'docs/OIL_NEWS_EVENT_SOURCE_REVIEW.md',
  'docs/GDELT_SOURCE_POLICY.md'
]) {
  const text = readText(path);
  for (const marker of [
    'sourceCaches.gdeltWebNgramsFallback',
    'aggregate_source_health_only_no_headlines',
    'currentSignalEnhancement=false',
    'eligibleForScoring=false',
    'scoreApproved=false',
    'selectedFile.url'
  ]) {
    assert(text.includes(marker), `${path} missing Web NGrams use limit: ${marker}`);
  }
}

console.log('GDELT Web NGrams automated display cache: PASS');
