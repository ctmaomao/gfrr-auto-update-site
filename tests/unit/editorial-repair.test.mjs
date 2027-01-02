import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { buildLimitedBubbleEditorialPack as pack } from '../helpers/bubble-limited-editorial-pack.mjs';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { POLICY, prepareRequest } from '../../scripts/lib/deepseek-budget.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildEditorialDiagnosticReceipt } from '../../scripts/write-editorial-diagnostic-receipt.mjs';
import { buildRepairUserPrompt, EDITORIAL_REPAIR_CALLS_PER_RUN, OFR_SEMANTIC_FIXES } from '../../scripts/lib/editorial-repair.mjs';
import { publicFailureReason, safeProviderDiagnostics } from '../../scripts/lib/editorial-safe-diagnostics.mjs';
import { inspectOfrSemanticField, OFR_SEMANTIC_RULE_CODES } from '../../scripts/macro-risk/editorial-ofr-semantics.mjs';
import { validateEditorialOutput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { requestEditorial, buildEditorialSystemPrompt, buildEditorialUserPrompt, ofrSafeSentences, EDITORIAL_PROVIDER_CONFIG } from '../../scripts/macro-risk/editorial-provider.mjs';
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
  assert.doesNotThrow(() => prepareRequest({ key: 'fixture-not-secret', payload: second, consumer: 'macro-editorial' }, POLICY.responseModel));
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
  assert.doesNotThrow(() => prepareRequest({ key: 'offline-only', payload: bodies[1], consumer: 'bubble-editorial' }, POLICY.responseModel));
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

// Owner decision 2026-12-25. One Macro draft was rewritten and published on
// 2026-12-15; the next three runs with slots for a rewrite failed. The one
// receipt that survived (2026-12-22) shows two fields left under the umbrella rule.
const COVERAGE_SENTENCE = '本站当前快照未包含OFR类别及地区贡献分解。';
const BASELINE = 'OFR原值低于OFR校准历史均值。';
const RANK = 'OFR在严格过去十年样本中的排序高于中位位置。';
const NEWS_ONLY = ['news:central_bank_inflation:644d660c3b0afe'];
const WITH = (...ids) => [...NEWS_ONLY, ...ids];
// Snapshot: raw value below the calibrated mean, rank above the sample midpoint.
// [sub-rule, a field that trips it, its sourceRefIds, [field after the described fix, its sourceRefIds]...]
// The tripping samples cite news only wherever the sub-rule allows, as a real draft would.
const SUB_RULE_SAMPLES = [
  ['ofr_comparison_basis_required', '金融压力处于低位。', NEWS_ONLY, [BASELINE, WITH('site:ofr:pressure')], ['市场情绪回落。', NEWS_ONLY]],
  ['ofr_comparison_basis_ambiguous', 'OFR低于校准历史均值及严格过去十年样本中位数。', NEWS_ONLY,
    [`${BASELINE.slice(0, -1)}，${RANK}`, WITH('site:ofr:pressure', 'site:ofr:percentile')], [BASELINE, WITH('site:ofr:pressure')]],
  ['ofr_multiple_comparisons_require_separate_clauses', 'OFR原值低于OFR校准历史均值的较低水平。', WITH('site:ofr:pressure'), [BASELINE, WITH('site:ofr:pressure')]],
  ['ofr_rank_comparison_requires_midpoint', 'OFR在严格过去十年样本中高于危机水平。', NEWS_ONLY, [RANK, WITH('site:ofr:percentile')], ['市场波动回落。', NEWS_ONLY]],
  ['ofr_baseline_direction_mismatch', 'OFR原值高于OFR校准历史均值。', WITH('site:ofr:pressure'), [BASELINE, WITH('site:ofr:pressure')],
    ['若OFR原值转为高于OFR校准历史均值，需重新核对。', NEWS_ONLY]],
  ['ofr_percentile_direction_mismatch', 'OFR在严格过去十年样本中的排序低于中位位置。', WITH('site:ofr:percentile'), [RANK, WITH('site:ofr:percentile')]],
  ['ofr_comparison_source_required', BASELINE, NEWS_ONLY, [BASELINE, WITH('site:ofr:pressure')], ['市场情绪回落。', NEWS_ONLY]],
  ['ofr_negated_comparison_requires_explicit_direction', 'OFR原值不低于OFR校准历史均值。', NEWS_ONLY, [BASELINE, WITH('site:ofr:pressure')]],
  ['ofr_contribution_gap_requires_site_scope', '新闻覆盖有限，OFR贡献分解缺失。', WITH('site:ofr:coverage'),
    [`新闻覆盖有限。${COVERAGE_SENTENCE}无法分解当期变化的驱动。`, WITH('site:ofr:coverage')]],
  ['ofr_contribution_scope_source_required', COVERAGE_SENTENCE, NEWS_ONLY, [COVERAGE_SENTENCE, WITH('site:ofr:coverage')]]
];

test('every OFR wording sub-rule has its own fix, and each fix passes the unchanged validator once its source is cited', () => {
  const snapshot = { index: { value: -1.079 }, percentile: { value: 74.2 } };
  const inspect = (value, sourceRefIds, defaultPressure = false) => inspectOfrSemanticField(value, { snapshot, sourceRefIds, defaultPressure });
  assert.deepEqual(Object.keys(OFR_SEMANTIC_FIXES).sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  assert.deepEqual(SUB_RULE_SAMPLES.map(row => row[0]).sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  // Catches a single-quoted code added to or removed from the validator body; a
  // code written another way falls back to the generic hint and loses subRule.
  const source = fs.readFileSync(new URL('../../scripts/macro-risk/editorial-ofr-semantics.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export function inspectOfrSemanticField'));
  assert.deepEqual([...new Set([...body.matchAll(/'(ofr_[a-z_]+)'/gu)].map(match => match[1]))].sort(), [...OFR_SEMANTIC_RULE_CODES].sort());
  for (const [code, bad, badRefs, ...fixes] of SUB_RULE_SAMPLES) {
    assert.ok(inspect(bad, badRefs).includes(code), `${code} is not raised by its sample`);
    for (const [fixed, fixedRefs] of fixes) assert.deepEqual(inspect(fixed, fixedRefs), [], `a fix for ${code} is still rejected: ${fixed}`);
    const task = buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: [`OFR semantic boundary: ${code}`] });
    assert.ok(task.includes(`${code}：${OFR_SEMANTIC_FIXES[code]}`), code);
    // Comparison findings get the shared remedy that states the source rule; contribution findings do not get comparison advice.
    assert.equal(task.includes('OFR 比较类问题的两种改法'), !code.startsWith('ofr_contribution_'), code);
  }
  // Why the shared remedy must say so: a ready-made sentence without its source is rejected, and four
  // sub-rules are reported before the validator reaches the source check, so a clause that hits one of them is not also reported as missing its source.
  assert.deepEqual(inspect(BASELINE, NEWS_ONLY), ['ofr_comparison_source_required']);
  assert.deepEqual(inspect(RANK, WITH('site:ofr:pressure')), ['ofr_comparison_source_required']);
  for (const code of ['ofr_comparison_basis_required', 'ofr_comparison_basis_ambiguous', 'ofr_rank_comparison_requires_midpoint', 'ofr_negated_comparison_requires_explicit_direction']) {
    const [, bad, badRefs] = SUB_RULE_SAMPLES.find(row => row[0] === code);
    assert.deepEqual(inspect(bad, badRefs), [code]);
  }
  const remedy = buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: ['OFR semantic boundary: ofr_comparison_basis_required'] });
  for (const part of ['均值合格句需 site:ofr:pressure', '样本排序合格句需 site:ofr:percentile', '缺了就补上', '其中不能留受检词', '标题和 pressureSynthesis.assessmentZh 的每个分句都按 OFR 压力受检', '中性说法']) assert.ok(remedy.includes(part), part);
  // The side effects the remedy warns about are real.
  assert.deepEqual(inspect(`${BASELINE}地缘局势紧张加剧市场压力。`, WITH('site:ofr:pressure')), ['ofr_comparison_basis_required']);
  assert.deepEqual(inspect(`${BASELINE}地缘局势升温加剧市场压力。`, WITH('site:ofr:pressure')), []);
  assert.deepEqual(inspect('地缘局势紧张推升避险需求', NEWS_ONLY, true), ['ofr_comparison_basis_required']);
  assert.deepEqual(inspect('地缘局势升温推升避险需求', NEWS_ONLY, true), []);
  // A split-off clause that keeps a checked word is not a ready-made sentence, so splitting alone does not pass.
  assert.deepEqual(inspect('OFR原值低于OFR校准历史均值，处于较低水平。', WITH('site:ofr:pressure')), ['ofr_comparison_basis_required']);
  assert.ok(OFR_SEMANTIC_FIXES.ofr_contribution_gap_requires_site_scope.includes(COVERAGE_SENTENCE));
  // A code the table does not know still gets a usable instruction, never an empty hint list.
  assert.ok(buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: ['OFR semantic boundary: ofr_future_rule'] }).includes('OFR 措辞未通过'));
});

