// Small SVG charts: one y-axis each, thin marks, touch crosshair + tooltip.
import { fmtShort, fmtNum } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  kids.forEach((k) => k != null && el.append(k));
  return el;
};

function niceTicks(lo, hi, n = 4) {
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo;
  const step0 = 10 ** Math.floor(Math.log10(span / n));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * step0).find((st) => span / st <= n) || step0 * 10;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const t = [];
  for (let v = a; v <= b + step / 2; v += step) t.push(Math.round(v * 1e6) / 1e6);
  return t;
}

// lineChart({ title, unit, points:[{date,v}], avg:[{date,v}]?, bands:[{from,to,label,slot}]?, slot })
export function lineChart({ title, unit = '', points, avg, bands = [], slot = 1 }) {
  const W = 360, H = 190, L = 40, R = 10, T = 10, B = 24;
  const wrap = document.createElement('figure');
  wrap.className = 'chart';
  const cap = document.createElement('figcaption');
  cap.textContent = title + (unit ? ` (${unit})` : '');
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.textContent = ' ';
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title });
  wrap.append(cap, tip, svg);

  const real = points.filter((p) => p.v != null);
  if (real.length < 2) {
    svg.append(s('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'ax' }));
    svg.lastChild.textContent = real.length ? 'Only 1 data point in this range' : 'No data in this range';
    return wrap;
  }
  const n = points.length;
  const vals = real.map((p) => p.v);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const X = (i) => L + (n === 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const iOf = new Map(points.map((p, i) => [p.date, i]));

  for (const b of bands) {
    const a = iOf.get(b.from < points[0].date ? points[0].date : b.from);
    const z = iOf.get(b.to > points[n - 1].date ? points[n - 1].date : b.to);
    if (a == null || z == null || z < a) continue;
    svg.append(s('rect', { x: X(a), y: T, width: Math.max(2, X(z) - X(a)), height: H - T - B, class: 'band band-' + b.slot }));
  }
  for (const t of ticks) {
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(t), y2: Y(t), class: 'grid' }));
    const tx = s('text', { x: L - 6, y: Y(t) + 3.5, 'text-anchor': 'end', class: 'ax' });
    tx.textContent = fmtNum(t, 1);
    svg.append(tx);
  }
  for (const i of [0, Math.floor((n - 1) / 2), n - 1]) {
    const tx = s('text', { x: X(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', class: 'ax' });
    tx.textContent = fmtShort(points[i].date);
    svg.append(tx);
  }
  const path = (pts) => {
    let d = '', pen = false;
    pts.forEach((p, i) => {
      if (p.v == null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(Math.max(y0, Math.min(y1, p.v))).toFixed(1);
      pen = true;
    });
    return d;
  };
  const sparse = real.length <= 45;
  if (avg) {
    // raw as faint dots, 7-day average as the line
    points.forEach((p, i) => p.v != null && svg.append(s('circle', { cx: X(i), cy: Y(p.v), r: 1.6, class: `dot faint s${slot}` })));
    svg.append(s('path', { d: path(avg), class: `line s${slot}` }));
  } else {
    svg.append(s('path', { d: path(points), class: `line s${slot}` }));
    if (sparse) points.forEach((p, i) => p.v != null && svg.append(s('circle', { cx: X(i), cy: Y(p.v), r: 3, class: `dot s${slot}` })));
  }

  const cross = s('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  const mark = s('circle', { r: 4.5, class: `dot ring s${slot}`, visibility: 'hidden' });
  svg.append(cross, mark);
  const move = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left) * (W / box.width);
    let i = Math.round(((px - L) / (W - L - R)) * (n - 1));
    i = Math.max(0, Math.min(n - 1, i));
    // snap to nearest day that has a value
    let best = null;
    for (let k = 0; k < n; k++) { const j = [i - k, i + k].find((q) => q >= 0 && q < n && points[q].v != null); if (j != null) { best = j; break; } }
    if (best == null) return;
    const p = points[best];
    cross.setAttribute('x1', X(best)); cross.setAttribute('x2', X(best)); cross.setAttribute('visibility', 'visible');
    mark.setAttribute('cx', X(best)); mark.setAttribute('cy', Y(p.v)); mark.setAttribute('visibility', 'visible');
    const a = avg && avg[best].v != null ? ` · 7-day avg ${fmtNum(avg[best].v, 1)}` : '';
    tip.textContent = `${fmtShort(p.date)}: ${fmtNum(p.v, 1)} ${unit}${a}`;
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  return wrap;
}

// scatter({ title, xLabel, yLabel, pts:[{x,y,date}] })
export function scatter({ title, xLabel, yLabel, pts }) {
  const W = 360, H = 240, L = 42, R = 10, T = 10, B = 36;
  const wrap = document.createElement('figure');
  wrap.className = 'chart';
  const cap = document.createElement('figcaption');
  cap.textContent = title;
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.textContent = 'Tap a point for its date';
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title });
  wrap.append(cap, tip, svg);
  if (pts.length < 3) return wrap;
  const xt = niceTicks(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)));
  const yt = niceTicks(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)));
  const X = (v) => L + ((v - xt[0]) / (xt[xt.length - 1] - xt[0])) * (W - L - R);
  const Y = (v) => T + (1 - (v - yt[0]) / (yt[yt.length - 1] - yt[0])) * (H - T - B);
  for (const t of yt) {
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(t), y2: Y(t), class: 'grid' }));
    const tx = s('text', { x: L - 6, y: Y(t) + 3.5, 'text-anchor': 'end', class: 'ax' }); tx.textContent = fmtNum(t, 1); svg.append(tx);
  }
  for (const t of xt) {
    const tx = s('text', { x: X(t), y: H - B + 14, 'text-anchor': 'middle', class: 'ax' }); tx.textContent = fmtNum(t, 1); svg.append(tx);
  }
  const xl = s('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle', class: 'ax' }); xl.textContent = xLabel; svg.append(xl);
  const yl = s('text', { x: 10, y: (T + H - B) / 2, 'text-anchor': 'middle', class: 'ax', transform: `rotate(-90 10 ${(T + H - B) / 2})` }); yl.textContent = yLabel; svg.append(yl);
  for (const p of pts) {
    const c = s('circle', { cx: X(p.x), cy: Y(p.y), r: 4, class: 'dot ring s1' });
    const hit = s('circle', { cx: X(p.x), cy: Y(p.y), r: 12, fill: 'transparent' });
    hit.addEventListener('pointerdown', () => { tip.textContent = `${fmtShort(p.date)}: ${xLabel} ${fmtNum(p.x, 1)}, ${yLabel} ${fmtNum(p.y, 1)}`; });
    svg.append(c, hit);
  }
  return wrap;
}
