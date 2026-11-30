// More: navigation, Apple Health import, backup/restore, check-in settings.
import * as db from '../db.js';
import { h, toast, refresh, saveFile, today, addDays, fmtDate, field, select, setRollover, getRollover } from '../util.js';
import { importHealthFile } from '../health-import.js';
import * as sync from '../sync.js';

export function render(root) {
  const link = (href, title, sub) => h('a', { class: 'list-row', href }, h('span', null, h('strong', null, title), h('small', null, sub)), h('span', { class: 'chev' }, '›'));
  const lastBackup = db.settings().lastBackup;
  const ss = sync.status();
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'More')),
    h('div', { class: 'card list' },
      link('#account', 'Account & sync', ss.signedIn ? `Signed in as ${ss.email}` : 'Sign in to keep your devices in step')),
    h('div', { class: 'card list' },
      link('#recovery', 'Recovery log', 'Sauna, red light, Epsom soaks, custom'),
      link('#nutrition', 'Nutrition', 'Daily macros, manual or from Apple Health'),
      link('#labs', 'Blood work', 'Panels, markers, report files'),
      link('#program', 'Workout program', 'Days, exercises, sets and rep targets')),
    h('div', { class: 'card list' },
      link('#import', 'Import Apple Health', 'Sleep, HRV, weight, steps, MyFitnessPal macros'),
      link('#data', 'Backup & data', lastBackup ? 'Last backup ' + fmtDate(lastBackup.slice(0, 10)) : 'No backup yet'),
      link('#checkin-settings', 'Check-in questions', 'What you rate each day'),
      link('#settings', 'Settings', 'When a new day starts, backup reminder')));
}

