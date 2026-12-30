import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { recordDraftOutcome } from '../../scripts/lib/editorial-draft-outcome.mjs';

test('only an accepted draft lets later steps run, and only harmless outcomes keep the run green', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-draft-outcome-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const play = category => {
    const outputFile = path.join(directory, String(category)), logs = [];
    const green = recordDraftOutcome(category, { outputFile, log: line => logs.push(line) });
    return [green, fs.readFileSync(outputFile, 'utf8'), logs.length];
  };
  assert.deepEqual(play(null), [true, 'draft_accepted=true\n', 0]);
  for (const category of ['provider_output_contract_invalid', 'invalid_provider_json', 'provider_output_truncated',
    'provider_completion_invalid', 'provider_timeout', 'provider_unavailable', 'provider_transport_error']) {
    assert.deepEqual(play(category), [true, 'draft_accepted=false\n', 1], category);
  }
  const lines = [];
  recordDraftOutcome('provider_timeout', { reason: 'provider_timeout; model=m', outputFile: '', log: line => lines.push(line) });
  assert.match(lines[0], /（provider_timeout; model=m）/u);
  // Key, balance, budget and unknown problems do not fix themselves.
  for (const category of ['provider_response_envelope_invalid', 'provider_unknown_error', 'deepseek_count_store_unverified',
    'deepseek_budget_uninitialized', 'toString']) {
    assert.deepEqual(play(category), [false, 'draft_accepted=false\n', 0], category);
  }
});
