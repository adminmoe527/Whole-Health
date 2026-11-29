// Reports: trends, A/B period comparison, streak patterns, correlations.
import * as db from '../db.js';
import { h, today, addDays, fmtNum, fmtShort, mean, sd, cohenD, pearson, effectLabel, num, refresh, daysBetween, dateRange } from '../util.js';
import { metricList, buildIndex, series, rolling, firstDate, itemSpans, itemDates, valuesOn, stackItems, findItem, itemLabel, DEFAULT_GAP_DAYS } from '../metrics.js';
import { lineChart, scatter } from '../charts.js';

const st = {
  tab: 'trends', range: 90, charts: ['health.sleepHrs', 'checkin.congestion'], smooth: true, shade: '',
  cmp: { a: '', b: '', aFrom: '', aTo: '', bFrom: '', bTo: '', skip: 0, gap: DEFAULT_GAP_DAYS },
  pat: { trig: 'health.sleepHrs', op: '<', val: 6, n: 4, out: 'checkin.congestion', lag: 0 },
  cor: { x: 'health.sleepHrs', y: 'checkin.energy', lag: 0 },
};
const MIN_N = 7;

function metricSelect(metrics, value, onchange, { allowNone } = {}) {
  const groups = [...new Set(metrics.map((m) => m.group))];
  const sel = h('select', { onchange: () => onchange(sel.value) },
    allowNone ? h('option', { value: '' }, '—') : null,
    groups.map((g) => h('optgroup', { label: g }, metrics.filter((m) => m.group === g).map((m) =>
      h('option', { value: m.key, selected: m.key === value }, m.label)))));
  return sel;
}
const rangeDates = () => {
  const to = today();
  const from = st.range === 'all' ? firstDate() : addDays(to, -(st.range - 1));
  return { from, to };
};
const caveat = () => h('p', { class: 'caveat' },
  'These are observations from one person, not controlled experiments. Other things that changed in the same period (sleep, diet, illness, season, training load) can produce the same difference. Treat a result as a lead to test, not as proof.');

export function render(root) {
  const metrics = metricList();
  const idx = buildIndex();
  const byKey = new Map(metrics.map((m) => [m.key, m]));
  root.append(h('div', { class: 'page-head' }, h('h1', null, 'Reports')),
    h('div', { class: 'tabs', role: 'tablist' }, [['trends', 'Trends'], ['compare', 'Compare'], ['pattern', 'Patterns'], ['corr', 'Correlate']].map(([k, l]) =>
      h('button', { role: 'tab', 'aria-selected': st.tab === k, class: st.tab === k ? 'on' : '', onclick: () => { st.tab = k; refresh(); } }, l))));
  ({ trends, compare, pattern, corr })[st.tab](root, metrics, idx, byKey);
}

// ---------- trends ----------
function trends(root, metrics, idx, byKey) {
  const { from, to } = rangeDates();
  const items = stackItems({ withDeleted: true });
  const shadeSel = h('select', { onchange: () => { st.shade = shadeSel.value; refresh(); } },
    h('option', { value: '' }, 'No shading'), items.map((i) => h('option', { value: i.id, selected: st.shade === i.id }, 'Shade: ' + itemLabel(i) + (i.deleted ? ' (deleted)' : ''))));
  root.append(
    h('div', { class: 'chips' }, [[30, '30d'], [90, '90d'], [182, '6 mo'], [365, '1 yr'], ['all', 'All']].map(([v, l]) =>
      h('button', { class: 'chip' + (st.range === v ? ' on' : ''), onclick: () => { st.range = v; refresh(); } }, l))),
    h('div', { class: 'row' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.smooth, onchange: (e) => { st.smooth = e.target.checked; refresh(); } }), ' 7-day average'),
      items.length ? shadeSel : null));
  const spans = st.shade ? itemSpans(st.shade) : [];
  const bands = spans.map((sp) => ({ from: sp.from, to: sp.to, slot: 2 }));
  if (spans.length) root.append(h('p', { class: 'legend' }, h('span', { class: 'swatch band-2' }), ` ${itemLabel(findItem(st.shade))}: ${spanText(spans)}`));
  st.charts.forEach((key, i) => {
    const m = byKey.get(key) || metrics[0];
    const pts = series(m, from, to, idx);
    const useAvg = st.smooth && !m.sparse && pts.filter((p) => p.v != null).length > 10;
    root.append(h('div', { class: 'card' },
      h('div', { class: 'row tight' }, metricSelect(metrics, m.key, (v) => { st.charts[i] = v; refresh(); }),
        st.charts.length > 1 ? h('button', { class: 'icon-btn', 'aria-label': 'Remove chart', onclick: () => { st.charts.splice(i, 1); refresh(); } }, '✕') : null),
      lineChart({ title: m.label, unit: m.unit, points: pts, avg: useAvg ? rolling(pts) : null, bands, slot: 1 }),
      summaryLine(pts)));
  });
  if (st.charts.length < 6)
    root.append(h('button', { class: 'btn block', onclick: () => { st.charts.push(metrics.find((m) => !st.charts.includes(m.key))?.key || metrics[0].key); refresh(); } }, '+ Add chart'));
}
function summaryLine(pts) {
  const v = pts.filter((p) => p.v != null).map((p) => p.v);
  if (!v.length) return null;
  return h('small', { class: 'last' }, `${v.length} days · avg ${fmtNum(mean(v), 1)} · min ${fmtNum(Math.min(...v), 1)} · max ${fmtNum(Math.max(...v), 1)}`);
}

