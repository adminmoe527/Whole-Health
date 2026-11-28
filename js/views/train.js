// Strength training: 4-day program templates, live set logging, history.
import * as db from '../db.js';
import { h, sheet, field, select, num, today, fmtDate, DOW, weekday, toast, refresh, uid } from '../util.js';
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
// The user's own plan: MOE / HOME STRENGTH (prepared 2026-11-26), moved to Mon/Wed/Fri/Sat.
// [name, muscle, sets, reps, trial load, cue]
const PLAN_ID = 'moe-home-strength-1';
const PROGRAM = [
  ['Mon – Upper A', 1, 'Chest, back, shoulders and arms', [
    ['Flat dumbbell bench press', 'Chest', 3, '10-15', '10–15 lb each', 'Feet planted. Palms slightly inward; lower only through a comfortable range. Floor press is an option.'],
    ['Bench-supported one-arm row', 'Back', 3, '10-15 / side', 'One 15 or 20 lb', 'Support your free hand on the bench. Pull the elbow toward your hip without twisting.'],
    ['Seated neutral-grip shoulder press', 'Shoulders', 2, '10-15', '8 or 10 lb each', 'Palms face each other. Only if overhead pressing is already comfortable — otherwise swap for 2 × 12-20 light bench-supported rear-delt raises. Do not test a painful shoulder under load.'],
    ['Lateral raise', 'Shoulders', 2, '12-20', '3 lb each, or one 5 lb', 'Raise out and slightly forward. If using the single 5, do one arm at a time.'],
    ['Dumbbell curl', 'Arms', 2, '10-15', '8–12 lb each', 'Keep elbows near your sides; lower without swinging. The 15 lb barbell is a lighter option.'],
    ['Bench-supported triceps kickback', 'Arms', 2, '12-20 / side', 'One 5 or 8 lb', 'Support your free hand. Keep the upper arm still; straighten and bend the elbow.'],
  ]],
  ['Wed – Lower A', 3, 'Squat emphasis, hamstrings, hips and calves', [
    ['Goblet squat', 'Legs', 3, '12-20', 'One 20 lb', 'Hold the weight at your chest. Lower under control; use a comfortable depth.'],
    ['Supported stationary split squat', 'Legs', 3, '8-12 / leg', 'Bodyweight, then one 10–20 lb', 'Both feet stay on the floor. Touch a wall for balance and lower mostly straight down. Start without weight.'],
    ['Dumbbell Romanian deadlift', 'Legs', 3, '12-20', '12 or 15 lb each', 'Soft knees; move hips backward. Stop the descent before your back rounds.'],
    ['Supported single-leg calf raise', 'Legs', 3, '12-20 / leg', 'Bodyweight, then one 10–20 lb', 'Use the floor and touch a wall. Rise and lower without bouncing.'],
    ['Dead bug (familiar version)', 'Core', 2, '6-10 / side', 'Bodyweight', 'Your usual comfortable arm-and-leg movement. Move slowly, breathe, keep your trunk steady. No added weight or longer reach. Rest 30–60 s between core sets.'],
  ]],
  ['Fri – Upper B', 5, 'Back, chest, rear shoulders and arms', [
    ['Bench-supported one-arm row', 'Back', 3, '12-20 / side', 'One 15 or 20 lb', 'Same stable setup as Monday. Pause briefly with your elbow near your hip.'],
    ['Flat dumbbell bench press', 'Chest', 3, '12-20', '10–15 lb each', 'Brief pause at a comfortable bottom position. Floor pressing is also fine.'],
    ['Bench-supported rear-delt raise', 'Shoulders', 2, '12-20 / side', 'One 3 or 5 lb', 'Hinge forward with one hand supported. Raise the other arm out to the side without twisting.'],
    ['Lateral raise', 'Shoulders', 2, '12-20', '3 lb each, or one 5 lb', 'Controlled movement, comfortable shoulder range; no shrugging to lift the weight.'],
    ['Hammer curl', 'Arms', 2, '10-15', '8–12 lb each', 'Palms face each other. Keep the upper arms still and avoid leaning backward.'],
    ['Close-grip dumbbell floor press', 'Arms', 2, '10-15', '10–15 lb each', 'Palms face each other, elbows close to your sides. Touch upper arms lightly to the floor.'],
  ]],
  ['Sat – Lower B', 6, 'Hip hinge emphasis, glutes, hamstrings and calves', [
    ['Kickstand Romanian deadlift', 'Legs', 3, '10-15 / leg', 'One 20 lb, or two 15 lb', 'Most weight on the front leg; rear toes provide balance. Hinge your hips backward.'],
    ['Reverse lunge', 'Legs', 3, '8-12 / leg', 'Bodyweight, then 8–10 lb each', 'Step back, lower comfortably, then return. Repeat the supported split squat instead if balance limits you.'],
    ['Floor glute bridge', 'Legs', 2, '12-20', 'Bodyweight first', 'Lift and lower with the glutes without arching your back. Optional 20 lb across padded hips only if tolerated. Stop if it causes abdominal pulling, pain or pelvic pressure.'],
    ['Floor taps (usual roller setup)', 'Core', 2, '8-12 / side', 'Bodyweight + foam roller', 'Same roller position and movement you already tolerate. Slow taps, pelvis controlled. Rest 30–60 s between core sets.'],
    ['Supported single-leg calf raise', 'Legs', 3, '12-20 / leg', 'Bodyweight, then one 10–20 lb', 'Same floor-based version as Wednesday; keep movement controlled.'],
  ]],
];
export const PLAN_NOTES = [
  ['Session (40–50 min)', 'Warm up 5–6 min: walk easily 3–4 min, then rehearse the first two lifts with bodyweight or lighter weights. Work 32–40 min in order, resting 60–90 s between sets (90–120 s after demanding leg sets). Cool down 2–4 min easy walking. On one-sided moves finish both sides before the longer rest. If you reach 50 minutes, stop after the current set and note what remains.'],
  ['Week 1', 'Two sets per exercise, about three good reps in reserve. From week 2 use the listed sets if recovery is normal, finishing most sets with about two good reps left.'],
  ['Loads', 'Listed weights are starting trials, not prescriptions. Too hard: use a lighter pair. For dumbbell pairs log pounds per dumbbell. On one-sided moves use the same weight and reps on both sides; the weaker side sets the limit.'],
  ['Progression', '1) Add reps within the range (for 3 × 10-15, work toward 15/15/15). 2) Move to the next suitable weight and return toward the low end of the range. 3) At your weight limit, add a brief pause, a 2–3 s lowering phase, or the supported one-leg variation. 4) If the heaviest suitable weight still feels easy at 25–30 reps, more resistance is the next step. Run the routine 4–6 weeks so the logs show what is improving.'],
  ['Limits', 'No crunches of any kind, including standing. Core work is your familiar dead bugs and roller-supported floor taps only. Use comfortable shoulder ranges and breathe through each effort. Stop any movement that causes sharp pain, abdominal pulling or pelvic pressure; persistent symptoms warrant assessment.'],
];

