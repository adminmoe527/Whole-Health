// Strength training: 4-day program templates, live set logging, history.
import * as db from '../db.js';
import { h, sheet, field, select, num, today, fmtDate, DOW, weekday, toast, refresh, uid, saveFile } from '../util.js';
import { workoutVolume, fmtSet } from '../metrics.js';

// One-sided moves log left and right reps separately. Explicit flag wins; otherwise inferred from "/ side" or "/ leg".
const isSided = (x) => x.sided ?? /\/\s*(side|leg|arm)\b/i.test(x.reps || x.target || '');
const blankSet = (sided, w = null) => (sided ? { w, rL: null, rR: null, done: false } : { w, r: null, done: false });

const LIB = {
  'Chest': ['Bench press', 'Incline dumbbell press', 'Machine chest press', 'Cable fly', 'Push-up'],
  'Back': ['Lat pulldown', 'Seated cable row', 'Chest-supported row', 'Pull-up', 'Single-arm dumbbell row', 'Face pull'],
  'Shoulders': ['Overhead press', 'Dumbbell shoulder press', 'Lateral raise', 'Rear delt fly'],
  'Arms': ['Barbell curl', 'Dumbbell curl', 'Hammer curl', 'Triceps pushdown', 'Overhead triceps extension'],
  'Legs': ['Back squat', 'Leg press', 'Goblet squat', 'Romanian deadlift', 'Trap-bar deadlift', 'Leg curl', 'Leg extension', 'Hip thrust', 'Walking lunge', 'Split squat', 'Calf raise'],
  'Core': ['Plank', 'Cable crunch', 'Hanging knee raise', 'Pallof press', 'Back extension'],
};
// Programs are per-user data (B1): nothing about any one person's plan lives in the code.
// A program file is { app:'whole-health', kind:'program', program:{ id, name, notes:[{title,text}],
//   days:[{ name, weekday, focus, exercises:[{ name, muscle, sets, reps, load, note, sided }] }] } }.
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export async function seed() {
  if (db.all('exercise').length) return;
  const recs = [];
  // fixed ids, so two devices that each start fresh do not create two copies of the library
  for (const [muscle, names] of Object.entries(LIB)) for (const name of names) recs.push({ id: 'ex:' + slug(name), type: 'exercise', name, muscle });
  await db.putMany(recs);
}
// After a sync, two devices may each have made "Bench press". Keep the one in use, drop unused twins.
export async function dedupeExercises() {
  const used = new Set();
  for (const t of db.all('template')) for (const x of t.exercises || []) used.add(x.exerciseId);
  for (const w of db.all('workout')) for (const e of w.entries || []) used.add(e.exerciseId);
  const groups = new Map();
  for (const e of db.all('exercise')) { const k = e.name.toLowerCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = g.filter((e) => used.has(e.id));
    if (!keep.length) keep.push([...g].sort((a, b) => (a.id < b.id ? -1 : 1))[0]);
    for (const e of g) if (!keep.includes(e)) await db.del(e.id);
  }
}

export async function importProgram(data) {
  const pr = data?.program;
  if (data?.app !== 'whole-health' || data.kind !== 'program' || !pr?.id || !Array.isArray(pr.days)) throw new Error('Not a Whole Health program file');
  const ids = new Map(db.all('exercise').map((e) => [e.name.toLowerCase(), e.id]));
  const recs = [];
  const touched = new Map();
  const idFor = (x) => {
    const name = String(x.name), k = name.toLowerCase();
    // `was` renames an exercise the user already has, so its history carries over
    const wasId = x.was && !ids.has(k) ? ids.get(String(x.was).toLowerCase()) : null;
    if (wasId) { const r = touched.get(wasId) || { ...db.get(wasId) }; r.name = name; touched.set(wasId, r); ids.set(k, wasId); }
    if (!ids.has(k)) { const r = { id: uid(), type: 'exercise', name, muscle: x.muscle || 'Custom' }; ids.set(k, r.id); touched.set(r.id, r); }
    const id = ids.get(k);
    if (safeUrl(x.video)) { const r = touched.get(id) || { ...db.get(id) }; r.video = safeUrl(x.video); touched.set(id, r); }
    return id;
  };
  for (const d of pr.days)
    recs.push({ id: uid(), type: 'template', name: String(d.name || 'Day'), weekday: Number(d.weekday) || 0, focus: d.focus || '', planId: pr.id,
      exercises: (d.exercises || []).map((x) => ({ exerciseId: idFor(x), sets: Number(x.sets) || 1, reps: String(x.reps ?? ''), load: x.load || '', note: x.note || '',
        ...(Number(x.rest) > 0 ? { rest: Number(x.rest) } : {}), ...(x.sided != null ? { sided: !!x.sided } : {}) })) });
  recs.push(...touched.values());
  recs.push({ id: 'program:' + pr.id, type: 'program', planId: pr.id, name: String(pr.name || 'Program'), notes: (pr.notes || []).map((n) => ({ title: String(n.title || ''), text: String(n.text || '') })) });
  // Re-importing the same program replaces its days instead of duplicating them. Generic starter days go too.
  for (const t of db.all('template').filter((x) => x.planId === pr.id || x.starter)) await db.del(t.id);
  await db.putMany(recs);
  return pr.days.length;
}

