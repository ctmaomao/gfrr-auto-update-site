#!/usr/bin/env node
// The data tier of ADR-0122 section 2: what a data refresh runs before it commits.
//
// A refresh that changed nothing but generated data files runs every segment of `check:all`
// except the ones listed in DATA_TIER_SKIPPED_SEGMENTS, which read none of those files. Any
// other change - a script, a page, a config file, a data file that is not listed here, or a
// change this script cannot read - runs the full list, exactly as `check:all:parallel` does.
//
// The two site publishers use the same tier after the commit: see codeTreeKey below.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readCheckAllSegments, runSegments } from './check-all-parallel.mjs';

// Generated data files, by the workflow family that writes them. Only these paths count as
// data; everything else is code. Additions are reviewed like a checker change, and each one
// needs `npm run review:data-tier-readers` to be re-run (see that script).
export const DATA_SETS = Object.freeze({
  'daily-radar': ['data/radar-data.json', 'data/radar-history.json', 'data/radar-history-full.json'],
  'world-order': ['data/world-order-stress.json', 'data/gdelt-world-order-cache.json'],
  'oil-directional': ['data/oil-directional-pressure.json', 'data/oil-directional-history.json'],
  'oil-news': ['data/oil-news-event-watch.json', 'data/gdelt-news-cache.json'],
  'oil-thermal': ['data/oil-thermal-watch.json'],
  'market-pricing': ['data/market-pricing-history.json', 'data/market-pricing-metrics.json'],
  'bubble-watch': [
    'data/bubble-watch.json', 'data/bubble-watch-history.json', 'data/bubble-watch-editorial-status.json',
    'data/bubble-market-observations.json', 'data/gdelt-bubble-watch-cache.json',
  ],
});

export const DATA_PATHS = Object.freeze(Object.values(DATA_SETS).flat());

// Segments of `check:all` that read none of DATA_PATHS, so a change to those files cannot
// change their result. How this was established, and how to repeat it:
// `npm run review:data-tier-readers` (file reads, then the same segments against deliberately
// broken data files). A segment not listed here always runs, so a new segment is covered by
// default. Add a name only with that evidence; remove a name as soon as the segment reads data.
// Daily (build-daily-radar-data.yml) does not use this entry: it rewrites realtime/market.json,
// which check:realtime-local-schema reads, so it keeps the full list.
// check:syntax is deliberately not listed: it is the only syntax check of scripts/ (the per-file
// `node --check` prefixes were folded into it), and the data tier runs no lint.
export const DATA_TIER_SKIPPED_SEGMENTS = Object.freeze([
  'check:tavily-budget',
  'check:free-search-budget',
  'check:editorial-budget-wiring',
  'check:worker-syntax',
  'check:gdelt-web-ngrams-diagnosis',
  'check:gdelt-web-ngrams-artifact-sanitizer',
  'check:gdelt-web-ngrams-sample-archive',
  'check:gdelt-web-ngrams-samples-review',
  'check:modules',
  'check:node-runtime',
  'check:realtime-local-schema',
  'check:main-score-wind-fallback',
  'check:weekly-reports',
  'check:world-order-acled',
  'check:frontend-zh-copy',
]);

// Skipped before a refresh commits, but not when publishing. These segments read the
// repository's git history, which the code tree key does not cover: a commit that adds a
// weekly issue and a later one that removes it give back an earlier key, with a history in
// which a published issue has gone missing. check:weekly-reports is what stops that.
export const HISTORY_DEPENDENT_SEGMENTS = Object.freeze(['check:weekly-reports']);

export function publishSkippedSegments() {
  const unknown = HISTORY_DEPENDENT_SEGMENTS.filter((name) => !DATA_TIER_SKIPPED_SEGMENTS.includes(name));
  if (unknown.length > 0) throw new Error(`HISTORY_DEPENDENT_SEGMENTS names segments that are not skipped: ${unknown.join(', ')}`);
  return DATA_TIER_SKIPPED_SEGMENTS.filter((name) => !HISTORY_DEPENDENT_SEGMENTS.includes(name));
}

export function isDataPath(file) {
  return typeof file === 'string' && DATA_PATHS.includes(file);
}

// `changedFiles` is the list of paths that differ from the last commit, or null when unknown.
export function chooseTier(changedFiles) {
  if (!Array.isArray(changedFiles)) return { tier: 'full', reason: 'the changed files could not be read' };
  const other = changedFiles.filter((file) => !isDataPath(file));
  if (other.length > 0) {
    return { tier: 'full', reason: `${other.length} of ${changedFiles.length} changed files are not listed data files, for example ${other[0]}` };
  }
  // Nothing to commit here could mean the change is already committed, which this cannot see.
  if (changedFiles.length === 0) return { tier: 'full', reason: 'nothing differs from the last commit' };
  return { tier: 'data', reason: `all ${changedFiles.length} changed files are listed data files` };
}

