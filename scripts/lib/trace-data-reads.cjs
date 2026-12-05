// Preloaded by scripts/review-data-tier-readers.mjs (node --require). Appends one line to
// GFRR_TRACE_OUT for every file under data/ whose content this process reads through node:fs
// or hands to a child process as an argument, and passes the same preload on to child processes
// that are started with an environment of their own.
// It is a review aid, not part of any gate, and does nothing unless GFRR_TRACE_OUT is set.
const fs = require('node:fs');
const path = require('node:path');

const out = process.env.GFRR_TRACE_OUT;
if (out) {
  const root = path.resolve(process.env.GFRR_TRACE_ROOT || process.cwd());
  const seen = new Set();
  const append = fs.appendFileSync.bind(fs);
  const record = (relative) => {
    if (relative !== 'data' && !relative.startsWith('data/')) return;
    if (seen.has(relative)) return;
    seen.add(relative);
    append(out, `${relative}\n`);
  };
  const note = (target) => {
    try {
      let file;
      if (typeof target === 'string') file = target;
      else if (target instanceof URL) file = require('node:url').fileURLToPath(target);
      else if (Buffer.isBuffer(target)) file = target.toString();
      else return;
      record(path.relative(root, path.resolve(file)).split(path.sep).join('/'));
    } catch { /* tracing must never change what the traced process does */ }
  };
  // A child process that is handed a data path, for example `git show <commit>:data/x.json`
  // or `git log -- data/x.json`, reads that file even though no fs call here does.
  const noteArguments = (value, depth = 0) => {
    try {
      if (typeof value === 'string') {
        for (const match of value.matchAll(/(?:^|[^\w./-])(data\/[\w./-]+)/gu)) record(match[1]);
      } else if (Array.isArray(value) && depth < 2) {
        for (const item of value) noteArguments(item, depth + 1);
      }
    } catch { /* as above */ }
  };
  const wrap = (owner, name) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    owner[name] = function traced(...args) { note(args[0]); return original.apply(this, args); };
    Object.assign(owner[name], original);
  };
  // Content reads only. Listing a directory or testing that a file exists does not depend on
  // what a refresh writes into it; copying a directory does, and is recorded as the directory.
  for (const name of ['readFileSync', 'readFile', 'openSync', 'open', 'createReadStream', 'copyFileSync', 'copyFile', 'cpSync', 'cp']) wrap(fs, name);
  for (const name of ['readFile', 'open', 'copyFile', 'cp']) wrap(fs.promises, name);

  const childProcess = require('node:child_process');
  const preload = `--require ${JSON.stringify(__filename)}`;
  const carry = (env) => {
    if (!env || typeof env !== 'object') return env;
    const options = String(env.NODE_OPTIONS || '');
    return {
      ...env,
      NODE_OPTIONS: options.includes(preload) ? options : `${options} ${preload}`.trim(),
      GFRR_TRACE_OUT: out,
      GFRR_TRACE_ROOT: root,
    };
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
    const original = childProcess[name];
    childProcess[name] = function traced(...args) {
      noteArguments(args);
      const index = args.findIndex((arg) => arg && typeof arg === 'object' && !Array.isArray(arg) && 'env' in arg);
      if (index !== -1) args[index] = { ...args[index], env: carry(args[index].env) };
      return original.apply(this, args);
    };
    Object.assign(childProcess[name], original);
  }
  require('node:module').syncBuiltinESMExports();
}