export function exportProgram() {
  const tpls = templates();
  const known = db.all('program')[0];
  return { app: 'whole-health', kind: 'program', version: 1, program: {
    id: known?.planId || 'program-' + uid(), name: known?.name || 'My program', notes: known?.notes || [],
    days: tpls.map((t) => ({ name: t.name, weekday: t.weekday, focus: t.focus || '',
      exercises: t.exercises.map((x) => { const e = db.get(x.exerciseId); return { name: e?.name || 'Exercise', muscle: e?.muscle || '', sets: x.sets, reps: x.reps, load: x.load || '', note: x.note || '', sided: isSided(x), ...(x.rest ? { rest: x.rest } : {}), ...(e?.video ? { video: e.video } : {}) }; }) })) } };
}

function programFilePicker() {
  const inp = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Program file', onchange: async () => {
    const f = inp.files[0];
    if (!f) return;
    try { const n = await importProgram(JSON.parse(await f.text())); toast(`Program imported · ${n} days`); refresh(); }
    catch (e) { alert('Could not import that file: ' + e.message); }
    inp.value = '';
  } });
  return inp;
}

// ---- form video: a link the user pinned for the exercise, else a YouTube search for it ----
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
export const formVideoUrl = (name, pinned) => safeUrl(pinned) ||
  'https://www.youtube.com/results?search_query=' + encodeURIComponent(String(name).replace(/\s*\([^)]*\)/g, '').trim() + ' proper form');

// ---- rest timer sound: scheduled on the audio clock at the tap, so it does not depend on page timers ----
let audioCtx = null, beepNodes = [];
function cancelBeeps() { for (const o of beepNodes) { try { o.stop(); } catch { /* already stopped */ } } beepNodes = []; }
function scheduleBeeps(inSeconds) {
  cancelBeeps();
  if (!db.settings().restSound) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + Math.max(0, inSeconds);
    for (let i = 0; i < 3; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = i === 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.3);
      g.gain.exponentialRampToValueAtTime(0.5, t0 + i * 0.3 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.3 + 0.22);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + i * 0.3); o.stop(t0 + i * 0.3 + 0.25);
      beepNodes.push(o);
    }
  } catch { /* no audio available */ }
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not supported or denied */ }
}
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

const exName = (id) => db.get(id)?.name || '(removed exercise)';
const templates = () => db.all('template').sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7));
export const activeWorkout = () => db.all('workout').find((w) => !w.endTs);

function lastSets(exerciseId, beforeId) {
  const ws = db.all('workout').filter((w) => w.endTs && w.id !== beforeId).sort((a, b) => b.startTs - a.startTs);
  for (const w of ws) {
    const e = (w.entries || []).find((x) => x.exerciseId === exerciseId);
    const done = e?.sets.filter((s) => s.done);
    if (done?.length) return { date: w.date, sets: done };
  }
  return null;
}

export async function startWorkout(tpl, date = today()) {
  if (activeWorkout()) return toast('Finish the workout in progress first');
  const entries = (tpl?.exercises || []).map((x) => {
    const last = lastSets(x.exerciseId);
    const sided = isSided(x);
    return { exerciseId: x.exerciseId, name: exName(x.exerciseId), target: `${x.sets} × ${x.reps}`, load: x.load || '', note: x.note || '', sided, rest: x.rest || null,
      sets: Array.from({ length: x.sets || 3 }, (_, i) => blankSet(sided, last?.sets[i]?.w ?? last?.sets.at(-1)?.w ?? null)) };
  });
  await db.put({ type: 'workout', date, templateId: tpl?.id || null, name: tpl?.name || 'Custom workout', startTs: Date.now(), entries });
  location.hash = '#train';
  refresh();
}

