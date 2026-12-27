import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUTO_WORKFLOW_PATH, isReviewedAcledAuthWorkflow } from '../../scripts/acled-auth-workflow-policy.mjs';

// Paths of the removed one-use diagnostics and reminders: none may regain the exception.
const OTHER_PATHS = ['acled-authenticated-file-probe', 'acled-authenticated-detail-discovery', 'acled-private-batch-acceptance',
  'acled-weekly-refresh-reminder', 'acled-copy', 'refresh-world-order-stress'].map(name => `.github/workflows/${name}.yml`);

test('split cadence admits only its exact reviewed workflow at the original path', () => {
  const split = readFileSync('tests/fixtures/acled-split-auto-workflow-approved.txt', 'utf8');
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, split), true);
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, split.replace(/\r?\n/gu, '\r\n')), true);
  for (const path of OTHER_PATHS) {
    assert.equal(isReviewedAcledAuthWorkflow(path, split), false);
  }
  for (const [a, b] of [['30 0 * * 3', '30 0 * * *'], ['30 0 * * 5', '30 0 * * 6'],
    ['default: false', 'default: true'], ['github.run_attempt == 1', 'true'],
    ['github.event.schedule', 'inputs.schedule'], ['--live', '--live --weekly'],
    ['persist-credentials: false', 'persist-credentials: true'], ['--ignore-scripts', ''],
    ['timeout-minutes: 20', 'timeout-minutes: 200'], ['ACLED_DOWNLOAD_PASSWORD', 'ACLED_API_KEY']]) {
    assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, split.replace(a, b)), false);
  }
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, split + '\n# altered'), false);
});

test('weekly automation policy is exact and never extends to another path', () => {
  const automatic = readFileSync('tests/fixtures/acled-auto-workflow-approved.txt', 'utf8');
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, automatic), true);
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, automatic.replace(/\r?\n/gu, '\r\n')), true);
  for (const file of OTHER_PATHS) assert.equal(isReviewedAcledAuthWorkflow(file, automatic), false);
  for (const [a,b] of [['default: false','default: true'], ['30 0 * * 1','30 0 * * *'], ['github.run_attempt == 1','true'], ['cancel-in-progress: false','cancel-in-progress: true'], ['persist-credentials: false','persist-credentials: true'], ['--ignore-scripts',''], ['--live','--live --retry'], ['timeout-minutes: 20','timeout-minutes: 200'], ['ACLED_DOWNLOAD_PASSWORD','ACLED_API_KEY']]) assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, automatic.replace(a,b)), false);
  assert.equal(isReviewedAcledAuthWorkflow(AUTO_WORKFLOW_PATH, automatic + '\n# changed'), false);
});
