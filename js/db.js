// IndexedDB storage with an in-memory cache. All data stays on this device.
// Stores: 'records' (everything, keyed by id, has a `type`), 'files' (lab attachments).
import { uid } from './util.js';

const DB_NAME = 'whole-health';
let idb;
const cache = new Map(); // id -> record
const byType = new Map(); // type -> Map(id -> record)
const listeners = new Set();

function open() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' });
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
const done = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error);
});
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

function index(rec) {
  cache.set(rec.id, rec);
  if (!byType.has(rec.type)) byType.set(rec.type, new Map());
  byType.get(rec.type).set(rec.id, rec);
}
function unindex(id) {
  const rec = cache.get(id);
  if (!rec) return;
  cache.delete(id);
  byType.get(rec.type)?.delete(id);
}

export async function init() {
  idb = await open();
  const all = await reqP(idb.transaction('records').objectStore('records').getAll());
  cache.clear(); byType.clear();
  all.forEach(index);
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

// A deleted record leaves a small tombstone (type '_tomb') so the deletion can sync to other devices.
export const get = (id) => { const r = cache.get(id); return r && r.type !== '_tomb' ? r : undefined; };
export const all = (type) => [...(byType.get(type)?.values() || [])];
export const onChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());

export async function put(rec) {
  if (!rec.id) rec.id = uid();
  rec.updated = Date.now();
  rec._d = 1; // changed on this device, not yet sent to the server
  unindex(rec.id);
  index(rec);
  const tx = idb.transaction('records', 'readwrite');
  tx.objectStore('records').put(rec);
  await done(tx);
  emit();
  return rec;
}
export async function putMany(recs) {
  const tx = idb.transaction('records', 'readwrite');
  const st = tx.objectStore('records');
  for (const rec of recs) {
    if (!rec.id) rec.id = uid();
    rec.updated = Date.now();
    rec._d = 1;
    unindex(rec.id);
    index(rec);
    st.put(rec);
  }
  await done(tx);
  emit();
}
export async function del(id) {
  if (!get(id)) return;
  const tomb = { id, type: '_tomb', updated: Date.now(), _d: 1 };
  unindex(id);
  index(tomb);
  const tx = idb.transaction('records', 'readwrite');
  tx.objectStore('records').put(tomb);
  await done(tx);
  emit();
}

// ---- sync support ----
export const dirty = () => [...cache.values()].filter((r) => r._d);
export async function markAllDirty() {
  const tx = idb.transaction('records', 'readwrite');
  for (const r of cache.values()) { r._d = 1; tx.objectStore('records').put(r); }
  await done(tx);
}
// After a successful upload: clear the flag unless the record changed again meanwhile.
export async function clearDirty(sent) {
  const tx = idb.transaction('records', 'readwrite');
  for (const { id, updated } of sent) {
    const r = cache.get(id);
    if (r && r._d && r.updated === updated) { delete r._d; tx.objectStore('records').put(r); }
  }
  await done(tx);
}
// Apply records that came from the server. Newest edit wins; returns how many changed here.
export async function applyRemote(recs) {
  const tx = idb.transaction('records', 'readwrite');
  let n = 0;
  for (const rec of recs) {
    const local = cache.get(rec.id);
    if (local && (local.updated || 0) > (rec.updated || 0)) continue; // this device has the newer edit
    if (local && local.updated === rec.updated && !local._d) continue; // already have it
    delete rec._d;
    unindex(rec.id);
    index(rec);
    tx.objectStore('records').put(rec);
    n++;
  }
  await done(tx);
  if (n) emit();
  return n;
}

// ---- files (lab PDFs / photos) ----
export async function putFile(file) {
  const rec = { id: uid(), name: file.name, mime: file.type, size: file.size, data: await file.arrayBuffer() };
  const tx = idb.transaction('files', 'readwrite');
  tx.objectStore('files').put(rec);
  await done(tx);
  return { id: rec.id, name: rec.name, mime: rec.mime, size: rec.size };
}
export const getFile = (id) => reqP(idb.transaction('files').objectStore('files').get(id));
export async function delFile(id) {
  const tx = idb.transaction('files', 'readwrite');
  tx.objectStore('files').delete(id);
  await done(tx);
}
const allFiles = () => reqP(idb.transaction('files').objectStore('files').getAll());

// ---- settings ----
export const DEFAULT_CHECKIN = [
  { key: 'congestion', name: 'Nasal congestion', lo: 'clear', hi: 'blocked' },
  { key: 'energy', name: 'Energy', lo: 'drained', hi: 'high' },
  { key: 'mood', name: 'Mood', lo: 'low', hi: 'great' },
  { key: 'soreness', name: 'Soreness / pain', lo: 'none', hi: 'severe' },
  { key: 'stress', name: 'Stress', lo: 'calm', hi: 'maxed' },
];
export const DEFAULT_MODALITIES = [
  { key: 'sauna', name: 'Sauna', icon: '🔥', fields: ['durationMin', 'tempF', 'kind'] },
  { key: 'redlight', name: 'Red light', icon: '🔴', fields: ['durationMin', 'area', 'distanceIn'] },
  { key: 'epsom', name: 'Epsom soak', icon: '🛁', fields: ['durationMin', 'cups', 'tempF'] },
];
export const DEFAULT_ROLLOVER = 3; // 3 AM
export function settings() {
  const s = get('settings') || { id: 'settings', type: 'settings', checkin: DEFAULT_CHECKIN, modalities: DEFAULT_MODALITIES };
  if (s.rolloverHour == null) s.rolloverHour = DEFAULT_ROLLOVER;
  if (s.backupEveryDays == null) s.backupEveryDays = 7;
  if (s.restSec == null) s.restSec = 90;
  if (s.restSound == null) s.restSound = true;
  return s;
}
export const saveSettings = (s) => put(s);

// ---- backup / restore ----
const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;

export async function exportAll() {
  const files = (await allFiles()).map((f) => ({ ...f, data: b64(f.data) }));
  return { app: 'whole-health', version: 1, exported: new Date().toISOString(), records: [...cache.values()].filter((r) => r.type !== '_tomb').map(({ _d, ...r }) => r), files };
}
export async function importAll(data, { replace = false } = {}) {
  if (data?.app !== 'whole-health' || !Array.isArray(data.records)) throw new Error('Not a Whole Health backup file');
  const tx = idb.transaction(['records', 'files'], 'readwrite');
  if (replace) { tx.objectStore('records').clear(); tx.objectStore('files').clear(); }
  const now = Date.now();
  for (const r of data.records) tx.objectStore('records').put({ ...r, updated: now, _d: 1 });
  for (const f of data.files || []) tx.objectStore('files').put({ ...f, data: unb64(f.data) });
  await done(tx);
  await init();
  emit();
}
export async function wipe() {
  const tx = idb.transaction(['records', 'files'], 'readwrite');
  tx.objectStore('records').clear();
  tx.objectStore('files').clear();
  await done(tx);
  cache.clear(); byType.clear();
  emit();
}