function exercisePicker(onPick) {
  const exs = db.all('exercise').sort((a, b) => a.name.localeCompare(b.name));
  const q = h('input', { placeholder: 'Search or type a new exercise', type: 'search' });
  const list = h('div', { class: 'card list' });
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    list.replaceChildren(...exs.filter((e) => e.name.toLowerCase().includes(t)).map((e) =>
      h('button', { class: 'list-row', onclick: () => { s.close(); onPick(e); } }, h('span', null, h('strong', null, e.name), h('small', null, e.muscle || '')))));
    if (t && !exs.some((e) => e.name.toLowerCase() === t))
      list.append(h('button', { class: 'list-row', onclick: async () => {
        const e = await db.put({ type: 'exercise', name: q.value.trim(), muscle: 'Custom' }); s.close(); onPick(e);
      } }, h('span', null, h('strong', null, `+ Create “${q.value.trim()}”`))));
  };
  q.addEventListener('input', draw);
  const s = sheet('Choose exercise', h('div', null, q, list));
  draw();
}

// ---- live logging ----
function renderActive(root, w) {
  const save = () => db.put(w);
  const clock = h('span', { class: 'clock' });
  const tick = () => {
    if (!clock.isConnected) return clearInterval(timer);
    const m = Math.floor((Date.now() - w.startTs) / 60000);
    clock.textContent = `${m} min`;
    clock.classList.toggle('over', m > 50);
  };
  const timer = setInterval(tick, 15000);
  setTimeout(tick, 0);
  root.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, w.name), h('small', null, fmtDate(w.date) + ' · target 40–50 min')), clock));
  keepAwake(true);

  // ---- rest timer: starts when a set is ticked, survives re-draws and reloads (end time is stored) ----
  const restFor = (e) => e.rest || db.settings().restSec;
  const bar = h('div', { class: 'restbar', role: 'timer', 'aria-live': 'off', hidden: true });
  const barLabel = h('span', { class: 'rest-label' }), barTime = h('strong', { class: 'rest-time' });
  const setRest = (ei, seconds) => {
    w.rest = { ei, name: w.entries[ei].name, total: seconds, end: Date.now() + seconds * 1000 };
    scheduleBeeps(seconds); save(); drawBar();
  };
  const clearRest = () => { delete w.rest; cancelBeeps(); save(); drawBar(); };
  const nudge = (d) => {
    const e = w.entries[w.rest.ei];
    const total = Math.max(15, w.rest.total + d);
    w.rest.end += (total - w.rest.total) * 1000; w.rest.total = total;
    if (e) { // remember the new rest for this exercise, in this session and in the program
      e.rest = total;
      const tx = db.get(w.templateId)?.exercises.find((x) => x.exerciseId === e.exerciseId);
      if (tx) { tx.rest = total; db.put(db.get(w.templateId)); }
    }
    scheduleBeeps((w.rest.end - Date.now()) / 1000); save(); drawBar();
  };
  bar.append(h('div', { class: 'rest-main' }, barLabel, barTime),
    h('button', { class: 'btn small', 'aria-label': 'Rest 15 seconds less', onclick: () => nudge(-15) }, '−15'),
    h('button', { class: 'btn small', 'aria-label': 'Rest 15 seconds more', onclick: () => nudge(15) }, '+15'),
    h('button', { class: 'btn small', onclick: clearRest }, 'Skip'));
  const drawBar = () => {
    if (!w.rest) { bar.hidden = true; return; }
    bar.hidden = false;
    const left = (w.rest.end - Date.now()) / 1000;
    bar.classList.toggle('go', left <= 0);
    barLabel.textContent = left > 0 ? `Rest · ${w.rest.name}` : `Go · ${w.rest.name}`;
    barTime.textContent = left > 0 ? mmss(Math.ceil(left)) : '+' + mmss(-left);
  };
  const restTick = setInterval(() => { if (!bar.isConnected) { clearInterval(restTick); if (!document.querySelector('.restbar')) keepAwake(false); return; } drawBar(); }, 250);
  drawBar();
  root.append(bar);

  w.entries.forEach((e, ei) => {
    const last = e.exerciseId ? lastSets(e.exerciseId, w.id) : null;
    const rows = h('div', { class: 'sets' });
    const sided = isSided(e);
    // sets logged before L/R existed: carry the single reps value to both sides
    if (sided) for (const x of e.sets) if (x.r != null && x.rL == null && x.rR == null) { x.rL = x.rR = x.r; delete x.r; }
    const drawRows = () => rows.replaceChildren(
      h('div', { class: 'set head' + (sided ? ' lr' : '') }, h('span', null, 'Set'), h('span', null, 'Weight'),
        sided ? [h('span', null, 'Left'), h('span', null, 'Right')] : h('span', null, 'Reps'), h('span', null, '')),
      ...e.sets.map((st, si) => {
        const prev = last?.sets[si];
        const wi = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: st.w ?? '', 'aria-label': 'Weight', oninput: () => { st.w = num(wi.value); save(); } });
        // one reps box, or one per side; prev reps from a both-sides log fill either side
        const reps = (sided ? [['rL', 'Left reps'], ['rR', 'Right reps']] : [['r', 'Reps']]).map(([k, label]) => {
          const ph = prev?.[k] ?? (sided ? prev?.r : null) ?? null;
          const el = h('input', { type: 'number', inputmode: 'numeric', value: st[k] ?? '', placeholder: ph ?? '', 'aria-label': label, oninput: () => { st[k] = num(el.value); save(); } });
          return { k, el, ph };
        });
        const ok = h('button', { class: 'done-btn' + (st.done ? ' on' : ''), 'aria-label': 'Mark set done', onclick: () => {
          if (!st.done) for (const { k, el, ph } of reps) if (st[k] == null && ph != null) { st[k] = ph; el.value = ph; }
          st.done = !st.done; ok.classList.toggle('on', st.done);
          const allDone = w.entries.every((x) => x.sets.every((y) => y.done));
          if (st.done && !allDone) setRest(ei, restFor(e)); else if (!st.done && w.rest?.ei === ei) clearRest(); else { if (allDone) { delete w.rest; cancelBeeps(); drawBar(); } save(); }
        } }, '✓');
        return h('div', { class: 'set' + (sided ? ' lr' : '') }, h('span', null, String(si + 1)), wi, reps.map((x) => x.el), ok);
      }));
    // Switch an exercise between one reps box and left/right boxes, keeping what was typed.
    const toggleSided = () => {
      e.sided = !sided;
      e.sets = e.sets.map((x) => (e.sided
        ? { w: x.w, rL: x.r ?? null, rR: x.r ?? null, done: x.done }
        : { w: x.w, r: x.rL != null || x.rR != null ? Math.min(...[x.rL, x.rR].filter((v) => v != null)) : null, done: x.done }));
      save().then(refresh);
    };
    drawRows();
    root.append(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('strong', null, e.name), h('small', null, e.target || '')),
      h('div', { class: 'ex-meta' },
        h('a', { class: 'link', href: formVideoUrl(e.name, db.get(e.exerciseId)?.video), target: '_blank', rel: 'noopener noreferrer' }, '▶ Form video'),
        h('small', null, `Rest ${mmss(restFor(e))}`)),
      e.load ? h('small', { class: 'last' }, 'Trial load: ' + e.load) : null,
      e.note ? h('p', { class: 'note' }, e.note) : null,
      h('small', { class: 'last' }, last ? `Last (${fmtDate(last.date, { month: 'short', day: 'numeric' })}): ` + last.sets.map(fmtSet).join(', ') : 'No previous log'),
      rows,
      h('div', { class: 'actions left' },
        h('button', { class: 'btn small', onclick: () => { e.sets.push(blankSet(sided, e.sets.at(-1)?.w ?? null)); save(); drawRows(); } }, '+ Set'),
        h('button', { class: 'btn small', onclick: () => { if (e.sets.length > 1) { e.sets.pop(); save(); drawRows(); } } }, '− Set'),
        h('button', { class: 'btn small', 'aria-pressed': String(sided), onclick: toggleSided }, sided ? 'L/R on' : 'L/R off'),
        h('button', { class: 'btn small', onclick: () => exercisePicker((x) => { w.entries[ei] = { ...e, exerciseId: x.id, name: x.name }; save().then(refresh); }) }, 'Swap'),
        h('button', { class: 'btn small danger', onclick: () => { if (confirm(`Remove ${e.name}?`)) { w.entries.splice(ei, 1); save().then(refresh); } } }, 'Remove'))));
  });
  const notes = h('textarea', { rows: 2, placeholder: 'Session notes (pain, energy, anything that affected it)', oninput: () => { w.notes = notes.value; save(); } }, w.notes || '');
  root.append(
    h('button', { class: 'btn block', onclick: () => exercisePicker((x) => { w.entries.push({ exerciseId: x.id, name: x.name, target: '', sets: [{ w: null, r: null, done: false }] }); save().then(refresh); }) }, '+ Add exercise'),
    field('Notes', notes),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', onclick: async () => { if (confirm('Discard this workout?')) { await db.del(w.id); refresh(); } } }, 'Discard'),
      h('button', { class: 'btn primary', onclick: async () => {
        delete w.rest; cancelBeeps(); keepAwake(false);
        w.endTs = Date.now();
        w.durationMin = Math.max(1, Math.round((w.endTs - w.startTs) / 60000));
        await save(); toast(`Workout saved · ${w.durationMin} min`); refresh();
      } }, 'Finish workout')));
}