// ---------- compare two periods ----------
const spanText = (spans) => spans.slice(0, 4).map((sp) => (sp.from === sp.to ? fmtShort(sp.from) : `${fmtShort(sp.from)} – ${fmtShort(sp.to)}`)).join(', ') + (spans.length > 4 ? ` and ${spans.length - 4} more` : '');

function compare(root, metrics, idx) {
  const c = st.cmp;
  const items = stackItems({ withDeleted: true }).sort((a, b) => a.name.localeCompare(b.name));
  // Dates that make up one side: an item's stretches of use, or a custom range.
  const datesFor = (k) => {
    if (c[k]) return itemDates(c[k], c.gap, c.skip);
    const from = c[k + 'From'] && addDays(c[k + 'From'], c.skip), to = c[k + 'To'];
    return from && to && from <= to ? dateRange(from, to) : [];
  };
  const side = (k, label) => {
    const sel = h('select', { onchange: () => { c[k] = sel.value; refresh(); } }, h('option', { value: '' }, 'Custom dates'),
      items.map((i) => h('option', { value: i.id, selected: c[k] === i.id }, 'While taking ' + itemLabel(i) + (i.deleted ? ' (deleted)' : ''))));
    let detail;
    if (c[k]) {
      const spans = itemSpans(c[k], c.gap);
      detail = h('small', { class: 'hint' }, spans.length
        ? `${spans.length} stretch${spans.length > 1 ? 'es' : ''} of use: ${spanText(spans)}`
        : 'No doses logged for this item yet.');
    } else {
      const f = h('input', { type: 'date', value: c[k + 'From'], 'aria-label': label + ' from', onchange: () => { c[k + 'From'] = f.value; refresh(); } });
      const t = h('input', { type: 'date', value: c[k + 'To'], 'aria-label': label + ' to', onchange: () => { c[k + 'To'] = t.value; refresh(); } });
      detail = h('div', { class: 'row' }, f, t);
    }
    return h('div', { class: 'card' }, h('strong', null, label), sel, detail);
  };
  const skip = h('input', { type: 'number', inputmode: 'numeric', value: c.skip, onchange: () => { c.skip = Math.max(0, num(skip.value) || 0); refresh(); } });
  const gap = h('input', { type: 'number', inputmode: 'numeric', value: c.gap, onchange: () => { c.gap = Math.max(0, num(gap.value) ?? DEFAULT_GAP_DAYS); refresh(); } });
  root.append(
    h('p', { class: 'lead' }, 'Compare every tracked metric between two periods — e.g. the weeks on creatine HCl vs the weeks on monohydrate.'),
    side('a', 'Period A'), side('b', 'Period B'),
    c.a || c.b ? h('label', { class: 'field inline' }, h('span', { class: 'field-label' }, 'A break longer than this many days ends a stretch'), gap) : null,
    h('label', { class: 'field inline' }, h('span', { class: 'field-label' }, 'Ignore first days of each stretch'), skip),
    h('small', { class: 'hint' }, '"While taking" counts only the stretches when doses were being logged, so time off an item is left out. Ignoring the first days drops the changeover window.'));
  const A = datesFor('a'), B = datesFor('b');
  if (!A.length || !B.length) return root.append(h('p', { class: 'empty' }, 'Pick both periods to run the comparison.'));
  const inB = new Set(B);
  const both = A.filter((d) => inB.has(d)).length;
  if (both) root.append(h('p', { class: 'banner' }, `${both} day(s) fall in both periods and are counted on both sides.`));

  const rows = [];
  for (const m of metrics) {
    if (m.group === 'Stack' || m.sparse) continue;
    const a = valuesOn(m, A, idx), b = valuesOn(m, B, idx);
    if (!a.vals.length || !b.vals.length || (!a.real && !b.real)) continue;
    rows.push({ m, a: a.vals, b: b.vals, ma: mean(a.vals), mb: mean(b.vals), d: cohenD(a.vals, b.vals) });
  }
  rows.sort((x, y) => Math.abs(y.d ?? 0) - Math.abs(x.d ?? 0));
  if (!rows.length) return root.append(h('p', { class: 'empty' }, 'No metric has data in both periods yet.'));
  root.append(h('div', { class: 'card' },
    h('small', { class: 'last' }, `A: ${A.length} days · B: ${B.length} days · sorted by size of difference`),
    h('div', { class: 'scroll-x' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Metric'), h('th', { class: 'n' }, 'A avg'), h('th', { class: 'n' }, 'B avg'), h('th', { class: 'n' }, 'Change'), h('th', null, 'Effect'))),
      h('tbody', null, rows.map((r) => {
        const thin = r.a.length < MIN_N || r.b.length < MIN_N;
        const delta = r.mb - r.ma;
        return h('tr', { class: thin ? 'thin' : '' },
          h('td', null, r.m.label, h('br'), h('small', null, `n ${r.a.length} / ${r.b.length}${r.m.unit ? ' · ' + r.m.unit : ''}`)),
          h('td', { class: 'n' }, fmtNum(r.ma, 1)), h('td', { class: 'n' }, fmtNum(r.mb, 1)),
          h('td', { class: 'n' }, (delta > 0 ? '+' : '') + fmtNum(delta, 1), r.ma ? h('small', null, h('br'), `${delta > 0 ? '+' : ''}${fmtNum((delta / Math.abs(r.ma)) * 100, 0)}%`) : null),
          h('td', null, thin ? h('small', null, 'too few days') : effectLabel(r.d), !thin && r.d != null ? h('small', null, h('br'), `d ${fmtNum(r.d, 2)}`) : null));
      })))),
    h('small', { class: 'hint' }, `Effect = difference relative to your normal day-to-day variation (Cohen's d: <0.2 negligible, 0.2–0.5 small, 0.5–0.8 medium, >0.8 large). Rows with fewer than ${MIN_N} days on either side are not rated.`)),
    caveat());
}

