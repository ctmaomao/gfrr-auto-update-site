#!/usr/bin/env node
// Starts a free refresh again when its last run failed or GitHub skipped its schedule, and asks for a
// person only after two automatic attempts did not help. Restarts spend nothing: a restarted Daily
// leaves the paid Wind fallback off (see its workflow). Paid commentary, ACLED downloads (one permanent
// claim per slot) and realtime prices (recovered by their own workflow) are deliberately not listed.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HOUR = 3_600_000;
export const MAX_ATTEMPTS = 2;
const ALARM_EVERY_HOURS = 22;
const SELF = 'self-heal.yml';
// maxAgeHours leaves room for schedules that GitHub starts up to half a day late.
export const REFRESHES = Object.freeze([
  { label: '每日简报', workflow: 'build-daily-radar-data.yml', maxAgeHours: 36 },
  { label: '世界秩序', workflow: 'refresh-world-order-stress.yml', maxAgeHours: 36 },
  { label: '石油新闻', workflow: 'refresh-oil-news-event-watch.yml', maxAgeHours: 36 },
  { label: '油价方向压力', workflow: 'refresh-oil-directional-pressure.yml', maxAgeHours: 36 },
  // Before about 08:00 UTC the source's new day is still empty and would replace the last good snapshot.
  { label: '油田热点', workflow: 'refresh-oil-thermal-watch.yml', maxAgeHours: 36, fromUtcHour: 8, toUtcHour: 22 },
  { label: '泡沫页信用利差', workflow: 'refresh-bubble-credit-spreads.yml', maxAgeHours: 108 },
  // The weekly run may use paid data and starts only on schedule; its free twin exists for reruns.
  { label: '泡沫页周更', workflow: 'refresh-bubble-watch.yml', restart: 'refresh-bubble-watch-free.yml', maxAgeHours: 192 },
  { label: '纳指估值', workflow: 'refresh-qqq-market-pricing.yml', maxAgeHours: 192 },
  { label: '四周期候选', workflow: 'refresh-four-cycles.yml', maxAgeHours: 192 },
  // Commits pushed by the workflow token start no deployment, so a restarted refresh needs this too.
  { label: '网站发布', workflow: 'deploy-static-site-to-pages.yml', inputs: { force_deploy: 'false' }, followsMain: true }
]);

