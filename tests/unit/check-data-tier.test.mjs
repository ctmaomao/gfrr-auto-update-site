import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DATA_PATHS, DATA_SETS, DATA_TIER_SKIPPED_SEGMENTS, HISTORY_DEPENDENT_SEGMENTS, chooseTier, choosePublishTier, codeTreeKey, isDataPath,
  parseRawDiff, publishSkippedSegments, readChangedFiles, segmentsForTier,
} from '../../scripts/check-data-tier.mjs';
import { readCheckAllSegments } from '../../scripts/check-all-parallel.mjs';
import { listedPathsRead } from '../../scripts/review-data-tier-readers.mjs';

const allSegments = readCheckAllSegments();

test('only generated data files that exist in the repository are listed, each once', () => {
  assert.equal(new Set(DATA_PATHS).size, DATA_PATHS.length);
  for (const file of DATA_PATHS) {
    assert.match(file, /^data\/[\w-]+\.json$/u, file);
    assert.ok(fs.existsSync(file), `${file} is listed but does not exist`);
  }
  assert.deepEqual(Object.values(DATA_SETS).flat(), [...DATA_PATHS]);
});

test('anything that is not a listed data file is code', () => {
  for (const file of [
    'index.html', 'scripts/app.js', 'scripts/check-data-tier.mjs', 'config/bubble-watch-curated.json', 'package.json',
    '.github/workflows/refresh-oil-thermal-watch.yml', 'realtime/market.json', 'reports/2026-11-09.html',
    'data/world-outlook.json', 'data/four-cycles/current.json', 'data/new-file.json', 'data/radar-data.json.bak',
    'Data/radar-data.json', 'data\\radar-data.json', './data/radar-data.json', 'docs/OPERATIONS.md', '', null, 42,
  ]) assert.equal(isDataPath(file), false, String(file));
  assert.equal(isDataPath('data/oil-thermal-watch.json'), true);
});

test('the data tier is chosen only when every changed file is a listed data file', () => {
  assert.equal(chooseTier(['data/oil-thermal-watch.json']).tier, 'data');
  assert.equal(chooseTier(['data/radar-data.json', 'data/radar-history.json']).tier, 'data');
  // Nothing to commit may mean the change is already committed; that is not known to be data only.
  assert.equal(chooseTier([]).tier, 'full');

  const mixed = chooseTier(['data/oil-thermal-watch.json', 'scripts/app.js']);
  assert.equal(mixed.tier, 'full');
  assert.match(mixed.reason, /1 of 2 changed files .* scripts\/app\.js/u);
  for (const unknown of [null, undefined, 'data/oil-thermal-watch.json', {}]) assert.equal(chooseTier(unknown).tier, 'full');
  assert.equal(chooseTier(['data/oil-thermal-watch.json', '']).tier, 'full');
});

test('the full tier is every segment of check:all, and the data tier only leaves out the listed ones', () => {
  assert.deepEqual(segmentsForTier('full', allSegments), allSegments);
  const data = segmentsForTier('data', allSegments);
  assert.deepEqual(data, allSegments.filter((name) => !DATA_TIER_SKIPPED_SEGMENTS.includes(name)));
  assert.equal(data.length, allSegments.length - DATA_TIER_SKIPPED_SEGMENTS.length);
  // The data contract checks themselves are never skipped.
  for (const name of ['check:data', 'check:world-order', 'check:oil-directional', 'check:bubble-watch', 'check:market-pricing', 'check:docs']) {
    assert.ok(data.includes(name), name);
  }
  assert.equal(new Set(DATA_TIER_SKIPPED_SEGMENTS).size, DATA_TIER_SKIPPED_SEGMENTS.length);
});

test('a skipped name that check:all no longer has stops the run instead of being ignored', () => {
  assert.throws(() => segmentsForTier('data', allSegments, ['check:syntax', 'check:gone']), /check:gone/u);
  assert.deepEqual(segmentsForTier('data', ['a', 'b', 'c'], ['b']), ['a', 'c']);
  // A segment added to check:all later runs in the data tier until someone lists it.
  assert.ok(segmentsForTier('data', [...allSegments, 'check:new']).includes('check:new'));
});

const record = (status, file, oldMode = '100644', newMode = '100644') => `:${oldMode} ${newMode} 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 ${status}\0${file}\0`;