// ---------- streak pattern ----------
function pattern(root, metrics, idx, byKey) {
  const p = st.pat;
  const { from, to } = { from: firstDate(), to: today() };
  const trig = byKey.get(p.trig) || metrics[0], out = byKey.get(p.out) || metrics[0];
  const op = h('select', { onchange: () => { p.op = op.value; refresh(); } }, ['<', '<=', '>', '>='].map((o) => h('option', { value: o, selected: p.op === o }, o === '<=' ? '≤' : o === '>=' ? '≥' : o)));
  const val = h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: p.val, onchange: () => { p.val = num(val.value) ?? 0; refresh(); } });
  const n = h('input', { type: 'number', inputmode: 'numeric', min: 1, value: p.n, onchange: () => { p.n = Math.max(1, num(n.value) || 1); refresh(); } });
  const lag = h('select', { onchange: () => { p.lag = Number(lag.value); refresh(); } }, [[0, 'that same day'], [1, 'the next day'], [2, 'two days later']].map(([v, l]) => h('option', { value: v, selected: p.lag === v }, l)));
  root.append(
    h('p', { class: 'lead' }, 'Test an "after several days in a row of X, what happens to Y?" question.'),
    h('div', { class: 'card sentence' },
      h('span', null, 'When'), metricSelect(metrics, trig.key, (v) => { p.trig = v; refresh(); }),
      h('span', null, 'is'), op, val, h('span', null, trig.unit),
      h('span', null, 'for'), n, h('span', null, 'day(s) in a row, what is'),
      metricSelect(metrics, out.key, (v) => { p.out = v; refresh(); }), lag, h('span', null, '?')),
    h('small', { class: 'hint' }, 'Sleep is credited to the morning you wake up, so "4 short nights in a row → congestion that same day" means the day after the 4th short night.'));

  const test = { '<': (v) => v < p.val, '<=': (v) => v <= p.val, '>': (v) => v > p.val, '>=': (v) => v >= p.val }[p.op];
  const ts = series(trig, from, to, idx);
  const outMap = new Map(series(out, from, addDays(to, 2), idx).map((x) => [x.date, x.v]));
  let run = 0, episodes = 0;
  const hit = [], rest = [], hitDates = [];
  for (const pt of ts) {
    run = pt.v != null && test(pt.v) ? run + 1 : 0;
    const o = outMap.get(addDays(pt.date, p.lag));
    if (run === p.n) episodes++;
    if (o == null) continue;
    if (run >= p.n) { hit.push(o); hitDates.push(pt.date); } else if (pt.v != null) rest.push(o);
  }
  if (!hit.length)
    return root.append(h('p', { class: 'empty' }, episodes
      ? `The condition occurred ${episodes} time(s), but ${out.label} was not logged on those days.`
      : `No stretch of ${p.n} day(s) in a row matching that condition in your data yet (${ts.filter((x) => x.v != null).length} days of ${trig.label} on record).`));
  const d = cohenD(rest, hit);
  const thin = hit.length < MIN_N || rest.length < MIN_N;
  const delta = mean(hit) - mean(rest);
  root.append(h('div', { class: 'card' },
    h('div', { class: 'stats two' },
      h('div', { class: 'stat' }, h('span', null, 'After the streak'), h('strong', null, fmtNum(mean(hit), 1), h('small', null, ' ' + out.unit)), h('span', null, `${hit.length} days · ${episodes} episode(s)`)),
      h('div', { class: 'stat' }, h('span', null, 'All other days'), h('strong', null, fmtNum(mean(rest), 1), h('small', null, ' ' + out.unit)), h('span', null, `${rest.length} days`))),
    h('p', null, h('strong', null, `${out.label}: ${delta > 0 ? '+' : ''}${fmtNum(delta, 1)} ${out.unit} `),
      thin ? `— only ${Math.min(hit.length, rest.length)} days on the smaller side; too few to rate (need ${MIN_N}+).`
        : `— ${effectLabel(d)} effect (d ${fmtNum(d, 2)}; SD on other days ${fmtNum(sd(rest), 1)}).`),
    h('small', { class: 'last' }, 'Streak days: ' + hitDates.slice(-12).map(fmtShort).join(', ') + (hitDates.length > 12 ? ' …' : ''))),
    caveat());
}

