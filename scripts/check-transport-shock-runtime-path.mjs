// Guards the one approved transport path: the PortWatch chokepoint proxy, capped at 3 points on the
// legacy score. Since ADR-0129 Daily never marks the candidate eligible, so it adds nothing
// (tests/unit/energy-transport-ingestion.test.mjs holds that). scripts/validate-data.mjs owns the shape of the published fields and
// tests/unit/main-score-parity.test.mjs the thresholds. This check covers what neither can see: that
// the published result follows from the published inputs, and that nothing beyond this path is wired.
//
// It replaces the staged checks of the archived research toolchain (tag archive/pre-r5c-2026-12-26).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTransportShockScoringImpact } from './run-daily-pipeline.mjs';

const readText = (path) => readFileSync(path, 'utf8');
const readJson = (path) => JSON.parse(readText(path));
const APPLIED = 'owner_approved_free_proxy_transport_pressure_low_weight_applied';

function assertPolicyReplay() {
  const published = readJson('data/radar-data.json');
  const layer = published.macroDrivers?.energyTransport;
  const impact = published.transportShockScoringImpact;
  assert.ok(layer?.transportShockCandidate, 'data/radar-data.json must publish energyTransport.transportShockCandidate');
  assert.ok(impact, 'data/radar-data.json must publish transportShockScoringImpact');
  assert.equal(layer.usageTermsPinned, 'imf_data_terms_pinned', 'the PortWatch usage terms must stay pinned');
  assert.deepEqual(impact, buildTransportShockScoringImpact(layer, impact.scoreBeforeTransport),
    'the published transport contribution must follow from the published inputs');

  const sample = readJson('docs/fixtures/transport-shock-confirmation-factor/qa-matrix-nonzero-runtime-score-v1.json');
  assert.deepEqual(sample.transportShockScoringImpact,
    buildTransportShockScoringImpact(sample.macroDrivers.energyTransport, sample.transportShockScoringImpact.scoreBeforeTransport),
    'the approved +3 sample must still replay exactly');
  assert.equal(sample.transportShockScoringImpact.contributionPct, 3);

  for (const [name, { status, score, eligible = true, age = 1, source = 'live', base = 29 }, points, reason] of [
    ['normal', { status: 'normal', score: 15, eligible: false }, 0, 'candidate_not_eligible_zero_contribution'],
    ['just under 50', { status: 'watch', score: 49.9 }, 0, 'candidate_score_below_contribution_threshold_zero_contribution'],
    ['50 points', { status: 'watch', score: 50 }, 1, APPLIED],
    ['just under 60', { status: 'watch', score: 59.9 }, 1, APPLIED],
    ['60 points', { status: 'watch', score: 60 }, 2, APPLIED],
    ['just under 75', { status: 'elevated_watch', score: 74.9 }, 2, APPLIED],
    ['75 points', { status: 'elevated_watch', score: 75 }, 3, APPLIED],
    ['near the ceiling', { status: 'elevated_watch', score: 75, base: 99 }, 1, APPLIED],
    ['at the ceiling', { status: 'elevated_watch', score: 75, base: 100 }, 0, 'score_ceiling_zero_contribution'],
    ['older than seven days', { status: 'watch', score: 60, age: 8 }, 0, 'candidate_stale_zero_contribution'],
    ['not live', { status: 'watch', score: 60, source: 'fallback' }, 0, 'candidate_not_live_zero_contribution'],
  ]) {
    const result = buildTransportShockScoringImpact({
      sourceStatus: { chokepoints: source },
      latestAgeDays: age,
      transportShockCandidate: { status, score, confidence: 'low', eligibleForMainScore: eligible },
    }, base);
    assert.deepEqual([result.contributionPct, result.reason, result.applied, result.scoreAfterTransport],
      [points, reason, points > 0, base + points], name);
  }
}