// ---- overview ----
export function render(root) {
  const w = activeWorkout();
  if (w) return renderActive(root, w);
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Train'),
    h('a', { class: 'btn small', href: '#program' }, 'Edit program')));
  const wd = weekday(today());
  const tpls = templates();
  for (const pr of db.all('program')) if (pr.notes?.length && tpls.some((t) => t.planId === pr.planId))
    root.append(h('details', { class: 'card plan' }, h('summary', null, `${pr.name}: plan rules`),
      pr.notes.map((n) => h('p', null, h('strong', null, n.title + '. '), n.text))));
  if (!tpls.length)
    root.append(h('div', { class: 'card' }, h('p', null, 'No program yet. Import a program file, or build your days under Edit program.'),
      field('Import a program file', programFilePicker())));
  root.append(h('div', { class: 'card list' }, tpls.map((t) =>
    h('div', { class: 'list-row' },
      h('span', null, h('strong', null, t.name + (t.weekday === wd ? ' · today' : '')),
        h('small', null, (t.focus ? t.focus + ' — ' : '') + t.exercises.map((x) => `${exName(x.exerciseId)} ${x.sets}×${x.reps}`).join(', '))),
      h('button', { class: 'btn small' + (t.weekday === wd ? ' primary' : ''), onclick: () => startWorkout(t) }, 'Start')))),
    h('button', { class: 'btn block', onclick: () => startWorkout(null) }, 'Start empty workout'));

  const hist = db.all('workout').filter((x) => x.endTs).sort((a, b) => b.startTs - a.startTs).slice(0, 30);
  if (hist.length)
    root.append(h('h3', null, 'History'), h('div', { class: 'card list' }, hist.map((x) =>
      h('button', { class: 'list-row', onclick: () => workoutDetail(x) },
        h('span', null, h('strong', null, x.name),
          h('small', null, `${fmtDate(x.date)} · ${x.durationMin} min · ${Math.round(workoutVolume(x)).toLocaleString()} lb volume`)),
        h('span', { class: 'chev' }, '›')))));
}

