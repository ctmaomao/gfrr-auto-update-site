import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceAuditAlarm } from '../../scripts/bubble-watch/source-audit-alarm.mjs';

const report = patch => ({ status: 'fail', buildExitCode: 0, checkExitCode: 0, unexpectedFallbackRows: [],
  unexpectedFetchFailures: [{ id: 'cape' }], unexpectedDegradedLiveRows: [], ...patch });
const rows = stale => [{ id: 'cape', stale }, { id: 'hy_oas', stale: false }];

test('a source outage is an alarm only when the published value is out of date or missing', () => {
  assert.deepEqual(sourceAuditAlarm(report(), rows(false)), { alarm: false, failing: ['cape'], outdated: [] });
  assert.deepEqual(sourceAuditAlarm(report(), rows(true)), { alarm: true, failing: ['cape'], outdated: ['cape'] });
  // An unknown card carries no value although it is not marked stale.
  assert.equal(sourceAuditAlarm(report(), [{ id: 'cape', status: 'unknown', stale: false }]).alarm, true);
  assert.equal(sourceAuditAlarm(report({ unexpectedFallbackRows: [{ id: 'new_row' }] }), rows(false)).alarm, true);
  assert.equal(sourceAuditAlarm(report({ unexpectedFetchFailures: [], unexpectedDegradedLiveRows: [{ id: 'cape' }] }), rows(true)).alarm, true);
});

test('a broken build, a broken check or an unexplained failure always alarms', () => {
  assert.equal(sourceAuditAlarm(null, rows(false)).alarm, true);
  assert.equal(sourceAuditAlarm(report({ buildExitCode: 1, checkExitCode: null }), rows(false)).alarm, true);
  assert.equal(sourceAuditAlarm(report({ checkExitCode: 1 }), rows(false)).alarm, true);
  assert.equal(sourceAuditAlarm(report({ unexpectedFetchFailures: [] }), rows(false)).alarm, true);
});