test('only a content change to a regular file keeps its plain path', () => {
  assert.deepEqual(parseRawDiff(record('M', 'data/oil-thermal-watch.json')), ['data/oil-thermal-watch.json']);
  for (const raw of [
    record('D', 'data/oil-thermal-watch.json', '100644', '000000'),
    record('A', 'data/oil-thermal-watch.json', '000000', '100644'),
    record('M', 'data/oil-thermal-watch.json', '100644', '100755'),
    record('T', 'data/oil-thermal-watch.json', '100644', '120000'),
    record('U', 'data/oil-thermal-watch.json'),
  ]) {
    const [entry] = parseRawDiff(raw);
    assert.equal(isDataPath(entry), false, entry);
    assert.match(entry, / data\/oil-thermal-watch\.json$/u);
    assert.equal(chooseTier([entry]).tier, 'full');
  }
  assert.deepEqual(parseRawDiff(''), []);
  assert.deepEqual(parseRawDiff(record('M', 'data/radar-data.json') + record('M', 'scripts/app.js')), ['data/radar-data.json', 'scripts/app.js']);
});

test('changed files are staged, unstaged and untracked paths; a git failure is unknown', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'diff' && args.includes('--cached')) return record('M', 'data/oil-thermal-watch.json') + record('M', 'scripts/staged-only.mjs');
    if (args[0] === 'diff') return record('M', 'data/oil-thermal-watch.json');
    if (args[0] === 'ls-files') return 'notes.txt\0';
    return '';
  };
  // The staged script change is seen even though the working tree no longer differs for it.
  assert.deepEqual(readChangedFiles({ git }), ['data/oil-thermal-watch.json', 'scripts/staged-only.mjs', '(untracked) notes.txt']);
  assert.deepEqual(calls, [
    'diff --raw --no-renames --abbrev=40 -z --cached HEAD',
    'diff --raw --no-renames --abbrev=40 -z HEAD',
    'ls-files --others --exclude-standard -z',
  ]);
  assert.equal(chooseTier(readChangedFiles({ git })).tier, 'full');
  assert.equal(readChangedFiles({ git: () => { throw new Error('no git'); } }), null);
  assert.equal(chooseTier(readChangedFiles({ git: () => { throw new Error('no git'); } })).tier, 'full');

  const dataOnly = (args) => (args[0] === 'diff' ? record('M', 'data/oil-thermal-watch.json') : '');
  assert.equal(chooseTier(readChangedFiles({ git: dataOnly })).tier, 'data');
  // An untracked file is never data, even at a listed path.
  const untracked = (args) => (args[0] === 'ls-files' ? 'data/oil-thermal-watch.json\0' : '');
  assert.equal(chooseTier(readChangedFiles({ git: untracked })).tier, 'full');
  assert.equal(chooseTier(readChangedFiles({ git: () => '' })).tier, 'full');
});

test('with --last-commit the files of the last commit count too, and a merge is unknown', () => {
  const git = (parents) => (args) => {
    if (args[0] === 'rev-list') return `head ${parents}\n`;
    if (args[0] === 'diff' && args.at(-1) === 'HEAD' && args.at(-2) === 'base') return record('M', 'data/radar-data.json') + record('M', 'scripts/app.js');
    return '';
  };
  assert.deepEqual(readChangedFiles({ git: git('base'), lastCommit: true }), ['data/radar-data.json', 'scripts/app.js']);
  assert.equal(readChangedFiles({ git: git('base other'), lastCommit: true }), null);
  assert.equal(readChangedFiles({ git: git(''), lastCommit: true }), null);
});

test('reading a directory above a listed file counts as reading the file', () => {
  assert.deepEqual(listedPathsRead(['data/oil-thermal-watch.json', 'data/unlisted.json'], DATA_PATHS), ['data/oil-thermal-watch.json']);
  assert.deepEqual(listedPathsRead(['data'], DATA_PATHS), [...DATA_PATHS]);
  assert.deepEqual(listedPathsRead(['data/oil'], DATA_PATHS), []);
  assert.deepEqual(listedPathsRead([], DATA_PATHS), []);
});

