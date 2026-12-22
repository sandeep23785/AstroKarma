// The connector's data layer: one person's Astrokarma charts in Firestore,
// through the Admin SDK.
//
// The Admin SDK is not bound by firestore.rules, so this file keeps the same
// limits itself: it only reads and writes users/{uid}/charts/{id} for the uid
// that signed in, and only after oauth.js has found that uid on the allowlist
// (on every call). Every chart written here has exactly the fields the app
// writes (web/src/lib/chartsDb.ts) and validChart() in firestore.rules
// accepts. A field the rules don't list would make the app's own Save fail
// on that chart, so nothing else is ever added.

import { Timestamp } from 'firebase-admin/firestore';
import { STORED_VARGAS, checkLayout, sortHouses } from './astro.js';

export const CHART_FIELDS = ['name', 'date', 'place', 'ascSign', 'houses', 'computed',
  'positions', 'vargas', 'note', 'savedAt', 'createdAt', 'updatedAt'];
export const LIMITS = { name: 200, date: 100, place: 300, note: 500000 };
/** Charts are kept in memory this long between calls, to save Firestore reads. */
const CACHE_MS = 60 * 1000;

export function checkId(id) {
  const s = String(id ?? '').trim();
  if (!s || s.includes('/') || s === '.' || s === '..' || s.length > 200) {
    throw new Error(`"${id}" is not a chart id. Use list_charts to get current ids.`);
  }
  return s;
}

/* Firestore can't hold a list inside a list, so the 12 houses are stored as [{ p: [...] }]. */

export function packHouses(h) {
  const out = [];
  for (let i = 0; i < 12; i++) out.push({ p: [...((h && h[i]) || [])] });
  return out;
}

export function unpackHouses(h) {
  const arr = Array.isArray(h) ? h : [];
  return Array.from({ length: 12 }, (_, i) => (Array.isArray(arr[i]?.p) ? [...arr[i].p] : []));
}

function packVargas(v) {
  const out = {};
  for (const [k, val] of Object.entries(v || {})) out[k] = { ascSign: val.ascSign, houses: packHouses(val.houses) };
  return out;
}

function unpackVargas(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v)) {
    out[k] = { ascSign: Number(val?.ascSign ?? 1), houses: unpackHouses(val?.houses) };
  }
  return out;
}

const toMs = (t) => (t instanceof Timestamp ? t.toMillis() : null);

/** A stored document as the connector works with it (houses unpacked, times in ms). */
export function fromDoc(id, d) {
  return {
    id,
    name: d.name ?? '',
    date: d.date ?? '—',
    place: d.place ?? '',
    ascSign: Number(d.ascSign ?? 1),
    houses: unpackHouses(d.houses),
    computed: !!d.computed,
    positions: d.positions ?? null,
    vargas: unpackVargas(d.vargas),
    note: typeof d.note === 'string' ? d.note : '',
    savedAt: toMs(d.savedAt),
    createdAt: toMs(d.createdAt),
    updatedAt: toMs(d.updatedAt)
  };
}

/** Checks the parts of a chart the connector writes, as firestore.rules and the app do. */
export function checkChart(c) {
  if (typeof c.name !== 'string' || !c.name.trim()) throw new Error('A chart needs a name.');
  for (const f of ['name', 'date', 'place', 'note']) {
    if (typeof c[f] !== 'string') throw new Error(`${f} must be text.`);
    if (c[f].length > LIMITS[f]) throw new Error(`${f} is too long (${c[f].length} characters, the app allows ${LIMITS[f]}).`);
  }
  checkLayout({ ascSign: c.ascSign, houses: c.houses }, 'D1 chart');
  for (const [k, v] of Object.entries(c.vargas || {})) {
    if (!STORED_VARGAS.includes(k)) throw new Error(`"${k}" is not a divisional chart the app has.`);
    checkLayout(v, k + ' chart');
  }
}

/** The stored fields for a chart, minus the times (the caller adds those). */
function storedFields(c) {
  return {
    name: c.name.trim(),
    date: c.date || '—',
    place: c.place || '',
    ascSign: c.ascSign,
    houses: packHouses(sortHouses(c.houses)),
    computed: !!c.computed,
    positions: c.positions ?? null,
    vargas: packVargas(Object.fromEntries(Object.entries(c.vargas || {})
      .map(([k, v]) => [k, { ascSign: v.ascSign, houses: sortHouses(v.houses) }]))),
    note: c.note || ''
  };
}

/**
 * @param {object} o
 * @param {import('firebase-admin/firestore').Firestore} o.db
 * @param {string} o.uid   the signed-in account; every read and write stays under users/{uid}
 * @param {string} [o.prefix]   tests only: a collection-name prefix, so tests don't share data
 * @param {() => number} [o.now]
 */
export function createStore({ db, uid, prefix = '', now = () => Date.now() }) {
  if (!uid || typeof uid !== 'string' || uid.includes('/')) throw new Error('No signed-in account.');
  const charts = db.collection(prefix + 'users').doc(uid).collection('charts');
  let cache = null; // { at, charts }
  const forget = () => { cache = null; };
  const stamp = () => Timestamp.fromMillis(now());

  const api = {
    uid,

    /** Every chart, newest first (the app's order). */
    async listCharts() {
      if (cache && now() - cache.at < CACHE_MS) return cache.charts;
      const snap = await charts.get();
      const list = snap.docs.map((d) => fromDoc(d.id, d.data()))
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
      cache = { at: now(), charts: list };
      return list;
    },

    async getChart(id) {
      const snap = await charts.doc(checkId(id)).get();
      return snap.exists ? fromDoc(snap.id, snap.data()) : null;
    },

    /** Saves a new chart; returns it as stored. */
    async createChart(c) {
      checkChart(c);
      forget();
      const t = stamp();
      const ref = charts.doc();
      const doc = {
        ...storedFields(c),
        savedAt: c.note ? t : null,
        createdAt: t,
        updatedAt: t
      };
      await ref.create(doc);
      return fromDoc(ref.id, doc);
    },

    /**
     * Writes a whole changed chart (the caller merges the change in first).
     * `noteSaved` stamps savedAt, as the app's note Save does.
     */
    async replaceChart(c, { noteSaved = false } = {}) {
      checkChart(c);
      forget();
      const ref = charts.doc(checkId(c.id));
      const t = stamp();
      const update = { ...storedFields(c), updatedAt: t };
      if (noteSaved) update.savedAt = t;
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error(`No chart with id ${c.id}. Use list_charts to get current ids.`);
        tx.update(ref, update);
      });
      return api.getChart(c.id);
    },

    async deleteChart(id) {
      forget();
      await charts.doc(checkId(id)).delete();
    }
  };
  return api;
}
