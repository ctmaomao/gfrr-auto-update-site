import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DATA_PATHS, DATA_SETS, DATA_TIER_SKIPPED_SEGMENTS, chooseTier, isDataPath, readChangedFiles, segmentsForTier,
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
  assert.equal(chooseTier([]).tier, 'data');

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

test('changed files are staged, unstaged and untracked paths; a git failure is unknown', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'diff') return 'data/oil-thermal-watch.json\0';
    if (args[0] === 'ls-files') return 'notes.txt\0';
    return '';
  };
  assert.deepEqual(readChangedFiles({ git }), ['data/oil-thermal-watch.json', 'notes.txt']);
  assert.deepEqual(calls, ['diff --name-only --no-renames -z HEAD', 'ls-files --others --exclude-standard -z']);
  assert.equal(readChangedFiles({ git: () => { throw new Error('no git'); } }), null);
  assert.equal(chooseTier(readChangedFiles({ git: () => { throw new Error('no git'); } })).tier, 'full');
});

test('with --last-commit the files of the last commit count too, and a merge is unknown', () => {
  const git = (parents) => (args) => {
    if (args[0] === 'rev-list') return `head ${parents}\n`;
    if (args[0] === 'diff' && args.at(-1) === 'HEAD' && args.at(-2) === 'base') return 'data/radar-data.json\0scripts/app.js\0';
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

test('the three oil refresh workflows run the data tier before they commit, without arguments', () => {
  for (const name of ['refresh-oil-thermal-watch', 'refresh-oil-news-event-watch', 'refresh-oil-directional-pressure']) {
    const text = fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8');
    assert.equal(text.split('npm run check:data-tier\n').length - 1, 1, name);
    assert.ok(text.indexOf('npm run check:data-tier') < text.indexOf('git commit'), name);
    assert.ok(text.indexOf('git add data/') < text.indexOf('npm run check:data-tier'), name);
  }
});
