import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createWeeklyCountGate, WEEKLY_LIMIT, utcWeek } from '../../scripts/lib/deepseek-weekly-count.mjs';
import { buildEditorialDiagnosticReceipt } from '../../scripts/write-editorial-diagnostic-receipt.mjs';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';

const repository = 'ctmaomao/gfrr-auto-update-site';
const sha = 'a'.repeat(40), token = 'SYNTHETIC_GITHUB_TOKEN', key = 'SYNTHETIC_PROVIDER_KEY';
const monday = Date.parse('2026-11-30T00:00:00Z');
const payload = {
  model: 'deepseek-v4-flash', temperature: 0.2, max_tokens: 8000, stream: false,
  thinking: { type: 'disabled' }, response_format: { type: 'json_object' },
  messages: [{ role: 'system', content: 'example' }, { role: 'user', content: 'example' }]
};
function env(kind = 'bubble', event = 'workflow_run') {
  const workflow = kind === 'bubble' ? 'bubble-watch-weekly-editorial-refresh' : 'macro-risk-editorial-refresh';
  return { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/${workflow}.yml@refs/heads/main`,
    GITHUB_EVENT_NAME: event, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '123', GITHUB_SHA: sha,
    DEEPSEEK_BUDGET_CONSUMER: `${kind}-editorial`, DEEPSEEK_BUDGET_SELECTION: 'weekly-count-v1',
    DEEPSEEK_BUDGET_GITHUB_TOKEN: token, DEEPSEEK_WEEKLY_AUTOMATIC: 'true' };
}
function fixture() {
  const refs = new Map(), calls = [];
  let at = monday + 3_600_000, mutate;
  const now = () => at;
  const fetchImpl = async (url, request) => {
    assert.ok(url.startsWith(`https://api.github.com/repos/${repository}/git/`));
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, `Bearer ${token}`);
    assert.doesNotMatch(request.body || '', /SYNTHETIC_PROVIDER_KEY|price|balance/u);
    calls.push(request.method);
    const date = new Date(at).toUTCString();
    const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { date } });
    if (request.method === 'GET') {
      const prefix = 'refs/' + url.split('/matching-refs/')[1];
      return response([...refs.values()].filter(row => row.ref.startsWith(prefix)));
    }
    const { ref, sha: head } = JSON.parse(request.body);
    if (refs.has(ref)) return response({}, 422);
    const row = { ref, object: { sha: head, type: 'commit' } };
    refs.set(ref, row);
    return mutate ? mutate(row, response) : response(row, 201);
  };
  const gate = (e = env()) => createWeeklyCountGate({ env: e, fetchImpl, now });
  return { refs, calls, gate, setTime: value => { at = value; }, setMutation: value => { mutate = value; } };
}
const requestFor = (kind = 'bubble') => ({ key, payload, consumer: `${kind}-editorial` });

test('each workflow shares five sends between manual and automatic; preflight writes nothing, next week starts clean', async () => {
  const { refs, calls, gate, setTime } = fixture();
  const a = gate(), m = gate(env('bubble', 'workflow_dispatch')), other = gate(env('macro'));
  assert.equal(await a.status(), 'eligible_snapshot_only');
  assert.deepEqual(calls, ['GET']);
  for (let i = 0; i < WEEKLY_LIMIT; i++) await (i % 2 ? a : m).send(requestFor(), ({ url, method }) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions'); assert.equal(method, 'POST');
  });
  assert.equal(await m.status(), 'deepseek_count_weekly_limit');
  await assert.rejects(a.send(requestFor(), assert.fail), /deepseek_count_weekly_limit/u);
  assert.equal(refs.size, 5);
  for (let i = 0; i < WEEKLY_LIMIT; i++) await other.send(requestFor('macro'), () => true);
  assert.equal(await other.status(), 'deepseek_count_weekly_limit');
  assert.equal(refs.size, 10);
  setTime(monday + 7 * 86_400_000 + 60_001);
  await a.send(requestFor(), () => true);
  assert.equal(refs.size, 11);
  assert.equal(utcWeek(monday - 1), '2026-11-23');
});

