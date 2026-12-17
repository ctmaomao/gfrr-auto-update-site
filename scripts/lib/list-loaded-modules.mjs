// Temporary review aid for reduction plan R5 (ADR-0128). Not part of any gate.
// Reads the V8 coverage files that Node writes when NODE_V8_COVERAGE is set and prints the
// repository files that were actually loaded, one per line, between two marker lines.
// It never fails the job: any error ends with exit code 0 and a note.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const BEGIN = 'R5-LOADED-MODULES-BEGIN';
const END = 'R5-LOADED-MODULES-END';

export function loadedRepositoryFiles(coverageDir, root) {
  const loaded = new Set();
  let files = [];
  try {
    files = readdirSync(coverageDir).filter((name) => name.endsWith('.json'));
  } catch {
    return { loaded: [], coverageFiles: 0 };
  }
  for (const name of files) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(coverageDir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const entry of parsed.result || []) {
      if (typeof entry.url !== 'string' || !entry.url.startsWith('file:')) continue;
      let file;
      try {
        file = fileURLToPath(entry.url);
      } catch {
        continue;
      }
      const rel = relative(root, file).split(sep).join('/');
      if (rel.startsWith('..') || rel.startsWith('node_modules/') || rel.includes('/node_modules/')) continue;
      loaded.add(rel);
    }
  }
  return { loaded: [...loaded].sort(), coverageFiles: files.length };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const { loaded, coverageFiles } = loadedRepositoryFiles(process.argv[2] || '', resolve(process.cwd()));
    console.log(`${BEGIN} coverageFiles=${coverageFiles} files=${loaded.length}`);
    for (const file of loaded) console.log(file);
    console.log(END);
  } catch (error) {
    console.log(`${BEGIN} error=${error?.message || error}`);
    console.log(END);
  }
}
