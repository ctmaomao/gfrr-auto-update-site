import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { implementationHash } from '../../scripts/research-pressure-model.mjs';
import { MAX_GAP_DAYS, judgeAttempt, recordPressureShadow } from '../../scripts/record-pressure-shadow.mjs';

const NOW = Date.parse('2026-12-30T08:00:00Z');
const day = days => new Date(NOW - days * 86_400_000).toISOString().slice(0, 10);
const noRecord = (sourceStatus = { brent: { status: 'available' } }) => ({ generatedAt: new Date(NOW).toISOString(),
  sourceStatus, current: { features: null, missing: ['brent'] } });
const ledger = days => ({ records: [{ date: day(days + 1) }, { date: day(days) }] });
const judge = patch => judgeAttempt({ code: 1, report: noRecord(), previous: ledger(1), startedAt: NOW, attemptsLeft: 2, now: NOW, ...patch }).outcome;

test('a day with old inputs is a warning until the ledger gap is too long', () => {
  assert.equal(judge({}), 'skipped');
  assert.equal(judge({ previous: ledger(MAX_GAP_DAYS) }), 'skipped');
  assert.equal(judge({ previous: ledger(MAX_GAP_DAYS + 1) }), 'failed');
  assert.equal(judge({ previous: ledger(-1) }), 'failed');
  for (const previous of [null, {}, { records: [] }]) assert.equal(judge({ previous }), 'failed');
});

test('anything but an honest "no record today" report from this attempt fails', () => {
  assert.equal(judge({ code: 0, report: null }), 'recorded');
  assert.equal(judge({ report: null }), 'failed');
  assert.equal(judge({ startedAt: NOW + 1 }), 'failed');
  assert.equal(judge({ report: { ...noRecord(), current: { features: {}, missing: [] } } }), 'failed');
  assert.equal(judge({ report: { ...noRecord(), current: { features: null, missing: [] } } }), 'failed');
});

test('an unreachable input is tried three times in the same run, and only then judged', async () => {
  const down = noRecord({ brent: { status: 'unavailable' } });
  const play = async (codes, previous) => {
    const waits = [], outputs = [], logs = []; let runs = 0;
    const exit = await recordPressureShadow({ run: () => codes[runs++], readReport: () => down, readPrevious: () => previous,
      output: line => outputs.push(line), log: line => logs.push(line), wait: async ms => { waits.push(ms); }, clock: () => NOW });
    return { exit, runs, waits: waits.length, outputs, logs: logs.join('\n') };
  };
  const healed = await play([1, 0], ledger(1));
  assert.deepEqual([healed.exit, healed.runs, healed.waits, healed.outputs], [0, 2, 1, ['recorded=true']]);
  const skipped = await play([1, 1, 1], ledger(2));
  assert.deepEqual([skipped.exit, skipped.runs, skipped.waits, skipped.outputs], [0, 3, 2, ['recorded=false']]);
  assert.match(skipped.logs, /::warning title=.*brent.*2 天/u);
  const failed = await play([1, 1, 1], ledger(30));
  assert.deepEqual([failed.exit, failed.runs, failed.outputs], [1, 3, ['recorded=false']]);
  assert.match(failed.logs, /::error title=/u);
});

test('the wrapper stays outside the frozen cohort, and later steps need a new record', () => {
  const files = []; implementationHash(file => { files.push(file); return file; }, 'fixed-score');
  assert.ok(!files.some(file => file.includes('record-pressure-shadow')));
  const workflow = fs.readFileSync('.github/workflows/pressure-model-shadow.yml', 'utf8');
  assert.match(workflow, /id: shadow\s+run: node scripts\/record-pressure-shadow\.mjs/u);
  assert.equal(workflow.match(/steps\.shadow\.outputs\.recorded == 'true'/gu).length, 3);
});
