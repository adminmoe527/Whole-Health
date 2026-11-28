// Recovery sessions (sauna / red light / Epsom / custom), nutrition, body metrics, labs.
import * as db from '../db.js';
import { h, sheet, field, select, num, today, nowTime, fmtDate, toast, refresh, addDays, fmtNum } from '../util.js';
import { buildIndex } from '../metrics.js';

// ---------- recovery ----------
const FIELD_DEFS = {
  durationMin: ['Minutes', 'number'], tempF: ['Temp (°F)', 'number'], cups: ['Epsom salt (cups)', 'number'],
  distanceIn: ['Distance (in)', 'number'], area: ['Body area', 'text'], kind: ['Type', 'text'],
};
const PLACEHOLDER = { area: 'face, lower back, full body…', kind: 'infrared, dry, steam…' };

export function recoverySheet(mod, date, existing) {
  const prev = db.all('recovery').filter((r) => r.modality === mod.key).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')))[0];
  const r = existing ? { ...existing } : { type: 'recovery', modality: mod.key, date, time: date === today() ? nowTime() : '', ...pick(prev, mod.fields) };
  const dt = h('input', { type: 'date', value: r.date });
  const time = h('input', { type: 'time', value: r.time || '' });
  const inputs = {};
  const fields = (mod.fields || ['durationMin']).map((k) => {
    const [label, type] = FIELD_DEFS[k] || [k, 'text'];
    inputs[k] = h('input', type === 'number' ? { type: 'number', inputmode: 'decimal', step: 'any', value: r[k] ?? '' } : { value: r[k] ?? '', placeholder: PLACEHOLDER[k] || '' });
    return field(label, inputs[k]);
  });
  const notes = h('textarea', { rows: 2 }, r.notes || '');
  const s = sheet(mod.name, h('div', null,
    h('div', { class: 'row' }, field('Date', dt), field('Time', time)),
    h('div', { class: 'grid2' }, fields),
    field('Notes', notes),
    !existing && prev ? h('small', { class: 'hint' }, 'Pre-filled from your last session.') : null,
    h('div', { class: 'actions' },
      existing ? h('button', { class: 'btn danger', onclick: async () => { await db.del(existing.id); s.close(); refresh(); } }, 'Delete') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        r.date = dt.value || date; r.time = time.value; r.notes = notes.value.trim();
        for (const [k, el] of Object.entries(inputs)) r[k] = el.type === 'number' ? num(el.value) : el.value.trim();
        if (!r.durationMin) return toast('Enter minutes');
        await db.put(r); s.close(); refresh();
      } }, existing ? 'Save' : 'Log session'))));
}
const pick = (o, keys = []) => (o ? Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]])) : {});

export function recoverySummary(r) {
  return [r.durationMin ? `${r.durationMin} min` : null, r.tempF ? `${r.tempF}°F` : null, r.cups ? `${r.cups} cups` : null,
    r.distanceIn ? `${r.distanceIn} in` : null, r.area, r.kind].filter(Boolean).join(' · ');
}

export function renderRecovery(root) {
  const mods = db.settings().modalities;
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Recovery'))),
    h('div', { class: 'chips' }, mods.map((m) => h('button', { class: 'chip', onclick: () => recoverySheet(m, today()) }, `${m.icon || ''} + ${m.name}`)),
      h('button', { class: 'chip', onclick: addModality }, '+ New type')));
  const list = db.all('recovery').sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).slice(0, 60);
  if (!list.length) root.append(h('p', { class: 'empty' }, 'No sessions logged yet.'));
  else root.append(h('div', { class: 'card list' }, list.map((r) => {
    const m = mods.find((x) => x.key === r.modality) || { name: r.modality, fields: ['durationMin'] };
    return h('button', { class: 'list-row', onclick: () => recoverySheet(m, r.date, r) },
      h('span', null, h('strong', null, `${m.icon || ''} ${m.name}`), h('small', null, `${fmtDate(r.date)}${r.time ? ' ' + r.time : ''} · ${recoverySummary(r)}`)),
      h('span', { class: 'chev' }, '›'));
  })));
}
async function addModality() {
  const name = prompt('Name of the new recovery type (e.g. Cold plunge, Massage gun)');
  if (!name?.trim()) return;
  const s = db.settings();
  const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + Date.now().toString(36).slice(-3);
  s.modalities = [...s.modalities, { key, name: name.trim(), icon: '•', fields: ['durationMin', 'tempF'] }];
  await db.saveSettings(s); refresh();
}

