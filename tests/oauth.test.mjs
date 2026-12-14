import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createApp } from '../server.mjs';
import { OAuthService, makePkce, b64url } from '../src/oauth.mjs';

// ---- mock Deriv auth + API ------------------------------------------------
// The mock enforces PKCE: the verifier sent to /oauth2/token must hash to the
// challenge sent in the authorization request for that code.
const codes = new Map();      // code -> { challenge, redirectUri }
const tokens = new Map();     // access token -> true
let mock, mockBase;

function startMock() {
  return new Promise((resolve) => {
    mock = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/oauth2/token' && req.method === 'POST') {
        const f = new URLSearchParams(body);
        const rec = codes.get(f.get('code'));
        codes.delete(f.get('code'));
        const challenge = rec && b64url(createHash('sha256').update(f.get('code_verifier') || '').digest());
        if (!rec || challenge !== rec.challenge || f.get('redirect_uri') !== rec.redirectUri || f.get('client_id') !== '4242') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
        const token = `ory_at_${Math.random().toString(36).slice(2)}`;
        tokens.set(token, true);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ access_token: token, expires_in: 3600, token_type: 'Bearer' }));
      }
      if (url.pathname === '/trading/v1/options/accounts') {
        const auth = req.headers.authorization || '';
        const token = auth.replace('Bearer ', '');
        if (!tokens.has(token)) { res.writeHead(401); return res.end('{}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          data: [{ account_id: 'DOT90000001', balance: 1000, currency: 'USD', group: 'row', status: 'active', account_type: 'demo' }],
          meta: { endpoint: '/trading/v1/options/accounts', method: 'GET', timing: 1 },
        }));
      }
      res.writeHead(404); res.end();
    });
    mock.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${mock.address().port}`));
  });
}

let app, server, base;
const REDIRECT = 'http://localhost/auth/callback';

before(async () => {
  mockBase = await startMock();
  const handler = createApp({
    env: { DERIV_APP_ID: '4242', DERIV_AUTH_BASE: mockBase, DERIV_API_BASE: mockBase, DERIV_REDIRECT_URI: REDIRECT },
  });
  server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.close(); mock.close(); });

const noRedirect = { redirect: 'manual' };
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

// Runs /auth/login and returns the state and challenge the app generated.
async function startLogin() {
  const res = await fetch(`${base}/auth/login`, noRedirect);
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location'));
  return {
    state: loc.searchParams.get('state'),
    challenge: loc.searchParams.get('code_challenge'),
    loc,
  };
}

test('login redirects to Deriv with PKCE S256, scope trade and a random state', async () => {
  const { loc, state, challenge } = await startLogin();
  assert.equal(loc.origin + loc.pathname, `${mockBase}/oauth2/auth`);
  assert.equal(loc.searchParams.get('response_type'), 'code');
  assert.equal(loc.searchParams.get('client_id'), '4242');
  assert.equal(loc.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(loc.searchParams.get('scope'), 'trade', 'must not request payment or other scopes');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(state.length >= 32);
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(challenge));
  const again = await startLogin();
  assert.notEqual(again.state, state);
});

test('callback with an unknown state is rejected', async () => {
  const res = await fetch(`${base}/auth/callback?code=whatever&state=not-a-real-state`, noRedirect);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /unknown or expired/);
});

test('full login: code exchanged with PKCE verifier, cookie is httpOnly, token never reaches the browser', async () => {
  const { state, challenge } = await startLogin();
  codes.set('good-code', { challenge, redirectUri: REDIRECT });
  const cb = await fetch(`${base}/auth/callback?code=good-code&state=${state}`, noRedirect);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/#account');
  const setCookie = cb.headers.get('set-cookie');
  assert.match(setCookie, /^fxtra_sid=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.doesNotMatch(setCookie, /ory_at_/);

  const cookie = cookieOf(cb);
  const session = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
  assert.equal(session.authenticated, true);
  assert.equal(session.configured, true);
  assert.ok(!JSON.stringify(session).includes('ory_at_'));

  const acc = await fetch(`${base}/api/accounts`, { headers: { cookie } });
  assert.equal(acc.status, 200);
  const body = await acc.json();
  assert.equal(body.accounts[0].account_id, 'DOT90000001');
  assert.equal(body.accounts[0].account_type, 'demo');
  assert.ok(!JSON.stringify(body).includes('ory_at_'));
});

test('a callback state can be used only once', async () => {
  const { state, challenge } = await startLogin();
  codes.set('once-code', { challenge, redirectUri: REDIRECT });
  const first = await fetch(`${base}/auth/callback?code=once-code&state=${state}`, noRedirect);
  assert.equal(first.status, 302);
  codes.set('once-code-2', { challenge, redirectUri: REDIRECT });
  const replay = await fetch(`${base}/auth/callback?code=once-code-2&state=${state}`, noRedirect);
  assert.equal(replay.status, 400);
});

test('a wrong code verifier is rejected by the token endpoint', async () => {
  const { state } = await startLogin();
  codes.set('bad-verifier-code', { challenge: makePkce().challenge, redirectUri: REDIRECT });
  const res = await fetch(`${base}/auth/callback?code=bad-verifier-code&state=${state}`, noRedirect);
  assert.equal(res.status, 502);
});

test('user cancelling at Deriv shows an error and creates no session', async () => {
  const { state } = await startLogin();
  const res = await fetch(`${base}/auth/callback?error=access_denied&error_description=User+cancelled&state=${state}`, noRedirect);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /User cancelled/);
  assert.equal(res.headers.get('set-cookie'), null);
});

test('no session: accounts are refused and session reports unauthenticated', async () => {
  assert.equal((await (await fetch(`${base}/api/session`)).json()).authenticated, false);
  const res = await fetch(`${base}/api/accounts`);
  assert.equal(res.status, 401);
});

test('logout clears the session on the server and in the cookie', async () => {
  const { state, challenge } = await startLogin();
  codes.set('logout-code', { challenge, redirectUri: REDIRECT });
  const cb = await fetch(`${base}/auth/callback?code=logout-code&state=${state}`, noRedirect);
  const cookie = cookieOf(cb);
  const out = await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie } });
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await fetch(`${base}/api/accounts`, { headers: { cookie } })).status, 401);
});

test('an access token Deriv rejects with 401 forces a new login', async () => {
  const { state, challenge } = await startLogin();
  codes.set('revoke-code', { challenge, redirectUri: REDIRECT });
  const cb = await fetch(`${base}/auth/callback?code=revoke-code&state=${state}`, noRedirect);
  const cookie = cookieOf(cb);
  for (const t of tokens.keys()) tokens.delete(t); // simulate server-side revocation
  const res = await fetch(`${base}/api/accounts`, { headers: { cookie } });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.reauth, true);
  assert.equal((await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()).authenticated, false);
});

test('static files: site is served, server source and dotfiles are not', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/src/engine.js`)).status, 200);
  assert.equal((await fetch(`${base}/server.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/src/oauth.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/.git/config`)).status, 404);
  // Raw request: fetch() would normalise dot segments before sending.
  const raw = (path) => new Promise((resolve, reject) => {
    const port = new URL(base).port;
    import('node:http').then(({ get }) => get({ host: '127.0.0.1', port, path }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject));
  });
  assert.equal(await raw('/..%2fpackage.json'), 404);
  assert.equal(await raw('/%2e%2e%2fpackage.json'), 404);
  assert.equal(await raw('/%2e%2e%2f%2e%2e%2fetc%2fpasswd'), 404);
});

