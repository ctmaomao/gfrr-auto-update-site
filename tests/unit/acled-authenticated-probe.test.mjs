import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_PROBE, controlRequest, sessionCookie } from '../../scripts/world-order/acled-authenticated-probe.mjs';
import { collectAcledSessionBatch } from '../../scripts/world-order/acled-session-batch.mjs';

const username = 'fixture@example.invalid', password = 'PRIVATE-PASSWORD', token = 'PRIVATE_LOGOUT_TOKEN_1234';
const cookie = `SSESS${'a'.repeat(32)}=PRIVATE_SESSION_123456`;
const safe = `${cookie}; Path=/; Secure; HttpOnly`;
const login = (headers = {}, payload = {}) => new Response(JSON.stringify({ current_user: { uid: '42', name: username },
  logout_token: token, csrf_token: token, ...payload }), { headers: { 'content-type': 'application/json', 'set-cookie': safe, ...headers } });
const run = async fetchImpl => (await collectAcledSessionBatch({ username, password, fetchImpl, timeoutMs: 1000 })).report;
const request = (fetchImpl, timeoutMs = 1000) => controlRequest(AUTH_PROBE.loginUrl, { method: 'POST' }, fetchImpl, timeoutMs);

test('cookies require exact session identity and safe scope; multiple Set-Cookie and Expires commas supported', () => {
  const headers = new Headers(); headers.append('set-cookie', 'other=value; Path=/'); headers.append('set-cookie', `${safe}; Expires=Wed, 01 Jan 2031 00:00:00 GMT`);
  assert.equal(sessionCookie(headers, 0), cookie);
  for (const value of [safe.replace('Secure', 'Secure=no'), safe.replace('HttpOnly', 'SameSite=Lax'), safe.replace('Path=/', 'Path=/user'), `${safe}; Domain=evil.invalid`, `${safe}; Max-Age=0`, `${safe}; Expires=invalid`, `${safe}; Path=/`, safe.replace('SSESS', 'SESS'), safe.replace('PRIVATE_SESSION_123456', 'bad,value')]) {
    assert.throws(() => sessionCookie(new Headers({ 'set-cookie': value })));
  }
  headers.append('set-cookie', safe); assert.throws(() => sessionCookie(headers));
});
test('refused or malformed logins stop after one request and flag a potentially unclosed session', async () => {
  const user = { uid: '42', name: username };
  for (const [response, reason] of [
    [new Response('PRIVATE', { status: 403 }), 'http_not_ok'],
    [new Response(null, { status: 302, headers: { location: 'https://example.invalid' } }), 'http_not_ok'],
    [login({ 'content-type': 'text/html' }), 'login_contract_invalid'],
    [login({}, { current_user: { ...user, uid: '0' } }), 'login_contract_invalid'],
    [login({}, { current_user: { ...user, name: 'wrong' } }), 'login_contract_invalid'],
    [login({ 'set-cookie': 'bad=value' }), 'login_contract_invalid'],
    [new Response('PRIVATE', { headers: { 'content-type': 'application/json' } }), 'login_contract_invalid'],
    ...[undefined, '', 'bad\r\nheader', 42].map(csrf_token => [login({}, { csrf_token }), 'login_contract_invalid']),
    [login({}, { logout_token: 'short' }), 'login_contract_invalid']
  ]) {
    let count = 0; const report = await run(async () => { count++; return response; });
    assert.equal(count, 1); assert.equal(report.reason, reason); assert.equal(report.login, 'unconfirmed');
    assert.equal(report.logout, 'not_attempted'); assert.equal(report.sessionMayRemain, true);
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE/u);
  }
});
test('control responses enforce byte caps, declared length, full deadlines and late cancellation', async () => {
  for (const [response, reason] of [[login({ 'content-length': '65537' }), 'byte_limit'],
    [new Response('x'.repeat(65537)), 'byte_limit'], [login({ 'content-length': '1' }), 'length_mismatch']]) {
    const result = await request(async () => response); assert.equal(result.ok, false); assert.equal(result.reason, reason);
  }
  let resolve, cancelled = 0;
  assert.equal((await request(() => new Promise(r => { resolve = r; }), 10)).reason, 'timeout');
  resolve(new Response(new ReadableStream({ cancel() { cancelled++; } }))); await new Promise(r => setImmediate(r)); assert.equal(cancelled, 1);
  const hung = await request(async () => new Response(new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { cancelled++; } })), 10);
  assert.equal(hung.reason, 'timeout'); assert.equal(cancelled, 2);
});
