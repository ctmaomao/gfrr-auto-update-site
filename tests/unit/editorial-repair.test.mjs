import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { buildLimitedBubbleEditorialPack as pack } from '../helpers/bubble-limited-editorial-pack.mjs';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRequest } from '../../scripts/lib/deepseek-budget.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildEditorialDiagnosticReceipt } from '../../scripts/write-editorial-diagnostic-receipt.mjs';
import { buildRepairUserPrompt, EDITORIAL_REPAIR_CALLS_PER_RUN, OFR_SEMANTIC_FIXES } from '../../scripts/lib/editorial-repair.mjs';
import { safeProviderDiagnostics } from '../../scripts/lib/editorial-safe-diagnostics.mjs';
import { inspectOfrSemanticField, OFR_SEMANTIC_RULE_CODES } from '../../scripts/macro-risk/editorial-ofr-semantics.mjs';
import { validateEditorialOutput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { requestEditorial, buildEditorialUserPrompt, EDITORIAL_PROVIDER_CONFIG } from '../../scripts/macro-risk/editorial-provider.mjs';
import { requestWeeklyEditorial, WEEKLY_EDITORIAL_PROVIDER_CONFIG } from '../../scripts/bubble-watch/weekly-editorial-provider.mjs';

const reply = output => ({ ok: true, status: 200, json: async () => ({ model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] }) });
const macroBad = output => { const bad = structuredClone(output); bad.pressureSynthesis.assessmentZh = 'OFR原值为999。'; return bad; };

test('the rewrite is bounded to one call and both providers declare it', () => {
  assert.equal(EDITORIAL_REPAIR_CALLS_PER_RUN, 1);
  for (const config of [EDITORIAL_PROVIDER_CONFIG, WEEKLY_EDITORIAL_PROVIDER_CONFIG]) {
    assert.equal(config.maxCallsPerRun, 2); assert.equal(config.repairCallsPerRun, 1); assert.equal(config.retryCount, 0);
  }
});

test('a rejected Macro draft is rewritten once, judged by the same contract, and still fits the budget gate', async () => {
  const { input, output, at } = ofrEditorialFixture();
  const bodies = [];
  const result = await requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? macroBad(output) : output); } });
  assert.equal(bodies.length, 2);
  assert.equal(result.diagnostics.apiCallCount, 2); assert.equal(result.diagnostics.repairCount, 1); assert.equal(result.diagnostics.retryCount, 0);
  assert.equal(result.output.pressureSynthesis.assessmentZh, output.pressureSynthesis.assessmentZh);
  const [first, second] = bodies;
  assert.deepEqual(second.messages.map(m => m.role), ['system', 'user']);
  assert.equal(second.messages[0].content, first.messages[0].content);
  const task = second.messages[1].content;
  assert.ok(task.startsWith(first.messages[1].content));
  for (const part of ['改稿任务', 'pressureSynthesis.assessmentZh：pressure_numeric_prose', 'OFR原值为999', '不得出现任何数字']) assert.ok(task.includes(part), part);
  // The real gate accepts the rewrite request unchanged: same shape, same limits.
  assert.doesNotThrow(() => prepareRequest({ key: 'fixture-not-secret', payload: second, consumer: 'macro-editorial' }));
});

test('a rewrite that is still rejected fails closed after exactly two calls', async () => {
  const { input, output, at } = ofrEditorialFixture();
  let calls = 0;
  await assert.rejects(requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
    fetchImpl: async () => { calls++; return reply(macroBad(output)); } }), error => {
    assert.equal(error.category, 'provider_output_contract_invalid');
    assert.deepEqual(error.repair, { attempted: true, completed: true });
    assert.equal(error.rejected, undefined);
    assert.ok(!JSON.stringify(error.responseDiagnostics).includes('OFR原值为'));
    return true;
  });
  assert.equal(calls, 2);
});