// The shape of the 2026-12-22 receipt, reproduced: the recommended coverage
// sentence in dataGaps and confidence, top-level sources without
// site:ofr:coverage. Whether that was the cause that day is not known.
const coverageGap = output => {
  const bad = structuredClone(output);
  bad.sourceRefIds = bad.sourceRefIds.filter(id => id !== 'site:ofr:coverage');
  bad.dataGaps = [`${COVERAGE_SENTENCE}无法分解当期变化的驱动。`];
  bad.confidence.reasonZh = `仅为编辑信心，证据覆盖有限。${COVERAGE_SENTENCE}`;
  return bad;
};
const hintsOf = task => task.slice(task.indexOf('改法提示：\n'), task.indexOf('未通过校验的原稿：'));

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
  // The instruction that blocked this fix is gone, and this draft gets no advice about direction words it does not contain.
  assert.ok(!task.slice(task.indexOf('改稿任务')).includes('sourceRefIds 保持不变'));
  assert.ok(hintsOf(task).length > 0 && !hintsOf(task).includes('受检词'));
  assert.doesNotThrow(() => prepareRequest({ key: 'fixture-not-secret', payload: bodies[1], consumer: 'macro-editorial' }, POLICY.responseModel));
});

test('an unbased comparison in an object that cites only news: the request states the source rule, and following it passes', async () => {
  const { input, output, at } = ofrEditorialFixture();
  const safe = ofrSafeSentences(input.pressureSnapshot).baseline;
  const bad = structuredClone(output);
  bad.weeklyTimeline[0].sourceRefIds = bad.weeklyTimeline[0].sourceRefIds.filter(id => !id.startsWith('site:ofr:'));
  const original = bad.weeklyTimeline[0].detailZh;
  bad.weeklyTimeline[0].detailZh = `${original}金融压力处于低位。`;
  // Swapping in the ready-made sentence but leaving the sources alone is still rejected, by a rule the first rejection did not mention.
  const half = structuredClone(bad); half.weeklyTimeline[0].detailZh = `${original}${safe}。`;
  const fixed = structuredClone(half); fixed.weeklyTimeline[0].sourceRefIds.push('site:ofr:pressure');
  for (const [draft, expected] of [[half, false], [fixed, true]]) {
    const bodies = [];
    const run = requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: 'fixture-not-secret', now: () => new Date(at),
      fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? bad : draft); } });
    if (expected) assert.equal((await run).diagnostics.repairCount, 1);
    else await assert.rejects(run, error => error.responseDiagnostics.contract.claims.some(row => row.subRule === 'ofr_comparison_source_required'));
    const task = bodies[1].messages[1].content;
    assert.ok(task.includes('weeklyTimeline[0].detailZh：ofr_comparison_basis_required'));
    assert.ok(!task.slice(task.indexOf('问题字段：'), task.indexOf('改法提示：\n')).includes('ofr_comparison_source_required'));
    for (const part of ['均值合格句需 site:ofr:pressure', '缺了就补上']) assert.ok(hintsOf(task).includes(part), part);
  }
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
// nothing to say whether it was a timeout, a transport error or a gate.
test('the safe receipt names the failure category, including failures with no provider response', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gfrr-receipt-category-'));
  try {
    for (const [consumer, directory] of [['macro', 'manual-artifacts/macro-risk-editorial'], ['bubble', 'manual-artifacts/bubble-watch-weekly-editorial']]) {
      fs.mkdirSync(path.join(root, directory), { recursive: true });
      const failure = path.join(root, directory, 'deepseek-failure-latest.json');
      assert.equal(buildEditorialDiagnosticReceipt({ consumer, root }).failureCategory, null);
      for (const [category, expected] of [['provider_timeout', 'provider_timeout'], ['provider_transport_error', 'provider_transport_error'],
        ['provider_output_contract_invalid', 'provider_output_contract_invalid'], ['deepseek_count_weekly_limit', 'deepseek_count_weekly_limit'],
        ['deepseek_budget_model_changed', 'deepseek_budget_model_changed'], ['deepseek_budget_receipt_unknown', 'deepseek_budget_receipt_unknown'],
        ['provider_made_up', 'other'], ['deepseek_budget_Has_Upper', 'other'], ['deepseek_count_x1', 'other'], ['deepseek_budget_压力偏低', 'other'],
        [`deepseek_budget_${'a'.repeat(49)}`, 'other'], ['deepseek_budget_', 'other'], ['PRIVATE-PROSE 压力偏低', 'other'],
        [['provider_timeout'], 'other'], [{ toString: 'provider_timeout' }, 'other'], [undefined, 'other']]) {
        fs.writeFileSync(failure, JSON.stringify({ failureClassification: { category }, requestDiagnostics: {} }));
        const receipt = buildEditorialDiagnosticReceipt({ consumer, root });
        assert.equal(receipt.failureCategory, expected, JSON.stringify(category));
        assert.equal(receipt.providerDiagnostics, null);
        assert.ok(!JSON.stringify(receipt).includes('PRIVATE-PROSE') && !JSON.stringify(receipt).includes('压力偏低'));
      }
      // Not a JSON object: nothing is classified.
      for (const raw of ['"provider_timeout"', '7', 'not json']) { fs.writeFileSync(failure, raw); assert.equal(buildEditorialDiagnosticReceipt({ consumer, root }).failureCategory, null, raw); }
      fs.writeFileSync(failure, '[]'); assert.equal(buildEditorialDiagnosticReceipt({ consumer, root }).failureCategory, 'other');
    }
    assert.throws(() => buildEditorialDiagnosticReceipt({ consumer: 'bubble', root, budgetSelection: 'editorial-bubble-receipt-20261112-v1' }), /unknown_budget_selection/u);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 2027-01-01: the rewrite was refused for one word in the headline plus a second
// finding the receipt could only call contract_invalid. A rewrite request could
// then name a field and a rule, never the word; the second kind had no location.
test('a rejected Macro draft is told the exact words and fields; the log gets fixed codes only', async () => {
  const { input, output, at } = ofrEditorialFixture();
  const secret = 'fixture-not-secret';
  const bad = structuredClone(output);
  bad.headlineZh = '中东局势紧张与融资环境观察';
  bad.confidence.reasonZh = '仅为编辑信心，不构成仓位建议。';
  const bodies = [];
  let failure;
  await assert.rejects(requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: secret, now: () => new Date(at),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? bad : { ...bad, confidence: output.confidence }); } }),
  error => { failure = error; return error.category === 'provider_output_contract_invalid'; });
  const task = bodies[1].messages[1].content.slice(bodies[0].messages[1].content.length);
  for (const part of ['root.headlineZh：ofr_comparison_basis_required：“紧张”（见“中东局势紧张与融资环境观察”）',
    'root.confidence.reasonZh：retired_score_or_allocation：“仓位建议”（见“仅为编辑信心，不构成仓位建议。”）', '“不构成仓位建议”这类免责句也会被拒']) assert.ok(task.includes(part), part);
  const [first, last] = [failure.firstDraftDiagnostics, failure.responseDiagnostics].map(value => safeProviderDiagnostics(value, input, secret));
  const line = publicFailureReason(failure.category, last, first);
  assert.equal(line, 'provider_output_contract_invalid; first_draft=root.headlineZh:ofr_comparison_basis_required,root.confidence.reasonZh:retired_score_or_allocation; rewrite=root.headlineZh:ofr_comparison_basis_required');
  for (const value of [first, last]) { assert.ok(!/紧张|仓位|excerpts/u.test(JSON.stringify(value))); assert.deepEqual(safeProviderDiagnostics(value, input, secret), value); }
});