// ---------- correlation ----------
function corr(root, metrics, idx, byKey) {
  const c = st.cor;
  const mx = byKey.get(c.x) || metrics[0], my = byKey.get(c.y) || metrics[0];
  const lag = h('select', { onchange: () => { c.lag = Number(lag.value); refresh(); } }, [[0, 'same day'], [1, 'next day'], [2, '2 days later'], [3, '3 days later']].map(([v, l]) => h('option', { value: v, selected: c.lag === v }, l)));
  root.append(
    h('p', { class: 'lead' }, 'Does one metric move with another?'),
    h('div', { class: 'card sentence' }, h('span', null, 'Compare'), metricSelect(metrics, mx.key, (v) => { c.x = v; refresh(); }),
      h('span', null, 'against'), metricSelect(metrics, my.key, (v) => { c.y = v; refresh(); }), lag));
  const from = firstDate(), to = today();
  const ymap = new Map(series(my, from, addDays(to, 3), idx).map((p) => [p.date, p.v]));
  const pts = [];
  for (const p of series(mx, from, to, idx)) {
    const y = ymap.get(addDays(p.date, c.lag));
    if (p.v != null && y != null) pts.push({ x: p.v, y, date: p.date });
  }
  if (pts.length < MIN_N) return root.append(h('p', { class: 'empty' }, `Only ${pts.length} day(s) have both values. Need at least ${MIN_N} for a correlation.`));
  const r = pearson(pts.map((p) => p.x), pts.map((p) => p.y));
  const strength = r == null ? 'not computable (no variation)' : Math.abs(r) < 0.1 ? 'no relationship' : Math.abs(r) < 0.3 ? 'weak' : Math.abs(r) < 0.5 ? 'moderate' : 'strong';
  root.append(h('div', { class: 'card' },
    h('p', null, h('strong', null, r == null ? 'r n/a' : `r = ${fmtNum(r, 2)}`), ` · ${strength}${r != null && Math.abs(r) >= 0.1 ? (r > 0 ? ' (move together)' : ' (move opposite)') : ''} · ${pts.length} days`),
    scatter({ title: `${my.label} vs ${mx.label}`, xLabel: mx.label, yLabel: my.label, pts }),
    pts.length < 30 ? h('small', { class: 'hint' }, 'Under 30 paired days, r swings a lot from chance alone. Keep logging before acting on it.') : null),
    caveat());
}
