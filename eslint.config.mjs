// Manual lint pilot. Deliberately not wired into `check:all` or any workflow: this is a
// read-only reporting entry point for local development use.
//
// The three runtime environments are declared separately, and their file scopes are
// mutually exclusive. That separation is the point: a single merged globals set would
// make `no-undef` unable to tell a genuine undefined reference from a browser identifier
// used in a Node script, which is exactly the blind spot this pilot exists to cover.
//
// Note on flat-config semantics: when several config objects match the same file, their
// `languageOptions.globals` are *merged*, not replaced. Writing a later browser block over
// a `scripts/**` Node block would therefore not remove the Node globals - it would add
// browser ones on top and defeat the separation. The Node scope below consequently
// excludes the browser paths explicitly rather than relying on precedence.
import globals from 'globals';

// Correctness only. No formatting or stylistic rule is enabled, and `--fix` is never used:
// this repository carries checker assertions and documentation line references that a
// formatter or autofix would invalidate.
const correctnessRules = {
  'no-undef': 'error',
  // Two idioms are not dead code and are not reported: dropping a field with a rest
  // sibling (`const { preparedAt, ...rest } = value`) and a catch clause that does not
  // need the error object.
  'no-unused-vars': ['error', { ignoreRestSiblings: true, caughtErrors: 'none' }],
  'no-unreachable': 'error',
  'no-const-assign': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-self-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: 'allExceptWhileTrue' }],
};

const sourceFiles = ['**/*.js', '**/*.mjs'];

export default [
  {
    name: 'gfrr/node',
    files: sourceFiles,
    // Browser and Worker paths are excluded here so this block stays disjoint from the two
    // below. `scripts/**` would otherwise include scripts/app.js and scripts/modules/**.
    ignores: [
      'scripts/app.js',
      'scripts/modules/**',
      'workers/**',
      // Build output and local scratch trees are not source: they are produced by the
      // pipeline or by manual runs, and linting them would report other people's code.
      '_site/**',
      'manual-artifacts/**',
      'node_modules/**',
      'test-results/**',
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: correctnessRules,
  },
  {
    // The pressure model's cohort id covers the text of this file, so an unused import
    // cannot be dropped without starting a new cohort. #855 did that on 2026-12-07 and cut
    // the frozen cohort off at day 80. The reason is written here because a comment in the
    // script itself would change the id as well. Remove this block when the study ends.
    name: 'gfrr/pressure-model-cohort',
    files: ['scripts/research-pressure-model.mjs'],
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true, caughtErrors: 'none', varsIgnorePattern: '^mean$' }],
    },
  },
  {
    // Playwright specs run in Node but pass callbacks to `page.evaluate`, whose bodies
    // execute in the page. Both sets of globals are therefore legitimate in these files,
    // so this block deliberately adds browser globals on top of the Node block above.
    // The scope is only the files that do this. The other files under tests/csp are
    // Node-side code, where a browser name such as `name` or `status` used without a
    // declaration is a real mistake and must still be reported.
    // Page-defined identifiers (for example `drawTrend`) are still declared per file with
    // a `/* global */` comment, so a typo in one is still reported.
    name: 'gfrr/browser-tests',
    files: ['tests/e2e/**/*.spec.mjs', 'tests/csp/**/*.spec.mjs', 'tests/csp/helper.mjs'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    name: 'gfrr/browser',
    files: ['scripts/app.js', 'scripts/modules/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    rules: correctnessRules,
  },
  {
    name: 'gfrr/worker',
    files: ['workers/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // `globals.worker` covers what this Worker actually uses (fetch, Request, Response,
      // Headers, URL, setTimeout, clearTimeout, console, AbortController - verified 9/9).
      // Runtime-only identifiers are NOT added by hand: `env` and `scheduled` are function
      // parameters in this source, and `ExecutionContext` is a type name, not a value the
      // runtime injects. Whitelisting any of them would hide a genuine undefined reference.
      globals: { ...globals.worker },
    },
    rules: correctnessRules,
  },
];