test('a rewrite stopped by transport or by the weekly limit reports the original rejection', async () => {
  const { input, output, at } = ofrEditorialFixture();
  let calls = 0;
  await assert.rejects(requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
    fetchImpl: async () => { if (++calls === 2) throw new Error('synthetic transport failure'); return reply(macroBad(output)); } }), error =>
    error.category === 'provider_output_contract_invalid' && error.repair.attempted === true && error.repair.completed === false && error.rejected === undefined);
  assert.equal(calls, 2);
  // A refused rewrite was never sent: the receipt must not say it was.
  let provider = 0, admitted = 0;
  const limited = async (context, request) => {
    if (++admitted === 2) throw Object.assign(new Error('deepseek_count_weekly_limit'), { budgetCode: 'deepseek_count_weekly_limit' });
    return fixtureDeepSeekBudget(context, request);
  };
  await assert.rejects(requestEditorial({ budget: limited, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
    fetchImpl: async () => { provider++; return reply(macroBad(output)); } }), error =>
    error.category === 'provider_output_contract_invalid' && error.budgetCode === undefined && error.repair.attempted === false && error.repair.completed === false);
  assert.equal(provider, 1); assert.equal(admitted, 2);
});

test('truncated, non-JSON and transport failures are never rewritten', async () => {
  const { input, output, at } = ofrEditorialFixture();
  for (const response of [
    () => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify(macroBad(output)) } }] }) }),
    () => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'not json' } }] }) }),
    () => { throw new Error('synthetic transport failure'); }
  ]) {
    let calls = 0;
    await assert.rejects(requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
      fetchImpl: async () => { calls++; return response(); } }), error => error.repair === undefined);
    assert.equal(calls, 1);
  }
});

test('an over-long Bubble draft is sent back once with its measured length', async () => {
  const p = pack();
  const long = structuredClone(p.output); long.leadZh = `${long.leadZh}${'补充说明。'.repeat(1400)}`;
  const bodies = [];
  const result = await requestWeeklyEditorial({ budget: fixtureDeepSeekBudget, input: p.input, apiKey: 'offline-only', now: () => new Date(p.output.generatedAt),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? long : p.output); } });
  assert.equal(bodies.length, 2); assert.equal(result.diagnostics.apiCallCount, 2); assert.equal(result.diagnostics.repairCount, 1);
  assert.match(bodies[1].messages[1].content, /共 \d{4,5} 字，上限 6500：请删减到 5800 字以内/u);
  assert.doesNotThrow(() => prepareRequest({ key: 'offline-only', payload: bodies[1], consumer: 'bubble-editorial' }));
  let calls = 0;
  await assert.rejects(requestWeeklyEditorial({ budget: fixtureDeepSeekBudget, input: p.input, apiKey: 'offline-only', now: () => new Date(p.output.generatedAt),
    fetchImpl: async () => { calls++; return reply(long); } }), error =>
    error.category === 'provider_output_contract_invalid' && error.repair.completed === true && error.rejected === undefined);
  assert.equal(calls, 2);
});

test('the rewrite prompt needs a draft and findings, and bounds what it repeats', () => {
  const { input } = ofrEditorialFixture();
  const user = buildEditorialUserPrompt(input);
  assert.throws(() => buildRepairUserPrompt(user, '', { errors: ['x'] }));
  assert.throws(() => buildRepairUserPrompt(user, '{}', { errors: [] }));
  const prompt = buildRepairUserPrompt(user, '{"headlineZh":"草稿"}', { errors: Array.from({ length: 60 }, (_, i) => `OFR semantic boundary: rule_${i} ${'x'.repeat(400)}`) });
  assert.equal(prompt.match(/OFR semantic boundary: rule_/gu).length, 24);
  // Sub-rules the table does not know share one fallback hint, stated once.
  assert.equal(prompt.match(/OFR 措辞未通过/gu).length, 1);
  assert.ok(prompt.endsWith('{"headlineZh":"草稿"}'));
});