// ---------- nutrition (daily totals) ----------
const MACROS = [['calories', 'Calories (kcal)'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'], ['fiber', 'Fiber (g)'], ['waterOz', 'Water (oz)']];
export function nutritionSheet(date) {
  const existing = db.get('nutrition:' + date);
  const imported = db.get('health:' + date)?.m || {};
  const r = existing ? { ...existing } : { id: 'nutrition:' + date, type: 'nutrition', date };
  const inputs = {};
  const s = sheet('Nutrition · ' + fmtDate(date), h('div', null,
    h('div', { class: 'grid2' }, MACROS.map(([k, label]) => {
      inputs[k] = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: r[k] ?? '', placeholder: imported[k] != null ? `${Math.round(imported[k])} (Health)` : '' });
      return field(label, inputs[k]);
    })),
    h('small', { class: 'hint' }, 'Leave a field blank to use the value imported from Apple Health (MyFitnessPal writes there). Anything typed here overrides the import for this day.'),
    h('div', { class: 'actions' },
      existing ? h('button', { class: 'btn danger', onclick: async () => { await db.del(existing.id); s.close(); refresh(); } }, 'Clear') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        let any = false;
        for (const [k] of MACROS) { const v = num(inputs[k].value); if (v == null) delete r[k]; else { r[k] = v; any = true; } }
        if (any) await db.put(r); else if (existing) await db.del(existing.id);
        s.close(); refresh();
      } }, 'Save'))));
}
export function nutritionFor(date, idx) {
  const n = idx.nutrition.get(date) || {}, hm = idx.health.get(date) || {};
  const out = {};
  for (const [k] of MACROS) { const v = n[k] ?? hm[k]; if (v != null) out[k] = v; }
  return out;
}
export function renderNutrition(root) {
  const idx = buildIndex();
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Nutrition')),
    h('button', { class: 'btn primary small', onclick: () => nutritionSheet(today()) }, 'Log today')));
  const rows = [];
  for (let i = 0; i < 30; i++) {
    const d = addDays(today(), -i), n = nutritionFor(d, idx);
    if (!Object.keys(n).length) continue;
    rows.push(h('tr', { onclick: () => nutritionSheet(d) }, h('td', null, fmtDate(d, { month: 'short', day: 'numeric' })),
      ['calories', 'protein', 'carbs', 'fat'].map((k) => h('td', { class: 'n' }, n[k] != null ? fmtNum(n[k], 0) : '–'))));
  }
  root.append(rows.length
    ? h('div', { class: 'card' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Date', 'kcal', 'P', 'C', 'F'].map((x, i) => h('th', { class: i ? 'n' : '' }, x)))), h('tbody', null, rows)))
    : h('p', { class: 'empty' }, 'No nutrition data in the last 30 days. Log daily totals here, or import Apple Health to pull in what MyFitnessPal recorded.'));
}

// ---------- body metrics (manual override of Health import) ----------
const BODY = [['weight', 'Weight (lb)'], ['bodyFat', 'Body fat (%)'], ['sleepHrs', 'Sleep (h)'], ['rhr', 'Resting HR'], ['hrv', 'HRV (ms)']];
export function bodySheet(date) {
  const existing = db.get('body:' + date);
  const imported = db.get('health:' + date)?.m || {};
  const r = existing ? { ...existing } : { id: 'body:' + date, type: 'body', date };
  const inputs = {};
  const s = sheet('Body · ' + fmtDate(date), h('div', null,
    h('div', { class: 'grid2' }, BODY.map(([k, label]) => {
      inputs[k] = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: r[k] ?? '', placeholder: imported[k] != null ? `${fmtNum(imported[k], 1)} (Health)` : '' });
      return field(label, inputs[k]);
    })),
    h('small', { class: 'hint' }, 'Optional. Use this between Apple Health imports, or to correct an imported value.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: async () => {
      let any = false;
      for (const [k] of BODY) { const v = num(inputs[k].value); if (v == null) delete r[k]; else { r[k] = v; any = true; } }
      if (any) await db.put(r); else if (existing) await db.del(existing.id);
      s.close(); refresh();
    } }, 'Save'))));
}

