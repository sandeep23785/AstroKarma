/**
 * Test helpers: a store over the Firestore emulator.
 *
 * Run through `npm test` in functions/, which starts the emulator and sets
 * FIRESTORE_EMULATOR_HOST. Each store gets its own collection-name prefix, so
 * tests never see each other's charts and need no cleanup.
 */
import { randomUUID } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createStore } from '../store.js';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('These tests need the Firestore emulator. Run them with `npm test` in functions/.');
}

if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-astrokarma' });
export const db = getFirestore();

/** A store with no charts of its own, under `<prefix>users/<uid>/charts`. */
export function makeStore(opts = {}) {
  const prefix = opts.prefix || 't' + randomUUID().replace(/-/g, '') + '_';
  const uid = opts.uid || 'owner-uid';
  const store = createStore({ ...opts, db, prefix, uid });
  store.prefix = prefix;
  return store;
}