test('Bubble: only a complete rejected draft is rewritten, and a refused or disabled rewrite sends nothing', async () => {
  const p = pack();
  const long = structuredClone(p.output); long.leadZh = `${long.leadZh}${'补充说明。'.repeat(1400)}`;
  const args = { input: p.input, apiKey: 'offline-only', now: () => new Date(p.output.generatedAt) };
  for (const response of [
    () => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify(long) } }] }) }),
    () => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'not json' } }] }) }),
    () => { throw new Error('synthetic transport failure'); }
  ]) {
    let calls = 0;
    await assert.rejects(requestWeeklyEditorial({ ...args, budget: fixtureDeepSeekBudget, fetchImpl: async () => { calls++; return response(); } }), error => error.repair === undefined && error.rejected === undefined);
    assert.equal(calls, 1);
  }
  let provider = 0, admitted = 0;
  const limited = async (context, request) => {
    if (++admitted === 2) throw Object.assign(new Error('deepseek_count_weekly_limit'), { budgetCode: 'deepseek_count_weekly_limit' });
    return fixtureDeepSeekBudget(context, request);
  };
  await assert.rejects(requestWeeklyEditorial({ ...args, budget: limited, fetchImpl: async () => { provider++; return reply(long); } }), error =>
    error.category === 'provider_output_contract_invalid' && error.repair.attempted === false && error.repair.completed === false && error.rejected === undefined);
  assert.equal(provider, 1); assert.equal(admitted, 2);
  for (const [request, config, extra] of [
    [requestWeeklyEditorial, WEEKLY_EDITORIAL_PROVIDER_CONFIG, args],
    [requestEditorial, EDITORIAL_PROVIDER_CONFIG, (() => { const f = ofrEditorialFixture(); return { input: f.input, apiKey: 'fixture-not-secret', now: () => new Date(f.at), bad: macroBad(f.output) }; })()]
  ]) {
    let calls = 0;
    const { bad = long, ...rest } = extra;
    await assert.rejects(request({ ...rest, budget: fixtureDeepSeekBudget, config: { ...config, repairCallsPerRun: 0 }, fetchImpl: async () => { calls++; return reply(bad); } }), error =>
      error.category === 'provider_output_contract_invalid' && error.repair === undefined && error.rejected === undefined);
    assert.equal(calls, 1);
  }
});

// Owner decision 2026-12-25: after the first version, rewrites kept failing on
// the same two fields because the request named only the umbrella rule.
const COVERAGE_SENTENCE = '本站当前快照未包含OFR类别及地区贡献分解。';
const ALL_OFR_REFS = ['site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage'];
// [sub-rule, a field that trips it, its sourceRefIds, the field after the fix the hint describes, its sourceRefIds]
// Snapshot: raw value below the calibrated mean, rank above the sample midpoint.
const SUB_RULE_SAMPLES = [
  ['ofr_comparison_basis_required', 'OFR压力处于低位。', ALL_OFR_REFS, 'OFR原值低于OFR校准历史均值。', ALL_OFR_REFS],
  ['ofr_comparison_basis_ambiguous', 'OFR低于校准历史均值及严格过去十年样本中位数。', ALL_OFR_REFS, 'OFR原值低于OFR校准历史均值，OFR在严格过去十年样本中的排序高于中位位置。', ALL_OFR_REFS],
  ['ofr_multiple_comparisons_require_separate_clauses', 'OFR原值低于OFR校准历史均值的较低水平。', ALL_OFR_REFS, 'OFR原值低于OFR校准历史均值。', ALL_OFR_REFS],
  ['ofr_rank_comparison_requires_midpoint', 'OFR在严格过去十年样本中高于危机水平。', ALL_OFR_REFS, 'OFR在严格过去十年样本中的排序高于中位位置。', ALL_OFR_REFS],
  ['ofr_baseline_direction_mismatch', 'OFR原值高于OFR校准历史均值。', ALL_OFR_REFS, '若OFR原值转为高于OFR校准历史均值，需重新核对。', ALL_OFR_REFS],
  ['ofr_percentile_direction_mismatch', 'OFR在严格过去十年样本中的排序低于中位位置。', ALL_OFR_REFS, 'OFR在严格过去十年样本中的排序高于中位位置。', ALL_OFR_REFS],
  ['ofr_comparison_source_required', 'OFR原值低于OFR校准历史均值。', ['site:ofr:coverage'], 'OFR原值低于OFR校准历史均值。', ['site:ofr:coverage', 'site:ofr:pressure']],
  ['ofr_negated_comparison_requires_explicit_direction', 'OFR原值不低于OFR校准历史均值。', ALL_OFR_REFS, 'OFR原值低于OFR校准历史均值。', ALL_OFR_REFS],
  ['ofr_contribution_gap_requires_site_scope', '新闻覆盖有限，OFR贡献分解缺失。', ALL_OFR_REFS, `新闻覆盖有限。${COVERAGE_SENTENCE}无法分解当期变化的驱动。`, ALL_OFR_REFS],
  ['ofr_contribution_scope_source_required', COVERAGE_SENTENCE, ['site:ofr:pressure'], COVERAGE_SENTENCE, ['site:ofr:pressure', 'site:ofr:coverage']]
];

