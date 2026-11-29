// One registry of every daily metric the app can chart or compare, whatever its source.
import * as db from './db.js';
import { dateRange, today, addDays, mean, daysBetween } from './util.js';

const HEALTH = [
  ['sleepHrs', 'Sleep', 'h'], ['deepHrs', 'Deep sleep', 'h'], ['remHrs', 'REM sleep', 'h'],
  ['rhr', 'Resting HR', 'bpm'], ['hrv', 'HRV', 'ms'], ['respRate', 'Respiratory rate', '/min'],
  ['spo2', 'Blood oxygen', '%'], ['wristTempF', 'Sleeping wrist temp', '°F'], ['bodyTempF', 'Body temp', '°F'],
  ['weight', 'Weight', 'lb'], ['bodyFat', 'Body fat', '%'], ['leanMass', 'Lean mass', 'lb'],
  ['steps', 'Steps', ''], ['activeKcal', 'Active energy', 'kcal'], ['exerciseMin', 'Exercise minutes', 'min'],
  ['vo2max', 'VO₂ max', ''], ['bpSys', 'BP systolic', 'mmHg'], ['bpDia', 'BP diastolic', 'mmHg'],
  ['glucose', 'Blood glucose', 'mg/dL'],
];
const NUTRITION = [
  ['calories', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'],
  ['fat', 'Fat', 'g'], ['fiber', 'Fiber', 'g'], ['waterOz', 'Water', 'oz'],
];

export const itemLabel = (it) => it.name + (it.form ? ` (${it.form})` : '');

// Manual body metrics logged in-app override imported ones for the same day.
export function buildIndex() {
  const idx = {
    health: new Map(), nutrition: new Map(), checkin: new Map(), body: new Map(),
    doses: new Map(), recovery: new Map(), workouts: new Map(),
  };
  for (const r of db.all('healthday')) idx.health.set(r.date, r.m);
  for (const r of db.all('nutrition')) idx.nutrition.set(r.date, r);
  for (const r of db.all('checkin')) idx.checkin.set(r.date, r.values || {});
  for (const r of db.all('body')) idx.body.set(r.date, r);
  const push = (map, date, r) => { if (!map.has(date)) map.set(date, []); map.get(date).push(r); };
  for (const r of db.all('dose')) push(idx.doses, r.date, r);
  for (const r of db.all('recovery')) push(idx.recovery, r.date, r);
  for (const r of db.all('workout')) if (r.endTs) push(idx.workouts, r.date, r);
  return idx;
}

export function firstDate() {
  let min = today();
  for (const t of ['healthday', 'nutrition', 'checkin', 'dose', 'recovery', 'workout', 'body'])
    for (const r of db.all(t)) if (r.date && r.date < min) min = r.date;
  return min;
}

// One-sided sets store reps per side (rL / rR) instead of r.
export const isSidedSet = (x) => x.rL != null || x.rR != null;
// Total reps moved in a set (both sides added together for one-sided work).
export const setReps = (x) => (isSidedSet(x) ? (x.rL || 0) + (x.rR || 0) : x.r || 0);
// Reps used for strength estimates: the weaker side sets the limit.
export const setLimitReps = (x) => (isSidedSet(x) ? Math.min(...[x.rL, x.rR].filter((v) => v != null)) : x.r || 0);
export const fmtSet = (x) => `${x.w ?? 'BW'}×${isSidedSet(x) ? `${x.rL ?? '?'}/${x.rR ?? '?'}` : x.r ?? '?'}`;
export const workoutVolume = (w) =>
  (w.entries || []).reduce((s, e) => s + e.sets.reduce((t, x) => t + (x.done && x.w ? x.w * setReps(x) : 0), 0), 0);

export const RM_MAX_REPS = 12;
const rmSet = (x) => x.done && x.w > 0 && setLimitReps(x) >= 1 && setLimitReps(x) <= RM_MAX_REPS;
const keyLabel = (k) => { const t = k.replace(/_[a-z0-9]{3}$/, '').replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

// Stack items for pickers and reports. Deleted items are kept as hidden records; an item
// that was removed outright before that existed is rebuilt from its dose log.
export function stackItems({ withDeleted = false } = {}) {
  const items = db.all('item');
  if (!withDeleted) return items.filter((i) => !i.deleted);
  const known = new Set(items.map((i) => i.id));
  const ghosts = new Map();
  for (const d of db.all('dose')) if (!known.has(d.itemId) && !ghosts.has(d.itemId))
    ghosts.set(d.itemId, { id: d.itemId, name: d.itemName || 'Removed item', form: d.itemForm || '', unit: d.unit || '', deleted: true });
  return [...items, ...ghosts.values()];
}
export const findItem = (id) => stackItems({ withDeleted: true }).find((i) => i.id === id);

// Returns [{ key, label, unit, group, get(date, idx) -> number|null }]
export function metricList() {
  const s = db.settings();
  const out = [];
  // Check-in questions: current ones, then removed ones that still have answers (B7).
  const ciKeys = new Set();
  for (const c of s.checkin) {
    ciKeys.add(c.key);
    out.push({ key: 'checkin.' + c.key, label: c.name + (c.archived ? ' (removed)' : ''), unit: '/10', group: 'Check-in', get: (d, i) => i.checkin.get(d)?.[c.key] ?? null });
  }
  const orphanCi = new Set();
  for (const r of db.all('checkin')) for (const k of Object.keys(r.values || {})) if (!ciKeys.has(k)) orphanCi.add(k);
  for (const k of orphanCi)
    out.push({ key: 'checkin.' + k, label: keyLabel(k) + ' (removed)', unit: '/10', group: 'Check-in', get: (d, i) => i.checkin.get(d)?.[k] ?? null });
  for (const [k, label, unit] of HEALTH)
    out.push({ key: 'health.' + k, label, unit, group: 'Body & sleep', get: (d, i) => i.body.get(d)?.[k] ?? i.health.get(d)?.[k] ?? null });
  for (const [k, label, unit] of NUTRITION)
    out.push({ key: 'nutrition.' + k, label, unit, group: 'Nutrition', get: (d, i) => i.nutrition.get(d)?.[k] ?? i.health.get(d)?.[k] ?? null });
  out.push({ key: 'workout.volume', label: 'Lifting volume', unit: 'lb', group: 'Training', zeroFill: true,
    get: (d, i) => (i.workouts.get(d) || []).reduce((t, w) => t + workoutVolume(w), 0) });
  out.push({ key: 'workout.minutes', label: 'Lifting minutes', unit: 'min', group: 'Training', zeroFill: true,
    get: (d, i) => (i.workouts.get(d) || []).reduce((t, w) => t + (w.durationMin || 0), 0) });
  for (const m of s.modalities)
    out.push({ key: 'recovery.' + m.key, label: m.name + ' minutes', unit: 'min', group: 'Recovery', zeroFill: true,
      get: (d, i) => (i.recovery.get(d) || []).filter((r) => r.modality === m.key).reduce((t, r) => t + (r.durationMin || 0), 0) });
  // Stack items, including deleted ones that still have dose history (B7).
  for (const it of stackItems({ withDeleted: true }))
    out.push({ key: 'dose.' + it.id, label: itemLabel(it) + ' dose' + (it.deleted ? ' (deleted)' : ''), unit: it.unit || '', group: 'Stack', zeroFill: true,
      get: (d, i) => (i.doses.get(d) || []).filter((r) => r.itemId === it.id).reduce((t, r) => t + (r.dose || 0), 0) });
  // Exercise progress: best estimated 1RM that day (Epley). Only weighted sets of 1–12 reps
  // count: the formula is not reliable above that, and bodyweight sets have no load (B6).
  const exNames = new Map();
  for (const w of db.all('workout')) for (const e of w.entries || []) if (e.sets.some(rmSet)) exNames.set(e.exerciseId || e.name, e.name);
  for (const [id, name] of exNames)
    out.push({ key: 'lift.' + id, label: name + ' est. 1RM', unit: 'lb', group: 'Lifts',
      get: (d, i) => {
        let best = null;
        for (const w of i.workouts.get(d) || []) for (const e of w.entries || [])
          if ((e.exerciseId || e.name) === id) for (const x of e.sets)
            if (rmSet(x)) { const est = x.w * (1 + setLimitReps(x) / 30); if (best == null || est > best) best = est; }
        return best;
      } });
  // Lab markers (sparse).
  const markers = new Map();
  for (const l of db.all('lab')) for (const m of l.markers || []) if (m.name && m.value != null) {
    if (!markers.has(m.name)) markers.set(m.name, { unit: m.unit || '', vals: new Map() });
    markers.get(m.name).vals.set(l.date, m.value);
  }
  for (const [name, o] of markers)
    out.push({ key: 'lab.' + name, label: name, unit: o.unit, group: 'Labs', sparse: true, get: (d) => o.vals.get(d) ?? null });
  return out;
}

// Daily values for a metric across [from, to]. zeroFill metrics (doses, sessions) count
// an unlogged day as 0; measured metrics leave it as missing.
export function series(metric, from, to, idx = buildIndex()) {
  return dateRange(from, to).map((date) => {
    let v = metric.get(date, idx);
    if (metric.zeroFill && v == null) v = 0;
    return { date, v };
  });
}
export const values = (metric, from, to, idx) => series(metric, from, to, idx).filter((p) => p.v != null).map((p) => p.v);

// Values of a metric on an arbitrary list of dates. `real` is false when every value is a
// zero-fill (nothing was actually logged).
export function valuesOn(metric, dates, idx) {
  const vals = []; let real = false;
  for (const d of dates) {
    let v = metric.get(d, idx);
    if (v != null && !(metric.zeroFill && v === 0)) real = true;
    if (metric.zeroFill && v == null) v = 0;
    if (v != null) vals.push(v);
  }
  return { vals, real };
}

export function rolling(points, n = 7) {
  return points.map((p, i) => {
    const win = points.slice(Math.max(0, i - n + 1), i + 1).filter((x) => x.v != null).map((x) => x.v);
    return { date: p.date, v: win.length >= Math.min(3, n) ? mean(win) : null };
  });
}

// Does this metric have at least one real (non-zero-filled) data point in range?
export function hasData(metric, from, to, idx) {
  for (const d of dateRange(from, to)) { const v = metric.get(d, idx); if (v != null && !(metric.zeroFill && v === 0)) return true; }
  return false;
}

// Stretches of continuous use of an item (B9). A break longer than `gapDays` between doses
// ends one stretch and starts another, so time off the item is not counted as time on it.
export const DEFAULT_GAP_DAYS = 7;
export function itemSpans(itemId, gapDays = DEFAULT_GAP_DAYS) {
  const ds = [...new Set(db.all('dose').filter((d) => d.itemId === itemId).map((d) => d.date))].sort();
  const spans = [];
  for (const d of ds) {
    const cur = spans[spans.length - 1];
    if (cur && daysBetween(cur.to, d) <= gapDays) { cur.to = d; cur.doseDays++; }
    else spans.push({ from: d, to: d, doseDays: 1 });
  }
  return spans;
}
// Every date inside those stretches, optionally dropping the first `skip` days of each.
export function itemDates(itemId, gapDays, skip = 0) {
  return itemSpans(itemId, gapDays).flatMap((sp) => { const f = addDays(sp.from, skip); return f > sp.to ? [] : dateRange(f, sp.to); });
}
export { addDays };
