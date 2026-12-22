/**
 * The `mcp` function: the MCP endpoint and the sign-in around it.
 *
 *   POST /mcp                                      MCP (Streamable HTTP, stateless)
 *   GET  /.well-known/oauth-protected-resource[/mcp]
 *   GET  /.well-known/oauth-authorization-server
 *   GET  /oauth/authorize, /oauth/request
 *   POST /oauth/approve, /oauth/deny, /oauth/token
 *
 * The app is served on more than one address (web.app, firebaseapp.com and
 * perhaps a custom domain), and a token is only good on the address it was
 * issued for.
 * So each request works out its own address from the Host that Firebase
 * Hosting forwards, and only addresses in MCP_HOSTS are answered.
 */
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMcpServer } from './tools.js';
import { OAuthError, SCOPE } from './oauth.js';

/**
 * @param {object} deps
 * @param {ReturnType<import('./oauth.js').createOAuth>} deps.oauth
 * @param {(uid: string) => object} deps.storeFor   the signed-in account's own store
 * @param {() => string[]} deps.hosts   addresses this server answers on, e.g. astrokarma-c03bb.web.app
 * @param {boolean} [deps.local]   emulator: plain http and any localhost port
 * @param {(...args: any[]) => void} [deps.logError]
 */
export function createMcpHttpHandler({ oauth, storeFor, hosts, local = false, logError = console.error }) {
  const mcp = createMcpHandler(
    (ctx) => createMcpServer({ store: storeFor(ctx.authInfo.extra.uid) }),
    { onerror: (err) => logError('mcp', err) }
  );

  /** This request's own origin, or null when the host is not one of ours. */
  function baseFor(req) {
    // Firebase Hosting passes the address the client used in these headers.
    const forwarded = String(req.get('x-fh-requested-host') || req.get('x-forwarded-host') || '')
      .split(',')[0].trim();
    const host = (forwarded || String(req.get('host') || '')).toLowerCase();
    const name = host.replace(/:\d+$/, '');
    const isLocal = local && (name === 'localhost' || name === '127.0.0.1');
    if (!isLocal && !hosts().map((h) => h.trim().toLowerCase()).includes(host)) return null;
    const issuer = (isLocal ? 'http://' : 'https://') + host;
    return { issuer, resource: issuer + '/mcp' };
  }

  return async function handle(req, res) {
    res.set('Cache-Control', 'no-store');
    const base = baseFor(req);
    if (!base) return res.status(421).json({ error: 'This address does not serve Astro Karma.' });

    // Behind Hosting the path is as the client sent it.
    const path = String(req.path || '/').replace(/\/+$/, '') || '/';

    try {
      if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
        if (req.method !== 'GET') return methodNotAllowed(res, 'GET');
        return res.status(200).json(oauth.protectedResourceMetadata(base));
      }
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp') {
        if (req.method !== 'GET') return methodNotAllowed(res, 'GET');
        return res.status(200).json(oauth.authorizationServerMetadata(base));
      }
      if (path === '/oauth/authorize') {
        if (req.method !== 'GET') return methodNotAllowed(res, 'GET');
        try {
          const { redirect } = await oauth.authorize(req.query || {}, base);
          return res.redirect(302, redirect);
        } catch (err) {
          // Nowhere safe to send the browser back to: say what went wrong.
          if (!(err instanceof OAuthError)) throw err;
          logError('mcp authorize refused:', err.message, 'client_id', String((req.query || {}).client_id || ''));
          return res.status(400).type('text/plain').send('Cannot connect: ' + err.message);
        }
      }
      if (path === '/oauth/request') {
        if (req.method !== 'GET') return methodNotAllowed(res, 'GET');
        return res.status(200).json(await oauth.describeRequest(String((req.query || {}).request || '')));
      }
      if (path === '/oauth/approve' || path === '/oauth/deny') {
        if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
        const body = jsonBody(req);
        const out = path === '/oauth/approve' ? await oauth.approve(body) : await oauth.deny(body);
        return res.status(200).json(out);
      }
      if (path === '/oauth/token') {
        if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
        return res.status(200).json(await oauth.token(formBody(req), base));
      }
      if (path === '/mcp') return await serveMcp(req, res, base);
      return res.status(404).json({ error: 'Not found.' });
    } catch (err) {
      if (err instanceof OAuthError) {
        return res.status(err.status).json({ error: err.oauth, error_description: err.message });
      }
      logError('mcp ' + path + ' failed', err);
      return res.status(500).json({ error: 'server_error', error_description: 'Something went wrong. Try again.' });
    }
  };

  async function serveMcp(req, res, base) {
    const metadata = base.issuer + '/.well-known/oauth-protected-resource/mcp';
    const match = String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
    const owner = match ? await oauth.verifyAccessToken(match[1].trim(), base) : null;
    if (!owner) {
      const challenge = 'Bearer resource_metadata="' + metadata + '", scope="' + SCOPE + '"' +
        (match ? ', error="invalid_token", error_description="The token is invalid or has expired."' : '');
      res.set('WWW-Authenticate', challenge);
      return res.status(401).json({ error: match ? 'invalid_token' : 'unauthorized', error_description: 'Sign in to use Astro Karma.' });
    }

    const response = await mcp.fetch(toWebRequest(req, base), {
      authInfo: {
        token: match[1].trim(),
        clientId: owner.clientId,
        scopes: [SCOPE],
        expiresAt: owner.expiresAt,
        resource: new URL(base.resource),
        extra: { uid: owner.uid, email: owner.email }
      },
      parsedBody: req.method === 'POST' && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? req.body : undefined
    });

    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key !== 'content-length' && key !== 'transfer-encoding') res.set(key, value);
    });
    res.set('Cache-Control', 'no-store');
    const text = await response.text();
    return res.send(text);
  }
}

function toWebRequest(req, base) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers || {})) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = req.rawBody !== undefined ? req.rawBody
      : typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  }
  return new Request(base.issuer + '/mcp', init);
}

function jsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try {
    return JSON.parse(String(req.rawBody || req.body || '{}'));
  } catch (e) {
    throw new OAuthError('invalid_request', 'The request body must be JSON.');
  }
}

/** /oauth/token is form-encoded (RFC 6749); Cloud Functions parses that into req.body. */
function formBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  return Object.fromEntries(new URLSearchParams(String(req.rawBody || req.body || '')));
}

function methodNotAllowed(res, allow) {
  res.set('Allow', allow);
  return res.status(405).json({ error: 'Use ' + allow + '.' });
}
