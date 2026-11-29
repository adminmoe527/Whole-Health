// Peptides, supplements, medications: definitions + dose log.
import * as db from '../db.js';
import { h, sheet, field, select, num, today, nowTime, fmtDate, DOW, toast, refresh } from '../util.js';
import { itemLabel, stackItems, findItem } from '../metrics.js';

export const KINDS = [['peptide', 'Peptide'], ['supplement', 'Supplement'], ['medication', 'Medication']];
export const ROUTES = [
  ['subq', 'Injection – subcutaneous'], ['im', 'Injection – intramuscular'], ['oral', 'Oral (swallow)'],
  ['sublingual', 'Sublingual (under tongue)'], ['nasal', 'Nasal'], ['topical', 'Topical'],
];
export const routeName = (r) => (ROUTES.find((x) => x[0] === r) || [r, r || ''])[1];
const SITES = ['Abdomen L', 'Abdomen R', 'Thigh L', 'Thigh R', 'Glute L', 'Glute R', 'Delt L', 'Delt R'];
const isInj = (r) => r === 'subq' || r === 'im';

export function itemSheet(item) {
  const it = item ? { ...item } : { type: 'item', kind: 'supplement', unit: 'mg', route: 'oral', days: [0, 1, 2, 3, 4, 5, 6], active: true };
  const name = h('input', { value: it.name || '', placeholder: 'e.g. Creatine' });
  const form = h('input', { value: it.form || '', placeholder: 'e.g. HCl, monohydrate, brand' });
  const kind = select(KINDS, it.kind);
  const dose = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: it.dose ?? '' });
  const unit = select(['mg', 'mcg', 'g', 'IU', 'mL', 'units', 'capsule', 'tablet', 'scoop', 'spray', 'drop'], it.unit);
  const route = select(ROUTES, it.route);
  const timing = h('input', { value: it.timing || '', placeholder: 'e.g. AM fasted, pre-workout, bedtime' });
  const notes = h('textarea', { rows: 2 }, it.notes || '');
  const active = h('input', { type: 'checkbox', checked: it.active !== false });
  const days = new Set(it.days || []);
  const dayChips = h('div', { class: 'chips' }, DOW.map((d, i) => {
    const b = h('button', { type: 'button', class: 'chip' + (days.has(i) ? ' on' : ''), onclick: () => { days.has(i) ? days.delete(i) : days.add(i); b.classList.toggle('on'); } }, d);
    return b;
  }));
  const s = sheet(item ? 'Edit item' : 'Add to stack', h('div', null,
    field('Name', name),
    field('Form / variant', form, 'Log different forms as separate items so reports can compare them (creatine HCl vs monohydrate).'),
    h('div', { class: 'row' }, field('Type', kind), field('Route', route)),
    h('div', { class: 'row' }, field('Usual dose', dose), field('Unit', unit)),
    field('Scheduled days', dayChips),
    field('Timing', timing),
    field('Notes', notes),
    h('label', { class: 'check' }, active, ' Currently taking (show on Today)'),
    h('div', { class: 'actions' },
      item ? h('button', { class: 'btn danger', onclick: async () => {
        if (!confirm('Delete this item? Its dose history stays in Reports.')) return;
        await db.put({ ...item, deleted: true, active: false }); s.close(); refresh();
      } }, 'Delete') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        if (!name.value.trim()) return toast('Name is required');
        Object.assign(it, { name: name.value.trim(), form: form.value.trim(), kind: kind.value, dose: num(dose.value), unit: unit.value,
          route: route.value, timing: timing.value.trim(), notes: notes.value.trim(), active: active.checked, days: [...days].sort() });
        await db.put(it); s.close(); refresh();
      } }, 'Save'))));
}

export async function quickDose(item, date) {
  const isToday = date === today();
  await db.put({ type: 'dose', itemId: item.id, itemName: item.name, itemForm: item.form || '', date, time: isToday ? nowTime() : '', dose: item.dose ?? null, unit: item.unit, route: item.route });
  refresh();
}

export function doseSheet(item, date, existing) {
  const d = existing ? { ...existing } : { type: 'dose', itemId: item.id, itemName: item.name, itemForm: item.form || '', date, time: date === today() ? nowTime() : '', dose: item.dose ?? null, unit: item.unit, route: item.route };
  const dt = h('input', { type: 'date', value: d.date });
  const time = h('input', { type: 'time', value: d.time || '' });
  const dose = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: d.dose ?? '' });
  const route = select(ROUTES, d.route);
  const site = select([['', '—'], ...SITES], d.site || '');
  const siteField = field('Injection site', site);
  const sync = () => { siteField.style.display = isInj(route.value) ? '' : 'none'; };
  route.addEventListener('change', sync); sync();
  const notes = h('textarea', { rows: 2, placeholder: 'Reaction, batch/vial, anything notable' }, d.notes || '');
  const s = sheet(itemLabel(item), h('div', null,
    h('div', { class: 'row' }, field('Date', dt), field('Time', time)),
    h('div', { class: 'row' }, field(`Dose (${d.unit || item.unit || ''})`, dose), field('Route', route)),
    siteField,
    field('Notes', notes),
    h('div', { class: 'actions' },
      existing ? h('button', { class: 'btn danger', onclick: async () => { await db.del(existing.id); s.close(); refresh(); } }, 'Delete') : null,
      h('button', { class: 'btn primary', onclick: async () => {
        Object.assign(d, { date: dt.value || date, time: time.value, dose: num(dose.value), route: route.value, site: isInj(route.value) ? site.value : '', notes: notes.value.trim() });
        await db.put(d); s.close(); refresh();
      } }, existing ? 'Save' : 'Log dose'))));
}

export function render(root) {
  const items = stackItems().sort((a, b) => a.name.localeCompare(b.name));
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Stack'),
    h('button', { class: 'btn primary small', onclick: () => itemSheet() }, '+ Add')));
  if (!items.length)
    root.append(h('p', { class: 'empty' }, 'Add each peptide, supplement, or medication once. After that, logging a dose is one tap from Today.'));
  for (const [k, label] of KINDS) {
    const list = items.filter((i) => i.kind === k);
    if (!list.length) continue;
    root.append(h('h3', null, label + 's'), h('div', { class: 'card list' }, list.map((it) =>
      h('button', { class: 'list-row' + (it.active === false ? ' muted' : ''), onclick: () => itemSheet(it) },
        h('span', null, h('strong', null, itemLabel(it)),
          h('small', null, [it.dose != null ? `${it.dose} ${it.unit}` : null, routeName(it.route), it.timing, it.active === false ? 'paused' : (it.days || []).length === 7 ? 'daily' : (it.days || []).map((d) => DOW[d]).join(' ')].filter(Boolean).join(' · '))),
        h('span', { class: 'chev' }, '›')))));
  }
  const doses = db.all('dose').sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).slice(0, 40);
  if (doses.length) {
    root.append(h('h3', null, 'Recent doses'), h('div', { class: 'card list' }, doses.map((d) => {
      const it = findItem(d.itemId) || { name: 'Removed item' };
      return h('button', { class: 'list-row', onclick: () => doseSheet(it, d.date, d) },
        h('span', null, h('strong', null, itemLabel(it)),
          h('small', null, [fmtDate(d.date), d.time, d.dose != null ? `${d.dose} ${d.unit || ''}` : null, routeName(d.route), d.site].filter(Boolean).join(' · '))),
        h('span', { class: 'chev' }, '›'));
    })));
  }
}