test('World Order, Bubble credit and QQQ run the data tier once before they commit, without arguments', () => {
  for (const name of ['refresh-world-order-stress', 'refresh-bubble-credit-spreads', 'refresh-qqq-market-pricing']) {
    const text = fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8');
    assert.equal(text.split('npm run check:data-tier\n').length - 1, 1, name);
    assert.equal(text.includes('npm run check:data-tier --'), false, name);
    assert.equal(text.includes('npm run check:all:parallel'), false, name);
    assert.ok(text.indexOf('npm run check:data-tier') < text.indexOf('git commit'), name);
  }
});

test('Daily keeps the full list: it rewrites its realtime input, which a skipped segment checks', () => {
  const text = fs.readFileSync('.github/workflows/build-daily-radar-data.yml', 'utf8');
  assert.equal(text.includes('npm run check:data-tier'), false);
  assert.match(text, /npm run check:all:parallel\s+git commit/u);
  assert.ok(DATA_TIER_SKIPPED_SEGMENTS.includes('check:realtime-local-schema'));
  assert.equal(isDataPath('realtime/market.json'), false);
});

test('the three oil refresh workflows run the data tier before they commit, without arguments', () => {
  for (const name of ['refresh-oil-thermal-watch', 'refresh-oil-news-event-watch', 'refresh-oil-directional-pressure']) {
    const text = fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8');
    assert.equal(text.split('npm run check:data-tier\n').length - 1, 1, name);
    assert.ok(text.indexOf('npm run check:data-tier') < text.indexOf('git commit'), name);
    assert.ok(text.indexOf('git add data/') < text.indexOf('npm run check:data-tier'), name);
  }
});