// The contribution belongs to the legacy score and its audit display. Nothing else may read it, and
// the higher-confidence factor and the sources it would need were never approved.
const SCORE_FIELDS = ['transportShockCandidate', 'transportShockScoringImpact', 'transport-shock-scoring-impact-v1', 'TRANSPORT_SHOCK_RUNTIME_SCORING_MAX_CONTRIBUTION_PCT'];
const UNAPPROVED = [
  'transportShockConfirmationFactor',
  'transport-shock-confirmation-factor',
  'solactive_breakwave',
  'baltic_daily_td_tc',
  'baltic_weekly_tanker_report_public_route_signal',
  'cme_td3c',
  'ice_td3c',
  'noaa_marinecadastre_ais',
  'free_route_linked_tanker_transport_pressure_proxy',
  'free_transport_pressure_proxy',
  'brent_price_structure_confirmation',
  'oil_news_market_reaction_confirmation',
  'thermalBlockerBypassApproved',
  'freeProxyScoreGenerated',
  // Local research output must never feed a published file or page (DESIGN.md, C1 card).
  'manual-artifacts',
];

function assertNothingElseIsWired() {
  const outside = [
    'scripts/app.js',
    'scripts/modules/buildCrossValidationMatrix.js',
    'scripts/modules/renderOilDirectional.js',
    'workers/gfrr-realtime-worker/src/index.js',
    'workers/gfrr-realtime-worker/src/worker-market-preview.js',
    'data/oil-directional-pressure.json',
    'index.html',
  ];
  const inside = ['scripts/run-daily-pipeline.mjs', 'scripts/modules/renderMacroOverview.js', 'data/radar-data.json'];
  for (const path of [...outside, ...inside]) {
    const text = readText(path);
    for (const marker of outside.includes(path) ? [...SCORE_FIELDS, ...UNAPPROVED] : UNAPPROVED) {
      assert.ok(!text.includes(marker), `${path} must not use ${marker}`);
    }
  }
}

function assertProtectionsAndDisclosures() {
  const required = {
    'scripts/validate-data.mjs': [
      'validateTransportShockScoringImpact(data)',
      'const TRANSPORT_SHOCK_RUNTIME_SCORING_MAX_CONTRIBUTION_PCT = 3',
      'transportShockScoringImpact.runtimeScoringAuthorized must remain true under P-score-50 authorization',
      'transportShockScoringImpact.contributionPct must stay within 0..3',
      'transportShockScoringImpact.direction must stay pressure-only',
      'transportShockScoringImpact must not claim route freight confirmation',
      'transportShockScoringImpact must not claim market confirmation',
      'transportShockScoringImpact score delta must stay capped at +3',
      'transportShockScoringImpact contributionPct must equal the actual score delta',
    ],
    // What the page has to say about this contribution, and that it is actually rendered.
    'scripts/modules/renderMacroOverview.js': [
      'renderTransportShockScoreAttribution({ radarData });',
      'renderTransportShockConfirmation({ radarData });',
      '仅作旧模型审计，不计入OFR',
      '不确认封锁、断供、路线级油轮运费或油价方向',
      '本归因不从前端自行计算分数',
      '低权重入分已触发 · 非路线确认',
      '路线级油轮运费未确认',
      '市场确认未接入',
      'PortWatch 底层日期超过7天,只作滞后代理观察',
    ],
    'docs/AGENT_DOMAIN_BOUNDARIES.md': ['owner_thread_approval', 'maxContributionPct=3', 'transport-shock-scoring-impact-v1'],
    'docs/DATA_SOURCES.md': ['owner_thread_approval', 'maxContributionPct=3', 'marketConfirmation remains `not_connected`', 'policy_review_no_thermal_blocker_bypass', 'no live fetch', 'no production data write', 'no score write', 'no ODP `finalBias`'],
    'docs/DATA_CONTRACT.md': ['transport-shock-scoring-impact-v1', 'maxContributionPct=3', 'defaultContributionPct=0', 'marketConfirmationWriteApproved=false', 'scoreWriteApproved=false', 'eligibleForMainScore=false', 'policy_review_no_thermal_blocker_bypass'],
  };
  for (const [path, markers] of Object.entries(required)) {
    const text = readText(path);
    for (const marker of markers) assert.ok(text.includes(marker), `${path} must keep: ${marker}`);
  }
}

assertPolicyReplay();
assertNothingElseIsWired();
assertProtectionsAndDisclosures();
console.log('Transport Shock runtime path: PASS');
