/**
 * The mcp function end to end: discovery, Claude's sign-in, the token
 * exchange, MCP calls with the token, refresh, the allowlist. Firestore is the emulator;
 * Google sign-in and the client metadata fetch are faked.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createOAuth, redirectAllowed } from '../oauth.js';
import { createMcpHttpHandler } from '../mcp.js';
import { db, makeStore } from './helpers.mjs';

const HOST = 'astrokarma.sidelab.in';
const OTHER_HOST = 'astrokarma-c03bb.web.app';
const ORIGIN = 'https://' + HOST;
const CLIENT = 'https://claude.ai/oauth/mcp-client-metadata';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const OWNER_UID = 'owner-uid';

function setup({ clock = { t: Date.now() }, allowed = [OWNER_UID, 'second-uid'] } = {}) {
  const store = makeStore({ uid: OWNER_UID });
  const stores = { [OWNER_UID]: store, 'second-uid': makeStore({ uid: 'second-uid', prefix: store.prefix }) };
  const users = {
    'owner-id-token': { uid: store.uid, email: 'Owner@Example.com', email_verified: true },
    'second-id-token': { uid: 'second-uid', email: 'second@example.com', email_verified: true },
    'stranger-id-token': { uid: 'stranger', email: 'someone@example.com', email_verified: true },
    'unverified-id-token': { uid: OWNER_UID, email: 'Owner@Example.com', email_verified: false }
  };
  const fetched = [];
  const oauth = createOAuth({
    db,
    verifyIdToken: async (t) => {
      if (!users[t]) throw new Error('bad token');
      return users[t];
    },
    isAllowed: async (uid) => allowed.includes(uid),
    clientHosts: () => ['claude.ai'],
    now: () => new Date(clock.t),
    fetchImpl: async (url) => {
      fetched.push(url);
      const docs = {
        [CLIENT]: { client_id: CLIENT, client_name: 'Claude', redirect_uris: [CALLBACK] },
        'https://claude.ai/oauth/claude-code-client-metadata': {
          client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
          client_name: 'Claude Code',
          redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback']
        }
      };
      if (!docs[url]) return new Response('nope', { status: 404 });
      return new Response(JSON.stringify(docs[url]), { status: 200 });
    }
  });
  const handle = createMcpHttpHandler({
    oauth,
    storeFor: (uid) => stores[uid],
    hosts: () => [HOST, OTHER_HOST],
    logError: () => {}
  });

  async function request(method, url, { headers = {}, body, form, host = HOST } = {}) {
    const u = new URL(url, 'https://' + host);
    const h = { host: 'mcp-xyz.a.run.app', 'x-forwarded-host': host, ...headers };
    let raw;
    let parsed;
    if (form) {
      raw = new URLSearchParams(form).toString();
      parsed = Object.fromEntries(new URLSearchParams(raw));
      h['content-type'] = 'application/x-www-form-urlencoded';
    } else if (body !== undefined) {
      raw = JSON.stringify(body);
      parsed = body;
      h['content-type'] = 'application/json';
    }
    const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
    const req = {
      method,
      path: u.pathname,
      query: Object.fromEntries(u.searchParams),
      headers: lower,
      body: parsed,
      rawBody: raw === undefined ? undefined : Buffer.from(raw),
      get: (name) => lower[name.toLowerCase()]
    };
    const res = {
      statusCode: 0, headers: {}, body: undefined, location: undefined,
      set(k, v) { this.headers[k.toLowerCase()] = v; return this; },
      status(c) { this.statusCode = c; return this; },
      type() { return this; },
      json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; },
      redirect(code, loc) { this.statusCode = code; this.location = loc; return this; }
    };
    await handle(req, res);
    return res;
  }

  /** Claude's side of the sign-in: authorize, the owner approves, token. */
  async function connect({ idToken = 'owner-id-token', client = CLIENT, redirect = CALLBACK } = {}) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: client, redirect_uri: redirect, state: 'xyz',
      code_challenge: challenge, code_challenge_method: 'S256', resource: ORIGIN + '/mcp'
    }));
    assert.equal(auth.statusCode, 302, JSON.stringify(auth.body));
    const page = new URL(auth.location);
    assert.equal(page.origin + page.pathname, ORIGIN + '/connect');
    const requestId = page.searchParams.get('request');

    const approved = await request('POST', '/oauth/approve', { body: { request: requestId, idToken } });
    if (approved.statusCode !== 200) return { approved };
    const back = new URL(approved.body.redirect);
    assert.equal(back.searchParams.get('state'), 'xyz');
    assert.equal(back.searchParams.get('iss'), ORIGIN);
    const code = back.searchParams.get('code');

    const tok = await request('POST', '/oauth/token', {
      form: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client, redirect_uri: redirect, resource: ORIGIN + '/mcp' }
    });
    return { requestId, code, verifier, tok, approved };
  }

  async function mcp(token, method, params = {}, host = HOST) {
    const res = await request('POST', '/mcp', {
      host,
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25'
      },
      body: { jsonrpc: '2.0', id: 1, method, params }
    });
    if (res.statusCode !== 200) return res;
    const line = String(res.body).split('\n').find((l) => l.startsWith('data: '));
    res.message = JSON.parse(line ? line.slice(6) : res.body);
    return res;
  }

  return { store, stores, request, connect, mcp, fetched, clock };
}

