// Lists every leaf that `npm run check:all` executes and writes config/check-manifest.json.
//
//   node scripts/review-check-manifest.mjs            print a summary
//   node scripts/review-check-manifest.mjs --write    regenerate the manifest
//   node scripts/review-check-manifest.mjs --check    fail if the committed manifest lists a
//                                                     different set of leaves than check:all runs
//
// A leaf is one thing that actually runs: a script, a test file, or a syntax-only check.
// Only package.json commands and check-suite groups are expanded. What a leaf starts from
// inside itself (some scripts spawn other scripts or npm) is not listed.
// `nature`, `domain`, `phase`, `guards` and `hints` are read from names and source text. They
// are a first classification to work from, not a verdict (`guards` is listed for text-marker
// and wiring leaves, where the files they assert on are the point); `--check` compares only the set of
// leaves, so editing a checker does not require regenerating this file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSuiteObject } from './review-check-all-coverage.mjs';
import { DATA_TIER_SKIPPED_SEGMENTS, publishSkippedSegments } from './check-data-tier.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST_PATH = 'config/check-manifest.json';
const PHASE_WORDS = ['design', 'scaffold', 'review', 'readiness', 'preflight', 'proposal', 'brief'];
const DOMAINS = [
  ['transport', /transport|tanker|route-level|freight/u],
  ['acled', /acled/u],
  ['gdelt', /gdelt/u],
  ['oil-thermal', /firms|thermal/u],
  ['oil', /oil|odp|wpsr|brent|energy/u],
  ['bubble', /bubble|shiller|capex/u],
  ['world-order', /world-order|sipri/u],
  ['external-ai', /external-ai/u],
  ['search-budget', /tavily|brave|deepseek|budget|search/u],
  ['macro', /macro|fed-|consumer|credit|pressure|four-cycle|weekly-report|market-pricing/u],
  ['frontend', /frontend|dom|display|zh-copy|modules|narrative|thematic|csp/u],
  ['infra', /workflow|node-runtime|syntax|docs|worker|pipeline|data-tier|publish/u]
];

