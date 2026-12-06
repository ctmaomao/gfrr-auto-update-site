// Verifies that files recorded in config/frozen-artifacts.json have not changed.
//
// A frozen artifact is a document or fixture from a finished stage that is kept as a record.
// Its content is locked by SHA-256 instead of by a checker that looks for individual phrases:
// any change at all fails here, and the only way to make one is to update the recorded hash
// in the same change, where a reviewer sees it.
//
//   node scripts/check-frozen-artifacts.mjs            verify
//   node scripts/check-frozen-artifacts.mjs --hash F   print the hash to record for file F
//
// Line endings are normalised to LF before hashing, so a Windows checkout gives the same hash.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FROZEN_ARTIFACTS_PATH = 'config/frozen-artifacts.json';

export function hashContent(buffer) {
  const normalised = Buffer.from(buffer).toString('latin1').replaceAll('\r\n', '\n');
  return createHash('sha256').update(Buffer.from(normalised, 'latin1')).digest('hex');
}

// Returns a list of problems; an empty list means every recorded file is unchanged.
export function verifyFrozenArtifacts(config, { readFile = (file) => fs.readFileSync(path.join(ROOT, file)) } = {}) {
  const problems = [];
  const seen = new Set();
  if (config?.schemaVersion !== 'frozen-artifacts-v1' || !Array.isArray(config.groups)) return ['config is not frozen-artifacts-v1'];
  if (config.groups.length === 0) return ['config lists no groups'];
  for (const group of config.groups) {
    const label = typeof group?.id === 'string' && group.id ? group.id : '(group without id)';
    if (typeof group?.reason !== 'string' || !group.reason.trim()) problems.push(`${label}: a reason is required`);
    const files = group?.files && typeof group.files === 'object' && !Array.isArray(group.files) ? Object.entries(group.files) : [];
    if (files.length === 0) problems.push(`${label}: no files`);
    for (const [file, expected] of files) {
      if (path.isAbsolute(file) || file.includes('\\') || file.split('/').some((part) => part === '..' || part === '.' || part === '')) { problems.push(`${label}: not a repository path: ${file}`); continue; }
      if (seen.has(file)) { problems.push(`${label}: listed twice: ${file}`); continue; }
      seen.add(file);
      if (!/^[a-f0-9]{64}$/u.test(expected || '')) { problems.push(`${label}: no valid hash recorded for ${file}`); continue; }
      let actual;
      try { actual = hashContent(readFile(file)); } catch { problems.push(`${label}: missing or unreadable: ${file}`); continue; }
      if (actual !== expected) problems.push(`${label}: changed: ${file} (recorded ${expected.slice(0, 12)}, now ${actual.slice(0, 12)})`);
    }
  }
  return problems;
}

function main(argv) {
  if (argv[0] === '--hash' && argv[1]) {
    console.log(hashContent(fs.readFileSync(path.join(ROOT, argv[1]))));
    return;
  }
  let config = null;
  try { config = JSON.parse(fs.readFileSync(path.join(ROOT, FROZEN_ARTIFACTS_PATH), 'utf8')); } catch { /* reported below as an invalid config */ }
  const problems = verifyFrozenArtifacts(config);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    console.error(`Frozen artifacts check failed. A frozen file may only change together with its hash in ${FROZEN_ARTIFACTS_PATH}.`);
    console.error('To get the hash to record: node scripts/check-frozen-artifacts.mjs --hash <file>');
    process.exit(1);
  }
  const count = config.groups.reduce((total, group) => total + Object.keys(group.files).length, 0);
  console.log(`Frozen artifacts unchanged (${count} files in ${config.groups.length} groups)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2));
