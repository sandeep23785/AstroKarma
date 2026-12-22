/**
 * Cloud Functions entry point.
 *
 *   mcp   the MCP server for Claude (the Astro Karma connector) and the sign-in
 *         in front of it. Firebase Hosting sends /mcp, /oauth/** and the
 *         /.well-known/oauth-* addresses here (firebase.json). See
 *         functions/README.md.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { defineString } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';

import { createOAuth } from './oauth.js';
import { createMcpHttpHandler } from './mcp.js';
import { createStore } from './store.js';
import { createAllowlist } from './allowlist.js';

/** Region for the function (functions/README.md). */
const REGION = 'asia-south1';

/** Addresses the MCP server answers on. A connector works on the one it was added with. */
const MCP_HOSTS = defineString('MCP_HOSTS', {
  description: 'Hosts the MCP server answers on, comma-separated',
  default: 'astrokarma.sidelab.in,astrokarma-c03bb.web.app,astrokarma-c03bb.firebaseapp.com'
});

/** Hosts an OAuth client_id (a Client ID Metadata Document URL) may be on. */
const MCP_CLIENT_HOSTS = defineString('MCP_CLIENT_HOSTS', {
  description: 'Hosts allowed to serve OAuth client metadata documents, comma-separated',
  default: 'claude.ai,claude.com'
});

initializeApp();
const db = getFirestore();
const allowlist = createAllowlist({ db });

// One store per signed-in account, kept for the instance so its short chart
// cache is shared between calls. Each store only reaches users/{uid}/charts.
const stores = new Map();
function storeFor(uid) {
  if (!stores.has(uid)) stores.set(uid, createStore({ db, uid }));
  return stores.get(uid);
}

export const mcp = onRequest(
  { region: REGION, cors: false, maxInstances: 3 },
  createMcpHttpHandler({
    oauth: createOAuth({
      db,
      verifyIdToken: (token) => getAuth().verifyIdToken(token),
      isAllowed: allowlist.isAllowed,
      clientHosts: () => MCP_CLIENT_HOSTS.value().split(','),
      log: (...args) => logger.info(...args)
    }),
    storeFor,
    hosts: () => MCP_HOSTS.value().split(','),
    local: process.env.FUNCTIONS_EMULATOR === 'true',
    logError: (...args) => logger.error(...args)
  })
);
