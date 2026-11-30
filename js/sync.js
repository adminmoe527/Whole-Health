// Account + sync. Records are copied to the user's row space on the server so every signed-in
// device shows the same data. The newest edit of a record wins. Works offline: changes queue
// on the device and go up at the next sync.
import * as db from './db.js';

// The publishable key is designed to be public; row-level security on the server limits every
// request to the signed-in user's own rows.
const URL_ = 'https://muazehzfcgukzktkqrvd.supabase.co';
const KEY = 'sb_publishable_wwWi97Yr0H13O7NBSgRi5A_ty8TNB5O';
const LS = 'wh.session', LS_CUR = 'wh.cursor.', LS_LAST = 'wh.lastSync';

const ls = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
};

let session = ls.get(LS);
const state = { status: 'idle', error: '', last: ls.get(LS_LAST) };
const listeners = new Set();
export const onStatus = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const set = (patch) => { Object.assign(state, patch); listeners.forEach((fn) => fn()); };
export const status = () => ({ ...state, signedIn: !!session, email: session?.email || '', pending: session ? db.dirty().length : 0 });
export const signedIn = () => !!session;

async function authCall(path, body) {
  const res = await fetch(URL_ + '/auth/v1/' + path, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.msg || j.error_description || j.message || j.error || 'Sign-in failed (' + res.status + ')');
  return j;
}
function keep(j) {
  session = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user?.id || session?.uid, email: j.user?.email || session?.email };
  ls.set(LS, session);
}
export async function signIn(email, password) {
  keep(await authCall('token?grant_type=password', { email, password }));
  await firstSync();
}
// Returns 'ready' when signed in, or 'confirm' when the server wants the email confirmed first.
export async function signUp(email, password) {
  const j = await authCall('signup', { email, password });
  if (!j.access_token) {
    // invited addresses are confirmed by the server at sign-up, so signing in works straight away
    try { await signIn(email, password); return 'ready'; } catch { return 'confirm'; }
  }
  keep(j);
  await firstSync();
  return 'ready';
}
export function signOut() {
  const s = session;
  session = null; ls.del(LS);
  if (s) fetch(URL_ + '/auth/v1/logout', { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + s.access } }).catch(() => {});
  set({ status: 'idle', error: '' });
}
let refreshing = null;
async function token() {
  if (!session) throw new Error('Not signed in');
  if (Date.now() < session.exp - 60000) return session.access;
  refreshing = refreshing || authCall('token?grant_type=refresh_token', { refresh_token: session.refresh })
    .then(keep)
    .catch((e) => { if (/invalid|not found|revoked|expired/i.test(e.message)) { session = null; ls.del(LS); } throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
  return session.access;
}
async function rest(path, opts = {}) {
  const res = await fetch(URL_ + '/rest/v1/' + path, { ...opts, headers: { apikey: KEY, Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.message || 'Server error ' + res.status); }
  return res.status === 204 ? null : res.json().catch(() => null);
}

// A device signing in for the first time sends everything it already holds.
async function firstSync() {
  if (ls.get(LS_CUR + session.uid) == null) await db.markAllDirty();
  await syncNow();
}

const PAGE = 1000, BATCH = 400;
async function pull() {
  let cursor = ls.get(LS_CUR + session.uid) || '1970-01-01T00:00:00Z', changed = 0;
  for (;;) {
    const rows = await rest(`records?select=id,data,updated_at&updated_at=gt.${encodeURIComponent(cursor)}&order=updated_at.asc&limit=${PAGE}`);
    if (!rows.length) break;
    changed += await db.applyRemote(rows.map((r) => ({ ...r.data, id: r.id })));
    cursor = rows[rows.length - 1].updated_at;
    ls.set(LS_CUR + session.uid, cursor);
    if (rows.length < PAGE) break;
  }
  if (ls.get(LS_CUR + session.uid) == null) ls.set(LS_CUR + session.uid, cursor);
  return changed;
}
async function push() {
  const out = db.dirty();
  for (let i = 0; i < out.length; i += BATCH) {
    const part = out.slice(i, i + BATCH);
    await rest('records?on_conflict=user_id,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(part.map(({ _d, ...r }) => ({ id: r.id, type: r.type, data: r }))) });
    await db.clearDirty(part.map((r) => ({ id: r.id, updated: r.updated })));
  }
  return out.length;
}

let running = null, again = false;
export function syncNow() {
  if (!session) return Promise.resolve();
  if (running) { again = true; return running; }
  set({ status: 'syncing', error: '' });
  running = (async () => {
    try {
      const pulled = await pull(); // newer server edits land first; older local ones are dropped there
      await push();
      const last = new Date().toISOString();
      ls.set(LS_LAST, last);
      set({ status: 'idle', last });
      if (pulled) window.dispatchEvent(new Event('wh:synced'));
    } catch (e) {
      set({ status: 'error', error: navigator.onLine === false ? 'Offline. Changes are saved on this device and will sync later.' : e.message });
    } finally {
      running = null;
      if (again) { again = false; schedule(500); }
    }
  })();
  return running;
}
let timer = null;
function schedule(ms = 2500) { if (!session) return; clearTimeout(timer); timer = setTimeout(syncNow, ms); }

export function start() {
  db.onChange(() => { if (session && db.dirty().length) schedule(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(300); });
  window.addEventListener('online', () => schedule(300));
  if (session) syncNow();
}

// "Erase all data" while signed in must clear the server copy too, or it would sync back.
export async function eraseRemote() {
  if (!session) return;
  await rest('records?id=not.is.null', { method: 'DELETE' });
  ls.del(LS_CUR + session.uid);
}