test('every OFR wording sub-rule has its own fix, and the fix it describes passes the unchanged validator', () => {
  const snapshot = { index: { value: -1.079 }, percentile: { value: 74.2 } };
  const inspect = (value, sourceRefIds) => inspectOfrSemanticField(value, { snapshot, sourceRefIds });
  assert.deepEqual(Object.keys(OFR_SEMANTIC_FIXES).sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  assert.deepEqual(SUB_RULE_SAMPLES.map(row => row[0]).sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  // The list is the validator's own: a sub-rule added there without a fix here fails this test.
  const source = fs.readFileSync(new URL('../../scripts/macro-risk/editorial-ofr-semantics.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export function inspectOfrSemanticField'));
  assert.deepEqual([...new Set([...body.matchAll(/'(ofr_[a-z_]+)'/gu)].map(match => match[1]))].sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  for (const [code, bad, badRefs, fixed, fixedRefs] of SUB_RULE_SAMPLES) {
    assert.ok(inspect(bad, badRefs).includes(code), `${code} is not raised by its sample`);
    assert.deepEqual(inspect(fixed, fixedRefs), [], `the fix for ${code} is still rejected`);
    const task = buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: [`OFR semantic boundary: ${code}`] });
    assert.ok(task.includes(`${code}：${OFR_SEMANTIC_FIXES[code]}`), code);
  }
  assert.ok(OFR_SEMANTIC_FIXES.ofr_contribution_gap_requires_site_scope.includes(COVERAGE_SENTENCE));
  // A code the table does not know still gets a usable instruction, never an empty hint list.
  assert.ok(buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: ['OFR semantic boundary: ofr_future_rule'] }).includes('OFR 措辞未通过'));
});

// The 2026-12-22 failure shape: the model wrote the recommended coverage
// sentence in dataGaps and confidence, but the top-level sources lacked
// site:ofr:coverage; the first rewrite request told it to leave sources alone.
const coverageGap = output => {
  const bad = structuredClone(output);
  bad.sourceRefIds = bad.sourceRefIds.filter(id => id !== 'site:ofr:coverage');
  bad.dataGaps = [`${COVERAGE_SENTENCE}无法分解当期变化的驱动。`];
  bad.confidence.reasonZh = `仅为编辑信心，证据覆盖有限。${COVERAGE_SENTENCE}`;
  return bad;
};

test('a draft rejected for a missing OFR source is told which sub-rule hit which field, and adding the source passes', async () => {
  const { input, output, at } = ofrEditorialFixture();
  const bad = coverageGap(output);
  const fixed = structuredClone(bad); fixed.sourceRefIds.push('site:ofr:coverage');
  const bodies = [];
  const result = await requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? bad : fixed); } });
  assert.equal(result.diagnostics.repairCount, 1);
  assert.ok(result.output.sourceRefIds.includes('site:ofr:coverage'));
  assert.deepEqual(result.output.dataGaps, bad.dataGaps);
  const task = bodies[1].messages[1].content;
  for (const part of ['root.dataGaps[0]：ofr_contribution_scope_source_required', 'root.confidence.reasonZh：ofr_contribution_scope_source_required',
    '把 site:ofr:coverage 加进所在对象的 sourceRefIds', '来源加在顶层 sourceRefIds', '只在校验器信息或改法提示要求时增补或收窄']) assert.ok(task.includes(part), part);
  // The instruction that blocked this fix is gone, and so is the hint about direction words that the sentence does not contain.
  assert.ok(!task.slice(task.indexOf('改稿任务')).includes('sourceRefIds 保持不变'));
  assert.ok(!task.slice(task.indexOf('改法提示')).includes('受检词'));
  assert.doesNotThrow(() => prepareRequest({ key: 'fixture-not-secret', payload: bodies[1], consumer: 'macro-editorial' }));
});