// ---------- Apple Health ----------
export function renderImport(root) {
  const days = db.all('healthday');
  const latest = days.map((d) => d.date).sort().at(-1);
  const status = h('div', { class: 'import-status' });
  const sinceSel = h('select', null,
    h('option', { value: '' }, 'Everything in the export'),
    [[30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']].map(([n, l]) => h('option', { value: addDays(today(), -n), selected: !!latest && n === 90 }, l)));
  const picker = h('input', { type: 'file', accept: '.zip,.xml,application/zip,text/xml', onchange: async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.disabled = true;
    const bar = h('progress', { max: 1, value: 0 });
    const msg = h('p', null, `Reading ${file.name} (${(file.size / 1048576).toFixed(0)} MB). Keep this screen open.`);
    status.replaceChildren(msg, bar);
    try {
      const t0 = Date.now();
      const res = await importHealthFile(file, { since: sinceSel.value || undefined, rolloverHour: getRollover(), onProgress: (p) => { bar.value = p; } });
      await db.putMany(res.days);
      status.replaceChildren(h('p', { class: 'banner ok' },
        res.days.length
          ? `Imported ${res.days.length} days (${res.days[0].date} → ${res.days.at(-1).date}) from ${res.used.toLocaleString()} of ${res.records.toLocaleString()} samples in ${Math.round((Date.now() - t0) / 1000)}s.`
          : `Read ${res.records.toLocaleString()} samples but none matched the tracked metrics${sinceSel.value ? ' in that date window' : ''}.`));
    } catch (e) {
      status.replaceChildren(h('p', { class: 'banner err' }, 'Import failed: ' + e.message));
    }
    picker.disabled = false; picker.value = '';
  } });
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Apple Health'))),
    h('div', { class: 'card' },
      h('p', null, days.length ? `${days.length} days imported. Most recent: ${fmtDate(latest)}.` : 'Nothing imported yet.'),
      h('ol', { class: 'steps' },
        h('li', null, 'Open the Health app → tap your profile picture (top right).'),
        h('li', null, 'Scroll down → Export All Health Data → Export. This can take a few minutes.'),
        h('li', null, 'Choose Save to Files.'),
        h('li', null, 'Come back here and pick that export.zip below.')),
      field('Import window', sinceSel),
      field('Health export file', picker),
      status,
      h('small', { class: 'hint' }, 'The file is read on this phone only; nothing is uploaded. Re-importing is safe — each day is replaced, not duplicated. Oura, Hume, the scale and MyFitnessPal data come along if those apps write to Apple Health. When several sources report the same total (e.g. steps from phone and ring), the highest source for the day is used; Apple Health itself merges sources slightly differently, so totals can differ a little from what the Health app shows.')));
}

// ---------- account & sync ----------
export function renderAccount(root) {
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Account & sync'))));
  const box = h('div');
  root.append(box);
  let mounted = false; // the screen is attached to the page just after this function returns
  const draw = () => {
    if (box.isConnected) mounted = true; else if (mounted) return off();
    const s = sync.status();
    if (s.signedIn) {
      box.replaceChildren(h('div', { class: 'card' },
        h('p', null, 'Signed in as ', h('strong', null, s.email)),
        h('p', { class: s.status === 'error' ? 'banner err' : 'last' },
          s.status === 'syncing' ? 'Syncing…' : s.status === 'error' ? s.error
            : s.last ? `Last synced ${new Date(s.last).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Not synced yet'),
        h('small', { class: 'last' }, s.pending ? `${s.pending} change(s) waiting to upload` : 'Everything on this device is uploaded.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: () => { if (confirm('Sign out? Your data stays on this device but stops syncing.')) { sync.signOut(); draw(); } } }, 'Sign out'),
          h('button', { class: 'btn primary', disabled: s.status === 'syncing', onclick: () => sync.syncNow() }, 'Sync now'))),
        h('small', { class: 'hint' }, 'Your stack, program, logs, check-ins, labs values and settings are copied to your private account and to every device you sign in on. Lab report files (PDFs, photos) stay on the device they were added on.'));
      return;
    }
    if (box.querySelector('form')) return; // keep what is being typed
    const email = h('input', { type: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', required: true });
    const pass = h('input', { type: 'password', autocomplete: 'current-password', minlength: 8, required: true });
    const msg = h('p', { class: 'banner err', hidden: true });
    const run = async (fn, btn) => {
      if (!email.value.trim() || pass.value.length < 8) { msg.hidden = false; msg.textContent = 'Enter your email and a password of at least 8 characters.'; return; }
      msg.hidden = true; btn.disabled = true;
      try {
        const r = await fn(email.value.trim(), pass.value);
        if (r === 'confirm') { msg.hidden = false; msg.className = 'banner'; msg.textContent = 'Account created. Check your email for a confirmation link, then sign in here.'; }
        else { toast('Signed in'); box.replaceChildren(); draw(); }
      } catch (e) { msg.hidden = false; msg.className = 'banner err'; msg.textContent = e.message; }
      btn.disabled = false;
    };
    const inBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
    const upBtn = h('button', { class: 'btn', type: 'button', onclick: () => run(sync.signUp, upBtn) }, 'Create account');
    box.replaceChildren(h('form', { class: 'card', onsubmit: (ev) => { ev.preventDefault(); run(sync.signIn, inBtn); } },
      h('p', null, 'Sign in to keep this device and your others in step, and to keep a copy of your data off the phone.'),
      field('Email', email), field('Password', pass), msg,
      h('div', { class: 'actions' }, upBtn, inBtn)),
      h('small', { class: 'hint' }, 'First time: enter the email you were invited with, choose a password, and tap Create account. Whatever is already on this device is uploaded to your account.'));
  };
  const off = sync.onStatus(draw);
  draw();
}

// ---------- backup ----------
export async function backupNow() {
  const data = await db.exportAll();
  await saveFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), `whole-health-backup-${today()}.json`);
  const s = db.settings(); s.lastBackup = new Date().toISOString(); delete s.backupSnooze; await db.saveSettings(s); refresh();
}

// ---------- settings: day rollover (B8), backup reminder (B10) ----------
export function renderSettings(root) {
  const s = db.settings();
  const hours = [[0, 'Midnight'], [1, '1 AM'], [2, '2 AM'], [3, '3 AM'], [4, '4 AM'], [5, '5 AM'], [6, '6 AM']];
  const roll = select(hours, s.rolloverHour, { onchange: async () => { s.rolloverHour = Number(roll.value); setRollover(s.rolloverHour); await db.saveSettings(s); toast('Saved'); refresh(); } });
  const every = select([[0, 'Never remind'], [1, 'Every day'], [3, 'Every 3 days'], [7, 'Every week'], [14, 'Every 2 weeks'], [30, 'Every month']], s.backupEveryDays,
    { onchange: async () => { s.backupEveryDays = Number(every.value); await db.saveSettings(s); toast('Saved'); } });
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Settings'))),
    h('div', { class: 'card' },
      field('A new day starts at', roll, 'Anything logged before this time counts for the previous day, so a late meal, dose or session after midnight stays with the day it belongs to. It applies to what you log from now on and to Apple Health imports you run from now on (food, steps and energy; sleep always counts for the morning you wake). Days already logged or imported do not move.'),
      h('small', { class: 'last' }, `Right now the app is on ${fmtDate(today())}.`)),
    h('div', { class: 'card' },
      field('Default rest between sets', select([[30, '0:30'], [45, '0:45'], [60, '1:00'], [75, '1:15'], [90, '1:30'], [105, '1:45'], [120, '2:00'], [150, '2:30'], [180, '3:00']], s.restSec,
        { 'aria-label': 'Default rest', onchange: async (ev) => { s.restSec = Number(ev.target.value); await db.saveSettings(s); toast('Saved'); } }),
        'Used for any exercise without its own rest time. The timer starts when you tick a set; −15 / +15 during a rest is remembered for that exercise.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.restSound, onchange: async (ev) => { s.restSound = ev.target.checked; await db.saveSettings(s); } }), ' Beep when rest is over')),
    h('div', { class: 'card' },
      field('Remind me to back up', every, 'Shows a reminder on Today when the last backup file is older than this. The app cannot save a backup on its own: a web app is not allowed to write files without you tapping.'),
      h('small', { class: 'last' }, s.lastBackup ? 'Last backup: ' + fmtDate(s.lastBackup.slice(0, 10)) : 'No backup yet.')));
}

export function renderData(root) {
  const counts = ['item', 'dose', 'workout', 'recovery', 'checkin', 'nutrition', 'lab', 'healthday'].map((t) => `${db.all(t).length} ${t}`).join(' · ');
  const restore = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    const f = restore.files[0];
    if (!f) return;
    if (!confirm('Restore this backup? It replaces everything currently in the app.')) { restore.value = ''; return; }
    try { await db.importAll(JSON.parse(await f.text()), { replace: true }); setRollover(db.settings().rolloverHour); toast('Backup restored'); refresh(); }
    catch (e) { alert('Restore failed: ' + e.message); }
  } });
  const add = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    const f = add.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      await db.importAll(data, { replace: false });
      toast(`Added ${data.records.length} record(s)`); refresh();
    } catch (e) { alert('Could not add that file: ' + e.message); }
    add.value = '';
  } });
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Backup & data'))),
    h('div', { class: 'card' },
      h('p', null, sync.signedIn() ? 'You are signed in, so your data is also kept in your account. A backup file is an extra copy you hold yourself, and the only place lab report files are saved off this device.' : 'Everything is stored only on this device until you sign in under Account & sync. Without that, a backup file is your only copy if the phone is lost or the app is removed.'),
      h('small', { class: 'last' }, counts),
      h('button', { class: 'btn primary block', onclick: backupNow }, 'Save backup file'),
      h('button', { class: 'btn block', onclick: () => saveFile(new Blob([csv()], { type: 'text/csv' }), `whole-health-daily-${today()}.csv`) }, 'Export daily table (CSV)'),
      field('Restore from backup', restore, 'Replaces everything in the app with the backup.'),
      field('Add from a file', add, 'Adds the records in a prepared file (for example a stack list) and keeps everything already here.')),
    h('div', { class: 'card' },
      h('button', { class: 'btn danger block', onclick: async () => {
        if (!confirm('Erase ALL data in this app? This cannot be undone.')) return;
        if (prompt('Type ERASE to confirm') !== 'ERASE') return;
        try { await sync.eraseRemote(); } catch (e) { if (sync.signedIn() && !confirm('Could not erase the server copy (' + e.message + '). Erase this device only?')) return; }
        sync.signOut();
        await db.wipe(); location.reload();
      } }, 'Erase all data')));
}

// One row per day, one column per metric — opens in Excel / Numbers.
import { metricList, buildIndex, firstDate, series } from '../metrics.js';
function csv() {
  const metrics = metricList().filter((m) => !m.sparse), idx = buildIndex();
  const from = firstDate(), to = today();
  const cols = metrics.map((m) => series(m, from, to, idx));
  const esc = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const lines = [['date', ...metrics.map((m) => esc(m.label + (m.unit ? ` (${m.unit})` : '')))].join(',')];
  cols[0]?.forEach((p, i) => lines.push([p.date, ...cols.map((c) => c[i].v ?? '')].join(',')));
  return lines.join('\n');
}

// ---------- check-in questions ----------
export function renderCheckinSettings(root) {
  const s = db.settings();
  const save = async () => { await db.saveSettings(s); refresh(); };
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Check-in questions'))),
    h('p', { class: 'lead' }, 'Each is rated 0–10 once a day. Add any symptom or outcome you want to test against your stack, sleep, or training.'),
    h('div', { class: 'card list' }, s.checkin.map((c, i) => c.archived ? null : h('div', { class: 'list-row' },
      h('span', null, h('strong', null, c.name), h('small', null, `0 = ${c.lo || 'low'}, 10 = ${c.hi || 'high'}`)),
      h('button', { class: 'icon-btn', 'aria-label': 'Remove ' + c.name, onclick: () => {
        if (!confirm(`Stop asking "${c.name}"? Past answers stay in Reports.`)) return;
        s.checkin = s.checkin.map((x, j) => (j === i ? { ...x, archived: true } : x)); save();
      } }, '✕')))),
    (() => {
      const name = h('input', { placeholder: 'e.g. Joint pain, Focus, Libido, Gut comfort' });
      const lo = h('input', { placeholder: '0 means… (e.g. none)' });
      const hi = h('input', { placeholder: '10 means… (e.g. severe)' });
      return h('div', { class: 'card' }, field('New question', name), h('div', { class: 'row' }, lo, hi),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => {
          const n = name.value.trim();
          if (!n) return toast('Enter a name');
          const key = n.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + Date.now().toString(36).slice(-3);
          s.checkin = [...s.checkin, { key, name: n, lo: lo.value.trim(), hi: hi.value.trim() }]; save();
        } }, 'Add')));
    })());
}
