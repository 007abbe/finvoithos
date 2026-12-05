// Builds the encrypted DFR-FV data files from a datafirst-reads folder.
// Usage:  DFRFV_PASS="your passphrase" node tools/build-data.mjs <path-to-datafirst-reads>
// The passphrase is never written to disk. Output: dfr-fv/data/*.bin + manifest.json
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto as crypto } from 'node:crypto';

const SRC = process.argv[2];
const PASS = process.env.DFRFV_PASS;
if (!SRC || !PASS) { console.error('Usage: DFRFV_PASS=... node tools/build-data.mjs <datafirst-reads folder>'); process.exit(1); }
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dfr-fv', 'data');
const ITER = 600000;
fs.mkdirSync(OUT, { recursive: true });

const readJSON = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const fmtET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const et = ms => { const p = {}; fmtET.formatToParts(ms).forEach(x => p[x.type] = x.value); return { d: `${p.year}-${p.month}-${p.day}`, m: (+p.hour % 24) * 60 + +p.minute }; };
const r3 = v => Math.round(v * 1000) / 1000;

// Same idea as DFR's strength.clean: drop a print >1% from both the last trusted close and the next bar's close.
function bars(date) {
  const dir = path.join(SRC, 'snapshots', date);
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find(n => n.endsWith('QQQ_archive_bars1m.json'));
  if (!f) return null;
  const raw = readJSON(path.join(dir, f)); const src = raw?.data?.bars || []; if (!src.length) return null;
  let t = src[0].close; const out = [];
  src.forEach((b, i) => {
    const nx = (src[i + 1] || b).close, fix = v => (Math.abs(v - t) / t > 0.01 && Math.abs(v - nx) / nx > 0.01) ? t : v;
    const o = fix(b.open), c = fix(b.close), h = Math.max(fix(b.high), o, c), l = Math.min(fix(b.low), o, c); t = c;
    const e = et(b.ts_ms ?? Date.parse(b.ts));
    if (e.d === date && e.m >= 480 && e.m < 960) out.push([e.m, r3(o), r3(h), r3(l), r3(c)]);
  });
  return out;
}
const minuteOf = iso => { const ms = Date.parse(iso || ''); return Number.isFinite(ms) ? et(ms).m : null; };
function plan(doc, fallbackMinute) {
  if (!doc) return null;
  const { headline, regime, bias, bias_am, levels, expected_range, scenarios, context, invalidation, events, caveats, vs_morning, morning_recap } = doc;
  return { headline, regime, bias, bias_am, levels, expected_range, scenarios, context, invalidation, events, caveats, vs_morning, morning_recap,
    at: minuteOf(doc.meta?.generated_at) ?? fallbackMinute, spot: doc.meta?.spot_qqq, mult: doc.meta?.nq_multiplier, grade: doc.grade?.score ?? null };
}
function live(date) {
  const L = readJSON(path.join(SRC, 'data', 'live', `${date}.json`)); if (!L) return [];
  return (L.updates || []).filter(u => u.update).map(u => ({ slot: u.slot, m: +u.slot.slice(0, 2) * 60 + +u.slot.slice(3, 5), headline: u.update.headline, watch: u.update.watch,
    bias: u.update.bias, scenarios: u.update.scenarios, callout: u.update.callout || null }));
}

const index = fs.readdirSync(path.join(SRC, 'data', 'reads')).filter(n => /^\d{4}-\d\d-\d\d\.json$/.test(n)).map(n => ({ date: n.slice(0, 10) }));
const days = [];
for (const d of index) {
  const read = readJSON(path.join(SRC, 'data', 'reads', `${d.date}.json`));
  if (!read || !(read.scenarios || []).some(s => (s.trades || []).length)) continue;
  const b = bars(d.date); if (!b || b.filter(x => x[0] >= 570).length < 60) continue;
  days.push({ date: d.date, mult: read.meta?.nq_multiplier || null, contract: read.meta?.futures_contract || null,
    morning: plan(read, 520), opening: plan(readJSON(path.join(SRC, 'data', 'opening', `${d.date}.json`)), 585),
    midday: plan(readJSON(path.join(SRC, 'data', 'midday', `${d.date}.json`)), 720), live: live(d.date),
    callouts: readJSON(path.join(SRC, 'data', 'callouts', `${d.date}.json`)), bars: b });
}
days.sort((a, b) => a.date.localeCompare(b.date));

const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const base = await crypto.subtle.importKey('raw', enc.encode(PASS), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
async function seal(name, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  fs.writeFileSync(path.join(OUT, name), Buffer.concat([iv, ct]));
}
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.bin')) fs.unlinkSync(path.join(OUT, f));
for (const d of days) await seal(`${d.date}.bin`, d);
await seal('index.bin', { days: days.map(d => ({ date: d.date })), scorecard: readJSON(path.join(SRC, 'data', 'scorecard.json')), built: new Date().toISOString() });
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iterations: ITER, salt: Buffer.from(salt).toString('base64'), cipher: 'AES-256-GCM', layout: 'iv(12) + ciphertext' }, null, 1));
console.log(`Encrypted ${days.length} days: ${days.map(d => d.date).join(', ')}`);