function temporaryRepository(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-tree-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const commit = () => { git(['add', '-A']); git(['commit', '-q', '-m', 'change']); return codeTreeKey({ git }); };
  git(['init', '-q', '-b', 'main']);
  for (const [name, value] of [['user.name', 'test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(['config', name, value]);
  write('data/radar-data.json', '{"day":1}\n');
  write('data/world-outlook.json', '{"unlisted":1}\n');
  write('scripts/app.js', 'export const a = 1;\n');
  // Both the file and the index: git reads the mode from the file where the platform has one.
  const makeExecutable = (file) => { fs.chmodSync(path.join(dir, file), 0o755); git(['update-index', '--chmod=+x', file]); };
  return { git, write, commit, makeExecutable, remove: (file) => fs.rmSync(path.join(dir, file)) };
}

test('the code tree key ignores the content of listed data files and nothing else', (t) => {
  const { write, commit, makeExecutable, remove } = temporaryRepository(t);
  const first = commit();
  assert.match(first, /^[0-9a-f]{64}$/u);

  write('data/radar-data.json', 'not json at all\n');
  assert.equal(commit(), first, 'new content in a listed data file keeps the key');

  const changes = {
    'a script': () => write('scripts/app.js', 'export const a = 2;\n'),
    'a data file that is not listed': () => write('data/world-outlook.json', '{"unlisted":2}\n'),
    'a new file': () => write('data/new.json', '{}\n'),
    'the mode of a listed data file': () => makeExecutable('data/radar-data.json'),
    'a listed data file is deleted': () => remove('data/radar-data.json'),
  };
  const seen = new Set([first]);
  for (const [what, change] of Object.entries(changes)) {
    change();
    const key = commit();
    assert.match(key, /^[0-9a-f]{64}$/u, what);
    assert.equal(seen.has(key), false, `${what} must change the key`);
    seen.add(key);
  }
});

test('the key does not see history, so a publisher still runs the segments that read it', (t) => {
  const { write, commit, remove } = temporaryRepository(t);
  const first = commit();
  write('weekly-reports/2026-12-07.html', '<p>issue</p>\n');
  const withIssue = commit();
  assert.notEqual(withIssue, first);
  remove('weekly-reports/2026-12-07.html');
  // Same tree as the first commit, but a published issue is now missing from it.
  assert.equal(commit(), first);

  assert.deepEqual([...HISTORY_DEPENDENT_SEGMENTS], ['check:weekly-reports']);
  const publish = segmentsForTier('data', allSegments, publishSkippedSegments());
  const refresh = segmentsForTier('data', allSegments);
  assert.ok(publish.includes('check:weekly-reports'));
  assert.equal(refresh.includes('check:weekly-reports'), false);
  assert.deepEqual(publish.filter((name) => !refresh.includes(name)), ['check:weekly-reports']);
  assert.deepEqual(refresh.filter((name) => !publish.includes(name)), []);
});

test('there is no code tree key for a checkout that is not clean, or when git fails', (t) => {
  const { git, write, commit } = temporaryRepository(t);
  const clean = commit();
  write('data/radar-data.json', '{"day":2}\n');
  assert.equal(codeTreeKey({ git }), null, 'an uncommitted change to a listed data file');
  git(['add', '-A']);
  assert.equal(codeTreeKey({ git }), null, 'a staged change');
  assert.equal(commit(), clean);
  write('notes.txt', 'left behind\n');
  assert.equal(codeTreeKey({ git }), null, 'an untracked file');
  assert.equal(codeTreeKey({ git: () => { throw new Error('git is unavailable'); } }), null);
  assert.equal(codeTreeKey({ git: (args) => (args[0] === 'ls-tree' ? '' : git(args)) }), null, 'an empty tree listing');
});

test('a publisher gets the data tier only for the key of the commit that is checked out', () => {
  const key = 'a'.repeat(64);
  assert.equal(choosePublishTier({ checkedKey: key, currentKey: key }).tier, 'data');
  for (const [checkedKey, currentKey] of [
    [key, 'b'.repeat(64)], [key, null], [key, ''], [key, undefined], ['', ''], [undefined, undefined], [null, null],
    ['', key], [undefined, key], [key.slice(1), key], [key.toUpperCase(), key.toUpperCase()],
  ]) assert.equal(choosePublishTier({ checkedKey, currentKey }).tier, 'full', `${checkedKey} / ${currentKey}`);
});

test('the two publishers run the data tier only after finding a full-check record for the code tree', () => {
  for (const [name, record] of [['deploy-static-site-to-pages', 'full-check-pages-v1-'], ['publish-edgeone-release', 'full-check-edgeone-v1-']]) {
    const text = fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8');
    const titles = ['Identify code tree', 'Look up full-check record', 'Run full check suite',
      'Run data tier for an already checked code tree', 'Record full-check pass'];
    const starts = titles.map((title) => text.indexOf(`      - name: ${title}\n`));
    assert.ok(starts.every((start, index) => start >= 0 && (index === 0 || start > starts[index - 1])), name);
    const step = (title) => {
      const start = starts[titles.indexOf(title)];
      const end = text.indexOf('\n      - name: ', start + 1);
      return text.slice(start, end === -1 ? undefined : end);
    };
    const hit = "steps.full_check_record.outputs.cache-hit == 'true'";
    const miss = "steps.full_check_record.outputs.cache-hit != 'true'";
    const keyLine = `          key: ${record}\${{ steps.code_tree.outputs.key }}\n`;

    assert.equal(text.split('npm run check:data-tier').length - 1, 1, name);
    assert.equal(text.split('npm run check:all:parallel').length - 1, 1, name);
    assert.equal(text.split('cache-hit').length - 1, 3, name);
    assert.ok(step('Run full check suite').includes(`        if: ${miss}\n        run: npm run check:all:parallel\n`), name);
    const dataTier = step('Run data tier for an already checked code tree');
    assert.ok(dataTier.includes(`        if: ${hit}\n`), name);
    assert.ok(dataTier.includes('        run: npm run check:data-tier -- --code-tree-key="$CODE_TREE_KEY"\n'), name);
    assert.ok(dataTier.includes('          CODE_TREE_KEY: ${{ steps.code_tree.outputs.key }}\n'), name);

    // Only an exact key match counts: no fallback keys, and the record is saved under the same key.
    const lookup = step('Look up full-check record');
    assert.ok(lookup.includes('uses: actions/cache/restore@') && lookup.includes('          lookup-only: true\n') && lookup.includes(keyLine), name);
    assert.equal(text.includes('restore-keys'), false, name);
    const save = step('Record full-check pass');
    assert.ok(save.includes('uses: actions/cache/save@') && save.includes(keyLine), name);
    // The record is written only by a run whose full list ran, and only if the job is still green.
    // A twice-chained workflow_run has no cache write access, so it does not try.
    assert.ok(save.includes(`        if: steps.code_tree.outputs.key != '' && ${miss} && github.event.workflow_run.event != 'workflow_run'\n`), name);
    assert.equal(/always\(\)|failure\(\)|cancelled\(\)/u.test(save), false, name);
    assert.ok(step('Identify code tree').includes('node scripts/check-data-tier.mjs --print-code-tree-key'), name);
  }
});