function workoutDetail(w) {
  const date = h('input', { type: 'date', value: w.date });
  const dur = h('input', { type: 'number', inputmode: 'numeric', value: w.durationMin });
  const s = sheet(w.name, h('div', null,
    h('div', { class: 'row' }, field('Date', date), field('Minutes', dur)),
    w.entries.map((e) => h('p', null, h('strong', null, e.name), h('br'),
      e.sets.filter((x) => x.done).map(fmtSet).join(', ') || 'no sets completed')),
    w.notes ? h('p', { class: 'note' }, w.notes) : null,
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', onclick: async () => { if (confirm('Delete this workout?')) { await db.del(w.id); s.close(); refresh(); } } }, 'Delete'),
      h('button', { class: 'btn', onclick: async () => { delete w.endTs; await db.put(w); s.close(); refresh(); } }, 'Reopen'),
      h('button', { class: 'btn primary', onclick: async () => { w.date = date.value || w.date; w.durationMin = num(dur.value) || w.durationMin; await db.put(w); s.close(); refresh(); } }, 'Save'))));
}

// ---- program editor ----
export function renderProgram(root) {
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#train', class: 'back' }, '‹ Train'), h('h1', null, 'Program')),
    h('button', { class: 'btn primary small', onclick: async () => { await db.put({ type: 'template', name: 'New day', weekday: 1, exercises: [] }); refresh(); } }, '+ Day')));
  root.append(h('div', { class: 'card' },
    field('Import a program file', programFilePicker(), 'Adds the program and its rules. Importing the same program again replaces its days, including edits you made to them.'),
    templates().length ? h('button', { class: 'btn block', onclick: () => saveFile(new Blob([JSON.stringify(exportProgram(), null, 1)], { type: 'application/json' }), 'whole-health-program.json') }, 'Export this program as a file') : null));
  for (const t of templates()) {
    const save = () => { delete t.starter; return db.put(t); };
    const name = h('input', { value: t.name, onchange: () => { t.name = name.value; save(); } });
    const wdSel = select(DOW.map((d, i) => [i, d]), t.weekday, { onchange: () => { t.weekday = Number(wdSel.value); save().then(refresh); } });
    const rows = t.exercises.map((x, i) => {
      const sets = h('input', { type: 'number', inputmode: 'numeric', value: x.sets, 'aria-label': 'Sets', onchange: () => { x.sets = num(sets.value) || 1; save(); } });
      const reps = h('input', { value: x.reps, 'aria-label': 'Rep target', onchange: () => { x.reps = reps.value; save(); } });
      const note = h('input', { value: x.note || '', placeholder: 'Cue / limitation note (e.g. neutral grip, stop above parallel)', onchange: () => { x.note = note.value; save(); } });
      const load = h('input', { value: x.load || '', placeholder: 'Trial load (e.g. 10–15 lb each)', 'aria-label': 'Trial load', onchange: () => { x.load = load.value; save(); } });
      const rest = h('input', { type: 'number', inputmode: 'numeric', value: x.rest ?? '', placeholder: String(db.settings().restSec), 'aria-label': 'Rest seconds', onchange: () => { x.rest = num(rest.value); save(); } });
      const exRec = db.get(x.exerciseId);
      const video = h('input', { type: 'url', inputmode: 'url', value: exRec?.video || '', placeholder: 'Form video link (optional; blank = YouTube search)', 'aria-label': 'Form video link', onchange: async () => {
        const v = video.value.trim();
        if (v && !safeUrl(v)) { toast('Link must start with https://'); return; }
        if (exRec) { exRec.video = v; await db.put(exRec); }
      } });
      const lr = h('input', { type: 'checkbox', checked: isSided(x), onchange: () => { x.sided = lr.checked; save(); } });
      const mv = (d) => () => { const j = i + d; if (j < 0 || j >= t.exercises.length) return; [t.exercises[i], t.exercises[j]] = [t.exercises[j], t.exercises[i]]; save().then(refresh); };
      return h('div', { class: 'prog-ex' },
        h('div', { class: 'prog-top' }, h('strong', null, exName(x.exerciseId)),
          h('span', null,
            h('button', { class: 'icon-btn', 'aria-label': 'Move up', onclick: mv(-1) }, '↑'),
            h('button', { class: 'icon-btn', 'aria-label': 'Move down', onclick: mv(1) }, '↓'),
            h('button', { class: 'icon-btn', 'aria-label': 'Swap exercise', onclick: () => exercisePicker((e) => { x.exerciseId = e.id; save().then(refresh); }) }, '⇄'),
            h('button', { class: 'icon-btn', 'aria-label': 'Remove', onclick: () => { t.exercises.splice(i, 1); save().then(refresh); } }, '✕'))),
        h('div', { class: 'prog-fields' }, sets, h('span', null, 'sets ×'), reps, h('span', null, 'reps')),
        h('div', { class: 'prog-fields' }, rest, h('span', null, 'sec rest'), h('a', { class: 'link', href: formVideoUrl(exName(x.exerciseId), exRec?.video), target: '_blank', rel: 'noopener noreferrer' }, '▶ Form video'), h('span', null, '')),
        h('label', { class: 'check' }, lr, ' Log left and right separately'),
        load, note, video);
    });
    const estMin = Math.round(t.exercises.reduce((s, x) => s + (x.sets || 0), 0) * 2.75 + 3);
    root.append(h('div', { class: 'card' },
      h('div', { class: 'row' }, field('Day name', name), field('Weekday', wdSel)),
      rows,
      h('small', { class: 'last' }, `≈ ${estMin} min at ~2.75 min per set incl. rest (rough planning estimate)`),
      h('div', { class: 'actions left' },
        h('button', { class: 'btn small', onclick: () => exercisePicker((e) => { t.exercises.push({ exerciseId: e.id, sets: 3, reps: '8-12', note: '' }); save().then(refresh); }) }, '+ Exercise'),
        h('button', { class: 'btn small danger', onclick: async () => { if (confirm(`Delete ${t.name}?`)) { await db.del(t.id); refresh(); } } }, 'Delete day'))));
  }
}
