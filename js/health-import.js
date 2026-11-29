// Apple Health export importer. Reads export.zip (or export.xml) straight from the
// file picker as a stream — nothing is uploaded anywhere — and reduces millions of raw
// samples to one row of daily metrics per date.

const P = 'HKQuantityTypeIdentifier';
// agg: sum = daily total (per source, highest source wins to avoid double counting
// phone + watch + ring), avg = mean of samples, last = latest sample of the day.
const TYPES = {
  [P + 'StepCount']: { key: 'steps', agg: 'sum' },
  [P + 'ActiveEnergyBurned']: { key: 'activeKcal', agg: 'sum', conv: energy },
  [P + 'BasalEnergyBurned']: { key: 'basalKcal', agg: 'sum', conv: energy },
  [P + 'AppleExerciseTime']: { key: 'exerciseMin', agg: 'sum' },
  [P + 'DietaryEnergyConsumed']: { key: 'calories', agg: 'sum', conv: energy },
  [P + 'DietaryProtein']: { key: 'protein', agg: 'sum' },
  [P + 'DietaryCarbohydrates']: { key: 'carbs', agg: 'sum' },
  [P + 'DietaryFatTotal']: { key: 'fat', agg: 'sum' },
  [P + 'DietaryFiber']: { key: 'fiber', agg: 'sum' },
  [P + 'DietarySugar']: { key: 'sugar', agg: 'sum' },
  [P + 'DietarySodium']: { key: 'sodiumMg', agg: 'sum', conv: (v, u) => (u === 'g' ? v * 1000 : v) },
  [P + 'DietaryWater']: { key: 'waterOz', agg: 'sum', conv: (v, u) => (u === 'mL' ? v / 29.5735 : u === 'L' ? v * 33.814 : v) },
  [P + 'RestingHeartRate']: { key: 'rhr', agg: 'avg' },
  [P + 'HeartRateVariabilitySDNN']: { key: 'hrv', agg: 'avg' },
  [P + 'RespiratoryRate']: { key: 'respRate', agg: 'avg' },
  [P + 'OxygenSaturation']: { key: 'spo2', agg: 'avg', conv: pct },
  [P + 'BodyTemperature']: { key: 'bodyTempF', agg: 'avg', conv: temp },
  [P + 'BloodPressureSystolic']: { key: 'bpSys', agg: 'avg' },
  [P + 'BloodPressureDiastolic']: { key: 'bpDia', agg: 'avg' },
  [P + 'BloodGlucose']: { key: 'glucose', agg: 'avg', conv: (v, u) => (u.startsWith('mmol') ? v * 18.016 : v) },
  [P + 'BodyMass']: { key: 'weight', agg: 'last', conv: mass },
  [P + 'LeanBodyMass']: { key: 'leanMass', agg: 'last', conv: mass },
  [P + 'BodyFatPercentage']: { key: 'bodyFat', agg: 'last', conv: pct },
  [P + 'VO2Max']: { key: 'vo2max', agg: 'last' },
  [P + 'AppleSleepingWristTemperature']: { key: 'wristTempF', agg: 'last', conv: temp },
};
const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis';

function energy(v, u) { return u === 'kJ' ? v / 4.184 : v; }
function pct(v, u) { return u === '%' && v <= 1 ? v * 100 : v; }
function temp(v, u) { return u === 'degC' ? v * 9 / 5 + 32 : v; }
function mass(v, u) { return u === 'kg' ? v * 2.2046226 : u === 'g' ? v / 453.59237 : u === 'st' ? v * 14 : v; }

function attr(tag, name) {
  const k = ' ' + name + '="';
  const i = tag.indexOf(k);
  if (i < 0) return null;
  const s = i + k.length;
  return tag.slice(s, tag.indexOf('"', s));
}
// "2026-01-05 23:10:00 -0500" -> ms
function ms(s) {
  return Date.parse(s.slice(0, 10) + 'T' + s.slice(11, 19) + s.slice(20, 23) + ':' + s.slice(23, 25));
}

