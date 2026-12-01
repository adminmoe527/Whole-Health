// Daily hub: doses, workout, recovery, check-in, nutrition, body — for any date.
import * as db from '../db.js';
import { h, today, addDays, fmtDate, weekday, fmtNum, refresh, daysBetween } from '../util.js';
import { buildIndex, itemLabel, workoutVolume, stackItems } from '../metrics.js';
import { backupNow } from './more.js';
import { signedIn } from '../sync.js';
import { quickDose, doseSheet, itemSheet, routeName } from './stack.js';
import { startWorkout, activeWorkout } from './train.js';
import { recoverySheet, recoverySummary, nutritionSheet, nutritionFor, bodySheet } from './logs.js';

let date = null;
let lastSeenToday = null;

export function render(root) {
  // roll forward if the app was left open overnight
  if (lastSeenToday !== today()) { if (date === lastSeenToday) date = today(); lastSeenToday = today(); }
  if (!date) date = today();
  const idx = buildIndex();
  const isToday = date === today();
  root.append(h('div', { class: 'page-head datebar' },
    h('button', { class: 'icon-btn', 'aria-label': 'Previous day', onclick: () => { date = addDays(date, -1); refresh(); } }, '‹'),
    h('div', { class: 'center' }, h('h1', null, isToday ? 'Today' : fmtDate(date)), h('small', null, isToday ? fmtDate(date) : h('button', { class: 'link', onclick: () => { date = today(); refresh(); } }, 'Back to today'))),
    h('button', { class: 'icon-btn', 'aria-label': 'Next day', disabled: isToday, onclick: () => { date = addDays(date, 1); refresh(); } }, '›')));

  // ---- account prompt: shown until the user signs in, or for a week after "Not now" ----
  let acctSnooze = 0;
  try { acctSnooze = Number(localStorage.getItem('wh.acctSnooze')) || 0; } catch { /* storage blocked */ }
  const askAccount = isToday && !signedIn() && Date.now() > acctSnooze;
  if (askAccount)
    root.append(h('div', { class: 'banner backup', role: 'status' },
      h('strong', null, 'Set up your account'),
      h('p', null, 'Sign in once so your data is kept off this phone, your devices match, and changes to your plan reach you without files.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => { try { localStorage.setItem('wh.acctSnooze', String(Date.now() + 7 * 86400000)); } catch { /* storage blocked */ } refresh(); } }, 'Not now'),
        h('a', { class: 'btn small primary', href: '#account' }, 'Set up account'))));

  // ---- backup reminder (B10): the phone holds the only copy until sync exists ----
  const s0 = db.settings();
  const records = ['dose', 'workout', 'checkin', 'recovery', 'lab', 'nutrition', 'body'].reduce((n, t) => n + db.all(t).length, 0);
  const since = s0.lastBackup ? daysBetween(s0.lastBackup.slice(0, 10), today()) : null;
  const snoozed = s0.backupSnooze === today();
  if (isToday && !askAccount && !signedIn() && s0.backupEveryDays > 0 && records > 0 && !snoozed && (since == null || since >= s0.backupEveryDays))
    root.append(h('div', { class: 'banner backup', role: 'status' },
      h('span', null, since == null ? 'No backup yet. This phone holds the only copy of your data.' : `Last backup was ${since} days ago. This phone holds the only copy of your data.`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', onclick: async () => { const s = db.settings(); s.backupSnooze = today(); await db.saveSettings(s); refresh(); } }, 'Tomorrow'),
        h('button', { class: 'btn small primary', onclick: backupNow }, 'Back up now'))));

  // ---- stack ----
  const wd = weekday(date);
  const doses = idx.doses.get(date) || [];
  const items = stackItems().filter((i) => i.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const due = items.filter((i) => (i.days || []).includes(wd));
  const extra = items.filter((i) => !due.includes(i));
  const doseRow = (it) => {
    const logged = doses.filter((d) => d.itemId === it.id);
    return h('div', { class: 'list-row' },
      h('button', { class: 'grow', onclick: () => (logged.length ? doseSheet(it, date, logged[0]) : doseSheet(it, date)) },
        h('strong', null, itemLabel(it)),
        h('small', null, logged.length
          ? logged.map((d) => `✓ ${d.dose ?? ''} ${d.unit || ''}${d.time ? ' at ' + d.time : ''}${d.site ? ' · ' + d.site : ''}`).join('  ')
          : [it.dose != null ? `${it.dose} ${it.unit}` : null, routeName(it.route), it.timing].filter(Boolean).join(' · '))),
      logged.length
        ? h('button', { class: 'btn small', 'aria-label': 'Log another dose', onclick: () => doseSheet(it, date) }, '+')
        : h('button', { class: 'btn small primary', onclick: () => quickDose(it, date) }, 'Log'));
  };
  root.append(h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Stack'), h('small', null, due.length ? `${due.filter((i) => doses.some((d) => d.itemId === i.id)).length}/${due.length} taken` : '')),
    items.length ? null : h('p', { class: 'empty' }, 'No peptides or supplements set up yet.', h('br'), h('button', { class: 'btn small primary', onclick: () => itemSheet() }, '+ Add first item')),
    h('div', { class: 'list' }, due.map(doseRow)),
    extra.length ? h('details', null, h('summary', null, `Not scheduled today (${extra.length})`), h('div', { class: 'list' }, extra.map(doseRow))) : null));

  // ---- workout ----
  const active = activeWorkout();
  const doneW = idx.workouts.get(date) || [];
  const tpl = db.all('template').find((t) => t.weekday === wd);
  root.append(h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Workout')),
    doneW.map((w) => h('p', null, `✓ ${w.name} · ${w.durationMin} min · ${Math.round(workoutVolume(w)).toLocaleString()} lb`)),
    active ? h('a', { class: 'btn primary block', href: '#train' }, `Resume: ${active.name}`)
      : tpl && !doneW.length ? h('button', { class: 'btn primary block', onclick: () => startWorkout(tpl, date) }, `Start ${tpl.name}`)
        : !doneW.length ? h('p', { class: 'empty' }, 'Rest day. ', h('a', { href: '#train' }, 'Train anyway')) : null));

  // ---- recovery ----
  const mods = db.settings().modalities;
  const rec = idx.recovery.get(date) || [];
  root.append(h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Recovery')),
    rec.map((r) => { const m = mods.find((x) => x.key === r.modality) || { name: r.modality, fields: ['durationMin'] };
      return h('button', { class: 'list-row', onclick: () => recoverySheet(m, date, r) }, h('span', null, `✓ ${m.name} · ${recoverySummary(r)}`), h('span', { class: 'chev' }, '›')); }),
    h('div', { class: 'chips' }, mods.map((m) => h('button', { class: 'chip', onclick: () => recoverySheet(m, date) }, `${m.icon || ''} ${m.name}`)))));

  // ---- check-in ----
  const cid = 'checkin:' + date;
  const ci = db.get(cid) || { id: cid, type: 'checkin', date, values: {} };
  const saveCi = () => db.put(ci);
  const notes = h('textarea', { rows: 2, placeholder: 'Anything unusual today? (illness, travel, alcohol, poor sleep reason…)', onchange: () => { ci.notes = notes.value; saveCi(); } }, ci.notes || '');
  root.append(h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Check-in'), h('small', null, '0–10')),
    db.settings().checkin.filter((c) => !c.archived).map((c) => {
      const row = h('div', { class: 'scale', role: 'group', 'aria-label': c.name });
      const draw = () => row.replaceChildren(...Array.from({ length: 11 }, (_, v) =>
        h('button', { class: ci.values[c.key] === v ? 'on' : '', onclick: () => { if (ci.values[c.key] === v) delete ci.values[c.key]; else ci.values[c.key] = v; saveCi(); draw(); } }, String(v))));
      draw();
      return h('div', { class: 'scale-wrap' }, h('div', { class: 'scale-label' }, h('strong', null, c.name), h('small', null, `0 ${c.lo || 'low'} → 10 ${c.hi || 'high'}`)), row);
    }),
    notes));

  // ---- nutrition + body ----
  const n = nutritionFor(date, idx);
  const body = { ...(idx.health.get(date) || {}), ...(idx.body.get(date) || {}) };
  const stat = (label, v, unit, dp = 0) => h('div', { class: 'stat' }, h('span', null, label), h('strong', null, v != null ? fmtNum(v, dp) : '–', v != null && unit ? h('small', null, ' ' + unit) : null));
  root.append(
    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Nutrition'), h('button', { class: 'btn small', onclick: () => nutritionSheet(date) }, 'Edit')),
      h('div', { class: 'stats' }, stat('Calories', n.calories), stat('Protein', n.protein, 'g'), stat('Carbs', n.carbs, 'g'), stat('Fat', n.fat, 'g'))),
    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Body & sleep'), h('button', { class: 'btn small', onclick: () => bodySheet(date) }, 'Edit')),
      h('div', { class: 'stats' }, stat('Sleep', body.sleepHrs, 'h', 1), stat('Weight', body.weight, 'lb', 1), stat('Resting HR', body.rhr), stat('HRV', body.hrv, 'ms'))));
}
