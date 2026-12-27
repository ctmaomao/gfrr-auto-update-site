export const AUTH_PROBE = Object.freeze({ loginUrl: 'https://acleddata.com/user/login?_format=json',
  logoutUrl: 'https://acleddata.com/user/logout?_format=json', controlMaxBytes: 65536, timeoutMs: 15000, requests: 3 });

// Match only documented error messages. Never return server text, headers,
// cookies or identity fields, even if a denial response echoes credentials.
function classifyLoginDenial(bytes, status) {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const message = value && !Array.isArray(value) ? value.message : null;
    if (status === 400 && message === 'Sorry, unrecognized username or password.') return 'credentials_rejected';
    if (status === 403) {
      if (message === 'Consent must be accepted in order to continue using the site when logged in.') return 'consent_required';
      if (message === 'Please fill in all the required fields.') return 'profile_required_fields';
      if (message === 'Access denied') return 'access_denied';
      if (message === 'Invalid URL') return 'invalid_url';
    }
  } catch { /* Unknown/malformed denial content stays undisclosed and denied. */ }
  return 'unclassified_denial';
}

// Deliberately support only a secure Drupal session cookie, not a general cookie jar.
export function sessionCookie(headers, now = Date.now()) {
  const entries = headers.getSetCookie();
  if (entries.length > 20 || entries.join('').length > 16384) throw new Error('cookie_invalid');
  const sessions = entries.filter(value => /^S?SESS/i.test(value));
  if (sessions.length !== 1) throw new Error('cookie_invalid');
  const [pair, ...attributes] = sessions[0].split(';').map(value => value.trim());
  if (!/^SSESS[a-f0-9]{32}=[A-Za-z0-9_-]{16,256}$/u.test(pair)) throw new Error('cookie_invalid');
  const attrs = new Map();
  for (const attribute of attributes) {
    const pos = attribute.indexOf('='), key = (pos < 0 ? attribute : attribute.slice(0, pos)).toLowerCase();
    if (attrs.has(key) || /[\x00-\x1f\x7f]/u.test(attribute)) throw new Error('cookie_invalid');
    attrs.set(key, pos < 0 ? '' : attribute.slice(pos + 1));
  }
  if (attrs.get('secure') !== '' || attrs.get('httponly') !== '' || attrs.get('path') !== '/') throw new Error('cookie_invalid');
  if (attrs.has('domain') && !['acleddata.com', '.acleddata.com'].includes(attrs.get('domain').toLowerCase())) throw new Error('cookie_invalid');
  if (attrs.has('max-age')) {
    if (!/^\d+$/u.test(attrs.get('max-age')) || Number(attrs.get('max-age')) <= 0) throw new Error('cookie_invalid');
  } else if (attrs.has('expires') && !(Date.parse(attrs.get('expires')) > now)) throw new Error('cookie_invalid');
  return pair;
}

// Full-response deadline, including bodies; late responses are cancelled without parsing.
export async function controlRequest(url, options, fetchImpl, timeoutMs, responseKind = 'control') {
  if (!['control', 'html'].includes(responseKind)) throw new Error('response_kind');
  const maxBytes = responseKind === 'html' ? 1048576 : AUTH_PROBE.controlMaxBytes;
  const controller = new AbortController(); let timer, reader, httpStatus = null, receivedBytes = 0, loginFailure;
  const fail = reason => ({ ok: false, reason, httpStatus, receivedBytes, ...(loginFailure ? { loginFailure } : {}) });
  const operation = async () => {
    const response = await fetchImpl(url, { ...options, redirect: 'manual', signal: controller.signal });
    if (controller.signal.aborted) { void response.body?.cancel().catch(() => {}); return fail('timeout'); }
    httpStatus = response.status;
    const denied = ![200, 204].includes(httpStatus);
    // This is the SAME failed login response, not a follow-up probe. Only its
    // bounded JSON body may be classified; redirects, HTML and all other targets
    // still cancel immediately. A diagnosis can never turn a denial into success.
    if (denied) {
      const loginTarget = responseKind === 'control' && url === AUTH_PROBE.loginUrl && options?.method === 'POST';
      if (loginTarget && [400, 401, 403, 429].includes(httpStatus)) {
        loginFailure = httpStatus === 401 ? 'unauthorized' : httpStatus === 429 ? 'rate_limited' : 'unclassified_denial';
        if ([400, 403].includes(httpStatus)
          && (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/json') {
          // Continue through the unchanged byte cap and whole-response deadline.
        } else {
          if ([400, 403].includes(httpStatus)) loginFailure = 'non_json_denial';
          void response.body?.cancel().catch(() => {}); return fail('http_not_ok');
        }
      } else { void response.body?.cancel().catch(() => {}); return fail('http_not_ok'); }
    }
    if (responseKind === 'html' && (httpStatus !== 200
      || (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'text/html')) {
      void response.body?.cancel().catch(() => {}); return fail('not_html');
    }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/u.test(length) || Number(length) > maxBytes)) {
      void response.body?.cancel().catch(() => {}); return fail('byte_limit');
    }
    const chunks = [];
    if (response.body) {
      reader = response.body.getReader();
      while (true) {
        const part = await reader.read();
        if (controller.signal.aborted) return fail('timeout');
        if (part.done) break;
        receivedBytes += part.value.byteLength;
        if (receivedBytes > maxBytes) return fail('byte_limit');
        chunks.push(Buffer.from(part.value));
      }
    }
    if (length !== null && Number(length) !== receivedBytes) return fail('length_mismatch');
    if (denied) {
      loginFailure = classifyLoginDenial(Buffer.concat(chunks), httpStatus);
      return fail('http_not_ok');
    }
    return { ok: true, httpStatus, receivedBytes, headers: response.headers, bytes: Buffer.concat(chunks) };
  };
  try {
    return await Promise.race([operation(), new Promise(resolve => { timer = setTimeout(() => {
      controller.abort(); void reader?.cancel().catch(() => {}); resolve(fail('timeout'));
    }, timeoutMs); })]);
  } catch { return fail('network_or_body_error'); }
  finally { clearTimeout(timer); controller.abort(); void reader?.cancel().catch(() => {}); }
}
