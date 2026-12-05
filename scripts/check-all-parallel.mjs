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

const SEGMENT = /^npm run (\S+)$/u;
const MAX_DEFAULT_CONCURRENCY = 4;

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
    return Math.max(1, Math.min(MAX_DEFAULT_CONCURRENCY, available));
  }
  const value = Number(requested);
  if (!Number.isInteger(value) || value < 1 || value > 64) {
    throw new Error(`Concurrency must be an integer from 1 to 64, got ${JSON.stringify(requested)}`);
  }
  return value;
}

// Results keep the declared order whatever order the segments finish in.
export async function runPool(names, concurrency, runSegment, onResult = () => {}) {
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

export function summarize(results) {
  const failed = results.filter((result) => result.code !== 0);
  const lines = [`check:all (parallel): ${results.length - failed.length}/${results.length} segments passed`];
  for (const result of failed) lines.push(`FAILED ${result.name} (exit ${result.code}, ${(result.ms / 1000).toFixed(1)}s)`);
  return { ok: failed.length === 0 && results.length > 0, failed, text: lines.join('\n') };
}

function npmCommand() {
  if (process.env.npm_execpath) return { command: process.execPath, prefix: [process.env.npm_execpath], shell: false };
  // Windows can only start npm.cmd through a shell.
  return { command: 'npm', prefix: [], shell: process.platform === 'win32' };
}

function spawnSegment(name, children) {
  const npm = npmCommand();
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(npm.command, [...npm.prefix, 'run', name], { stdio: ['ignore', 'pipe', 'pipe'], shell: npm.shell });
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const names = parseCheckAllSegments(JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts?.['check:all']);
  if (options.list) { console.log(names.join('\n')); return 0; }
  const concurrency = resolveConcurrency(options.concurrency);
  const grouped = process.env.GITHUB_ACTIONS === 'true';
  const children = new Set();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { for (const child of children) child.kill(signal); process.exit(1); });
  }
  console.log(`check:all (parallel): ${names.length} segments, ${concurrency} at a time`);
  const startedAt = Date.now();
  const results = await runPool(names, concurrency, (name) => spawnSegment(name, children), (result) => {
    const title = `${result.code === 0 ? 'PASS' : 'FAIL'} ${result.name} (${(result.ms / 1000).toFixed(1)}s)`;
    const body = result.output.endsWith('\n') || result.output === '' ? result.output : `${result.output}\n`;
    process.stdout.write(grouped ? `::group::${title}\n${body}::endgroup::\n` : `\n=== ${title} ===\n${body}`);
  });
  const summary = summarize(results);
  // Repeat failed output last, where a reader of a long log looks first.
  for (const result of summary.failed) process.stdout.write(`\n=== FAILED ${result.name}: full output ===\n${result.output}\n`);
  console.log(`\n${summary.text}\nElapsed ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  return summary.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }, (error) => { console.error(error?.stack || error); process.exitCode = 1; });
}
