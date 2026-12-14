// Deriv OAuth 2.0 (Authorization Code + PKCE) for a public client.
// Runs on the server only: the token exchange and the access token never reach the browser.
// Docs: https://developers.deriv.com/llms/oauth.md
//
// Deriv issues no refresh tokens. When a session expires, the user logs in again.

import { createHash, randomBytes } from 'node:crypto';

export const DEFAULT_AUTH_BASE = 'https://auth.deriv.com';
export const DEFAULT_API_BASE = 'https://api.derivws.com';
// Read-only account access: the accounts list (and balances) needs `trade`.
// `payment` is deliberately not requested, so the token cannot move money.
export const DEFAULT_SCOPE = 'trade';

const PENDING_TTL_MS = 10 * 60 * 1000;

export class OAuthError extends Error {
  constructor(message, { status = 400, reauth = false } = {}) {
    super(message);
    this.status = status;
    this.reauth = reauth;
  }
}

export const b64url = (buf) => Buffer.from(buf).toString('base64url');

// code_verifier: 43 chars from 32 random bytes; challenge = BASE64URL(SHA256(verifier)).
export function makePkce() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export class OAuthService {
  constructor({
    appId,
    authBase = DEFAULT_AUTH_BASE,
    apiBase = DEFAULT_API_BASE,
    scope = DEFAULT_SCOPE,
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
  }) {
    this.appId = appId;
    this.authBase = authBase.replace(/\/$/, '');
    this.apiBase = apiBase.replace(/\/$/, '');
    this.scope = scope;
    this.fetch = fetchImpl;
    this.now = now;
    this.pending = new Map();   // state -> { verifier, redirectUri, createdAt }
    this.sessions = new Map();  // session id -> { token, expiresAt }
  }

  get configured() { return Boolean(this.appId); }

  // Step 1: build the authorization URL and remember state + verifier.
  beginLogin(redirectUri) {
    if (!this.configured) throw new OAuthError('DERIV_APP_ID is not set', { status: 500 });
    this.sweepPending();
    const state = b64url(randomBytes(24));
    const { verifier, challenge } = makePkce();
    this.pending.set(state, { verifier, redirectUri, createdAt: this.now() });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.appId,
      redirect_uri: redirectUri,
      scope: this.scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return { url: `${this.authBase}/oauth2/auth?${params}`, state };
  }

  // Step 2: callback. Validate state (single use), exchange code, create session.
  async completeLogin({ state, code, error, errorDescription }) {
    if (error) throw new OAuthError(`Deriv login was not completed: ${errorDescription || error}`);
    if (!state || !code) throw new OAuthError('Missing state or code in callback');
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || this.now() - pending.createdAt > PENDING_TTL_MS) {
      throw new OAuthError('Login state is unknown or expired. Please try again.');
    }
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.appId,
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier,
    });
    const res = await this.fetch(`${this.authBase}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      throw new OAuthError(`Token exchange failed (${res.status}): ${json.error_description || json.error || 'no access token'}`, { status: 502 });
    }
    const lifetimeMs = Number(json.expires_in) * 1000;
    if (!Number.isFinite(lifetimeMs) || lifetimeMs <= 0) throw new OAuthError('Token response had no valid expires_in', { status: 502 });
    const sid = b64url(randomBytes(32));
    const session = { token: json.access_token, expiresAt: this.now() + lifetimeMs };
    this.sessions.set(sid, session);
    return { sid, expiresAt: session.expiresAt };
  }

  // Returns the live session or null. Expired sessions are removed.
  getSession(sid) {
    if (!sid) return null;
    const s = this.sessions.get(sid);
    if (!s) return null;
    if (s.expiresAt <= this.now()) { this.sessions.delete(sid); return null; }
    return s;
  }

  logout(sid) {
    if (sid) this.sessions.delete(sid);
  }

  // Read-only: options trading accounts (balance, currency, demo/real type, status).
  async listAccounts(sid) {
    const s = this.getSession(sid);
    if (!s) throw new OAuthError('Not logged in', { status: 401 });
    const res = await this.fetch(`${this.apiBase}/trading/v1/options/accounts`, {
      headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json' },
    });
    if (res.status === 401) {
      this.sessions.delete(sid);
      throw new OAuthError('Your Deriv session has expired. Log in again.', { status: 401, reauth: true });
    }
    if (res.status === 403) {
      throw new OAuthError('Deriv refused this request (403). The token may lack the trade scope.', { status: 403 });
    }
    if (!res.ok) throw new OAuthError(`Deriv API error ${res.status}`, { status: 502 });
    const json = await res.json();
    return json.data || [];
  }

  sweepPending() {
    const cutoff = this.now() - PENDING_TTL_MS;
    for (const [k, v] of this.pending) if (v.createdAt < cutoff) this.pending.delete(k);
  }
}