// Leaves that are tools run by check:all, not checks that probe other files' text. The text
// heuristic below mislabels them because their own logic calls .includes() often. Set by hand.
export const NATURE_OVERRIDES = Object.freeze({
  'scripts/build-external-ai-manual-input.mjs': 'behaviour', // builds the ignored analyst input from production data
  'scripts/review-gdelt-cache-health.mjs': 'behaviour', // reviews the three GDELT caches and runs their source code
  'scripts/review-check-manifest.mjs': 'behaviour' // compares this manifest with check:all
});

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(ROOT, file));
const posix = (file) => file.replaceAll('\\', '/').replace(/^\.\//u, '');

// What identifies a leaf: its kind, the file, and any arguments.
export const leafId = (leaf) => [leaf.kind, leaf.target, ...(leaf.args || [])].join(' ');

function tokens(command) {
  return command.trim().split(/\s+/u).filter(Boolean);
}

// Expands one command into leaves. `trail` is the chain of npm script names that led here.
export function expandCommand(command, { scripts, suites, trail = [], seen = new Set() }) {
  const leaves = [];
  for (const part of command.split('&&').map((value) => value.trim()).filter(Boolean)) {
    const words = tokens(part);
    if (words[0] === 'npm' && words[1] === 'run') {
      const rest = words.slice(2).filter((word) => word !== '-s' && word !== '--silent');
      const name = rest[0];
      const extra = rest.slice(1).filter((word) => word !== '--');
      if (!scripts[name] || seen.has(name)) {
        leaves.push({ kind: 'other', target: part, args: [], trail });
        continue;
      }
      const inner = expandCommand(scripts[name], { scripts, suites, trail: [...trail, name], seen: new Set([...seen, name]) });
      leaves.push(...inner.map((leaf) => (extra.length ? { ...leaf, args: [...leaf.args, ...extra] } : leaf)));
      continue;
    }
    if (words[0] === 'node' && posix(words[1] || '') === 'scripts/check-suite.mjs' && suites[words[2]]) {
      for (const member of suites[words[2]]) {
        leaves.push(...expandCommand(`npm run ${member}`, { scripts, suites, trail, seen }));
      }
      continue;
    }
    if (words[0] === 'node' && words[1] === '--check') {
      for (const file of words.slice(2)) leaves.push({ kind: 'syntax', target: posix(file), args: [], trail });
      continue;
    }
    if (words[0] === 'node' && words.includes('--test')) {
      const files = words.slice(1).filter((word) => !word.startsWith('--'));
      const flags = words.slice(1).filter((word) => word.startsWith('--') && word !== '--test');
      for (const file of files) leaves.push({ kind: 'test', target: posix(file), args: flags, trail });
      continue;
    }
    if (words[0] === 'node' && words[1] && !words[1].startsWith('-')) {
      leaves.push({ kind: 'script', target: posix(words[1]), args: words.slice(2), trail });
      continue;
    }
    leaves.push({ kind: 'other', target: part, args: [], trail });
  }
  return leaves;
}

function referencedFiles(source) {
  const found = new Set();
  for (const match of source.matchAll(/['"`]((?:\.\.?\/)*[\w.@-]+(?:\/[\w.@-]+)*\.[a-z0-9]{1,5})['"`]/giu)) {
    const candidate = posix(match[1]).replace(/^(?:\.\.\/)+/u, '');
    if (candidate.includes('/') || /^(?:AGENTS|CLAUDE|DESIGN|README)\.md$|^(?:index|bubble-watch)\.html$|^package\.json$/u.test(candidate)) {
      if (exists(candidate) && fs.statSync(path.join(ROOT, candidate)).isFile()) found.add(candidate);
    }
  }
  return [...found].sort();
}

function importsProductionCode(file, source) {
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/gu)) {
    const target = posix(path.join(path.dirname(file), match[1]));
    const base = path.basename(target);
    if (/^(?:check-|review-)/u.test(base) || /check-script-helpers/u.test(base)) continue;
    return true;
  }
  return false;
}

export function classify(leaf) {
  const names = [...leaf.via, leaf.target].join(' ');
  const domain = DOMAINS.find(([, pattern]) => pattern.test(names))?.[0] || 'general';
  const phase = PHASE_WORDS.find((word) => leaf.via.some((name) => new RegExp(`(?:^|[-:])${word}(?:$|[-:])`, 'u').test(name))) || null;
  if (leaf.kind === 'syntax') return { domain, phase, nature: 'syntax', guards: [], hints: null };
  if (leaf.kind === 'test') return { domain, phase, nature: 'unit-test', guards: [], hints: null };
  if (leaf.kind !== 'script' || !exists(leaf.target)) return { domain, phase, nature: 'unclassified', guards: [], hints: null };
  const source = read(leaf.target);
  const guards = referencedFiles(source).filter((file) => file !== leaf.target);
  const hints = {
    // Every `.includes(` call in the source, so list and set membership tests count too.
    textProbes: source.split('.includes(').length - 1,
    importsProductionCode: importsProductionCode(leaf.target, source),
    startsProcesses: /\bspawnSync\b|\bexecFileSync\b|\bspawn\(/u.test(source),
    readsPackageJson: guards.includes('package.json'),
    readsData: guards.some((file) => /^(?:data|realtime)\//u.test(file))
  };
  // One label per script, most telling first. A script that probes text heavily is labelled
  // by that even if it also runs code; the hints keep the rest visible.
  const readsText = guards.some((file) => /\.(?:md|mjs|js|html|yml|css)$/u.test(file));
  const probesText = hints.textProbes >= 5 && readsText;
  const nature = NATURE_OVERRIDES[leaf.target] ? NATURE_OVERRIDES[leaf.target]
    : probesText && guards.some((file) => file.startsWith('.github/workflows/')) ? 'wiring'
    : probesText ? 'text-marker'
    : hints.readsData ? 'data-contract'
    : hints.importsProductionCode || hints.startsProcesses ? 'behaviour'
    : 'unclassified';
  // The file list is kept only where it is the point: checks that assert on other files' text.
  return { domain, phase, nature, guards: nature === 'text-marker' || nature === 'wiring' ? guards : [], hints };
}

export function buildManifest() {
  const scripts = JSON.parse(read('package.json')).scripts;
  const suites = parseSuiteObject(read('scripts/check-suite.mjs'));
  const segments = scripts['check:all'].split('&&').map((value) => value.trim().replace(/^npm run /u, ''));
  const dataSkipped = new Set(DATA_TIER_SKIPPED_SEGMENTS);
  const publishSkipped = new Set(publishSkippedSegments());
  const byId = new Map();
  for (const segment of segments) {
    for (const leaf of expandCommand(`npm run ${segment}`, { scripts, suites })) {
      const id = leafId(leaf);
      const entry = byId.get(id) || { id, kind: leaf.kind, target: leaf.target, args: leaf.args, via: [], segments: [] };
      const owner = leaf.trail.at(-1);
      if (owner && !entry.via.includes(owner)) entry.via.push(owner);
      if (!entry.segments.includes(segment)) entry.segments.push(segment);
      byId.set(id, entry);
    }
  }
  const executed = new Set([...byId.values()].filter((entry) => entry.kind === 'script').map((entry) => entry.target));
  const leaves = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((entry) => ({
    ...entry,
    runsInDataTier: entry.segments.some((segment) => !dataSkipped.has(segment)),
    runsInPublishTier: entry.segments.some((segment) => !publishSkipped.has(segment)),
    ...classify(entry),
    // A syntax-only check of a file that check:all also executes adds nothing (WP-02).
    ...(entry.kind === 'syntax' ? { alsoExecuted: executed.has(entry.target) } : {}),
    // Set by hand, with a reason, when a leaf only guards material that no longer changes (WP-09).
    frozen: null,
    frozenReason: null
  }));
  return { schemaVersion: 'check-manifest-v1', source: 'node scripts/review-check-manifest.mjs --write', segments, leaves };
}

export function summarize(manifest) {
  const count = (key) => {
    const totals = {};
    for (const leaf of manifest.leaves) totals[leaf[key] ?? 'none'] = (totals[leaf[key] ?? 'none'] || 0) + 1;
    return Object.fromEntries(Object.entries(totals).sort((a, b) => b[1] - a[1]));
  };
  return {
    segments: manifest.segments.length, leaves: manifest.leaves.length, kind: count('kind'), nature: count('nature'), domain: count('domain'), phase: count('phase'),
    syntaxOnlyAlsoExecuted: manifest.leaves.filter((leaf) => leaf.alsoExecuted).length
  };
}

// One leaf per line makes a diff show exactly which leaves changed. Fields that are null or
// an empty list are left out of the file, and so is `id` (see leafId); a reader treats a
// missing field as "none".
export function serialize(manifest) {
  const { leaves, ...head } = manifest;
  const compact = (leaf) => Object.fromEntries(Object.entries(leaf).filter(([key, value]) => key !== 'id' && value !== null && !(Array.isArray(value) && value.length === 0)));
  const lines = leaves.map((leaf) => `  ${JSON.stringify(compact(leaf))}`).join(',\n');
  return `${JSON.stringify(head, null, 1).replace(/\n\}$/u, '')},\n "leaves": [\n${lines}\n ]\n}\n`;
}

function main(argv) {
  const manifest = buildManifest();
  if (argv.includes('--write')) {
    // Keep the hand-set frozen marks of leaves that still exist.
    const previous = exists(MANIFEST_PATH) ? new Map(JSON.parse(read(MANIFEST_PATH)).leaves.map((leaf) => [leafId(leaf), leaf])) : new Map();
    for (const leaf of manifest.leaves) {
      const old = previous.get(leaf.id);
      if (typeof old?.frozen === 'boolean') Object.assign(leaf, { frozen: old.frozen, frozenReason: old.frozenReason ?? null });
    }
    fs.writeFileSync(path.join(ROOT, MANIFEST_PATH), serialize(manifest));
    console.log(`Wrote ${MANIFEST_PATH}: ${manifest.leaves.length} leaves in ${manifest.segments.length} segments`);
    return;
  }
  if (argv.includes('--check')) {
    const committed = JSON.parse(read(MANIFEST_PATH));
    const now = new Set(manifest.leaves.map((leaf) => leaf.id));
    const before = new Set(committed.leaves.map(leafId));
    const added = [...now].filter((id) => !before.has(id));
    const removed = [...before].filter((id) => !now.has(id));
    if (added.length || removed.length) {
      for (const id of added) console.error(`not in manifest: ${id}`);
      for (const id of removed) console.error(`no longer run by check:all: ${id}`);
      console.error(`${MANIFEST_PATH} is out of date. Run: node scripts/review-check-manifest.mjs --write`);
      process.exit(1);
    }
    console.log(`${MANIFEST_PATH} lists all ${now.size} leaves of check:all`);
    return;
  }
  console.log(JSON.stringify(summarize(manifest), null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2));
