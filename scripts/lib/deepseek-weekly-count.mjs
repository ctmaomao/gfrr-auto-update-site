import { BUDGET_REPOSITORY, POLICY, prepareRequest } from './deepseek-budget.mjs';

export const WEEKLY_SELECTION = 'weekly-count-v1';
export const WEEKLY_LIMIT = 5;
const WORKFLOWS = new Map([
  ['macro-editorial', 'macro-risk-editorial-refresh'],
  ['bubble-editorial', 'bubble-watch-weekly-editorial-refresh']
]);
const SHA = /^[a-f0-9]{40}$/u;
const DEMARCATION_MS = 60_000;
const API = `https://api.github.com/repos/${BUDGET_REPOSITORY}/git`;
const fail = code => { throw Object.assign(new Error(code), { budgetCode: code }); };

export function utcWeek(time) {
  const date = new Date(time);
  if (!Number.isFinite(time) || !Number.isFinite(date.getTime())) fail('deepseek_count_clock_unknown');
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

export function weeklyContext(env, consumer = env.DEEPSEEK_BUDGET_CONSUMER) {
  const workflow = WORKFLOWS.get(consumer);
  if (!workflow || consumer !== env.DEEPSEEK_BUDGET_CONSUMER || env.DEEPSEEK_BUDGET_SELECTION !== WEEKLY_SELECTION
    || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== BUDGET_REPOSITORY || env.GITHUB_REF !== 'refs/heads/main'
    || env.GITHUB_WORKFLOW_REF !== `${BUDGET_REPOSITORY}/.github/workflows/${workflow}.yml@refs/heads/main`
    || !['workflow_run', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) || env.GITHUB_RUN_ATTEMPT !== '1'
    || !/^[1-9]\d*$/u.test(env.GITHUB_RUN_ID || '') || !SHA.test(env.GITHUB_SHA || '')
    || !env.DEEPSEEK_BUDGET_GITHUB_TOKEN) fail('deepseek_count_context_unverified');
  return { consumer, token: env.DEEPSEEK_BUDGET_GITHUB_TOKEN, sha: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID, mode: env.GITHUB_EVENT_NAME === 'workflow_run' || env.DEEPSEEK_WEEKLY_RECHECK === 'true' ? 'automated' : 'manual' };
}

export function createWeeklyCountGate({ env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  const prefix = (consumer, week) => `refs/tags/gfrr-deepseek-count-v1/${consumer}/${week}/`;
  const stableWeek = (at = now()) => {
    const week = utcWeek(at);
    if (utcWeek(at - DEMARCATION_MS) !== week || utcWeek(at + DEMARCATION_MS) !== week) fail('deepseek_count_clock_unknown');
    return week;
  };
  const enabled = context => context.mode === 'manual' || env.DEEPSEEK_WEEKLY_AUTOMATIC === 'true';
  async function api(context, route, body) {
    try {
      const response = await fetchImpl(API + route, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${context.token}`, Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      const serverAt = Date.parse(response.headers.get('date') || '');
      const verifyClock = () => {
        const at = now();
        if (!Number.isFinite(serverAt) || Math.abs(at - serverAt) > DEMARCATION_MS
          || stableWeek(at) !== stableWeek(serverAt)) fail('deepseek_count_clock_unknown');
      };
      verifyClock();
      if (response.status !== (body ? 201 : 200) || !response.body) {
        await response.body?.cancel();
        fail('deepseek_count_store_unverified');
      }
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 16_384) { await reader.cancel(); fail('deepseek_count_store_unverified'); }
        chunks.push(value);
      }
      verifyClock();
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (error.budgetCode) throw error;
      fail('deepseek_count_store_unverified');
    }
  }
  async function firstOpen(context, week) {
    const base = prefix(context.consumer, week);
    const data = await api(context, `/matching-refs/${base.slice(5)}`);
    if (!Array.isArray(data) || data.length > WEEKLY_LIMIT) fail('deepseek_count_store_unverified');
    const occupied = new Set();
    for (const row of data) {
      const slot = typeof row?.ref === 'string' && row.ref.startsWith(base) && row.ref.slice(base.length);
      if (!/^[1-5]$/u.test(slot || '') || occupied.has(slot) || row.object?.type !== 'commit'
        || !SHA.test(row.object?.sha || '')) fail('deepseek_count_store_unverified');
      occupied.add(slot);
    }
    if (stableWeek() !== week) fail('deepseek_count_clock_unknown');
    for (let n = 1; n <= WEEKLY_LIMIT; n++) if (!occupied.has(String(n))) return base + n;
    return null;
  }
  async function status() {
    const context = weeklyContext(env);
    if (!enabled(context)) return 'deepseek_count_automatic_disabled';
    return await firstOpen(context, stableWeek()) ? 'eligible_snapshot_only' : 'deepseek_count_weekly_limit';
  }
  return {
    status,
    async send({ key, payload, consumer }, request) {
      const context = weeklyContext(env, consumer);
      if (!enabled(context)) fail('deepseek_count_automatic_disabled');
      // Ask for the model by the same name the response must carry.
      const prepared = prepareRequest({ key, payload, ...context }, POLICY.responseModel);
      const week = stableWeek();
      const ref = await firstOpen(context, week);
      if (!ref) fail('deepseek_count_weekly_limit');
      // Create-only: the unique slot is consumed before the provider sees a
      // request. A lost response, collision or later failure never refunds it.
      const claim = await api(context, '/refs', { ref, sha: context.sha });
      if (claim?.ref !== ref || claim.object?.type !== 'commit' || claim.object?.sha !== context.sha)
        fail('deepseek_count_store_unverified');
      if (stableWeek() !== week) fail('deepseek_count_clock_unknown');
      return request(prepared);
    }
  };
}