describe('mcp: discovery', () => {
  it('answers 401 with a pointer to the resource metadata', async () => {
    const { request } = setup();
    const res = await request('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    assert.equal(res.statusCode, 401);
    assert.match(res.headers['www-authenticate'],
      /^Bearer resource_metadata="https:\/\/astrokarma\.sidelab\.in\/\.well-known\/oauth-protected-resource\/mcp"/);
  });

  it('serves both metadata documents for the address it was asked on', async () => {
    const { request } = setup();
    const pr = await request('GET', '/.well-known/oauth-protected-resource/mcp');
    assert.equal(pr.body.resource, ORIGIN + '/mcp');
    assert.deepEqual(pr.body.authorization_servers, [ORIGIN]);

    const as = await request('GET', '/.well-known/oauth-authorization-server');
    assert.equal(as.body.issuer, ORIGIN);
    assert.equal(as.body.client_id_metadata_document_supported, true);
    assert.deepEqual(as.body.token_endpoint_auth_methods_supported, ['none']);
    assert.deepEqual(as.body.code_challenge_methods_supported, ['S256']);
    assert.equal(as.body.registration_endpoint, undefined);

    const other = await request('GET', '/.well-known/oauth-protected-resource', { host: OTHER_HOST });
    assert.equal(other.body.resource, 'https://' + OTHER_HOST + '/mcp');
  });

  it('refuses an address that is not ours', async () => {
    const { request } = setup();
    const res = await request('GET', '/.well-known/oauth-authorization-server', { host: 'evil.example.com' });
    assert.equal(res.statusCode, 421);
  });
});

describe('mcp: sign-in', () => {
  it('connects, then the token reads and writes the charts', async () => {
    const { connect, mcp, store } = setup();
    const { tok } = await connect();
    assert.equal(tok.statusCode, 200, JSON.stringify(tok.body));
    assert.equal(tok.body.token_type, 'Bearer');
    assert.equal(tok.body.expires_in, 3600);
    assert.ok(tok.body.refresh_token);

    const init = await mcp(tok.body.access_token, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' }
    });
    assert.equal(init.message.result.serverInfo.name, 'astrokarma');

    const add = await mcp(tok.body.access_token, 'tools/call', {
      name: 'create_chart', arguments: { name: 'Test chart', lagna: 'Tula', planets: { Shani: 7, Sun: 'Aries' } }
    });
    assert.equal(add.message.result.isError, undefined, JSON.stringify(add.message));
    const all = await store.listCharts();
    assert.deepEqual(all.map((c) => [c.name, c.ascSign, c.houses[6], c.houses[6].length]), [['Test chart', 7, ['Su', 'Sa'], 2]]);
  });

  it('keeps each account to its own charts', async () => {
    const { connect, mcp, store } = setup();
    await store.createChart({ name: 'Owner chart', date: '', place: '', ascSign: 1, houses: Array.from({ length: 12 }, () => []), vargas: {}, note: '' });
    const { tok } = await connect({ idToken: 'second-id-token' });
    assert.equal(tok.statusCode, 200);
    const list = await mcp(tok.body.access_token, 'tools/call', { name: 'list_charts', arguments: {} });
    assert.equal(list.message.result.structuredContent.total, 0);
  });

  it('refuses an account whose email is not verified', async () => {
    const { connect } = setup();
    const { approved } = await connect({ idToken: 'unverified-id-token' });
    assert.equal(approved.statusCode, 403);
  });

  it('shows the sign-in page who is asking and where it goes back to', async () => {
    const { request } = setup();
    const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
    }));
    const id = new URL(auth.location).searchParams.get('request');
    const about = await request('GET', '/oauth/request?request=' + id);
    assert.deepEqual(about.body, { client_name: 'Claude', client_host: 'claude.ai', redirect_host: 'claude.ai' });
  });

  it('refuses an account that is not on the allowlist', async () => {
    const { connect } = setup();
    const { approved } = await connect({ idToken: 'stranger-id-token' });
    assert.equal(approved.statusCode, 403);
    assert.match(approved.body.error_description, /someone@example.com is not on the Astro Karma allowlist/);
  });

  it('works for Claude Code\'s loopback redirect on any port', async () => {
    const { connect } = setup();
    const { tok } = await connect({
      client: 'https://claude.ai/oauth/claude-code-client-metadata',
      redirect: 'http://localhost:53124/callback'
    });
    assert.equal(tok.statusCode, 200);
  });

  it('refuses clients from other hosts and redirects the client does not list', async () => {
    const { request } = setup();
    const other = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: 'https://evil.example.com/client', redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
    }));
    assert.equal(other.statusCode, 400);
    assert.match(other.body, /only accepts clients from claude.ai/);

    const wrongRedirect = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: 'https://evil.example.com/cb',
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
    }));
    assert.equal(wrongRedirect.statusCode, 400);
    assert.match(wrongRedirect.body, /redirect_uri/);
  });

  it('sends PKCE and resource problems back to the client', async () => {
    const { request } = setup();
    const noPkce = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK, state: 's'
    }));
    assert.equal(noPkce.statusCode, 302);
    const back = new URL(noPkce.location);
    assert.equal(back.origin + back.pathname, CALLBACK);
    assert.equal(back.searchParams.get('error'), 'invalid_request');

    const otherResource = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', resource: 'https://other.example/mcp'
    }));
    assert.equal(new URL(otherResource.location).searchParams.get('error'), 'invalid_target');
  });

  it('rejects a wrong PKCE verifier, and a code used twice', async () => {
    const { connect, request } = setup();
    const first = await connect();
    const again = await request('POST', '/oauth/token', {
      form: { grant_type: 'authorization_code', code: first.code, code_verifier: first.verifier, client_id: CLIENT, redirect_uri: CALLBACK }
    });
    assert.equal(again.statusCode, 400);
    assert.equal(again.body.error, 'invalid_grant');
  });

  it('rejects a code whose verifier does not match', async () => {
    const { request } = setup();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK,
      code_challenge: challenge, code_challenge_method: 'S256'
    }));
    const id = new URL(auth.location).searchParams.get('request');
    const ok = await request('POST', '/oauth/approve', { body: { request: id, idToken: 'owner-id-token' } });
    const code = new URL(ok.body.redirect).searchParams.get('code');
    const bad = await request('POST', '/oauth/token', {
      form: { grant_type: 'authorization_code', code, code_verifier: 'wrong-' + verifier, client_id: CLIENT, redirect_uri: CALLBACK }
    });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.body.error_description, /PKCE/);
  });

  it('denying sends access_denied back to the client', async () => {
    const { request } = setup();
    const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK, state: 'abc',
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
    }));
    const id = new URL(auth.location).searchParams.get('request');
    const out = await request('POST', '/oauth/deny', { body: { request: id } });
    const back = new URL(out.body.redirect);
    assert.equal(back.searchParams.get('error'), 'access_denied');
    assert.equal(back.searchParams.get('state'), 'abc');
  });

  it('stores nothing before the owner signs in', async () => {
    const { request } = setup();
    const count = async () => (await db.collection('oauth_requests').count().get()).data().count;
    const before = await count();
    for (let i = 0; i < 3; i++) {
      const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
        response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK,
        code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
      }));
      assert.equal(auth.statusCode, 302);
    }
    assert.equal(await count(), before);
  });

  it('refuses a request that was changed, has expired or was already approved', async () => {
    const clock = { t: Date.now() };
    const { request } = setup({ clock });
    const auth = await request('GET', '/oauth/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256'
    }));
    const id = new URL(auth.location).searchParams.get('request');
    const approve = (r) => request('POST', '/oauth/approve', { body: { request: r, idToken: 'owner-id-token' } });

    const [data, signature] = id.split('.');
    const forged = { ...JSON.parse(Buffer.from(data, 'base64url')), redirect_uri: 'https://evil.example.com/cb' };
    for (const bad of [Buffer.from(JSON.stringify(forged)).toString('base64url') + '.' + signature, data, 'x', '.']) {
      assert.equal((await approve(bad)).statusCode, 400);
    }
    assert.equal((await approve(id)).statusCode, 200);
    assert.equal((await approve(id)).statusCode, 400);

    clock.t += 11 * 60 * 1000;
    assert.equal((await request('GET', '/oauth/request?request=' + id)).statusCode, 400);
  });
});