export function segmentsForTier(tier, allSegments, skipped = DATA_TIER_SKIPPED_SEGMENTS) {
  if (tier !== 'data') return [...allSegments];
  const unknown = skipped.filter((name) => !allSegments.includes(name));
  // A stale name means the list no longer describes check:all; stop instead of guessing.
  if (unknown.length > 0) throw new Error(`DATA_TIER_SKIPPED_SEGMENTS names segments that are not in check:all: ${unknown.join(', ')}`);
  return allSegments.filter((name) => !skipped.includes(name));
}

function runGit(args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

// One entry per `git diff --raw -z` record. Only a content change to a regular file keeps its
// plain path; a deletion, an addition, a mode or type change is reported with a prefix, so it
// can never match a listed data path. The skip list was established for content changes only.
export function parseRawDiff(text) {
  const fields = text.split('\0');
  const entries = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [oldMode, newMode, , , status] = fields[index].replace(/^:/u, '').split(' ');
    const file = fields[index + 1];
    const plain = status === 'M' && oldMode === '100644' && newMode === '100644';
    entries.push(plain ? file : `(${status || 'unknown'} ${oldMode}->${newMode}) ${file}`);
  }
  return entries;
}

// Staged, unstaged and untracked paths: everything the following commit could carry. The index
// is compared separately, because a staged change can be hidden by a working tree that was put back.
// With `lastCommit` the last commit itself is included, for a candidate that is already committed.
export function readChangedFiles({ git = runGit, lastCommit = false } = {}) {
  try {
    const raw = (...range) => parseRawDiff(git(['diff', '--raw', '--no-renames', '--abbrev=40', '-z', ...range]));
    const files = new Set([
      ...raw('--cached', 'HEAD'),
      ...raw('HEAD'),
      ...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).map((file) => `(untracked) ${file}`),
    ]);
    if (lastCommit) {
      const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(/\s+/u).slice(1);
      if (parents.length !== 1) return null;
      for (const file of raw(parents[0], 'HEAD')) files.add(file);
    }
    return [...files];
  } catch {
    return null;
  }
}

// Identifies everything in the checked-out commit except the content of listed data files:
// every tracked path with its mode, and the content of every file that is not a listed data
// file stored as a regular file. Two commits with the same key differ in nothing but the
// content of listed data files, which is exactly the change the skip list was established for.
// The key says nothing about git history, the runner image or the Node patch version.
// Null when this is not a clean checkout or git fails; the caller then runs the full list.
export function codeTreeKey({ git = runGit } = {}) {
  try {
    const changed = readChangedFiles({ git });
    if (!Array.isArray(changed) || changed.length > 0) return null;
    const records = git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD']).split('\0').filter(Boolean);
    if (records.length === 0) return null;
    const hash = createHash('sha256');
    for (const record of records) {
      const tab = record.indexOf('\t');
      const [mode, type, object] = record.slice(0, tab).split(' ');
      const file = record.slice(tab + 1);
      if (tab === -1 || !/^[0-9a-f]{40,64}$/u.test(object ?? '') || !file) return null;
      const dataContent = isDataPath(file) && mode === '100644' && type === 'blob';
      hash.update(`${mode} ${type} ${dataContent ? 'listed-data-content' : object}\t${file}\0`);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

// A publisher passes the key it found a full-check record for. The record says that the full
// list passed, in that workflow, for a commit with this key. It is trusted only when it is the
// key of the commit that is checked out now.
export function choosePublishTier({ checkedKey, currentKey }) {
  if (typeof currentKey !== 'string' || !/^[0-9a-f]{64}$/u.test(currentKey)) {
    return { tier: 'full', reason: 'the code tree could not be identified (not a clean checkout, or git failed)' };
  }
  if (checkedKey !== currentKey) return { tier: 'full', reason: 'the full-check record is not for the code tree that is checked out' };
  return { tier: 'data', reason: `code tree ${currentKey.slice(0, 12)} already passed the full list; only the content of listed data files can differ` };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--print-code-tree-key') {
    console.log(codeTreeKey() ?? '');
    return 0;
  }
  const keyPrefix = '--code-tree-key=';
  const publishing = args.length === 1 && args[0].startsWith(keyPrefix);
  if (!publishing && args.some((arg) => arg !== '--last-commit')) {
    throw new Error('Supported: --last-commit, --print-code-tree-key, --code-tree-key=<key>');
  }
  const allSegments = readCheckAllSegments();
  const decision = publishing
    ? choosePublishTier({ checkedKey: args[0].slice(keyPrefix.length), currentKey: codeTreeKey() })
    : chooseTier(readChangedFiles({ lastCommit: args.includes('--last-commit') }));
  const names = segmentsForTier(decision.tier, allSegments, publishing ? publishSkippedSegments() : DATA_TIER_SKIPPED_SEGMENTS);
  console.log(`check:data-tier: ${decision.tier} tier (${decision.reason}); ${names.length} of ${allSegments.length} segments`);
  const summary = await runSegments(names, { label: `check:data-tier (${decision.tier})` });
  return summary.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }, (error) => { console.error(error?.stack || error); process.exitCode = 1; });
}
