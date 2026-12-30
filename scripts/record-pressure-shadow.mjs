#!/usr/bin/env node
// Runs the frozen pressure study and decides whether a day without a record needs a person.
// The study's own files are part of its cohort hash, so retrying and alarm policy live here.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = 'manual-artifacts/main-score-audit/pressure-model';
const REPORT = `${ROOT}/report.json`, PREVIOUS = `${ROOT}/previous/shadow-ledger.json`;
const RETRY_WAIT_MS = [2 * 60_000, 5 * 60_000];
// The study needs its own history, not every single day; a longer gap means something is broken.
export const MAX_GAP_DAYS = 10;
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** 'recorded' | 'retry' | 'skipped' | 'failed', with the inputs that were missing. */
export function judgeAttempt({ code, report, previous, startedAt, attemptsLeft, now = Date.now() }) {
  if (code === 0) return { outcome: 'recorded', missing: [], gapDays: 0 };
  const missing = report?.current?.missing;
  // Only a report written by this attempt, which itself says "no record today", may be tolerated.
  if (!(Date.parse(report?.generatedAt) >= startedAt) || report.current.features !== null
    || !Array.isArray(missing) || missing.length === 0) return { outcome: 'failed', missing: [], gapDays: null };
  const unavailable = Object.values(report.sourceStatus || {}).some(row => row?.status === 'unavailable');
  if (unavailable && attemptsLeft > 0) return { outcome: 'retry', missing, gapDays: null };
  const last = Date.parse(`${previous?.records?.at(-1)?.date}T00:00:00Z`);
  const gapDays = Number.isFinite(last) ? Math.floor((now - last) / 86_400_000) : null;
  return { outcome: gapDays !== null && gapDays >= 0 && gapDays <= MAX_GAP_DAYS ? 'skipped' : 'failed', missing, gapDays };
}

export async function recordPressureShadow({ run, readReport, readPrevious, output, log = console.log,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), clock = Date.now }) {
  for (let attempt = 0; ; attempt += 1) {
    const startedAt = clock();
    const code = run();
    const verdict = judgeAttempt({ code, report: readReport(), previous: readPrevious(), startedAt,
      attemptsLeft: RETRY_WAIT_MS.length - attempt, now: clock() });
    if (verdict.outcome === 'retry') {
      log(`Input temporarily unavailable; trying again in ${RETRY_WAIT_MS[attempt] / 60_000} minutes.`);
      await wait(RETRY_WAIT_MS[attempt]);
      continue;
    }
    output(`recorded=${verdict.outcome === 'recorded'}`);
    const inputs = verdict.missing.join(', ');
    if (verdict.outcome === 'skipped') log(`::warning title=压力模型今天没有新记录::输入数据缺失或过旧（${inputs}）。只影响研究留档，距上次记录 ${verdict.gapDays} 天，不用处理。`);
    if (verdict.outcome === 'failed') log(`::error title=压力模型记录需要处理::${inputs ? `输入数据缺失或过旧（${inputs}），距上次记录已 ${verdict.gapDays ?? '不明'} 天。` : '运行出错，原因见上方日志。'}`);
    return verdict.outcome === 'failed' ? 1 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 2) throw new Error('No arguments are supported');
  process.exitCode = await recordPressureShadow({
    run: () => spawnSync(process.execPath, ['scripts/research-pressure-model.mjs', '--allow-network', '--record-shadow',
      '--previous-ledger', PREVIOUS], { stdio: 'inherit' }).status,
    readReport: () => readJson(REPORT), readPrevious: () => readJson(PREVIOUS),
    output: line => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`); }
  });
}