test('one create-only winner for simultaneous runs; lost claim response or failed provider still consumes a slot', async () => {
  const { refs, gate, setMutation } = fixture();
  let sent = 0;
  const callback = () => { sent++; };
  const race = await Promise.allSettled([gate().send(requestFor(), callback),
    gate(env('bubble', 'workflow_dispatch')).send(requestFor(), callback)]);
  assert.deepEqual(race.map(row => row.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(sent, 1);
  setMutation(() => { throw new Error('lost after commit'); });
  await assert.rejects(gate().send(requestFor(), assert.fail), /deepseek_count_store_unverified/u);
  setMutation(null);
  await assert.rejects(gate().send(requestFor(), () => { throw new Error('provider timed out'); }), /timed out/u);
  assert.equal(refs.size, 3);
});

test('wrong workflow, reruns, bad request, near-week clock and malformed acknowledgement cannot send', async () => {
  const { refs, calls, gate, setMutation, setTime } = fixture();
  for (const extra of [{ GITHUB_REF: 'refs/heads/other' }, { GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_WORKFLOW_REF: env('macro').GITHUB_WORKFLOW_REF }, { DEEPSEEK_BUDGET_GITHUB_TOKEN: '' }]) {
    await assert.rejects(gate({ ...env(), ...extra }).send(requestFor(), assert.fail), /deepseek_count_context_unverified/u);
  }
  await assert.rejects(gate().send({ ...requestFor(), payload: { ...payload, max_tokens: 99999 } }, assert.fail), /invalid_request/u);
  setTime(monday + 10_000);
  await assert.rejects(gate().send(requestFor(), assert.fail), /deepseek_count_clock_unknown/u);
  assert.deepEqual(calls, []);
  setTime(monday + 3600000);
  setMutation((row, response) => response({ ...row, ref: 'wrong' }, 201));
  await assert.rejects(gate().send(requestFor(), assert.fail), /deepseek_count_store_unverified/u);
  assert.equal(refs.size, 1);
});

test('automatic upstream and reserved recheck default off before any lookup; an explicit manual remains eligible', async () => {
  const { refs, calls, gate } = fixture();
  for (const e of [env('macro'), env(), { ...env('bubble', 'workflow_dispatch'), DEEPSEEK_WEEKLY_RECHECK: 'true' }]) {
    const runtime = gate({ ...e, DEEPSEEK_WEEKLY_AUTOMATIC: '' });
    assert.equal(await runtime.status(), 'deepseek_count_automatic_disabled');
    await assert.rejects(runtime.send(requestFor(e.DEEPSEEK_BUDGET_CONSUMER.split('-')[0]), assert.fail), /automatic_disabled/u);
  }
  assert.deepEqual(calls, []);
  assert.equal(refs.size, 0);
  assert.equal(await gate({ ...env('bubble', 'workflow_dispatch'), DEEPSEEK_WEEKLY_AUTOMATIC: '' }).status(), 'eligible_snapshot_only');
});

test('untrusted GitHub time or a rollover after claim burns the slot without a provider send', async () => {
  const { refs, gate, setTime, setMutation } = fixture();
  setTime(monday + 7 * 86_400_000 - 65_000);
  setMutation((row, response) => {
    setTime(monday + 7 * 86_400_000 + 65_000);
    return response(row, 201);
  });
  await assert.rejects(gate().send(requestFor(), assert.fail), /deepseek_count_clock_unknown/u);
  assert.equal(refs.size, 1);
});

test('the real preflight CLI emits bounded results and never reserves or contacts DeepSeek', () => {
  const root = mkdtempSync(join(tmpdir(), 'deepseek-weekly-preflight-'));
  const cli = new URL('../../scripts/review-deepseek-budget.mjs', import.meta.url).href;
  try {
    for (const [kind, mode, reason, count] of [
      ['macro', 'disabled', 'deepseek_count_automatic_disabled', 0],
      ['bubble', 'exhausted', 'deepseek_count_weekly_limit', 1],
      ['bubble', 'open', 'eligible_snapshot_only', 1]
    ]) {
      const output = join(root, mode);
      const options = { ...process.env, ...env(kind), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '',
        DEEPSEEK_WEEKLY_AUTOMATIC: mode === 'disabled' ? '' : 'true' };
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        Date.now = () => ${monday + 3600000};
        let gets = 0;
        globalThis.fetch = async (url, params) => {
          if (params.method !== 'GET' || url !== '${'https://api.github.com/repos/' + repository}/git/matching-refs/tags/gfrr-deepseek-count-v1/${kind}-editorial/2026-11-30/')
            throw new Error('NETWORK_FORBIDDEN');
          gets++;
          const prefix = 'refs/tags/gfrr-deepseek-count-v1/${kind}-editorial/2026-11-30/';
          const rows = Array.from({length: ${mode === 'exhausted' ? WEEKLY_LIMIT : 0}}, (_, i) =>
            ({ref: prefix + (i+1), object: {sha: '${sha}',type:'commit'}}));
          return new Response(JSON.stringify(rows), {headers:{date: new Date(Date.now()).toUTCString()}});
        };
        process.on('exit', () => console.log('gets=' + gets));
        process.argv = [process.execPath, ${JSON.stringify(cli)}, '--require-eligible'];
        await import(${JSON.stringify(cli)});
      `], { env: options, encoding: 'utf8', timeout: 15000 });
      assert.equal(child.status, 0, child.stdout + child.stderr);
      assert.match(child.stdout, new RegExp(`gets=${count}\\n$`));
      assert.match(readFileSync(output, 'utf8'), new RegExp(`budget_reason=${reason}`));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('both real provider entry points use the same count-only runtime, not a monetary or third route', () => {
  const macro = ofrEditorialFixture();
  const bubble = name => JSON.parse(readFileSync(new URL(`../../docs/fixtures/bubble-watch-weekly-editorial/sample-${name}-v1.json`, import.meta.url), 'utf8'));
  for (const [kind, module, fn, input, output] of [
    ['macro', 'macro-risk/editorial-provider.mjs', 'requestEditorial', macro.input, macro.output],
    ['bubble', 'bubble-watch/weekly-editorial-provider.mjs', 'requestWeeklyEditorial', bubble('input'), bubble('output')]
  ]) {
    const entry = new URL(`../../scripts/${module}`, import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const assert = (await import('node:assert/strict')).default;
      Date.now = () => ${monday + 3600000};
      let mode = 'transport';
      const methods = [];
      const base = 'https://api.github.com/repos/${repository}/git';
      const ref = 'refs/tags/gfrr-deepseek-count-v1/${kind}-editorial/2026-11-30/1';
      globalThis.fetch = async (url, opts) => {
        if (url === base + '/matching-refs/' + ref.slice(5,-1) && opts.method === 'GET') {
          methods.push('lookup'); return new Response('[]',{headers:{date:new Date(Date.now()).toUTCString()}});
        }
        if (url === base + '/refs' && opts.method === 'POST') {
          methods.push('claim'); assert.deepEqual(JSON.parse(opts.body),{ref,sha:'${sha}'});
          return new Response(JSON.stringify({ref,object:{sha:'${sha}',type:'commit'}}),{status:201,headers:{date:new Date(Date.now()).toUTCString()}});
        }
        if (url === 'https://api.deepseek.com/chat/completions' && opts.method === 'POST') {
          methods.push('provider');
          if (mode === 'transport') throw Error('synthetic provider transport failure');
          return new Response(JSON.stringify({id:'synthetic-completion',object:'chat.completion',
            created:Math.floor(Date.now()/1000),model:mode==='good'?'deepseek-flash':'other-model',
            choices:[{finish_reason:'stop',message:{role:'assistant',content:${JSON.stringify(JSON.stringify(output))}}}]}));
        }
        assert.fail('unexpected request');
      };
      const { ${fn}, classifyProviderFailure } = await import(${JSON.stringify(entry)});
      assert.equal(classifyProviderFailure({budgetCode:'deepseek_count_weekly_limit',category:'provider_transport_error'}).category,'deepseek_count_weekly_limit');
      // Stubs are separate synthetic claims; nothing can reach a remote service.
      const args = {input:${JSON.stringify(input)},apiKey:'${key}',now:()=>new Date(${JSON.stringify(output.generatedAt)})};
      await assert.rejects(${fn}(args));
      mode = 'good';
      assert.ok((await ${fn}(args)).output);
      mode = 'wrong-model';
      await assert.rejects(${fn}(args), /model_changed/);
      assert.deepEqual(methods,Array.from({length:3},()=>['lookup','claim','provider']).flat());
    `], { env: { ...process.env, ...env(kind, 'workflow_dispatch') }, encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 0, kind + ': ' + child.stdout + child.stderr);
  }
});

test('safe receipt recognizes exhausted weekly allowance, but never a provider attempt', () => {
  const budget = { outcome: 'success', disposition: 'expected_skip', reason: 'deepseek_count_weekly_limit', skipVerification: 'success' };
  const outcomes = { provider: 'skipped', review: 'skipped', writer: 'skipped', save: 'skipped' };
  const input = { consumer: 'bubble', root: 'missing-test-root', budgetSelection: 'weekly-count-v1', budget, outcomes };
  assert.equal(buildEditorialDiagnosticReceipt(input).budgetPreflight.expectedSkip, true);
  assert.equal(buildEditorialDiagnosticReceipt({ ...input, budget: { ...budget, reason: 'deepseek_count_automatic_disabled' } }).budgetPreflight.expectedSkip, true);
  assert.equal(buildEditorialDiagnosticReceipt({ ...input, outcomes: { ...outcomes, provider: 'failure' } }).budgetPreflight.expectedSkip, false);
});
