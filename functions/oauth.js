/**
 * The sign-in Claude uses to reach the MCP server: a small OAuth 2.1
 * authorization server that supports only Client ID Metadata Documents
 * (docs: functions/README.md; the same as the AstroBook and TodoApp connectors).
 *
 *   GET  /.well-known/oauth-authorization-server   metadata
 *   GET  /oauth/authorize    checks the client, sends the browser to /connect
 *                            (the sign-in page) with the request, signed
 *   POST /oauth/approve      { request, idToken }  → { redirect }
 *   POST /oauth/deny         { request }           → { redirect }
 *   POST /oauth/token        authorization_code and refresh_token grants
 *
 * The person signs in on /connect with Firebase Auth (Google), the same as
 * the Astro Karma web app, and only an account with an allowlist/{uid}
 * document (the app's own gate) is let through. Claude
 * gets our own random tokens, never a Google or Firebase one. Only SHA-256
 * hashes of codes and tokens are stored.
 *
 * Firestore, server-only (the rules deny every client):
 *   oauth_config/signing        the key that signs authorize requests, made once
 *   oauth_requests/{hash}       an approved request, so it works only once
 *   oauth_codes/{hash}          a one-time code, 60 seconds
 *   oauth_tokens/{hash}         an access token (1 hour) or refresh token
 *                               (30 days, renewed and rotated on each use)
 *
 * A request travels in the address, signed, so nobody can make this server
 * store anything before the owner has signed in. Tokens from one sign-in share
 * a family: an old refresh token used again after a short grace period cancels
 * the whole family. Expired records are deleted whenever tokens are issued.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const REQUEST_TTL = 10 * 60;
const CODE_TTL = 60;
const ACCESS_TTL = 60 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;
/** How long a replaced refresh token still works, for refreshes that overlap. */
const REFRESH_GRACE = 30;

export const SCOPE = 'charts';

/**
 * @param {object} deps
 * @param {import('firebase-admin/firestore').Firestore} deps.db
 * @param {(token: string) => Promise<{uid: string, email?: string, email_verified?: boolean}>} deps.verifyIdToken
 * @param {(uid: string) => Promise<boolean>} deps.isAllowed   whether allowlist/{uid} exists
 * @param {() => string[]} deps.clientHosts   hosts a client_id URL may be on, e.g. claude.ai
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {() => Date} [deps.now]
 * @param {(...args: any[]) => void} [deps.log]
 */