test('without DERIV_APP_ID the login explains what to configure', async () => {
  const h = createApp({ env: {} });
  const s = createServer(h);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const res = await fetch(`http://127.0.0.1:${s.address().port}/auth/login`, noRedirect);
  assert.equal(res.status, 500);
  assert.match(await res.text(), /DERIV_APP_ID/);
  s.close();
});

test('sessions expire on the service clock and are dropped', () => {
  let t = 1_000_000;
  const svc = new OAuthService({ appId: '4242', now: () => t, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'x', expires_in: 60 }) }) });
  const { state } = svc.beginLogin(REDIRECT);
  return svc.completeLogin({ state, code: 'c' }).then(({ sid, expiresAt }) => {
    assert.equal(expiresAt, 1_000_000 + 60_000);
    assert.ok(svc.getSession(sid));
    t += 60_000;
    assert.equal(svc.getSession(sid), null);
  });
});

test('login state expires after 10 minutes', async () => {
  let t = 0;
  const svc = new OAuthService({ appId: '4242', now: () => t, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'x', expires_in: 60 }) }) });
  const { state } = svc.beginLogin(REDIRECT);
  t += 10 * 60 * 1000 + 1;
  await assert.rejects(svc.completeLogin({ state, code: 'c' }), /expired/);
});