test('the safe receipt keeps the fixed sub-rule code beside its field and nothing a draft could have written', () => {
  const { input, output } = ofrEditorialFixture();
  const bad = coverageGap(output);
  const checked = validateEditorialOutput(bad, input);
  assert.equal(checked.ok, false);
  const safe = safeProviderDiagnostics({ contract: { errors: checked.errors, claims: checked.diagnostics } }, input);
  assert.deepEqual(safe.contract.claims.map(row => [row.fieldPath, row.ruleCode, row.subRule]), [
    ['root.dataGaps[0]', 'ofr_semantic_boundary', 'ofr_contribution_scope_source_required'],
    ['root.confidence.reasonZh', 'ofr_semantic_boundary', 'ofr_contribution_scope_source_required']]);
  // The receipt writer re-projects a stored failure without the input: the code survives, prose does not.
  assert.deepEqual(safeProviderDiagnostics(safe, null).contract.claims.map(row => row.subRule), safe.contract.claims.map(row => row.subRule));
  assert.ok(!JSON.stringify(safe).includes(COVERAGE_SENTENCE));
  const forged = safeProviderDiagnostics({ contract: { claims: [
    { fieldPath: 'root.dataGaps[0]', ruleCode: 'ofr_semantic_boundary', subRule: 'PRIVATE-PROSE 压力偏低' },
    { fieldPath: 'root.leadZh', ruleCode: 'unsupported_numeric', subRule: 'ofr_comparison_basis_required' }] } }, null);
  assert.ok(forged.contract.claims.every(row => !Object.hasOwn(row, 'subRule')));
  assert.ok(!JSON.stringify(forged).includes('PRIVATE-PROSE'));
});

// 2026-12-24: a failed call left a receipt with no provider diagnostics and
// nothing to say whether it was a timeout, a transport error or the gate.
test('the safe receipt names the failure category from a fixed list, including failures with no provider response', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gfrr-receipt-category-'));
  try {
    for (const [consumer, directory] of [['macro', 'manual-artifacts/macro-risk-editorial'], ['bubble', 'manual-artifacts/bubble-watch-weekly-editorial']]) {
      fs.mkdirSync(path.join(root, directory), { recursive: true });
      const failure = path.join(root, directory, 'deepseek-failure-latest.json');
      assert.equal(buildEditorialDiagnosticReceipt({ consumer, root }).failureCategory, null);
      for (const [category, expected] of [['provider_timeout', 'provider_timeout'], ['provider_transport_error', 'provider_transport_error'],
        ['deepseek_count_weekly_limit', 'deepseek_count_weekly_limit'], ['provider_output_contract_invalid', 'provider_output_contract_invalid'],
        ['PRIVATE-PROSE 压力偏低', 'other'], [undefined, 'other']]) {
        fs.writeFileSync(failure, JSON.stringify({ failureClassification: { category }, requestDiagnostics: {} }));
        const receipt = buildEditorialDiagnosticReceipt({ consumer, root });
        assert.equal(receipt.failureCategory, expected);
        assert.equal(receipt.providerDiagnostics, null);
        assert.ok(!JSON.stringify(receipt).includes('PRIVATE-PROSE'));
      }
    }
    assert.equal(buildEditorialDiagnosticReceipt({ consumer: 'bubble', root, budgetSelection: 'editorial-bubble-receipt-20261112-v1' }).failureCategory, null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
