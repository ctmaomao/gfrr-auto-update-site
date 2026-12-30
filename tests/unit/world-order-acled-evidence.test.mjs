import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildCrossValidationMatrix } from '../../scripts/modules/buildCrossValidationMatrix.js';
import { applyAcledFreshness } from '../../scripts/world-order/acled-freshness.mjs';
import { buildMarketConfirmation } from '../../scripts/world-order/build-market-confirmation.mjs';

const radar = JSON.parse(readFileSync('data/radar-data.json', 'utf8'));
const world = JSON.parse(readFileSync('data/world-order-stress.json', 'utf8'));
const worldOrderNarrative = input => {
  const before = JSON.stringify([radar, input]);
  const result = buildCrossValidationMatrix(radar, input).narratives.find(n => n.id === 'world_order_pressure_crossing');
  assert.equal(JSON.stringify([radar, input]), before);
  return result;
};

for (const status of ['partial', 'stale', 'error', 'disabled', 'manual_required', 'not_configured', 'unexpected', 'toString', null, undefined]) {
  test(`ACLED ${String(status)} is disclosed once and never confirms current pressure`, () => {
    const result = narrativeFor({ ...world.externalSources.acled, status });
    const missing = result.missingEvidence.filter(e => e.source === 'acled');
    assert.equal(missing.length, 1);
    assert.equal(result.supportingEvidence.filter(e => e.source === 'acled').length, 0);
    assert.match(missing[0].detail, /ACLED/u);
    assert.doesNotMatch(missing[0].detail, /真实周度数据已导入|\[object|undefined|unexpected|toString/u);
  });
}

test('absent ACLED is disclosed; healthy ACLED retains original supporting evidence', () => {
  assert.equal(narrativeFor(undefined).missingEvidence.filter(e => e.source === 'acled').length, 1);
  const result = narrativeFor({ ...world.externalSources.acled, status: 'ok' });
  assert.equal(result.missingEvidence.filter(e => e.source === 'acled').length, 0);
  assert.equal(result.supportingEvidence.filter(e => e.source === 'acled').length, 1);
});

const narrativeFor = source => {
  const input = structuredClone(world);
  input.externalSources.acled = source;
  return worldOrderNarrative(input);
};

function checkNarrativeDensity(input, evidenceOverride) {
  const bytes = readFileSync('data/world-order-stress.json');
  const child = `
    import fs from 'node:fs'; import path from 'node:path';
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    const { world, evidenceOverride } = JSON.parse(fs.readFileSync(0, 'utf8'));
    const read = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      return typeof file === 'string' && path.resolve(file) === path.resolve('data/world-order-stress.json')
        ? JSON.stringify(world) : read.call(this, file, ...args);
    };
    syncBuiltinESMExports();
    if (evidenceOverride) {
      const builderUrl = new URL('./scripts/modules/buildCrossValidationMatrix.js', import.meta.url).href;
      const realBuilder = await import(builderUrl + '?unmodified');
      const { source, add, list = 'supportingEvidence' } = evidenceOverride;
      globalThis.fixtureBuilder = (...args) => {
        const matrix = realBuilder.buildCrossValidationMatrix(...args);
        const narrative = matrix.narratives.find(n => n.id === 'world_order_pressure_crossing');
        if (add) {
          narrative.supportingEvidence.push({ source, detail: 'injected fixture evidence' });
        } else {
          narrative[list] = narrative[list].filter(e => e.source !== source);
        }
        return matrix;
      };
      registerHooks({
        load(url, context, nextLoad) {
          if (url === builderUrl) {
            return { format: 'module', source: 'export const buildCrossValidationMatrix = globalThis.fixtureBuilder;', shortCircuit: true };
          }
          return nextLoad(url, context);
        },
      });
    }
    await import('./scripts/check-world-order-narrative-density.mjs');
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
    input: JSON.stringify({ world: input, evidenceOverride }), encoding: 'utf8', windowsHide: true,
  });
  assert.deepEqual(readFileSync('data/world-order-stress.json'), bytes);
  return result;
}

test('the September 11 weekly age transition reaches the narrative checker', () => {
  // A frozen input: this test is about the ACLED age, so the state of the other live sources must not decide it.
  const input = lowerPressureWorldOrder();
  const source = { status: 'ok', confidence: 0.8, summary: { latestWeek: '2026-08-28', monthlyAsOfDate: '2026-08-21' }, evidence: [] };
  assert.equal(applyAcledFreshness(source, Date.parse('2026-09-10T00:49:30Z')).status, 'ok');
  input.externalSources.acled = applyAcledFreshness(source, Date.parse('2026-09-11T00:48:50Z'));
  assert.equal(input.externalSources.acled.status, 'partial');
  assert.equal(input.externalSources.acled.summary.sourceFreshness, 'aging');
  const result = checkNarrativeDensity(input);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

function lowerPressureWorldOrder() {
  // Freeze the other evidence branches so this regression isolates the three
  // thresholded dimensions rather than inheriting the daily evidence floor.
  return {
    score: 43,
    state: 'bloc_fragmentation',
    freshness: 'fresh',
    confidence: 0.55,
    dominantDrivers: [{ key: 'multiTheaterConflict', score: 51 }],
    dimensions: {
      economicWeaponization: { score: 49 },
      capitalControlRisk: { score: 48 },
      blocFormation: { score: 47 },
      multiTheaterConflict: { score: 51 },
      marketConfirmation: { score: 51, state: 'partial_confirmed' },
    },
    marketConfirmationInput: { source: 'worker-generated-preview' },
    externalSources: {
      ofac: { status: 'ok', summary: { recentActionsCount: 1 } },
      acled: { status: 'ok', summary: { latestWeek: '2026-11-13', eventsDelta4Vs12: 0.1, regionsTracked: 8 } },
      sipri: { status: 'manual_required' },
    },
  };
}

test('narrative density accepts the natural score-43 pattern when three dimensions are below 50', () => {
  const input = lowerPressureWorldOrder();
  const sources = worldOrderNarrative(input).supportingEvidence.map(e => e.source);
  for (const source of ['economic_weaponization', 'capital_control_risk', 'bloc_formation']) {
    assert.ok(!sources.includes(source), source);
  }
  const result = checkNarrativeDensity(input);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('a source that stopped updating is named as missing evidence, and leaving it out is rejected', () => {
  const input = lowerPressureWorldOrder();
  input.externalSources.gdeltEvents = { status: 'ok' };
  input.externalSources.structuralChannels = { blocFormation: { status: 'ok' }, economicWeaponization: { status: 'stale' }, capitalControlRisk: { status: 'ok' } };
  const named = () => worldOrderNarrative(input).missingEvidence.map(e => e.source).filter(source => ['gdelt_events', 'bloc_friction', 'trade_policy', 'uk_asset_freezes'].includes(source));
  assert.deepEqual(named(), ['trade_policy']);
  const honest = checkNarrativeDensity(input);
  assert.equal(honest.status, 0, honest.stdout + honest.stderr);
  const hidden = checkNarrativeDensity(input, { source: 'trade_policy', add: false, list: 'missingEvidence' });
  assert.equal(hidden.status, 1, hidden.stdout + hidden.stderr);
  assert.match(hidden.stderr, /trade_policy missing evidence must match its stale status/u);
  input.externalSources.gdeltEvents.status = 'stale';
  assert.deepEqual(named(), ['gdelt_events', 'trade_policy']);
});

test('narrative density requires evidence at 50, but rejects forged evidence below 50', () => {
  const input = lowerPressureWorldOrder();
  input.dimensions.economicWeaponization.score = 50;
  const sources = worldOrderNarrative(input).supportingEvidence.map(e => e.source);
  assert.ok(sources.includes('economic_weaponization'));
  const valid = checkNarrativeDensity(input);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  const omitted = checkNarrativeDensity(input, { source: 'economic_weaponization', add: false });
  assert.equal(omitted.status, 1, omitted.stdout + omitted.stderr);
  assert.match(omitted.stderr, /missing supporting evidence source: economic_weaponization/u);

  const forged = checkNarrativeDensity(input, { source: 'capital_control_risk', add: true });
  assert.equal(forged.status, 1, forged.stdout + forged.stderr);
  assert.match(forged.stderr, /unexpected supporting evidence source: capital_control_risk/u);
});

test('narrative density accepts calm readings, down to the OFAC list alone', () => {
  const calm = lowerPressureWorldOrder();
  calm.confidence = 0.25;
  calm.dominantDrivers[0].score = 40;
  calm.dimensions.multiTheaterConflict.score = 40;
  calm.dimensions.marketConfirmation = { score: 20, state: 'weak' };
  calm.externalSources.acled = { status: 'partial' };
  assert.deepEqual(worldOrderNarrative(calm).supportingEvidence.map(e => e.source),
    ['world_order_state', 'world_order_freshness', 'market_confirmation_source', 'ofac_recent_actions']);
  const few = checkNarrativeDensity(calm);
  assert.equal(few.status, 0, few.stdout + few.stderr);

  Object.assign(calm, { state: 'normal_globalization', freshness: 'partial', marketConfirmationInput: { source: 'no-confirmation' } });
  const narrative = worldOrderNarrative(calm);
  assert.deepEqual(narrative.supportingEvidence.map(e => e.source), ['ofac_recent_actions']);
  assert.equal(narrative.assessment, 'partial_confirmation');
  const one = checkNarrativeDensity(calm);
  assert.equal(one.status, 0, one.stdout + one.stderr);
});

test('an empty OFAC list is a broken source, never a calm reading', () => {
  // On 2026-12-19 a redesigned OFAC page was read as almost no sanctions and published for a week.
  for (const ofac of [{ status: 'ok', summary: { recentActionsCount: 0 } }, { status: 'error', summary: { recentActionsCount: 0 } }, { status: 'ok', summary: {} }]) {
    const input = lowerPressureWorldOrder();
    input.externalSources.ofac = ofac;
    const result = checkNarrativeDensity(input);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, / missing supporting evidence source: ofac_recent_actions /u);
  }
  const omitted = checkNarrativeDensity(lowerPressureWorldOrder(), { source: 'ofac_recent_actions', add: false });
  assert.equal(omitted.status, 1, omitted.stdout + omitted.stderr);
});

const withSipri = input => {
  input.externalSources.sipri = { status: 'ok', summary: { globalMilitarySpendTrend: 'stable', majorPowerMilitarySpendTrend: 'rising', risingMajorPowers: 5, majorPowersTracked: 7 } };
};

for (const [source, breakThreshold, prepare = () => {}] of [
  ['world_order_state', input => { input.state = 'normal_globalization'; }],
  ['dominant_driver', input => { input.dominantDrivers[0].score = 49; }],
  ['multi_theater_conflict', input => { input.dimensions.multiTheaterConflict.score = 49; }],
  ['world_order_market_confirmation', input => { input.dimensions.marketConfirmation.state = 'weak'; }],
  ['world_order_freshness', input => { input.freshness = 'partial'; }],
  ['world_order_confidence', input => { input.confidence = 0.49; }],
  ['market_confirmation_source', input => { input.marketConfirmationInput.source = 'no-confirmation'; }],
  ['world_order_score', input => { input.score = 49; }, input => { input.score = 50; }],
  ['sipri_major_powers_rising', input => { input.externalSources.sipri.summary.majorPowerMilitarySpendTrend = 'stable'; }, withSipri],
]) {
  test(`narrative density catches ${source} both omitted and forged`, () => {
    const met = lowerPressureWorldOrder();
    prepare(met);
    const omitted = checkNarrativeDensity(met, { source, add: false });
    assert.equal(omitted.status, 1, omitted.stdout + omitted.stderr);
    assert.match(omitted.stderr, new RegExp(` missing supporting evidence source: ${source} `, 'u'));

    const below = lowerPressureWorldOrder();
    prepare(below);
    breakThreshold(below);
    const honest = checkNarrativeDensity(below);
    assert.equal(honest.status, 0, honest.stdout + honest.stderr);
    const forged = checkNarrativeDensity(below, { source, add: true });
    assert.equal(forged.status, 1, forged.stdout + forged.stderr);
    assert.match(forged.stderr, new RegExp(` unexpected supporting evidence source: ${source} `, 'u'));
  });
}

// The states come from the real producer, so renaming one there fails here instead of silently dropping the item.
for (const [state, market, label] of [
  ['not_confirmed', { vix: 15 }],
  ['weak', { gold: 3600, dxy: 125, vix: 15 }],
  ['partial_confirmed', { gold: 3600, brent: 115, dxy: 125, vix: 15 }, '部分确认'],
  ['high_confirmed', { gold: 3600, brent: 115, dxy: 125, vix: 35, hyOas: 7 }, '较强确认'],
]) {
  test(`market confirmation ${state} is ${label ? '' : 'not '}listed as evidence`, () => {
    const rules = JSON.parse(readFileSync('config/world-order-rules.json', 'utf8'));
    const input = lowerPressureWorldOrder();
    input.dimensions.marketConfirmation = buildMarketConfirmation({
      marketConfirmationInput: { source: 'worker-generated-preview', ...market }, rules,
    });
    assert.equal(input.dimensions.marketConfirmation.state, state);
    const source = 'world_order_market_confirmation';
    const items = worldOrderNarrative(input).supportingEvidence.filter(e => e.source === source);
    if (label) {
      assert.deepEqual(items, [{
        source,
        value: `${label} ${input.dimensions.marketConfirmation.score}`,
        detail: `市场确认：跨资产市场读数对结构性压力有${label}`,
      }]);
    } else {
      assert.deepEqual(items, []);
    }
    const honest = checkNarrativeDensity(input);
    assert.equal(honest.status, 0, honest.stdout + honest.stderr);
    const wrong = checkNarrativeDensity(input, { source, add: !label });
    assert.equal(wrong.status, 1, wrong.stdout + wrong.stderr);
    assert.match(wrong.stderr, new RegExp(` ${label ? 'missing' : 'unexpected'} supporting evidence source: ${source} `, 'u'));
  });
}