test('every Macro rejection that names an object is located, has its own code and its own fix', () => {
  const { input, output } = ofrEditorialFixture();
  const withDiscovery = structuredClone(input);
  const lead = { ...structuredClone(input.newsContext.stories[0]), id: 'news:energy_geopolitics:0123456789abcd', evidenceStatus: 'discovery_only' };
  withDiscovery.newsContext.stories.push(lead);
  withDiscovery.sourceRefs.push({ ...withDiscovery.sourceRefs.at(-1), id: lead.id });
  const watch = output.watchNext[0];
  const cases = [
    ['source_ref_count', 'watchNext[0]', o => { o.watchNext = [{ ...watch, sourceRefIds: [] }]; }, '须为 1–12 个输入 sourceRefs 里已有的编号'],
    ['discovery_only_support', 'watchNext[0]', o => { o.watchNext = [{ ...watch, sourceRefIds: [lead.id] }]; }, '只有 discovery_only 新闻'],
    ['timeline_date', 'weeklyTimeline[0].date', o => { o.weeklyTimeline = [{ date: '2026-02-30', titleZh: '政策声明', detailZh: '官方声明发布。', sourceRefIds: o.sourceRefIds }]; }, '写成 YYYY-MM-DD'],
    ['unsafe_wording', 'root.leadZh', o => { o.leadZh = '本期证据不支持一定衰退的说法。'; }, '改写成不含这些字样的观察条件'],
    ['retired_score_or_allocation', 'watchNext[0].whyItMattersZh', o => { o.watchNext = [{ ...watch, whyItMattersZh: '这不是配置建议。' }]; }, '整句删掉']
  ];
  for (const [code, fieldPath, change, fix] of cases) {
    const draft = structuredClone(output); change(draft);
    const validation = validateEditorialOutput(draft, withDiscovery);
    assert.ok(validation.diagnostics.some(row => row.ruleCode === code && row.fieldPath === fieldPath), `${code}: ${JSON.stringify(validation)}`);
    const safe = safeProviderDiagnostics({ contract: { errors: validation.errors, claims: validation.diagnostics } }, withDiscovery);
    assert.ok(safe.contract.errors.includes(code), code);
    assert.ok(publicFailureReason('x', safe).includes(`${fieldPath}:${code}`), code);
    assert.ok(buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: validation.errors }).includes(fix), code);
  }
  // Findings without a field are still named, and a long list is cut with its count.
  const general = ['headline must be nonempty text within bounds', 'watchNext array bounds invalid', 'OFR output exceeds size limit', 'keyTensions unexpected field'];
  for (const message of general) assert.ok(buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: [message] }).includes('改法提示：\n'), message);
  const safe = safeProviderDiagnostics({ contract: { errors: general } }, input);
  assert.equal(publicFailureReason('x', safe), 'x; draft=text_bounds,array_bounds,size_limit,object_shape');
  const many = Array.from({ length: 18 }, (_, i) => ({ fieldPath: `watchNext[${i}]`, claimPath: `watchNext[${i}]`, ruleCode: 'timeline_date' }));
  assert.match(publicFailureReason('x', safeProviderDiagnostics({ contract: { errors: [], claims: many } }, input)), /watchNext\[15\]:timeline_date,\+2$/u);
});