export function createAggregator({ since, rolloverHour = 0 } = {}) {
  const rh = String(Math.max(0, Math.min(12, rolloverHour | 0))).padStart(2, '0');
  const days = new Map(); // date -> { key -> state }
  let records = 0, used = 0;
  const day = (d) => { let o = days.get(d); if (!o) days.set(d, (o = {})); return o; };

  function record(tag) {
    records++;
    const type = attr(tag, 'type');
    if (type === SLEEP) return sleep(tag);
    const cfg = TYPES[type];
    if (!cfg) return;
    const start = attr(tag, 'startDate');
    if (!start) return;
    // Totals logged before the day-rollover hour belong to the previous day (late meal after midnight).
    const date = cfg.agg === 'sum' && start.slice(11, 13) < rh ? prevDay(start.slice(0, 10)) : start.slice(0, 10);
    if (since && date < since) return;
    let v = Number(attr(tag, 'value'));
    if (!Number.isFinite(v)) return;
    if (cfg.conv) v = cfg.conv(v, attr(tag, 'unit') || '');
    used++;
    const o = day(date);
    if (cfg.agg === 'sum') {
      const src = attr(tag, 'sourceName') || '?';
      const st = o[cfg.key] || (o[cfg.key] = { sum: {} });
      st.sum[src] = (st.sum[src] || 0) + v;
    } else if (cfg.agg === 'avg') {
      const st = o[cfg.key] || (o[cfg.key] = { s: 0, n: 0 });
      st.s += v; st.n++;
    } else {
      const st = o[cfg.key];
      if (!st || start >= st.t) o[cfg.key] = { t: start, v };
    }
  }

  // Sleep is credited to the date you woke up. Only "asleep" stages count (not in-bed/awake).
  function sleep(tag) {
    const val = attr(tag, 'value') || '';
    if (!val.includes('Asleep')) return;
    const start = attr(tag, 'startDate'), end = attr(tag, 'endDate');
    if (!start || !end) return;
    const date = end.slice(0, 10);
    if (since && date < since) return;
    const hrs = (ms(end) - ms(start)) / 3600000;
    if (!(hrs > 0) || hrs > 24) return;
    used++;
    const src = attr(tag, 'sourceName') || '?';
    const o = day(date);
    const st = o._sleep || (o._sleep = {});
    const s = st[src] || (st[src] = { total: 0, deep: 0, rem: 0 });
    s.total += hrs;
    if (val.endsWith('Deep')) s.deep += hrs;
    else if (val.endsWith('REM')) s.rem += hrs;
  }

  function finish() {
    const out = [];
    for (const [date, o] of days) {
      const m = {};
      for (const [k, st] of Object.entries(o)) {
        if (k === '_sleep') {
          const best = Object.values(st).sort((a, b) => b.total - a.total)[0];
          m.sleepHrs = r2(best.total);
          if (best.deep) m.deepHrs = r2(best.deep);
          if (best.rem) m.remHrs = r2(best.rem);
        } else if (st.sum) m[k] = r2(Math.max(...Object.values(st.sum)));
        else if (st.n) m[k] = r2(st.s / st.n);
        else m[k] = r2(st.v);
      }
      out.push({ id: 'health:' + date, type: 'healthday', date, m });
    }
    out.sort((a, b) => (a.date < b.date ? -1 : 1));
    return { days: out, records, used };
  }
  return { record, finish };
}
const r2 = (v) => Math.round(v * 100) / 100;
function prevDay(s) {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) - 86400000);
  return d.toISOString().slice(0, 10);
}

// ---- zip: locate export.xml via the central directory, inflate as a stream ----
const u16 = (dv, o) => dv.getUint16(o, true);
const u32 = (dv, o) => dv.getUint32(o, true);
const u64 = (dv, o) => Number(dv.getBigUint64(o, true));
const view = async (blob) => new DataView(await blob.arrayBuffer());

async function findXmlInZip(file) {
  const tailLen = Math.min(file.size, 65557 + 20);
  const tailOff = file.size - tailLen;
  const tail = await view(file.slice(tailOff));
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Not a valid zip file');
  let cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff) {
    const loc = e - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new Error('Zip64 locator missing');
    const z = await view(file.slice(u64(tail, loc + 8), u64(tail, loc + 8) + 56));
    cdSize = u64(z, 40); cdOff = u64(z, 48);
  }
  const cd = await view(file.slice(cdOff, cdOff + cdSize));
  const dec = new TextDecoder();
  const entries = [];
  for (let p = 0; p + 46 <= cd.byteLength && u32(cd, p) === 0x02014b50;) {
    const method = u16(cd, p + 10);
    let comp = u32(cd, p + 20), uncomp = u32(cd, p + 24);
    const nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
    let off = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    for (let x = p + 46 + nl, end = x + xl; x + 4 <= end;) {
      const id = u16(cd, x), sz = u16(cd, x + 2);
      if (id === 1) {
        let q = x + 4;
        if (uncomp === 0xffffffff) { uncomp = u64(cd, q); q += 8; }
        if (comp === 0xffffffff) { comp = u64(cd, q); q += 8; }
        if (off === 0xffffffff) { off = u64(cd, q); }
      }
      x += 4 + sz;
    }
    entries.push({ name, method, comp, uncomp, off });
    p += 46 + nl + xl + cl;
  }
  const xmls = entries.filter((x) => /\.xml$/i.test(x.name) && !/cda/i.test(x.name) && !/\/(electrocardiograms|workout-routes)\//.test(x.name));
  const entry = xmls.find((x) => /(^|\/)export\.xml$/i.test(x.name)) || xmls.sort((a, b) => b.uncomp - a.uncomp)[0];
  if (!entry) throw new Error('No Health export XML found inside the zip');
  const lh = await view(file.slice(entry.off, entry.off + 30));
  if (u32(lh, 0) !== 0x04034b50) throw new Error('Corrupt zip entry');
  const dataOff = entry.off + 30 + u16(lh, 26) + u16(lh, 28);
  let stream = file.slice(dataOff, dataOff + entry.comp).stream();
  if (entry.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
  else if (entry.method !== 0) throw new Error('Unsupported zip compression');
  return { stream, total: entry.uncomp };
}

export async function importHealthFile(file, { since, rolloverHour, onProgress } = {}) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const { stream, total } = isZip ? await findXmlInZip(file) : { stream: file.stream(), total: file.size };
  const agg = createAggregator({ since, rolloverHour });
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = '', read = 0, lastTick = 0;
  const re = /<Record\s[^>]*>/g;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.byteLength;
    buf += dec.decode(value, { stream: true });
    re.lastIndex = 0;
    let m, last = 0;
    while ((m = re.exec(buf))) { agg.record(m[0]); last = re.lastIndex; }
    // keep any partial tag at the end of the buffer
    const tailStart = buf.lastIndexOf('<Record', buf.length);
    buf = tailStart >= last ? buf.slice(tailStart) : buf.slice(Math.max(last, buf.length - 16));
    const now = Date.now();
    if (onProgress && now - lastTick > 200) {
      lastTick = now;
      onProgress(Math.min(1, read / (total || 1)));
      await new Promise((r) => setTimeout(r, 0)); // let the UI paint
    }
  }
  return agg.finish();
}