// ---------- labs ----------
const COMMON = ['Total testosterone', 'Free testosterone', 'Estradiol', 'SHBG', 'LH', 'FSH', 'Prolactin', 'DHEA-S', 'Cortisol', 'IGF-1', 'TSH', 'Free T4', 'Free T3',
  'Glucose (fasting)', 'HbA1c', 'Insulin (fasting)', 'Total cholesterol', 'LDL-C', 'HDL-C', 'Triglycerides', 'ApoB', 'Lp(a)', 'hs-CRP', 'Homocysteine',
  'ALT', 'AST', 'GGT', 'Creatinine', 'eGFR', 'BUN', 'Uric acid', 'Hemoglobin', 'Hematocrit', 'RBC', 'WBC', 'Platelets', 'Ferritin', 'Iron', 'Vitamin D (25-OH)', 'Vitamin B12', 'Magnesium', 'PSA'];
export const outOfRange = (m) => m.value != null && ((m.low != null && m.value < m.low) || (m.high != null && m.value > m.high));

function labSheet(lab) {
  const l = lab ? structuredClone(lab) : { type: 'lab', date: today(), name: '', markers: [], files: [] };
  const date = h('input', { type: 'date', value: l.date });
  const name = h('input', { value: l.name, placeholder: 'e.g. Quest – comprehensive panel' });
  const notes = h('textarea', { rows: 2, placeholder: 'Fasted? Time of draw? Days since last dose?' }, l.notes || '');
  const rows = h('div', { class: 'markers' });
  const drawRows = () => rows.replaceChildren(
    h('datalist', { id: 'marker-names' }, [...new Set([...COMMON, ...db.all('lab').flatMap((x) => x.markers.map((m) => m.name))])].map((n) => h('option', { value: n }))),
    ...l.markers.map((m, i) => {
      const bind = (key, attrs, isNum = true) => { const el = h('input', { ...attrs, value: m[key] ?? '', oninput: () => { m[key] = isNum ? num(el.value) : el.value; } }); return el; };
      const nm = bind('name', { list: 'marker-names', placeholder: 'Marker', class: 'mk-name' }, false);
      return h('div', { class: 'marker' }, nm,
        h('button', { class: 'icon-btn', 'aria-label': 'Remove marker', onclick: () => { l.markers.splice(i, 1); drawRows(); } }, '✕'),
        bind('value', { type: 'number', inputmode: 'decimal', step: 'any', placeholder: 'Value' }),
        bind('unit', { placeholder: 'Unit' }, false),
        bind('low', { type: 'number', inputmode: 'decimal', step: 'any', placeholder: 'Ref low' }),
        bind('high', { type: 'number', inputmode: 'decimal', step: 'any', placeholder: 'Ref high' }));
    }));
  const addRow = (seed = {}) => { l.markers.push({ name: '', value: null, unit: '', low: null, high: null, ...seed }); drawRows(); };
  // Re-use units and reference ranges from the previous panel.
  const prior = db.all('lab').filter((x) => x.id !== l.id).sort((a, b) => b.date.localeCompare(a.date))[0];
  drawRows();
  const fileList = h('div', { class: 'files' });
  const drawFiles = () => fileList.replaceChildren(...(l.files || []).map((f, i) => h('div', { class: 'file' },
    h('button', { class: 'link', onclick: async () => {
      const rec = await db.getFile(f.id);
      if (!rec) return toast('File not found');
      const url = URL.createObjectURL(new Blob([rec.data], { type: rec.mime }));
      sheet(f.name, (rec.mime || '').startsWith('image/')
        ? h('img', { src: url, class: 'preview', alt: f.name })
        : h('a', { class: 'btn primary block', href: url, target: '_blank', rel: 'noopener' }, 'Open ' + f.name));
    } }, '📎 ' + f.name),
    h('button', { class: 'icon-btn', 'aria-label': 'Remove file', onclick: async () => { await db.delFile(f.id); l.files.splice(i, 1); drawFiles(); } }, '✕'))));
  drawFiles();
  const picker = h('input', { type: 'file', accept: 'application/pdf,image/*', multiple: true, onchange: async () => {
    for (const f of picker.files) l.files.push(await db.putFile(f));
    picker.value = ''; drawFiles();
  } });
  const s = sheet(lab ? 'Edit lab result' : 'Add lab result', h('div', null,
    h('div', { class: 'row' }, field('Draw date', date), field('Lab / panel', name)),
    field('Report file (PDF or photo)', picker, 'Stored on this phone alongside the values. Values are entered below — the app does not read numbers out of the PDF.'),
    fileList,
    h('h3', null, 'Markers'),
    rows,
    h('div', { class: 'actions left' },
      h('button', { class: 'btn small', onclick: () => addRow() }, '+ Marker'),
      prior && !l.markers.length ? h('button', { class: 'btn small', onclick: () => { prior.markers.forEach((m) => l.markers.push({ name: m.name, value: null, unit: m.unit, low: m.low, high: m.high })); drawRows(); } }, 'Copy markers from last panel') : null),
    field('Notes', notes),
    h('div', { class: 'actions' },
      lab ? h('button', { class: 'btn danger', onclick: async () => {
        if (!confirm('Delete this lab result and its files?')) return;
        for (const f of lab.files || []) await db.delFile(f.id);
        await db.del(lab.id); s.close(); refresh();
      } }, 'Delete') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        l.date = date.value || l.date; l.name = name.value.trim() || 'Lab panel'; l.notes = notes.value.trim();
        l.markers = l.markers.filter((m) => m.name?.trim()).map((m) => ({ ...m, name: m.name.trim() }));
        await db.put(l); s.close(); refresh();
      } }, 'Save'))));
}