// The first prompt now lists the words the contract refuses anywhere, so a draft
// does not have to lose its one rewrite learning them.
test('the Macro prompt names the refused wording, and the contract does refuse it in a denial', () => {
  const { input, output } = ofrEditorialFixture();
  const system = buildEditorialSystemPrompt(input), user = buildEditorialUserPrompt(input);
  for (const word of ['买入', '清仓', '点位', '目标价', '止损位', '现金仓位', '敞口', '上限', '必然', '崩盘', '综合分', '不构成仓位建议', '不一定衰退']) assert.ok(system.includes(word), word);
  assert.ok(user.includes('headlineZh 里一个受检词都不写')); assert.ok(user.includes('只有 discovery_only 编号，整篇都不发稿'));
  for (const text of ['不构成仓位建议。', '这不一定衰退。']) {
    const draft = structuredClone(output); draft.confidence.reasonZh = text;
    assert.equal(validateEditorialOutput(draft, input).ok, false, text);
  }
});

test('the quoted excerpt is the refused occurrence, every refused phrase counts, and the text stays well formed', () => {
  const { input, output } = ofrEditorialFixture();
  const excerpts = (text, code) => {
    const draft = structuredClone(output); draft.pressureSynthesis.assessmentZh = text;
    return validateEditorialOutput(draft, input).diagnostics.find(row => (row.subRule || row.ruleCode) === code).excerpts;
  };
  // The first 宽松 is a permitted denial; only the second one was refused.
  assert.deepEqual(excerpts('原值为负不代表金融条件宽松这一结论需要结合后续来源继续核对可是融资市场压力整体依旧宽松。', 'ofr_comparison_basis_required'),
    ['“宽松”（见“来源继续核对可是融资市场压力整体依旧宽松”）']);
  const listed = excerpts('不构成仓位建议，也不提供配置建议，更不涉及敞口上限、现金比例。', 'retired_score_or_allocation');
  assert.deepEqual(listed.map(text => text.slice(0, 6)), ['“仓位建议”', '“配置建议”', '“敞口上限”', '另有 1 处']);
  const emoji = excerpts(`😀${'融'.repeat(17)}紧张。`, 'ofr_comparison_basis_required')[0];
  assert.ok(emoji.isWellFormed());
});

test('the new fixes answer Macro messages only, and both runners log the first draft too', () => {
  for (const message of ['output factual claim[0] relies only on discovery_only news', 'output contains unsafe wording matching /x/u', 'output timeline dates must use YYYY-MM-DD']) {
    assert.ok(!buildRepairUserPrompt('ORIGINAL', '{"draft":true}', { errors: [message] }).includes('改法提示：\n'), message);
  }
  for (const file of ['macro-risk/run-editorial-deepseek.mjs', 'bubble-watch/run-weekly-editorial-deepseek.mjs']) {
    assert.match(fs.readFileSync(new URL(`../../scripts/${file}`, import.meta.url), 'utf8'), /publicFailureReason\([^;]*safeProviderDiagnostics\(error\.firstDraftDiagnostics, input, /u, file);
  }
});
