// FxTra server: serves the static site and the Deriv OAuth 2.0 (PKCE) login.
// No dependencies (Node 22+). Run: npm start
//
// Environment:
//   DERIV_APP_ID        required. Your OAuth2 application ID from the Deriv dashboard.
//   DERIV_REDIRECT_URI  optional. Must match a redirect URI registered for the app EXACTLY.
//                       Default: <request origin>/auth/callback
//   PORT                default 8080
//   HOST                default 0.0.0.0

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OAuthService, OAuthError, DEFAULT_AUTH_BASE, DEFAULT_API_BASE } from './src/oauth.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SESSION_COOKIE = 'fxtra_sid';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createApp({ env = process.env, fetchImpl = globalThis.fetch, now } = {}) {
  const oauth = new OAuthService({
    appId: env.DERIV_APP_ID,
    authBase: env.DERIV_AUTH_BASE || DEFAULT_AUTH_BASE,
    apiBase: env.DERIV_API_BASE || DEFAULT_API_BASE,
    fetchImpl,
    now,
  });

  const redirectUriFor = (req) => {
    if (env.DERIV_REDIRECT_URI) return env.DERIV_REDIRECT_URI;
    const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
    return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}/auth/callback`;
  };

  const isSecure = (req) => (req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')) === 'https';

  const readCookie = (req, name) => {
    const raw = req.headers.cookie || '';
    for (const part of raw.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === name) return decodeURIComponent(v.join('='));
    }
    return null;
  };

  const sendJson = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const sendHtml = (res, status, title, message) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
      <body style="font-family:system-ui;background:#0f1420;color:#e7ecf5;padding:40px;max-width:720px">
      <h2>${esc(title)}</h2><p>${esc(message)}</p><p><a style="color:#7ab8ff" href="/">Back to FxTra</a></p></body>`);
  };

  const setSessionCookie = (req, res, sid, expiresAt) => {
    const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    const parts = [`${SESSION_COOKIE}=${encodeURIComponent(sid)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
    if (isSecure(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  };

  const clearSessionCookie = (res) => {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  };

  async function handleApi(req, res, url) {
    const sid = readCookie(req, SESSION_COOKIE);

    if (url.pathname === '/api/session' && req.method === 'GET') {
      const s = oauth.getSession(sid);
      return sendJson(res, 200, {
        configured: oauth.configured,
        authenticated: Boolean(s),
        expiresAt: s ? new Date(s.expiresAt).toISOString() : null,
      });
    }

    if (url.pathname === '/api/accounts' && req.method === 'GET') {
      try {
        const accounts = await oauth.listAccounts(sid);
        return sendJson(res, 200, { accounts });
      } catch (err) {
        if (err instanceof OAuthError) return sendJson(res, err.status, { error: err.message, reauth: err.reauth });
        return sendJson(res, 502, { error: 'Could not reach Deriv' });
      }
    }

    if (url.pathname === '/api/logout' && req.method === 'POST') {
      oauth.logout(sid);
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'Not found' });
  }

  async function handleAuth(req, res, url) {
    if (url.pathname === '/auth/login' && req.method === 'GET') {
      if (!oauth.configured) {
        return sendHtml(res, 500, 'Deriv login is not configured',
          'Set the DERIV_APP_ID environment variable to your Deriv OAuth2 application ID, and register the redirect URI shown in the README, then restart the server.');
      }
      try {
        const { url: authUrl } = oauth.beginLogin(redirectUriFor(req));
        res.writeHead(302, { Location: authUrl, 'Cache-Control': 'no-store' });
        return res.end();
      } catch (err) {
        return sendHtml(res, err.status || 500, 'Login failed', err.message);
      }
    }

    if (url.pathname === '/auth/callback' && req.method === 'GET') {
      try {
        const { sid, expiresAt } = await oauth.completeLogin({
          state: url.searchParams.get('state'),
          code: url.searchParams.get('code'),
          error: url.searchParams.get('error'),
          errorDescription: url.searchParams.get('error_description'),
        });
        setSessionCookie(req, res, sid, expiresAt);
        res.writeHead(302, { Location: '/#account', 'Cache-Control': 'no-store' });
        return res.end();
      } catch (err) {
        const status = err instanceof OAuthError ? err.status : 500;
        return sendHtml(res, status, 'Deriv login failed', err.message);
      }
    }

    return false;
  }

  async function serveStatic(req, res, url) {
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
    if (pathname === '/') pathname = '/index.html';
    const segments = pathname.split('/').filter(Boolean);
    // Hide dotfiles, dependencies and the server source itself.
    if (segments.some((s) => s.startsWith('.') || s === 'node_modules')) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[extname(pathname).toLowerCase()];
    // Only browser assets are served; server-side modules (.mjs) are never exposed.
    if (!type || extname(pathname).toLowerCase() === '.mjs') {
      res.writeHead(404); return res.end('Not found');
    }
    const file = resolve(ROOT, '.' + normalize(pathname));
    if (!file.startsWith(ROOT + '/')) { res.writeHead(403); return res.end(); }
    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://internal');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (url.pathname.startsWith('/auth/')) {
        const handled = await handleAuth(req, res, url);
        if (handled !== false) return;
        res.writeHead(404); return res.end('Not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return await serveStatic(req, res, url);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal error' });
    }
  };
}

// Start when run directly (not when imported by tests).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || '0.0.0.0';
  if (!process.env.DERIV_APP_ID) console.warn('DERIV_APP_ID is not set: the Deriv login is disabled until it is.');
  createServer(createApp()).listen(port, host, () => console.log(`FxTra listening on http://${host}:${port}`));
}
