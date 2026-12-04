#!/usr/bin/env node
import { cpSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueKeyFromFilename } from './weekly-issue-identity.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, '_site');
const entries = [
  'index.html',
  'bubble-watch.html',
  'oil-market.html',
  'four-cycles.html',
  'scripts/four-cycles-age.js',
  'weekly-reports.html',
  'reports',
  'weekly-reports',
  'assets',
  'data',
  'realtime',
  'scripts/app.js',
  'scripts/modules',
];

export function isAllowedPagesArtifactFile(relativePath) {
  const normalized = relativePath.replaceAll('\\', '/');
  if (normalized.split('/').some((part) => part.startsWith('.'))) return false;
  if (normalized === 'four-cycles.html' || normalized === 'scripts/four-cycles-age.js') return true;
  if (normalized === 'index.html' || normalized === 'bubble-watch.html' || normalized === 'oil-market.html' || normalized === 'weekly-reports.html' || normalized === 'scripts/app.js') return true;
  if (normalized === 'reports/archive.html' || normalized === 'weekly-reports/index.html') return true;
  const [directory, file, nested] = normalized.split('/');
  if (nested === undefined && (directory === 'reports' || directory === 'weekly-reports') && issueKeyFromFilename(file)) return true;
  if (normalized.startsWith('assets/')) return ['.css', '.svg'].includes(extname(normalized));
  if (normalized.startsWith('data/') || normalized.startsWith('realtime/')) return extname(normalized) === '.json';
  return normalized.startsWith('scripts/modules/') && extname(normalized) === '.js';
}

function validateArtifactTree(directory, base = directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink() || lstatSync(path).isSymbolicLink()) {
      throw new Error(`Pages artifact contains a symbolic link: ${path}`);
    }
    if (entry.isDirectory()) validateArtifactTree(path, base);
    else if (!isAllowedPagesArtifactFile(relative(base, path))) throw new Error(`Forbidden Pages artifact file: ${path}`);
  }
}

export function buildPagesArtifact(candidateOutput) {
  const targetRoot = candidateOutput === undefined ? output : resolve(candidateOutput);
  // Only rebuild the established Pages path. A private candidate target is
  // created exclusively and may never clear or reuse existing files.
  if (candidateOutput === undefined) rmSync(output, { recursive: true, force: true });
  mkdirSync(targetRoot, { recursive: candidateOutput === undefined });
  for (const entry of entries) {
    const source = resolve(root, entry);
    const target = resolve(targetRoot, entry);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true, filter: (src) => !['weekly-reports', 'reports'].includes(entry) || src === source || isAllowedPagesArtifactFile(relative(root, src)) });
  }
  validateArtifactTree(targetRoot);
  console.log(`Prepared Pages artifact: ${targetRoot}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildPagesArtifact();