const newestFirst = runs => [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
const byBot = run => run.event === 'workflow_dispatch' && run.actor?.login === 'github-actions[bot]';

/**
 * What to do about one workflow, given its recent runs on main (the free twin's runs included).
 * It is overdue when its last success is older than maxAgeHours or than mustFollow, a time in ms.
 */
export function judgeRefresh(runs, { maxAgeHours = Infinity, mustFollow = -Infinity }, now) {
  const rows = newestFirst(runs);
  if (rows.some(run => run.status !== 'completed')) return { action: 'wait' };
  const finished = rows.filter(run => !['skipped', 'cancelled', 'neutral'].includes(run.conclusion));
  // No history at all means the question cannot be answered, not that everything is broken.
  if (!finished.length) return { action: 'none' };
  // Give a source that has just failed some time before trying again.
  if (now - Date.parse(finished[0].created_at) < HOUR) return { action: 'wait' };
  const success = finished.find(run => run.conclusion === 'success');
  const ageHours = success ? (now - Date.parse(success.created_at)) / HOUR : Infinity;
  const failed = finished[0].conclusion !== 'success';
  if (!failed && ageHours <= maxAgeHours && Date.parse(success.created_at) >= mustFollow) return { action: 'none' };
  const attempts = rows.filter(run => byBot(run) && (!success || Date.parse(run.created_at) > Date.parse(success.created_at))).length;
  return { action: attempts < MAX_ATTEMPTS ? 'restart' : 'alarm', failed, attempts,
    ageHours: Number.isFinite(ageHours) ? Math.round(ageHours) : null, url: failed ? finished[0].html_url : null };
}

export async function selfHeal({ api, now = Date.now(), log = console.log }) {
  const runsOf = async file => (await api('GET', `actions/workflows/${file}/runs?branch=main&per_page=50`)).workflow_runs;
  const alarms = [], unread = [], restarted = [];
  const utcHour = new Date(now).getUTCHours();
  for (const { label, workflow, restart = workflow, inputs, maxAgeHours, followsMain, fromUtcHour = 0, toUtcHour = 24 } of REFRESHES) {
    if (utcHour < fromUtcHour || utcHour >= toUtcHour) continue;
    try {
      const runs = await runsOf(workflow);
      if (restart !== workflow) runs.push(...await runsOf(restart));
      const committed = followsMain ? Date.parse((await api('GET', 'commits/main')).commit.committer.date) : NaN;
      // A commit from the last hour may still be on its way through its own deployment.
      const verdict = judgeRefresh(runs, { maxAgeHours, mustFollow: now - committed >= HOUR ? committed : undefined }, now);
      if (verdict.action === 'restart') {
        await api('POST', `actions/workflows/${restart}/dispatches`, { ref: 'main', ...(inputs && { inputs }) });
        restarted.push(label);
        log(`::notice title=已自动重跑：${label}::${verdict.failed ? '上一次运行失败' : followsMain ? '有新内容还没有发布' : `已有 ${verdict.ageHours} 小时没有成功更新`}，这是第 ${verdict.attempts + 1} 次自动重跑。`);
      } else if (verdict.action === 'alarm') {
        alarms.push(`${label}：自动重跑 ${verdict.attempts} 次仍未成功${verdict.ageHours === null ? '' : `，已 ${verdict.ageHours} 小时没有更新`}${verdict.url ? `。失败记录 ${verdict.url}` : ''}`);
      }
    } catch (error) {
      // A refused request (workflow disabled, file invalid, rights missing) does not pass by itself.
      if (/^HTTP 4(?!29)/u.test(error.message)) alarms.push(`${label}：GitHub 拒绝了查询或重跑（${error.message}），流程可能已停用或文件有误`);
      else unread.push(`${label}（${error.message}）`);
    }
  }

  if (unread.length) log(`::warning title=有几项这次没查成::${unread.join('、')}。下次再查。`);
  if (!restarted.length && !alarms.length) log('没有需要重跑的更新。');
  if (!alarms.length) return 0;
  // One failed run a day is enough to call for a person.
  let calledRecently = false;
  try {
    calledRecently = (await runsOf(SELF)).some(run => run.conclusion === 'failure' && now - Date.parse(run.created_at) < ALARM_EVERY_HOURS * HOUR);
  } catch { /* When unsure, call. */ }
  for (const line of alarms) log(`::${calledRecently ? 'warning' : 'error'} title=需要处理::${line}`);
  return calledRecently ? 0 : 1;
}

export function githubApi({ repository, token, fetchImpl = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  return async (method, route, body) => {
    // Only reads are repeated: a dispatch whose answer was lost may already have started a run.
    for (let attempt = 1; ; attempt += 1) {
      let failure;
      try {
        const response = await fetchImpl(`https://api.github.com/repos/${repository}/${route}`, { method, redirect: 'error',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
          body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
        if (response.ok) return response.status === 204 ? null : await response.json();
        failure = `HTTP ${response.status}`;
      } catch (error) { failure = error.name === 'TimeoutError' ? 'timeout' : 'network'; }
      if (method !== 'GET' || attempt === 3) throw new Error(failure);
      await wait(attempt * 10_000);
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { GITHUB_REPOSITORY: repository, GH_TOKEN: token, GITHUB_REF, GITHUB_STEP_SUMMARY } = process.env;
  if (!repository || !token || GITHUB_REF !== 'refs/heads/main') throw new Error('Runs only in the main-branch workflow');
  const lines = [];
  process.exitCode = await selfHeal({ api: githubApi({ repository, token }), log: line => { lines.push(line); console.log(line); } });
  if (GITHUB_STEP_SUMMARY) fs.appendFileSync(GITHUB_STEP_SUMMARY, `## 自动恢复\n\n${lines.map(line => `- ${line.replace(/^::\w+ title=([^:]*)::/u, '**$1** ')}`).join('\n')}\n`);
}
