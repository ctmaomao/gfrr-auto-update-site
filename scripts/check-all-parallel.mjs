// Runs the segments of `check:all` side by side instead of one after another.
//
// The list of segments is read from the `check:all` script in package.json, so this runner can
// never drift from the serial entry: the same checks run, each one unchanged, only the waiting
// overlaps. A segment's output is buffered and printed in one piece when the segment ends.
// Every segment runs even after a failure, so one run reports all failures.
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Names are limited to these characters so one can be handed to a shell as it is.
const SEGMENT = /^npm run ([\w:.-]+)$/u;
const MAX_DEFAULT_CONCURRENCY = 4;
// Two segments walk the same ignored scratch directory; they have only been measured not to
// overlap at 4 and 8 at a time, so nothing higher is accepted.
const MAX_CONCURRENCY = 8;

export function parseCheckAllSegments(scriptText) {
  if (typeof scriptText !== 'string' || scriptText.trim() === '') {
    throw new Error('check:all script is missing or empty');
  }
  const names = scriptText.split('&&').map((part) => part.trim()).map((part) => {
    const match = SEGMENT.exec(part);
    // Anything other than a plain `npm run <name>` could depend on shell state or ordering.
    if (!match) throw new Error(`check:all segment is not a plain "npm run <name>": ${JSON.stringify(part)}`);
    return match[1];
  });
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`check:all lists ${name} more than once`);
    seen.add(name);
  }
  return names;
}

export function resolveConcurrency(requested, available = os.availableParallelism()) {
  if (requested === undefined || requested === null || requested === '') {
    return Number.isInteger(available) && available >= 1 ? Math.min(MAX_DEFAULT_CONCURRENCY, available) : 1;
  }
  const value = Number(requested);
  if (!Number.isInteger(value) || value < 1 || value > MAX_CONCURRENCY) {
    throw new Error(`Concurrency must be an integer from 1 to ${MAX_CONCURRENCY}, got ${JSON.stringify(requested)}`);
  }
  return value;
}

// Results keep the declared order whatever order the segments finish in.
export async function runPool(names, concurrency, runSegment, onResult = () => {}) {
  // Zero workers would run nothing and leave every result slot empty.
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`runPool needs a whole number of workers of at least 1, got ${String(concurrency)}`);
  }
  const results = new Array(names.length);
  let next = 0;
  async function worker() {
    while (next < names.length) {
      const index = next;
      next += 1;
      const startedAt = Date.now();
      let outcome;
      try {
        outcome = await runSegment(names[index]);
      } catch (error) {
        outcome = { code: 1, output: `Failed to run ${names[index]}: ${error?.message || error}\n` };
      }
      const code = Number.isInteger(outcome?.code) ? outcome.code : 1;
      results[index] = { name: names[index], code, output: String(outcome?.output ?? ''), ms: Date.now() - startedAt };
      onResult(results[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  return results;
}

export function summarize(slots, label = 'check:all (parallel)') {
  // A slot without a result is a segment that never ran: a failure, never a pass.
  const results = Array.from(slots, (result, index) => result ?? { name: `segment ${index + 1}`, code: 1, output: 'This segment did not run.\n', ms: 0 });
  const failed = results.filter((result) => result.code !== 0);
  const lines = [`${label}: ${results.length - failed.length}/${results.length} segments passed`];
  for (const result of failed) lines.push(`FAILED ${result.name} (exit ${result.code}, ${(result.ms / 1000).toFixed(1)}s)`);
  return { ok: failed.length === 0 && results.length > 0, failed, text: lines.join('\n') };
}

function npmCommand() {
  if (process.env.npm_execpath) return { command: process.execPath, prefix: [process.env.npm_execpath], shell: false };
  // Windows can only start npm.cmd through a shell.
  return { command: 'npm', prefix: [], shell: process.platform === 'win32' };
}

function spawnSegment(name, children, env) {
  const npm = npmCommand();
  return new Promise((resolve) => {
    const chunks = [];
    const stdio = ['ignore', 'pipe', 'pipe'];
    // With a shell the command goes in as one string: Node deprecates a shell plus an argument list.
    const child = npm.shell
      ? spawn(`npm run ${name}`, { stdio, shell: true, env })
      : spawn(npm.command, [...npm.prefix, 'run', name], { stdio, env });
    children.add(child);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => {
      children.delete(child);
      resolve({ code: 1, output: `${Buffer.concat(chunks).toString('utf8')}\nFailed to start npm run ${name}: ${error.message}\n` });
    });
    child.on('close', (code, signal) => {
      children.delete(child);
      const output = Buffer.concat(chunks).toString('utf8');
      resolve(signal ? { code: 1, output: `${output}\nnpm run ${name} was terminated by ${signal}\n` } : { code: code ?? 1, output });
    });
  });
}

function parseArgs(argv) {
  const options = { list: false, concurrency: process.env.GFRR_CHECK_CONCURRENCY };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--list') options.list = true;
    else if (argv[index] === '--concurrency') { index += 1; options.concurrency = argv[index] ?? ''; }
    else throw new Error(`Unknown option ${argv[index]}; supported: --list, --concurrency <n>`);
  }
  return options;
}

// Runs the given segments side by side and prints the result. Shared with the data tier
// (scripts/check-data-tier.mjs), which passes a subset of the same segment names.
// `segmentEnv` may return the environment for one segment; by default it inherits this one.
export async function runSegments(names, { concurrency: requested = process.env.GFRR_CHECK_CONCURRENCY, label = 'check:all (parallel)', segmentEnv } = {}) {
  const concurrency = resolveConcurrency(requested);
  const grouped = process.env.GITHUB_ACTIONS === 'true';
  const children = new Set();
  const running = new Set();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      // The buffered output of unfinished segments is lost here, so at least name them.
      console.error(`\n${label}: stopped by ${signal} while running: ${[...running].join(', ') || 'nothing'}`);
      for (const child of children) child.kill(signal);
      process.exit(1);
    });
  }
  console.log(`${label}: ${names.length} segments, ${concurrency} at a time`);
  const startedAt = Date.now();
  const runSegment = async (name) => {
    running.add(name);
    // Printed at once, so a live log shows which segments are in flight if one hangs.
    console.log(`START ${name}`);
    try { return await spawnSegment(name, children, segmentEnv ? segmentEnv(name) : undefined); } finally { running.delete(name); }
  };
  const results = await runPool(names, concurrency, runSegment, (result) => {
    const title = `${result.code === 0 ? 'PASS' : 'FAIL'} ${result.name} (${(result.ms / 1000).toFixed(1)}s)`;
    const body = result.output.endsWith('\n') || result.output === '' ? result.output : `${result.output}\n`;
    process.stdout.write(grouped ? `::group::${title}\n${body}::endgroup::\n` : `\n=== ${title} ===\n${body}`);
  });
  const summary = summarize(results, label);
  // Repeat failed output last, where a reader of a long log looks first.
  for (const result of summary.failed) process.stdout.write(`\n=== FAILED ${result.name}: full output ===\n${result.output}\n`);
  console.log(`\n${summary.text}\nElapsed ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  return summary;
}

export function readCheckAllSegments(packageFile = 'package.json') {
  return parseCheckAllSegments(JSON.parse(fs.readFileSync(packageFile, 'utf8')).scripts?.['check:all']);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const names = readCheckAllSegments();
  if (options.list) { console.log(names.join('\n')); return 0; }
  const summary = await runSegments(names, { concurrency: options.concurrency });
  return summary.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }, (error) => { console.error(error?.stack || error); process.exitCode = 1; });
}
