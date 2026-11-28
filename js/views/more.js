// More: navigation, Apple Health import, backup/restore, check-in settings.
import * as db from '../db.js';
import { h, toast, refresh, saveFile, today, addDays, fmtDate, field } from '../util.js';
import { importHealthFile } from '../health-import.js';

export function render(root) {
  const link = (href, title, sub) => h('a', { class: 'list-row', href }, h('span', null, h('strong', null, title), h('small', null, sub)), h('span', { class: 'chev' }, '›'));
  const lastBackup = db.settings().lastBackup;
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'More')),
    h('div', { class: 'card list' },
      link('#recovery', 'Recovery log', 'Sauna, red light, Epsom soaks, custom'),
      link('#nutrition', 'Nutrition', 'Daily macros, manual or from Apple Health'),
      link('#labs', 'Blood work', 'Panels, markers, report files'),
      link('#program', 'Workout program', 'Days, exercises, sets and rep targets')),
    h('div', { class: 'card list' },
      link('#import', 'Import Apple Health', 'Sleep, HRV, weight, steps, MyFitnessPal macros'),
      link('#data', 'Backup & data', lastBackup ? 'Last backup ' + fmtDate(lastBackup.slice(0, 10)) : 'No backup yet'),
      link('#checkin-settings', 'Check-in questions', 'What you rate each day')));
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
      const res = await importHealthFile(file, { since: sinceSel.value || undefined, onProgress: (p) => { bar.value = p; } });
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

// ---------- backup ----------
export function renderData(root) {
  const counts = ['item', 'dose', 'workout', 'recovery', 'checkin', 'nutrition', 'lab', 'healthday'].map((t) => `${db.all(t).length} ${t}`).join(' · ');
  const restore = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    const f = restore.files[0];
    if (!f) return;
    if (!confirm('Restore this backup? It replaces everything currently in the app.')) { restore.value = ''; return; }
    try { await db.importAll(JSON.parse(await f.text()), { replace: true }); toast('Backup restored'); refresh(); }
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
      h('p', null, 'Everything is stored only on this phone, inside this app. There is no account and no server, so a backup file is your only copy if the phone is lost or the app is removed.'),
      h('small', { class: 'last' }, counts),
      h('button', { class: 'btn primary block', onclick: async () => {
        const data = await db.exportAll();
        await saveFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), `whole-health-backup-${today()}.json`);
        const s = db.settings(); s.lastBackup = new Date().toISOString(); await db.saveSettings(s); refresh();
      } }, 'Save backup file'),
      h('button', { class: 'btn block', onclick: () => saveFile(new Blob([csv()], { type: 'text/csv' }), `whole-health-daily-${today()}.csv`) }, 'Export daily table (CSV)'),
      field('Restore from backup', restore, 'Replaces everything in the app with the backup.'),
      field('Add from a file', add, 'Adds the records in a prepared file (for example a stack list) and keeps everything already here.')),
    h('div', { class: 'card' },
      h('button', { class: 'btn danger block', onclick: async () => {
        if (!confirm('Erase ALL data in this app? This cannot be undone.')) return;
        if (prompt('Type ERASE to confirm') !== 'ERASE') return;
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
    h('div', { class: 'card list' }, s.checkin.map((c, i) => h('div', { class: 'list-row' },
      h('span', null, h('strong', null, c.name), h('small', null, `0 = ${c.lo || 'low'}, 10 = ${c.hi || 'high'}`)),
      h('button', { class: 'icon-btn', 'aria-label': 'Remove ' + c.name, onclick: () => {
        if (!confirm(`Stop asking "${c.name}"? Past answers are kept.`)) return;
        s.checkin = s.checkin.filter((_, j) => j !== i); save();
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
