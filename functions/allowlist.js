/**
 * The app's own gate: an account may use Astro Karma only when an
 * allowlist/{uid} document exists (added by hand in the Firebase console,
 * see firestore.rules). The connector checks the same document at sign-in,
 * on every call and on every token refresh, so deleting it cuts Claude off too.
 *
 * Answers are kept for a minute to save Firestore reads.
 */
const CACHE_MS = 60 * 1000;

/**
 * @param {object} o
 * @param {import('firebase-admin/firestore').Firestore} o.db
 * @param {string} [o.collection]   tests only
 * @param {() => number} [o.now]
 */
export function createAllowlist({ db, collection = 'allowlist', now = () => Date.now() }) {
  const cache = new Map();
  return {
    async isAllowed(uid) {
      const id = String(uid || '');
      if (!id || id.includes('/')) return false;
      const hit = cache.get(id);
      if (hit && now() - hit.at < CACHE_MS) return hit.ok;
      const ok = (await db.collection(collection).doc(id).get()).exists;
      cache.set(id, { at: now(), ok });
      return ok;
    }
  };
}