export function renderLabs(root) {
  root.append(h('div', { class: 'page-head' }, h('div', null, h('a', { href: '#more', class: 'back' }, '‹ More'), h('h1', null, 'Blood work')),
    h('button', { class: 'btn primary small', onclick: () => labSheet() }, '+ Add')));
  const labs = db.all('lab').sort((a, b) => b.date.localeCompare(a.date));
  if (!labs.length) return root.append(h('p', { class: 'empty' }, 'Add a panel with its draw date, attach the PDF or a photo, and enter the markers you care about. Markers then show up in Reports → Trends on the same timeline as everything else.'));
  for (const l of labs) {
    root.append(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('span', null, h('strong', null, l.name), h('br'), h('small', null, fmtDate(l.date, { year: 'numeric', month: 'short', day: 'numeric' }) + (l.files?.length ? ` · ${l.files.length} file(s)` : ''))),
        h('button', { class: 'btn small', onclick: () => labSheet(l) }, 'Open')),
      l.markers.length ? h('table', { class: 'tbl' }, h('tbody', null, l.markers.map((m) => h('tr', null,
        h('td', null, m.name),
        h('td', { class: 'n' }, h('span', { class: outOfRange(m) ? 'flag' : '' }, (outOfRange(m) ? (m.value < m.low ? '▼ ' : '▲ ') : '') + fmtNum(m.value, 2)), ' ', h('small', null, m.unit || '')),
        h('td', { class: 'n' }, h('small', null, m.low != null || m.high != null ? `${m.low ?? ''}–${m.high ?? ''}` : '')))))) : null,
      l.notes ? h('p', { class: 'note' }, l.notes) : null));
  }
}
