#!/usr/bin/env node
// Decides whether a pull request needs the browser job (ADR-0122 section 2).
//
// The browser job is skipped only when every changed file is on the non-runtime list below:
// files that no page, publish artifact, browser test or staging regression reads. Anything this
// script cannot establish - no pull request, an unreadable diff, an empty change - runs the job.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isAllowedPagesArtifactFile } from './build-pages-artifact.mjs';

// Additions to this list are reviewed like a checker change. Markdown is listed by location on
// purpose: the browser tests read docs/fixtures/*.json, and weekly-reports/ is a published folder.
const NON_RUNTIME_PATTERNS = [
  /^[^/]+\.md$/u,
  /^docs\/.+\.md$/u,
  /^deliverables\/.+\.md$/u,
  /^tests\/unit\//u,
  /^scripts\/check-[^/]+\.mjs$/u,
];

export function isNonRuntimePath(file) {
  if (typeof file !== 'string' || file === '') return false;
  // Git reports forward slashes; a backslash is an odd file name, so it gets the full run.
  if (file.includes('\\')) return false;
  const normalized = file;
  if (normalized.startsWith('/') || normalized.split('/').some((part) => part === '..' || part === '')) return false;
  // Belt and braces: nothing that ships in the site is ever non-runtime, whatever its name.
  if (isAllowedPagesArtifactFile(normalized)) return false;
  return NON_RUNTIME_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function routeChangedFiles(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) {
    return { browser: true, reason: 'the changed files are unknown or empty' };
  }
  const runtime = changedFiles.filter((file) => !isNonRuntimePath(file));
  if (runtime.length > 0) {
    return { browser: true, reason: `${runtime.length} of ${changedFiles.length} changed files can affect the site or its tests, for example ${runtime[0]}` };
  }
  return { browser: false, reason: `all ${changedFiles.length} changed files are documentation, unit tests or check scripts` };
}

// On a pull request the checked-out commit is GitHub's merge of the branch into the base, so the
// difference from its first parent is exactly what the pull request would add to the base.
export function readPullRequestChangedFiles({ eventName = process.env.GITHUB_EVENT_NAME, git = runGit } = {}) {
  if (eventName !== 'pull_request') return null;
  try {
    const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(/\s+/u).slice(1);
    if (parents.length !== 2) return null;
    // Without rename detection a moved file lists both its old and its new path.
    const output = git(['diff', '--name-only', '--no-renames', '-z', parents[0], 'HEAD']);
    return output.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function runGit(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function main() {
  const decision = routeChangedFiles(readPullRequestChangedFiles());
  const line = `browser=${decision.browser}`;
  console.log(`${line} (${decision.reason})`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Browser job: **${decision.browser ? 'run' : 'skipped'}** - ${decision.reason}.\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
