import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// The checks that still read the history record all belong to the route-level freight group and
// share this shape.
const cases = [
  ['route-level-tanker-freight-source-rights-approval-gate', 'Route-level tanker freight source-rights approval gate']
];
for (const [name, marker] of cases) {
  for (const mode of ['concise', 'marker', 'missing']) {
    test(`${name}: ${mode} backlog/history isolation`, () => {
      const result = spawnSync(process.execPath, ['--import', './tests/fixtures/energy-record-read-override.mjs', `scripts/check-${name}.mjs`], {
        encoding: 'utf8', timeout: 30000,
        env: { ...process.env, ENERGY_RECORD_TEST_MODE: mode, ENERGY_RECORD_TEST_MARKER: marker }
      });
      assert.ifError(result.error);
      const output = result.stdout + result.stderr;
      assert.equal(result.status, mode === 'concise' ? 0 : 1, output);
      if (mode !== 'concise') assert.match(output, /ENERGY_TRANSPORT_IMPLEMENTATION_HISTORY|energyHistory missing marker/);
    });
  }
}
