import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { buildLimitedBubbleEditorialPack as pack } from '../helpers/bubble-limited-editorial-pack.mjs';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRequest } from '../../scripts/lib/deepseek-budget.mjs';
import { buildRepairUserPrompt, EDITORIAL_REPAIR_CALLS_PER_RUN } from '../../scripts/lib/editorial-repair.mjs';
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
  assert.ok(prompt.includes('标题的每个分句都按 OFR 压力处理'));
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