describe('mcp: tokens', () => {
  const refreshWith = (request, token, client = CLIENT) => request('POST', '/oauth/token', {
    form: { grant_type: 'refresh_token', refresh_token: token, client_id: client }
  });

  it('rotates refresh tokens, and lets two refreshes overlap', async () => {
    const { connect, request, mcp } = setup();
    const { tok } = await connect();
    const both = await Promise.all([1, 2].map(() => refreshWith(request, tok.body.refresh_token)));
    for (const r of both) {
      assert.equal(r.statusCode, 200);
      assert.notEqual(r.body.refresh_token, tok.body.refresh_token);
      assert.equal((await mcp(r.body.access_token, 'tools/list')).message.result.tools.length, 11);
    }
  });

  it('cancels the whole connection when an old refresh token comes back later', async () => {
    const clock = { t: Date.now() };
    const { connect, request, mcp } = setup({ clock });
    const { tok } = await connect();
    const other = await connect();
    const next = await refreshWith(request, tok.body.refresh_token);
    clock.t += 31 * 1000;
    assert.equal((await refreshWith(request, tok.body.refresh_token)).body.error, 'invalid_grant');
    assert.equal((await mcp(next.body.access_token, 'tools/list')).statusCode, 401);
    assert.equal((await refreshWith(request, next.body.refresh_token)).statusCode, 400);
    assert.equal((await mcp(other.tok.body.access_token, 'tools/list')).statusCode, 200, 'other connections stay');
  });

  it('still refreshes a connection made before tokens had families', async () => {
    const { connect, request } = setup();
    const { tok } = await connect();
    const ref = db.collection('oauth_tokens').doc(createHash('sha256').update(tok.body.refresh_token).digest('hex'));
    const { family, ...legacy } = (await ref.get()).data();
    await ref.set(legacy);
    assert.equal((await refreshWith(request, tok.body.refresh_token)).statusCode, 200);
  });

  it('a refresh by the wrong client fails without using up the token', async () => {
    const { connect, request } = setup();
    const { tok } = await connect();
    assert.equal((await refreshWith(request, tok.body.refresh_token, 'https://claude.ai/other')).statusCode, 400);
    assert.equal((await refreshWith(request, tok.body.refresh_token)).statusCode, 200);
  });

  it('deletes expired records when it issues tokens', async () => {
    const { connect } = setup();
    const old = db.collection('oauth_tokens').doc('expired-one');
    await old.set({ kind: 'access', expires: 1 });
    await connect();
    assert.equal((await old.get()).exists, false);
  });

  it('refuses an expired access token, with invalid_token', async () => {
    const clock = { t: Date.now() };
    const { connect, mcp } = setup({ clock });
    const { tok } = await connect();
    clock.t += 61 * 60 * 1000;
    const res = await mcp(tok.body.access_token, 'tools/list');
    assert.equal(res.statusCode, 401);
    assert.match(res.headers['www-authenticate'], /error="invalid_token"/);
  });

  it('refuses a token on an address it was not issued for', async () => {
    const { connect, mcp } = setup();
    const { tok } = await connect();
    const res = await mcp(tok.body.access_token, 'tools/list', {}, OTHER_HOST);
    assert.equal(res.statusCode, 401);
  });

  it('stops working when the account leaves the allowlist', async () => {
    const allowed = [OWNER_UID];
    const { connect, mcp, request } = setup({ allowed });
    const { tok } = await connect();
    allowed.length = 0;
    assert.equal((await mcp(tok.body.access_token, 'tools/list')).statusCode, 401);
    const r = await request('POST', '/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: CLIENT }
    });
    assert.equal(r.body.error, 'invalid_grant');
  });

  it('stores only hashes of codes and tokens', async () => {
    const { connect } = setup();
    const { tok } = await connect();
    const snap = await db.collection('oauth_tokens').doc(tok.body.access_token).get();
    assert.equal(snap.exists, false);
    const hashed = createHash('sha256').update(tok.body.access_token).digest('hex');
    assert.equal((await db.collection('oauth_tokens').doc(hashed).get()).get('kind'), 'access');
  });
});

describe('redirectAllowed', () => {
  it('matches exactly, or loopback on any port', () => {
    assert.equal(redirectAllowed(CALLBACK, [CALLBACK]), true);
    assert.equal(redirectAllowed(CALLBACK + '?x=1', [CALLBACK]), false);
    assert.equal(redirectAllowed('http://127.0.0.1:4000/callback', ['http://127.0.0.1/callback']), true);
    assert.equal(redirectAllowed('http://127.0.0.1:4000/other', ['http://127.0.0.1/callback']), false);
    assert.equal(redirectAllowed('https://localhost:4000/callback', ['http://localhost/callback']), false);
  });
});