export async function seed() {
  if (!db.all('exercise').length) {
    const recs = [];
    for (const [muscle, names] of Object.entries(LIB)) for (const name of names) recs.push({ id: uid(), type: 'exercise', name, muscle });
    await db.putMany(recs);
  }
  const s = db.settings();
  if (s.planId === PLAN_ID) return;
  // Install the plan once: add its exercises, replace untouched starter days, keep anything edited.
  const ids = new Map(db.all('exercise').map((e) => [e.name.toLowerCase(), e.id]));
  const recs = [];
  const idFor = (name, muscle) => {
    const k = name.toLowerCase();
    if (!ids.has(k)) { const r = { id: uid(), type: 'exercise', name, muscle }; ids.set(k, r.id); recs.push(r); }
    return ids.get(k);
  };
  for (const [name, wd, focus, list] of PROGRAM)
    recs.push({ id: uid(), type: 'template', name, weekday: wd, focus, planId: PLAN_ID,
      exercises: list.map(([n, muscle, sets, reps, load, note]) => ({ exerciseId: idFor(n, muscle), sets, reps, load, note })) });
  for (const t of db.all('template').filter((x) => x.starter)) await db.del(t.id);
  await db.putMany(recs);
  s.planId = PLAN_ID;
  await db.saveSettings(s);
}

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
    return { exerciseId: x.exerciseId, name: exName(x.exerciseId), target: `${x.sets} × ${x.reps}`, load: x.load || '', note: x.note || '', sided,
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
          st.done = !st.done; ok.classList.toggle('on', st.done); save();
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
  if (db.settings().planId === PLAN_ID)
    root.append(h('details', { class: 'card plan' }, h('summary', null, 'Plan rules: session, week 1, loads, progression, limits'),
      PLAN_NOTES.map(([t, body]) => h('p', null, h('strong', null, t + '. '), body))));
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
  for (const t of templates()) {
    const save = () => { delete t.starter; return db.put(t); };
    const name = h('input', { value: t.name, onchange: () => { t.name = name.value; save(); } });
    const wdSel = select(DOW.map((d, i) => [i, d]), t.weekday, { onchange: () => { t.weekday = Number(wdSel.value); save().then(refresh); } });
    const rows = t.exercises.map((x, i) => {
      const sets = h('input', { type: 'number', inputmode: 'numeric', value: x.sets, 'aria-label': 'Sets', onchange: () => { x.sets = num(sets.value) || 1; save(); } });
      const reps = h('input', { value: x.reps, 'aria-label': 'Rep target', onchange: () => { x.reps = reps.value; save(); } });
      const note = h('input', { value: x.note || '', placeholder: 'Cue / limitation note (e.g. neutral grip, stop above parallel)', onchange: () => { x.note = note.value; save(); } });
      const load = h('input', { value: x.load || '', placeholder: 'Trial load (e.g. 10–15 lb each)', 'aria-label': 'Trial load', onchange: () => { x.load = load.value; save(); } });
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
        h('label', { class: 'check' }, lr, ' Log left and right separately'),
        load, note);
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
