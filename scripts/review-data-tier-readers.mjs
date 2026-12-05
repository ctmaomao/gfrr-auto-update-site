#!/usr/bin/env node
// Evidence for DATA_TIER_SKIPPED_SEGMENTS in scripts/check-data-tier.mjs. Not part of any gate;
// run it when that list or DATA_PATHS changes, on Linux (several segments cannot finish on Windows).
//
//   npm run review:data-tier-readers             which segments read which listed data file
//   npm run review:data-tier-readers -- --mutate the skipped segments against broken data files
//
// The first mode preloads a small tracer into every segment. It cannot see a read made by a
// program that is not Node, so the second mode checks the conclusion directly: it replaces
// every listed data file with text that is not JSON, runs the skipped segments, and puts the
// files back. A skipped segment that fails only then depends on the data and must not be skipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readCheckAllSegments, runSegments } from './check-all-parallel.mjs';
import { DATA_PATHS, DATA_TIER_SKIPPED_SEGMENTS } from './check-data-tier.mjs';

const preload = fileURLToPath(new URL('./lib/trace-data-reads.cjs', import.meta.url));

// A read of a listed file, or of a directory above it, counts as reading that file.
export function listedPathsRead(readPaths, dataPaths = DATA_PATHS) {
  return dataPaths.filter((file) => readPaths.some((read) => read === file || file.startsWith(`${read}/`)));
}

async function trace() {
  const segments = readCheckAllSegments();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gfrr-data-tier-readers-'));
  const logFile = (name) => path.join(scratch, `${name.replace(/[^\w.-]/gu, '_')}.log`);
  const summary = await runSegments(segments, {
    label: 'review:data-tier-readers',
    segmentEnv: (name) => ({
      ...process.env,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(preload)}`.trim(),
      GFRR_TRACE_OUT: logFile(name),
      GFRR_TRACE_ROOT: process.cwd(),
    }),
  });
  const failed = new Set(summary.failed.map((result) => result.name));
  const problems = [];
  console.log('\nListed data files read by each segment:');
  for (const name of segments) {
    const reads = fs.existsSync(logFile(name)) ? [...new Set(fs.readFileSync(logFile(name), 'utf8').split('\n').filter(Boolean))] : [];
    const listed = listedPathsRead(reads);
    const skipped = DATA_TIER_SKIPPED_SEGMENTS.includes(name);
    console.log(`${skipped ? 'skipped' : 'runs   '} ${failed.has(name) ? 'FAILED' : 'ok    '} ${name}: ${listed.length ? listed.join(' ') : '-'}`);
    if (skipped && listed.length) problems.push(`${name} is skipped by the data tier but reads ${listed.join(', ')}`);
    if (skipped && failed.has(name)) problems.push(`${name} did not finish, so its reads are incomplete`);
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  return problems;
}

async function mutate() {
  const dirty = execFileSync('git', ['status', '--porcelain', '--', ...DATA_PATHS], { encoding: 'utf8' }).trim();
  if (dirty) throw new Error(`Refusing to overwrite data files that have uncommitted changes:\n${dirty}`);
  const originals = new Map(DATA_PATHS.map((file) => [file, fs.readFileSync(file)]));
  const restore = () => { for (const [file, content] of originals) fs.writeFileSync(file, content); };
  for (const signal of ['SIGINT', 'SIGTERM']) process.prependListener(signal, restore);
  try {
    for (const file of DATA_PATHS) fs.writeFileSync(file, '<<data tier review: deliberately not JSON>>\n');
    const summary = await runSegments([...DATA_TIER_SKIPPED_SEGMENTS], { label: 'review:data-tier-readers (broken data)' });
    return summary.failed.map((result) => `${result.name} fails when the listed data files are broken`);
  } finally {
    restore();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--mutate')) throw new Error('Only --mutate is supported');
  const problems = args.includes('--mutate') ? await mutate() : await trace();
  if (problems.length === 0) { console.log('\nreview:data-tier-readers: no skipped segment depends on a listed data file'); return 0; }
  console.error(`\nreview:data-tier-readers: ${problems.length} problem(s)\n${problems.join('\n')}`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (error) => { console.error(error?.stack || error); process.exitCode = 1; });
}
