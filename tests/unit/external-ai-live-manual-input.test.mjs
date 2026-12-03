import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../scripts/build-external-ai-manual-input.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('../../data/radar-data.json', import.meta.url));
const pages = 'https://ctmaomao.github.io/gfrr-auto-update-site/data/radar-data.json';
const edge = 'https://radar.gfrfinradar.uk/data/radar-data.json';
const output = 'manual-artifacts/external-ai/manual-input-latest.json';

function run(t, url, responseSource, { noWrite = false, rejectFetch = false } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gfrr-live-radar-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const preload = `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    const timer = globalThis.setTimeout;
    globalThis.setTimeout = (fn, delay, ...args) => timer(fn, delay === 15000 ? 30 : delay, ...args);
    let calls = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(++calls, 1);
      assert.equal(url, ${JSON.stringify(url)});
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Accept, 'application/json');
      assert.ok(options.signal instanceof AbortSignal);
      ${responseSource}
    };
    process.on('exit', () => assert.equal(calls, ${rejectFetch ? 0 : 1}));
  `;
  const result = spawnSync(process.execPath, [
    '--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
    cli, '--source-url', url, '--compact',
  ], { cwd, encoding: 'utf8', timeout: 5000 });
  assert.ifError(result.error);
  assert.equal(result.status, noWrite ? 1 : 0, result.stderr);
  assert.equal(fs.existsSync(path.join(cwd, output)), !noWrite);
  return noWrite ? result.stderr : JSON.parse(fs.readFileSync(path.join(cwd, output), 'utf8'));
}

for (const url of [pages, edge]) {
  test('bounded manual CLI accepts the fixed snapshot at ' + new URL(url).hostname, t => {
    const artifact = run(t, url, `return new Response(readFileSync(${JSON.stringify(fixture)}));`);
    assert.equal(artifact.source.type, 'allowed_live_url');
    assert.equal(artifact.source.url, url);
    assert.equal(artifact.boundaries.notProductionData, true);
  });
}

const refusals = [
  ['declared oversize', 'return new Response("{}", {headers: {"content-length": "2097153"}});', /body_too_large/],
  ['streamed oversize', 'return new Response(new Uint8Array(2097153));', /body_too_large/],
  ['stalled body', 'return new Response(new ReadableStream({}));', /request_timeout/],
  ['unexpected final URL', 'return {ok: true, status: 200, url: "https://example.invalid/"};', /unexpected_url/],
  ['HTTP error', 'return new Response(null, {status: 503});', /http_error \(HTTP 503\)/],
  ['non-object JSON', 'return new Response("[]");', /allowlisted live radar payload must be a JSON object/],
];
for (const [label, response, error] of refusals) {
  test('bounded manual CLI leaves no artifact for ' + label, t => {
    assert.match(run(t, pages, response, { noWrite: true }), error);
  });
}

test('manual CLI rejects a non-allowlisted URL without fetching or logging it', t => {
  const diagnostic = run(t, pages + '?other=fixture-marker', '', { noWrite: true, rejectFetch: true });
  assert.equal(diagnostic.trim(), 'failed to read radar data: source URL is not allowlisted');
});

test('manual CLI reports invalid JSON without echoing the response body', t => {
  const diagnostic = run(t, pages, 'return new Response("fixture-marker");', { noWrite: true });
  assert.equal(diagnostic.trim(), 'failed to read radar data: allowlisted live radar payload is invalid JSON');
});
