import test from 'node:test';
import assert from 'node:assert/strict';
import { isNonRuntimePath, routeChangedFiles, readPullRequestChangedFiles } from '../../scripts/pr-gate-route.mjs';

test('documentation, unit tests and check scripts do not need the browser job', () => {
  for (const file of [
    'AGENTS.md', 'CLAUDE.md', 'README.md', 'docs/OPERATIONS.md', 'docs/ADR/0122-ci-tiering-and-checker-retirement.md',
    'deliverables/engineering-assurance/maintenance-plan-2026-12-05.md', 'tests/unit/check-all-parallel.test.mjs',
    'scripts/check-workflows.mjs', 'scripts/check-suite.mjs', 'docs/review-evidence/pr-504/notes.md',
  ]) assert.equal(isNonRuntimePath(file), true, file);
  assert.deepEqual(routeChangedFiles(['docs/INDEX.md', 'tests/unit/a.test.mjs']).browser, false);
});

test('anything that ships, builds, publishes or tests the site needs the browser job', () => {
  for (const file of [
    'index.html', 'bubble-watch.html', 'four-cycles.html', 'assets/styles.css', 'scripts/app.js', 'scripts/modules/config.js',
    'data/radar-data.json', 'realtime/market.json', 'reports/2026-11-09.html', 'weekly-reports/index.html',
    'scripts/build-pages-artifact.mjs', 'scripts/pr-gate-route.mjs', 'scripts/lib/doc-change-policy.mjs',
    'scripts/oil-directional/check-something.mjs', 'tests/csp/edgeone-staging.test.mjs', 'tests/e2e/smoke.spec.mjs',
    'playwright.config.mjs', 'package.json', 'package-lock.json', '.github/workflows/check-all-pr.yml',
    'workers/gfrr-realtime-worker/src/index.js', 'config/bubble-watch-curated.json',
    // The browser tests read this fixture, and weekly-reports/ is a published folder.
    'docs/fixtures/bubble-watch/legacy-contract-bundle.json', 'docs/review-evidence/pr-504/shot.png',
    'weekly-reports/README.md', 'weekly-reports/EDITORIAL-SOURCES.md', 'workers/gfrr-realtime-worker/README.md',
    'tests/fixtures/notes.md', 'tests/helpers/site.mjs',
  ]) assert.equal(isNonRuntimePath(file), false, file);
});

test('one runtime file among documents still runs the browser job, and the reason names it', () => {
  const decision = routeChangedFiles(['docs/INDEX.md', 'scripts/app.js', 'README.md']);
  assert.equal(decision.browser, true);
  assert.match(decision.reason, /1 of 3 changed files .* scripts\/app\.js/u);
});

test('unknown, empty or malformed input always runs the browser job', () => {
  for (const input of [undefined, null, [], 'docs/a.md', {}]) assert.equal(routeChangedFiles(input).browser, true);
  for (const file of ['', null, 42, '/docs/a.md', '../docs/a.md', 'docs/../index.html', 'docs//a.md']) {
    assert.equal(isNonRuntimePath(file), false, String(file));
  }
  assert.equal(routeChangedFiles(['docs/a.md', '']).browser, true);
  // Git never reports a backslash separator, so a path with one always gets the full run.
  assert.equal(isNonRuntimePath('docs\\a.md'), false);
  assert.equal(isNonRuntimePath('tests\\unit\\x.js'), false);
  assert.equal(isNonRuntimePath('scripts\\modules\\config.js'), false);
});

test('changed files come from the merge commit only on a pull request; every other case is unknown', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'rev-list') return 'merge base head\n';
    return 'docs/a.md\0scripts/app.js\0';
  };
  assert.deepEqual(readPullRequestChangedFiles({ eventName: 'pull_request', git }), ['docs/a.md', 'scripts/app.js']);
  assert.deepEqual(calls, ['rev-list --parents -n 1 HEAD', 'diff --name-only --no-renames -z base HEAD']);

  assert.equal(readPullRequestChangedFiles({ eventName: 'workflow_dispatch', git }), null);
  assert.equal(readPullRequestChangedFiles({ eventName: 'pull_request', git: () => 'commit parent\n' }), null);
  assert.equal(readPullRequestChangedFiles({ eventName: 'pull_request', git: () => { throw new Error('no git'); } }), null);
  assert.equal(routeChangedFiles(readPullRequestChangedFiles({ eventName: 'push', git })).browser, true);
});