export function createOAuth({ db, verifyIdToken, isAllowed, clientHosts,
  fetchImpl = fetch, now = () => new Date(), log = () => {} }) {
  const requests = db.collection('oauth_requests');
  const codes = db.collection('oauth_codes');
  const tokens = db.collection('oauth_tokens');
  const signing = db.collection('oauth_config').doc('signing');
  const nowSec = () => Math.floor(now().getTime() / 1000);
  const expiry = (seconds) => new Date(now().getTime() + seconds * 1000);

  /* ---------------------------------------------------------------- *
   * Metadata
   * ---------------------------------------------------------------- */

  function authorizationServerMetadata(base) {
    return {
      issuer: base.issuer,
      authorization_endpoint: base.issuer + '/oauth/authorize',
      token_endpoint: base.issuer + '/oauth/token',
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [SCOPE]
    };
  }

  function protectedResourceMetadata(base) {
    return {
      resource: base.resource,
      resource_name: 'Astro Karma',
      authorization_servers: [base.issuer],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header']
    };
  }

  /* ---------------------------------------------------------------- *
   * Client ID Metadata Documents
   * ---------------------------------------------------------------- */

  const clientCache = new Map();

  /** The client's metadata document, fetched only from an allowed host. */
  async function loadClient(clientId) {
    let url;
    try {
      url = new URL(clientId);
    } catch (e) {
      throw new OAuthError('invalid_client', 'client_id must be the URL of a client metadata document.');
    }
    const hosts = clientHosts().map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !hosts.includes(url.hostname.toLowerCase())) {
      throw new OAuthError('invalid_client', 'This server only accepts clients from ' + hosts.join(', ') +
        '. Got ' + url.host + '.');
    }

    const cached = clientCache.get(clientId);
    if (cached && cached.until > Date.now()) return cached.doc;

    let doc;
    try {
      const res = await fetchImpl(clientId, {
        redirect: 'error',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.length > 64 * 1024) throw new Error('document too large');
      doc = JSON.parse(text);
    } catch (err) {
      throw new OAuthError('invalid_client', 'Could not read the client metadata document (' + err.message + ').');
    }
    if (!doc || doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) {
      throw new OAuthError('invalid_client', 'The client metadata document is not valid for ' + clientId + '.');
    }
    clientCache.set(clientId, { doc, until: Date.now() + 10 * 60 * 1000 });
    return doc;
  }

  /* ---------------------------------------------------------------- *
   * Signed requests
   * ---------------------------------------------------------------- */

  let signingKey = null;

  async function getSigningKey() {
    if (signingKey) return signingKey;
    signingKey = await db.runTransaction(async (tx) => {
      const snap = await tx.get(signing);
      if (snap.exists) return snap.get('key');
      const key = randomToken();
      tx.create(signing, { key });
      return key;
    });
    return signingKey;
  }

  async function sign(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return data + '.' + createHmac('sha256', await getSigningKey()).update(data).digest('base64url');
  }

  /* ---------------------------------------------------------------- *
   * /oauth/authorize
   * ---------------------------------------------------------------- */

  /**
   * Checks the request, signs it, and answers where to send the browser:
   * the sign-in page, or back to the client with an error. Problems with
   * the client or redirect URI can't be sent back, so they throw.
   */
  async function authorize(query, base) {
    const clientId = str(query.client_id);
    const redirectUri = str(query.redirect_uri);
    if (!clientId) throw new OAuthError('invalid_request', 'client_id is required.');
    const client = await loadClient(clientId);
    if (!redirectUri || !redirectAllowed(redirectUri, client.redirect_uris)) {
      throw new OAuthError('invalid_request', 'redirect_uri is not one the client lists.');
    }

    const back = (error, description) => ({
      redirect: withParams(redirectUri, { error, error_description: description, state: query.state, iss: base.issuer })
    });
    if (str(query.response_type) !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported.');
    const challenge = str(query.code_challenge);
    if (!challenge || str(query.code_challenge_method) !== 'S256') {
      return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
    }
    const resource = str(query.resource) || base.resource;
    if (resource !== base.resource) return back('invalid_target', 'This server only issues tokens for ' + base.resource + '.');

    const id = await sign({
      nonce: randomToken(),
      client_id: clientId,
      client_name: str(client.client_name) || new URL(clientId).hostname,
      redirect_uri: redirectUri,
      state: query.state === undefined ? null : String(query.state),
      code_challenge: challenge,
      resource,
      issuer: base.issuer,
      expires: nowSec() + REQUEST_TTL
    });
    return { redirect: base.issuer + '/connect?request=' + encodeURIComponent(id) };
  }

  /** What the sign-in page shows: who is asking and where it goes back to. */
  async function describeRequest(id) {
    const req = await pending(id);
    return {
      client_name: req.client_name,
      client_host: new URL(req.client_id).hostname,
      redirect_host: new URL(req.redirect_uri).host
    };
  }

  async function pending(id) {
    if (!id || typeof id !== 'string') throw new OAuthError('invalid_request', 'This sign-in link is incomplete.');
    const [data, signature] = id.split('.');
    const good = createHmac('sha256', await getSigningKey()).update(data).digest('base64url');
    const req = sameString(signature, good) ? JSON.parse(Buffer.from(data, 'base64url').toString()) : null;
    if (!req || req.expires < nowSec()) {
      throw new OAuthError('invalid_request', 'This sign-in has expired. Start again from Claude.');
    }
    return req;
  }

  /** The owner allowed it: issue a one-time code and send the browser back. */
  async function approve({ request, idToken }) {
    const req = await pending(request);
    let user;
    try {
      user = await verifyIdToken(String(idToken || ''));
    } catch (err) {
      throw new OAuthError('access_denied', 'Your sign-in has expired. Sign in again.', 401);
    }
    const email = String(user.email || '').toLowerCase();
    if (!user.uid || user.email_verified === false || !(await isAllowed(user.uid))) {
      throw new OAuthError('access_denied', (user.email || 'This account') +
        ' is not on the Astro Karma allowlist. Sign out and use the Google account you use for Astro Karma.', 403);
    }

    const code = randomToken();
    await db.runTransaction(async (tx) => {
      const ref = requests.doc(hash(request));
      const snap = await tx.get(ref);
      if (snap.exists) throw new OAuthError('invalid_request', 'This sign-in was already used. Start again from Claude.');
      tx.create(ref, { expires: req.expires, expire_at: new Date(req.expires * 1000) });
      tx.set(codes.doc(hash(code)), {
        uid: user.uid,
        email,
        client_id: req.client_id,
        redirect_uri: req.redirect_uri,
        code_challenge: req.code_challenge,
        resource: req.resource,
        expires: nowSec() + CODE_TTL,
        expire_at: expiry(CODE_TTL)
      });
    });
    log('mcp sign-in approved for', email, 'client', req.client_id);
    return { redirect: withParams(req.redirect_uri, { code, state: req.state, iss: req.issuer }) };
  }

  async function deny({ request }) {
    const req = await pending(request);
    return {
      redirect: withParams(req.redirect_uri, {
        error: 'access_denied', error_description: 'The owner did not allow access.', state: req.state, iss: req.issuer
      })
    };
  }

  /* ---------------------------------------------------------------- *
   * /oauth/token
   * ---------------------------------------------------------------- */

  async function token(body, base) {
    const grant = str(body.grant_type);
    if (grant === 'authorization_code') return exchangeCode(body, base);
    if (grant === 'refresh_token') return refresh(body, base);
    throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  async function exchangeCode(body, base) {
    const code = str(body.code);
    const verifier = str(body.code_verifier);
    if (!code || !verifier) throw new OAuthError('invalid_request', 'code and code_verifier are required.');

    const record = await db.runTransaction(async (tx) => {
      const ref = codes.doc(hash(code));
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      tx.delete(ref); // one use, even if the checks below fail
      return snap.data();
    });
    if (!record || record.expires < nowSec()) throw new OAuthError('invalid_grant', 'The code is invalid or has expired.');
    if (str(body.client_id) !== record.client_id) throw new OAuthError('invalid_grant', 'The code was issued to another client.');
    if (str(body.redirect_uri) !== record.redirect_uri) throw new OAuthError('invalid_grant', 'redirect_uri does not match.');
    if (!sameString(s256(verifier), record.code_challenge)) throw new OAuthError('invalid_grant', 'The PKCE verifier does not match.');
    const resource = str(body.resource) || record.resource;
    if (resource !== record.resource || resource !== base.resource) {
      throw new OAuthError('invalid_target', 'The token can only be for ' + record.resource + '.');
    }
    return issue({ uid: record.uid, email: record.email, client_id: record.client_id, resource });
  }

  async function refresh(body, base) {
    const presented = str(body.refresh_token);
    if (!presented) throw new OAuthError('invalid_request', 'refresh_token is required.');
    const ref = tokens.doc(hash(presented));
    const check = (snap) => {
      const record = snap.exists && snap.get('kind') === 'refresh' ? snap.data() : null;
      if (!record || record.expires < nowSec()) throw new OAuthError('invalid_grant', 'The refresh token is invalid or has expired.');
      if (body.client_id && str(body.client_id) !== record.client_id) {
        throw new OAuthError('invalid_grant', 'The refresh token was issued to another client.');
      }
      if (record.resource !== base.resource) throw new OAuthError('invalid_grant', 'The refresh token is for ' + record.resource + '.');
      return record;
    };

    // Still on the allowlist? Removing allowlist/{uid} cuts its connections off.
    const peek = check(await ref.get());
    if (!(await isAllowed(peek.uid))) throw new OAuthError('invalid_grant', 'This account is no longer allowed.');

    const { record, family, reused } = await db.runTransaction(async (tx) => {
      const record = check(await tx.get(ref));
      const family = record.family || ref.id; // tokens from before families
      const reused = !!record.rotated && nowSec() - record.rotated > REFRESH_GRACE;
      // Replaced, but kept until it expires so that a later reuse is noticed.
      if (!record.rotated) tx.update(ref, { rotated: nowSec(), family });
      return { record, family, reused };
    });
    if (reused) {
      // Two parties hold this connection's tokens: end it for both.
      await deleteAll(tokens.where('family', '==', family));
      log('mcp refresh token reused; connection cancelled for', record.email);
      throw new OAuthError('invalid_grant', 'The refresh token was already used. Connect again.');
    }
    return issue({ ...record, family });
  }

  async function deleteAll(query) {
    const { docs } = await query.get();
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }

  /** Best effort: a failed clean-up must not fail the sign-in. */
  async function deleteExpired() {
    try {
      await Promise.all([requests, codes, tokens].map((c) => deleteAll(c.where('expires', '<', nowSec()).limit(100))));
    } catch (err) {
      log('mcp clean-up failed', err.message);
    }
  }

  async function issue({ uid, email, client_id, resource, family = randomToken() }) {
    const access = randomToken();
    const refreshToken = randomToken();
    const batch = db.batch();
    const common = { uid, email, client_id, resource, family };
    batch.set(tokens.doc(hash(access)), {
      ...common, kind: 'access', expires: nowSec() + ACCESS_TTL, expire_at: expiry(ACCESS_TTL)
    });
    batch.set(tokens.doc(hash(refreshToken)), {
      ...common, kind: 'refresh', expires: nowSec() + REFRESH_TTL, expire_at: expiry(REFRESH_TTL)
    });
    await batch.commit();
    await deleteExpired();
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL,
      refresh_token: refreshToken,
      scope: SCOPE
    };
  }

  /* ---------------------------------------------------------------- *
   * Checking a bearer token on /mcp
   * ---------------------------------------------------------------- */

  /** The token's owner, or null when it is unknown, expired or for another resource. */
  async function verifyAccessToken(presented, base) {
    if (!presented) return null;
    const snap = await tokens.doc(hash(presented)).get();
    if (!snap.exists || snap.get('kind') !== 'access') return null;
    const t = snap.data();
    if (t.expires < nowSec() || t.resource !== base.resource) return null;
    if (!t.uid || !(await isAllowed(t.uid))) return null;
    return { uid: t.uid, email: t.email, clientId: t.client_id, expiresAt: t.expires };
  }

  return {
    authorizationServerMetadata, protectedResourceMetadata,
    authorize, describeRequest, approve, deny, token, verifyAccessToken
  };
}

export class OAuthError extends Error {
  constructor(code, description, status = 400) {
    super(description);
    this.oauth = code;
    this.status = code === 'invalid_client' ? 401 : status;
  }
}

/**
 * Whether `uri` is one the client listed. Loopback redirects (Claude Code)
 * match on any port, as RFC 8252 asks.
 */
export function redirectAllowed(uri, listed) {
  let u;
  try {
    u = new URL(uri);
  } catch (e) {
    return false;
  }
  if (u.hash) return false;
  return listed.some((l) => {
    if (l === uri) return true;
    let r;
    try {
      r = new URL(l);
    } catch (e) {
      return false;
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(r.hostname);
    return loopback && u.protocol === 'http:' && r.protocol === 'http:' &&
      u.hostname === r.hostname && u.pathname === r.pathname && u.search === r.search;
  });
}

function withParams(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  return u.toString();
}

function randomToken() {
  return randomBytes(32).toString('base64url');
}

export function hash(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function s256(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}

function sameString(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function str(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}
