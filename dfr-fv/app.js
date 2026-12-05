'use strict';
/* DFR-FV: practice replay of saved DFR days. Static site; data is AES-GCM encrypted and opened with the passphrase. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const OPEN = 570, LAST_ENTRY = 930;
const S = { key: null, index: null, day: null, planId: 'morning', cur: OPEN, tf: LS.get('dfrfv.tf', 5), unit: LS.get('dfrfv.unit', 'nq'), timer: null, side: 1, trades: [], ev: null, tab: 'chart', mode: LS.get('dfrfv.mode', 'beginner'), box: null };

/* ---------- crypto ---------- */
const b64 = { enc: u8 => btoa(String.fromCharCode(...u8)), dec: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)) };
async function deriveKey(pass, man) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64.dec(man.salt), iterations: man.iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}
async function openBin(name) {
  const r = await fetch('data/' + name, { cache: 'no-cache' }); if (!r.ok) throw new Error('Could not load ' + name);
  const buf = new Uint8Array(await r.arrayBuffer());
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, S.key, buf.slice(12));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function tryKey(key) { S.key = key; S.index = await openBin('index.bin'); }

async function boot() {
  let man;
  try { man = await (await fetch('data/manifest.json', { cache: 'no-cache' })).json(); }
  catch (e) { $('#loginMsg').textContent = 'Could not reach the data files. Reload the page.'; return; }
  const saved = LS.get('dfrfv.key', null);
  if (saved && saved.salt === man.salt) {
    try { await tryKey(await crypto.subtle.importKey('raw', b64.dec(saved.k), 'AES-GCM', true, ['decrypt'])); return start(); } catch (e) { LS.del('dfrfv.key'); }
  }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); const btn = $('#loginBtn'), msg = $('#loginMsg'); btn.disabled = true; msg.textContent = '';
    try {
      const key = await deriveKey($('#pass').value, man); await tryKey(key);
      if ($('#remember').checked) LS.set('dfrfv.key', { salt: man.salt, k: b64.enc(new Uint8Array(await crypto.subtle.exportKey('raw', key))) });
      $('#pass').value = ''; start();
    } catch (err) { S.key = null; msg.textContent = 'That passphrase did not open the data. Check it and try again.'; }
    btn.disabled = false;
  });
}

/* ---------- helpers ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const mult = () => S.day.mult || 41;
const K = () => S.unit === 'nq' ? mult() : 1;
const P = p => S.unit === 'nq' ? Math.round(p * mult()).toLocaleString('en-US') : (+p).toFixed(2);
const PR = (a, b) => (b && b !== a) ? `${P(a)}–${P(b)}` : P(a);
const pts = d => S.unit === 'nq' ? Math.round(Math.abs(d) * mult()) : Math.abs(d).toFixed(2);
const plan = () => S.day[S.planId] || S.day.morning;
const visBars = () => S.day.bars.filter(b => b[0] < S.cur);
const lastM = () => S.day.bars[S.day.bars.length - 1][0];
const price = () => { const v = visBars(); return v.length ? v[v.length - 1][4] : S.day.bars[0][1]; };
const tsOf = m => { const [y, mo, d] = S.day.date.split('-').map(Number); return Date.UTC(y, mo - 1, d, 0, m) / 1000; };
const beginner = () => S.mode === 'beginner';
/* Beginner mode keeps only the key levels plus the nearest level above and below price. */
function shownLevels() {
  const all = plan().levels || []; if (!beginner()) return all;
  const p = price(), up = all.filter(l => l.qqq > p).sort((a, b) => a.qqq - b.qqq)[0], dn = all.filter(l => (l.qqq_high || l.qqq) < p).sort((a, b) => b.qqq - a.qqq)[0];
  return all.filter(l => (l.importance || 1) >= 3 || l === up || l === dn || (l.qqq <= p && p <= (l.qqq_high || l.qqq)));
}
const weekday = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

/* ---------- plain-language helpers ---------- */
const GLOSS = [
  ['negative gamma', "Market makers' hedging pushes WITH the move, so moves tend to run further and faster."],
  ['positive gamma', "Market makers' hedging pushes AGAINST the move, so price tends to calm down and stick between levels."],
  ['short gamma', 'Same as negative gamma: moves get amplified.'], ['short-gamma', 'Same as negative gamma: moves get amplified.'],
  ['long gamma', 'Same as positive gamma: moves get dampened.'], ['long-gamma', 'Same as positive gamma: moves get dampened.'],
  ['gamma flip', 'The price where the market switches between calm behaviour (above it) and amplified behaviour (below it).'],
  ['zero gamma', 'Another name for the gamma flip line.'],
  ['put wall', 'The price with the most put options. Often acts as a floor. If it breaks, the drop can speed up.'],
  ['call wall', 'The price with the most call options. Often acts as a ceiling.'],
  ['vol trigger', 'A line below which moves usually get bigger and faster.'],
  ['momentum wall', 'A level where a break tends to accelerate instead of bounce.'],
  ['max pain', 'The price where most options expire worthless. Price sometimes drifts toward it on quiet days.'],
  ['dealer extreme', "An outer level where market makers' positions make a turn more likely."],
  ['backwardation', 'Short-term options cost more than longer-term ones: the market expects stress right now.'],
  ['backwardated', 'Short-term options cost more than longer-term ones: the market expects stress right now.'],
  ['expected range', 'The price band the options market expects today to stay inside.'],
  ['risk reversal', 'A measure of skew. Negative means downside protection (puts) is in demand.'],
  ['gap fill', 'Price returning to where it closed the day before.'],
  ['0DTE', 'Options that expire today. Their levels matter most early in the day and fade into the close.', 1],
  ['GEX', 'Gamma exposure: how much market makers must hedge at each price.', 1],
  ['OI', 'Open interest: how many option contracts exist at a price.', 1],
  ['IV', 'Implied volatility: how big a move the options market is pricing in.', 1],
  ['NFP', 'The monthly US jobs report. It often moves the market sharply.', 1],
  ['FOMC', 'The US central bank meeting on interest rates.', 1],
  ['CPI', 'The monthly US inflation report.', 1],
  ['skew', 'How much more expensive downside protection is than upside bets.'],
  ['squeeze', 'A fast move up as traders who bet on a fall are forced to buy back.'],
  ['fade', 'To trade against a move, expecting price to turn back at a level.'],
  ['pivot', 'A line that decides direction: above it lean one way, below it the other.'],
  ['hedging', 'Trades made to offset risk, not to bet on direction.'],
  ['dealers', 'Market makers: the firms on the other side of most option trades.'],
  ['dealer', 'A market maker: a firm on the other side of most option trades.']
];
const GMAP = new Map(GLOSS.map(g => [g[0].toLowerCase(), g]));
const GRE = new RegExp('(^|[^\\w-])(' + GLOSS.map(g => g[0]).sort((a, b) => b.length - a.length).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![\\w])', 'gi');
function gloss(html) {
  return html.replace(GRE, (all, pre, term) => {
    const g = GMAP.get(term.toLowerCase()); if (!g || (g[2] && term !== g[0])) return all;
    return `${pre}<abbr class="g" title="${esc(g[1])}">${term}</abbr>`;
  });
}
/* In NQ mode, put the NQ-equivalent next to every QQQ price inside DFR's own sentences. */
function annot(html) {
  if (S.unit !== 'nq') return html;
  const spot = plan().spot || price();
  return html.replace(/(^|[^\d.,$\w])(\d{3}(?:\.\d{1,3})?)(?![\d%]|\.\d|[MkKB]\b)/g, (all, pre, n) => {
    const v = +n; if (Math.abs(v - spot) / spot > 0.08) return all;
    return `${pre}${n}<span class="nq">≈${Math.round(v * mult()).toLocaleString('en-US')}</span>`;
  });
}
const T = s => gloss(annot(esc(s)));

function biasPlain(b) {
  if (!b) return 'No lean given.';
  const c = b.confidence || 50;
  if (b.direction === 'neutral' || c <= 51) return 'No lean: DFR does not favour up or down.';
  const size = c <= 54 ? 'A very slight lean' : c <= 59 ? 'A slight lean' : c <= 69 ? 'A clear lean' : 'A strong lean';
  return `${size} ${b.direction === 'bullish' ? 'UP' : 'DOWN'} (${c}%). 50% is a coin flip, so read this as a tilt, not a prediction.`;
}
function regimePlain(r) {
  const l = (r && r.label) || '';
  if (/neg/.test(l)) return ['Moves get amplified', 'When price breaks a level it tends to keep going. Trading against a move (fading) is riskier today.'];
  if (/pos/.test(l)) return ['Moves get dampened', 'Price tends to stall at levels and stay boxed between them. Breakouts fail more often; turning at levels works better.'];
  return ['Mixed conditions', 'Neither effect dominates. Trust the levels less and wait for clearer confirmation.'];
}
function levelPlain(l) {
  const imp = (l.importance || 1) >= 3 ? 'Key level' : (l.importance || 1) === 2 ? 'Important level' : 'Minor level';
  const k = l.kind, play = l.play || 'fade';
  let line, off = '';
  if (play === 'fade') {
    line = k === 'resistance' ? 'Ceiling: expect price to stall or turn down here on its first visit.' : k === 'support' ? 'Floor: expect price to stall or bounce here on its first visit.' : 'Turning point: expect a reaction here on its first visit.';
    off = k === 'resistance' ? 'The idea is off if a 15-minute candle closes above it.' : k === 'support' ? 'The idea is off if a 15-minute candle closes below it.' : '';
  } else if (play === 'either') {
    line = 'Decision zone: it can hold or it can break. Let a 15-minute candle close beyond it before you pick a side.';
  } else {
    line = k === 'resistance' ? 'Launch line: if a 15-minute candle closes above it and price stays above, expect more upside. Not a level to sell into.'
      : k === 'support' ? 'Launch line: if a 15-minute candle closes below it and price stays below, expect more downside. Not a level to buy into.'
      : 'Launch line: a 15-minute close through it tends to keep going that way.';
  }
  return { imp, line, off };
}
function tradeSentence(t) {
  const L = t.side > 0, risk = Math.abs(t.entry - t.stop), rr = t.targets.map(x => (Math.abs(x - t.entry) / risk).toFixed(1)).join(' / ');
  const inn = t.etype === 'close_15m' ? `after a 15-minute candle closes ${L ? 'above' : 'below'} <b class="num">${P(t.entry)}</b>` : `when price touches <b class="num">${P(t.entry)}</b>`;
  const out = t.stype === 'close_15m' ? `a 15-minute candle closes ${L ? 'below' : 'above'} <b class="num">${P(t.stop)}</b>` : `price touches <b class="num">${P(t.stop)}</b>`;
  return `<b>${t.id} · ${L ? 'Buy' : 'Sell short'}</b> ${inn}. Get out if ${out}. Take profit at <b class="num">${t.targets.map(P).join('</b>, then <b class="num">')}</b>. Risk ${pts(risk)} pts to make ${t.targets.map(x => pts(x - t.entry)).join(' / ')} (${rr} to 1).`;
}

/* ---------- rules engine: what has each scenario done so far ---------- */
function planTrades(pl) {
  const out = [];
  (pl.scenarios || []).forEach((s, si) => (s.trades || []).forEach((t, ti) => {
    const side = t.side === 'long' ? 1 : -1, targets = (t.targets_qqq || []).filter(x => (x - t.entry_qqq) * side > 0).slice(0, 2);
    if (t.entry_qqq == null || t.stop_qqq == null || !targets.length || (t.entry_qqq - t.stop_qqq) * side <= 0) return;
    out.push({ si, id: String.fromCharCode(65 + si) + (ti + 1), side, entry: t.entry_qqq, etype: t.entry_type || 'touch', stop: t.stop_qqq, stype: t.stop_type || 'close_15m', targets, scen: s.name, st: 'waiting' });
  }));
  return out;
}
function evalPlan(pl, planId, bars, cur) {
  const from = planId === 'morning' ? OPEN : Math.max(OPEN, pl.at || OPEN), trades = planTrades(pl), ev = [];
  let prev = null;
  for (const b of bars) {
    const [m, , h, l, c] = b; if (m < from || m >= cur) { if (m < from) prev = b; continue; }
    const bell = m % 15 === 14;
    for (const t of trades) {
      if (t.st === 'in') {
        const stopTouch = t.stype !== 'close_15m' && (t.side > 0 ? l <= t.stop : h >= t.stop);
        if (stopTouch) { t.st = 'stopped'; t.outM = m; ev.push({ m, type: 'stopped', t }); }
        else if (t.side > 0 ? h >= t.targets[0] : l <= t.targets[0]) { t.st = 'hit'; t.outM = m; ev.push({ m, type: 'hit', t }); }
        else if (t.stype === 'close_15m' && bell && (t.side > 0 ? c < t.stop : c > t.stop)) { t.st = 'stopped'; t.outM = m; ev.push({ m, type: 'stopped', t }); }
      } else if (t.st === 'waiting' && m < LAST_ENTRY) {
        if (t.etype === 'close_15m') {
          if (bell && (t.side > 0 ? c > t.entry : c < t.entry)) {
            if (t.side > 0 ? c >= t.targets[0] : c <= t.targets[0]) t.st = 'missed';
            else { t.st = 'in'; t.fill = c; t.inM = m; ev.push({ m, type: 'in', t }); }
          }
        } else if ((l <= t.entry && t.entry <= h) || (prev && (prev[4] - t.entry) * (c - t.entry) < 0)) { t.st = 'in'; t.fill = t.entry; t.inM = m; ev.push({ m, type: 'in', t }); }
      }
    }
    prev = b;
  }
  const status = (pl.scenarios || []).map((s, si) => {
    const ts = trades.filter(t => t.si === si);
    if (ts.some(t => t.st === 'hit')) return 'hit';
    if (ts.some(t => t.st === 'in')) return 'active';
    if (ts.some(t => t.st === 'stopped')) return 'failed';
    return 'waiting';
  });
  return { trades, ev, status };
}
const STATUS = { waiting: 'Waiting', active: 'In play', hit: 'Played out', failed: 'Failed' };
if (typeof module !== 'undefined') module.exports = { evalPlan, planTrades };

/* ---------- practice trades ---------- */
function evalTrades() {
  const bars = S.day.bars, end = S.cur > lastM();
  for (const t of S.trades) {
    if (t.how === 'manual') continue;
    t.exitM = null; t.exitPx = null; t.how = null;
    for (const b of bars) {
      const [m, , h, l, c] = b; if (m <= t.openM || m >= S.cur) continue;
      if (t.side > 0 ? l <= t.stop : h >= t.stop) { t.exitM = m; t.exitPx = t.stop; t.how = 'stop'; break; }
      if (t.side > 0 ? h >= t.target : l <= t.target) { t.exitM = m; t.exitPx = t.target; t.how = 'target'; break; }
      if (end && m === lastM()) { t.exitM = m; t.exitPx = c; t.how = 'close'; }
    }
  }
}
const tradeR = t => (t.exitPx - t.entry) * t.side / Math.abs(t.entry - t.stop);
const tradeUSD = t => (t.exitPx - t.entry) * t.side * mult() * 2 * t.qty;
const openTrade = () => S.trades.find(t => t.exitM == null && t.openM < S.cur);
const saveTrades = () => LS.set('dfrfv.trades.' + S.day.date, S.trades);

/* ---------- chart ---------- */
let chart, series, lines = [];
function initChart() {
  chart = LightweightCharts.createChart($('#chart'), {
    autoSize: true, layout: { background: { color: '#151c2e' }, textColor: '#93a0bd', fontFamily: 'Segoe UI, system-ui, sans-serif' },
    grid: { vertLines: { color: '#1c2540' }, horzLines: { color: '#1c2540' } },
    timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#27324d', rightOffset: 8 },
    rightPriceScale: { borderColor: '#27324d' }, crosshair: { mode: 0 }
  });
  series = chart.addCandlestickSeries({ upColor: '#f2f4f8', downColor: '#000000', borderVisible: true, borderUpColor: '#f2f4f8', borderDownColor: '#8b97b3', wickUpColor: '#f2f4f8', wickDownColor: '#8b97b3' });
}
const bucket = m => tsOf(Math.floor(m / S.tf) * S.tf);
function drawCandles(fit) {
  const k = K(), map = new Map();
  for (const [m, o, h, l, c] of visBars()) {
    const t = bucket(m), x = map.get(t);
    if (!x) map.set(t, { time: t, open: o * k, high: h * k, low: l * k, close: c * k });
    else { x.high = Math.max(x.high, h * k); x.low = Math.min(x.low, l * k); x.close = c * k; }
  }
  series.applyOptions({ priceFormat: S.unit === 'nq' ? { type: 'price', precision: 0, minMove: 1 } : { type: 'price', precision: 2, minMove: 0.01 } });
  series.setData([...map.values()]);
  if (fit) chart.timeScale().fitContent();
}
function drawLines() {
  lines.forEach(l => series.removePriceLine(l)); lines = [];
  const k = K(), add = o => lines.push(series.createPriceLine(Object.assign({ axisLabelVisible: true, lineWidth: 1, lineStyle: 2 }, o)));
  for (const l of shownLevels()) {
    const color = l.kind === 'resistance' ? '#ef5b5b' : l.kind === 'support' ? '#2fbf8f' : '#f0a53a', key = (l.importance || 1) >= 3;
    const name = l.name.length > 30 ? l.name.slice(0, 29) + '…' : l.name, st = { color, lineWidth: key ? 2 : 1, lineStyle: key ? 0 : 2 };
    if (l.qqq_high && l.qqq_high !== l.qqq) { add(Object.assign({ price: l.qqq_high * k, title: name }, st)); add(Object.assign({ price: l.qqq * k, title: '' }, st)); }
    else add(Object.assign({ price: l.qqq * k, title: name }, st));
  }
  if (!beginner() && $('#showPlan').checked) for (const t of S.ev.trades) if (t.st === 'waiting') add({ price: t.entry * k, color: '#93a0bd', lineStyle: 1, title: `${t.id} ${t.side > 0 ? 'buy' : 'sell'} entry` });
  const ot = openTrade();
  if (ot) { add({ price: ot.entry * k, color: '#e6eaf3', lineStyle: 0, title: 'Your entry' }); add({ price: ot.stop * k, color: '#ef5b5b', lineStyle: 0, title: 'Your stop' }); add({ price: ot.target * k, color: '#2fbf8f', lineStyle: 0, title: 'Your target' }); }
}
function drawMarkers() {
  const mk = [];
  if ($('#showMarks').checked) for (const e of S.ev.ev) {
    const up = e.t.side > 0;
    if (e.type === 'in') mk.push({ time: bucket(e.m), position: up ? 'belowBar' : 'aboveBar', color: '#5aa2ff', shape: up ? 'arrowUp' : 'arrowDown', text: `${e.t.id} in` });
    else mk.push({ time: bucket(e.m), position: up ? 'aboveBar' : 'belowBar', color: e.type === 'hit' ? '#2fbf8f' : '#ef5b5b', shape: 'circle', text: `${e.t.id} ${e.type === 'hit' ? '✓' : '✗'}` });
  }
  for (const t of S.trades) {
    if (t.openM >= S.cur) continue;
    mk.push({ time: bucket(t.openM), position: t.side > 0 ? 'belowBar' : 'aboveBar', color: '#e6eaf3', shape: 'square', text: 'You in' });
    if (t.exitM != null) mk.push({ time: bucket(t.exitM), position: t.side > 0 ? 'aboveBar' : 'belowBar', color: '#e6eaf3', shape: 'square', text: 'You out' });
  }
  mk.sort((a, b) => a.time - b.time); series.setMarkers(mk);
}

/* ---------- chart tab panels ---------- */
function nextTriggers() {
  const p = price(), w = S.ev.trades.filter(t => t.st === 'waiting');
  const above = w.filter(t => t.entry >= p).sort((a, b) => a.entry - b.entry)[0], below = w.filter(t => t.entry < p).sort((a, b) => b.entry - a.entry)[0];
  const say = t => `${t.etype === 'close_15m' ? '15-min close ' + (t.side > 0 ? 'above' : 'below') : 'touch of'} ${P(t.entry)} → ${t.side > 0 ? 'buy' : 'sell'} idea ${t.id}`;
  return [above && 'Above: ' + say(above), below && 'Below: ' + say(below)].filter(Boolean);
}
/* A triggered plan trade can only be taken while price is still between its stop and its first target. */
function liveSetups() { const p = price(); return S.ev.trades.filter(t => t.st === 'in' && (p - t.stop) * t.side > 0 && (t.targets[0] - p) * t.side > 0).sort((a, b) => b.inM - a.inM); }
function stalledSetups() { const p = price(); return S.ev.trades.filter(t => t.st === 'in' && (p - t.stop) * t.side <= 0); }
function renderBrief() {
  if (beginner()) {
    const ot = openTrade(), live = liveSetups(), p = price(), w = S.ev.trades.filter(t => t.st === 'waiting').sort((a, b) => Math.abs(a.entry - p) - Math.abs(b.entry - p))[0];
    let h;
    if (ot) h = `<div><b>You are in a trade.</b> Let the stop and the target do their job.</div>`;
    else if (live.length) { const t = live[0]; h = `<div><b>Setup live: ${t.side > 0 ? 'buy' : 'sell'} idea ${t.id}.</b></div><div>Stop <b class="num">${P(t.stop)}</b>, target <b class="num">${P(t.targets[0])}</b>. Use "Take this setup" on the right, or pass.</div>`; }
    else if (w && Math.abs(w.entry - p) / p < 0.0025) h = `<div><b>Watch.</b> Price is close to <b class="num">${P(w.entry)}</b>.</div><div>${w.etype === 'close_15m' ? `A ${w.side > 0 ? 'buy' : 'sell'} idea starts if a 15-minute candle closes ${w.side > 0 ? 'above' : 'below'} it.` : `A ${w.side > 0 ? 'buy' : 'sell'} idea starts when price touches it.`}</div>`;
    else h = `<div><b>Wait.</b> Nothing to do until price gets close to a marked line.</div>`;
    $('#brief').innerHTML = h; return;
  }
  const pl = plan(), p = price(), lv = (pl.levels || []).map(l => ({ l, lo: l.qqq, hi: l.qqq_high || l.qqq }));
  const up = lv.filter(x => x.lo > p).sort((a, b) => a.lo - b.lo)[0], dn = lv.filter(x => x.hi < p).sort((a, b) => b.hi - a.hi)[0], at = lv.find(x => x.lo <= p && p <= x.hi);
  const reg = regimePlain(pl.regime), b = S.cur < 720 && pl.bias_am ? pl.bias_am : pl.bias, d = b && b.direction;
  const lean = !b || d === 'neutral' ? 'No lean' : `Lean ${d === 'bullish' ? 'UP' : 'DOWN'} ${b.confidence}%`;
  const where = at ? `inside <b>${esc(at.l.name)}</b>` : [up && `${pts(up.lo - p)} pts below <b>${esc(up.l.name)}</b>`, dn && `${pts(p - dn.hi)} pts above <b>${esc(dn.l.name)}</b>`].filter(Boolean).join(', ');
  const nt = nextTriggers();
  $('#brief').innerHTML = `<div><b>${lean}</b> <span class="k">(${S.cur < 720 && pl.bias_am ? 'morning' : 'day'})</span> · <b>${reg[0]}</b></div>
    <div><span class="k">Price</span> <b class="num">${P(p)}</b>: ${where || 'outside all marked levels'}</div>
    ${nt.length ? `<div><span class="k">Watch</span> ${nt.map(esc).join('<br><span class="k">and</span> ')}</div>` : '<div><span class="k">Watch</span> no plan entry is waiting right now</div>'}`;
}
function renderScenMini() {
  const pl = plan();
  $('#scenMini').innerHTML = (pl.scenarios || []).map((s, i) => `<div class="mini"><span class="pill ${S.ev.status[i]}">${STATUS[S.ev.status[i]]}</span><span>${String.fromCharCode(65 + i)} · ${esc(s.name)} <small>${s.probability != null ? s.probability + '%' : ''}</small></span></div>`).join('') || '<p class="dim">This plan has no scenarios.</p>';
}
function levelsHTML() {
  const p = price(), ls = shownLevels().slice().sort((a, b) => b.qqq - a.qqq); let out = '', placed = false;
  const here = `<div class="here">▸ Price now ${P(p)}</div>`;
  for (const l of ls) {
    if (!placed && (l.qqq_high || l.qqq) < p) { out += here; placed = true; }
    const x = levelPlain(l), k = l.kind === 'resistance' || l.kind === 'support' ? l.kind : 'pivot';
    out += `<div class="lv ${k}"><div class="px num">${PR(l.qqq, l.qqq_high)}<small class="dim">${S.unit === 'nq' ? 'QQQ ' + l.qqq + (l.qqq_high ? '–' + l.qqq_high : '') : 'NQ ≈ ' + Math.round(l.qqq * mult()).toLocaleString('en-US')}</small></div>
      <div><div><b>${esc(l.name)}</b> <small>· ${x.imp}</small></div><p class="tagline">${x.line} ${x.off}</p><p class="orig adv">DFR's note: ${T(l.why)}</p></div></div>`;
  }
  return out + (placed ? '' : here);
}
function renderTicket() {
  const opts = S.ev.trades.map(t => `<option value="${t.id}">${t.id} · ${t.side > 0 ? 'buy' : 'sell'} · ${esc(t.scen.slice(0, 34))}</option>`).join('');
  $('#ticket').innerHTML = `<div id="liveBox"></div>
    <div class="row"><button class="sidebtn long" data-side="1">Buy (long)</button><button class="sidebtn short" data-side="-1">Sell (short)</button></div>
    <div class="row adv"><label for="fill">From plan</label><select id="fill"><option value="">Copy stop and target from…</option>${opts}</select></div>
    <div class="row"><label for="tStop">Stop</label><input id="tStop" type="number" step="any" inputmode="decimal"></div>
    <div class="row"><label for="tTarget">Target</label><input id="tTarget" type="number" step="any" inputmode="decimal"></div>
    <div class="row"><label for="tRisk">Risk $</label><input id="tRisk" type="number" min="1" step="1" value="${LS.get('dfrfv.risk', 50)}"><small id="qtyOut"></small></div>
    <div class="calc" id="calc"></div>
    <button class="primary" id="place" style="width:100%">Place practice trade at current price</button>
    <div id="openBox"></div>`;
  updateTicket();
}
const lossesToday = () => S.trades.filter(t => t.exitM != null && t.openM < S.cur && tradeR(t) < 0).length;
function ticketVals() {
  const k = K(), stop = parseFloat($('#tStop').value) / k, target = parseFloat($('#tTarget').value) / k, riskUsd = Math.max(1, parseFloat($('#tRisk').value) || 50), entry = price();
  let err = '';
  if (!isFinite(stop) || !isFinite(target)) err = 'Enter a stop and a target price, or take a live setup.';
  else if ((entry - stop) * S.side <= 0) err = S.side > 0 ? 'For a buy, the stop must be below the current price.' : 'For a sell, the stop must be above the current price.';
  else if ((target - entry) * S.side <= 0) err = S.side > 0 ? 'For a buy, the target must be above the current price.' : 'For a sell, the target must be below the current price.';
  const perContract = Math.abs(entry - stop) * mult() * 2, qty = Math.max(1, Math.floor(riskUsd / perContract) || 1);
  return { entry, stop, target, qty, riskUsd, perContract, over: perContract > riskUsd, err };
}
function updateTicket() {
  if (!$('#calc')) return;
  $$('.sidebtn').forEach(b => b.classList.toggle('on', +b.dataset.side === S.side));
  const v = ticketVals(), ot = openTrade(), done = S.cur > lastM(), losses = lossesToday(), blocked = beginner() && losses >= 2;
  const live = liveSetups();
  const budget = Math.max(1, parseFloat($('#tRisk').value) || 50);
  $('#liveBox').innerHTML = live.length ? live.map(t => {
    const rk = Math.abs(v.entry - t.stop), rw = Math.abs(t.targets[0] - v.entry), late = rw < rk, far = rk * mult() * 2 > budget, no = beginner() && (late || far);
    return `<div class="setup ${t.side > 0 ? 'long' : 'short'}"><div><b>Setup live: ${t.side > 0 ? 'buy' : 'sell'} idea ${t.id}</b><br><small>${esc(t.scen)}</small><br>Stop <span class="num">${P(t.stop)}</span> · target <span class="num">${P(t.targets[0])}</span><br>From here: risk <span class="num">${pts(rk)}</span> pts, reward <span class="num">${pts(rw)}</span> pts${late ? '<br><span class="bad">Late: the reward left is smaller than the risk.</span>' : ''}${far ? `<br><span class="bad">1 contract would risk $${Math.round(rk * mult() * 2)}, over your $${Math.round(budget)}.</span>` : ''}</div><button class="primary" data-take="${t.id}" ${ot || done || blocked || no ? 'disabled' : ''}>${no ? 'Pass on this' : 'Take this setup'}</button></div>`;
  }).join('')
    : stalledSetups().length ? `<p class="dim" style="margin:0 0 10px">Idea ${stalledSetups().map(t => t.id).join(', ')} has triggered, but price is on the wrong side of its stop line. No entry now: wait for the next 15-minute close.</p>`
    : `<p class="dim" style="margin:0 0 10px">No setup is live right now. ${beginner() ? 'Waiting is part of the job.' : 'You can still place your own trade below.'}</p>`;
  let warn = '';
  if (blocked) warn = '<br><span class="bad">Two losing trades today. In beginner mode that ends the day: step through the rest and watch.</span>';
  else if (losses >= 2) warn = '<br><span class="bad">Two losing trades today. Most traders stop here.</span>';
  if (v.err) { $('#calc').innerHTML = `Entry would be <b class="num">${P(v.entry)}</b>.<br><span class="${$('#tStop').value || $('#tTarget').value ? 'bad' : 'dim'}">${v.err}</span>${warn}`; $('#qtyOut').textContent = ''; }
  else {
    const risk = Math.abs(v.entry - v.stop), rew = Math.abs(v.target - v.entry), usd = v.perContract * v.qty;
    $('#qtyOut').textContent = `= ${v.qty} MNQ`;
    $('#calc').innerHTML = `Entry <b class="num">${P(v.entry)}</b> · risk <b class="num">${pts(risk)}</b> pts · reward <b class="num">${pts(rew)}</b> pts<br>If stopped you lose about <b class="num">$${Math.round(usd).toLocaleString('en-US')}</b>. If the target hits you make about <b class="num">$${Math.round(rew * mult() * 2 * v.qty).toLocaleString('en-US')}</b>.`
      + (v.over ? `<br><span class="bad">Even 1 contract risks $${Math.round(v.perContract)}, more than your $${Math.round(v.riskUsd)}. The stop is too far for this risk.</span>` : '')
      + (rew < risk ? '<br><span class="bad">The reward is smaller than the risk.</span>' : '') + (beginner() && (v.over || rew < risk) ? '<br><span class="dim">Beginner mode does not allow this trade.</span>' : '') + warn;
  }
  $('#place').disabled = !!v.err || !!ot || done || blocked || (beginner() && !v.err && (v.over || Math.abs(v.target - v.entry) < Math.abs(v.entry - v.stop)));
  $('#openBox').innerHTML = ot ? `<div class="calc" style="margin-top:8px">Open: <b>${ot.side > 0 ? 'Long' : 'Short'}</b> × ${ot.qty} from <span class="num">${P(ot.entry)}</span>, now <b class="num ${(price() - ot.entry) * ot.side >= 0 ? 'pos' : 'neg'}">${((price() - ot.entry) * ot.side / Math.abs(ot.entry - ot.stop)).toFixed(2)}R</b>. One practice trade at a time.<br><button id="closeNow" style="margin-top:6px">Close it now</button></div>` : '';
}
function placeTrade() {
  const v = ticketVals(); if (v.err || openTrade() || (beginner() && (lossesToday() >= 2 || v.over || Math.abs(v.target - v.entry) < Math.abs(v.entry - v.stop)))) return false;
  LS.set('dfrfv.risk', v.riskUsd);
  S.trades.push({ id: Date.now(), side: S.side, entry: v.entry, stop: v.stop, target: v.target, qty: v.qty, openM: S.cur - 1, exitM: null, exitPx: null, how: null });
  return true;
}
function fillFrom(tr) {
  S.side = tr.side; const k = K(), f = v => S.unit === 'nq' ? Math.round(v * k) : (+v).toFixed(2);
  $('#tStop').value = f(tr.stop); $('#tTarget').value = f(tr.targets[0]); updateTicket();
}
/* Risk and reward boxes drawn over the chart for your open trade, or for the newest live setup. */
function placeBoxes() {
  const el = $('#rr'), b = S.box; if (!el) return;
  if (!b || S.tab !== 'chart') { el.hidden = true; return; }
  const k = K(), x0 = chart.timeScale().timeToCoordinate(bucket(b.m)), yE = series.priceToCoordinate(b.entry * k), yS = series.priceToCoordinate(b.stop * k), yT = series.priceToCoordinate(b.target * k);
  if (x0 == null || yE == null || yS == null || yT == null) { el.hidden = true; return; }
  const W = $('#chart').clientWidth - chart.priceScale('right').width(), H = $('#chart').clientHeight - chart.timeScale().height(), left = Math.max(0, x0);
  el.hidden = false; el.style.width = W + 'px'; el.style.height = H + 'px';
  const set = (n, y1, y2) => { n.style.left = left + 'px'; n.style.width = Math.max(0, W - left) + 'px'; n.style.top = Math.min(y1, y2) + 'px'; n.style.height = Math.abs(y1 - y2) + 'px'; };
  set($('#rrRisk'), yE, yS); set($('#rrRew'), yE, yT);
  $('#rrRisk').textContent = b.mine ? 'Your risk' : `Risk · idea ${b.id}`; $('#rrRew').textContent = b.mine ? 'Your reward' : `Reward · idea ${b.id}`;
  el.classList.toggle('mine', !!b.mine);
}
function renderJournal() {
  const ts = S.trades.filter(t => t.openM < S.cur);
  if (!ts.length) { $('#journal').innerHTML = '<p class="dim">No practice trades yet. Step the replay forward, pick a side, set a stop and a target, and place one.</p>'; return; }
  let r = 0, usd = 0;
  const rows = ts.map(t => {
    const done = t.exitM != null; if (done) { r += tradeR(t); usd += tradeUSD(t); }
    return `<tr><td class="num">${hm(t.openM)}</td><td>${t.side > 0 ? 'Long' : 'Short'} × ${t.qty} MNQ</td><td class="num">${P(t.entry)}</td><td class="num">${P(t.stop)}</td><td class="num">${P(t.target)}</td>
      <td>${done ? `<span class="num">${hm(t.exitM)}</span> ${t.how === 'stop' ? 'stopped' : t.how === 'target' ? 'target' : t.how === 'manual' ? 'closed by you' : 'end of day'}` : 'open'}</td>
      <td class="num ${done ? (tradeR(t) >= 0 ? 'pos' : 'neg') : ''}">${done ? (tradeR(t) >= 0 ? '+' : '') + tradeR(t).toFixed(2) + 'R · $' + Math.round(tradeUSD(t)).toLocaleString('en-US') : '-'}</td></tr>`;
  }).join('');
  $('#journal').innerHTML = `<div class="tablewrap"><table><tr><th>In</th><th>Side</th><th>Entry</th><th>Stop</th><th>Target</th><th>Out</th><th>Result</th></tr>${rows}</table></div>
    <p>Closed so far: <b class="num ${r >= 0 ? 'pos' : 'neg'}">${r >= 0 ? '+' : ''}${r.toFixed(2)}R · $${Math.round(usd).toLocaleString('en-US')}</b> <button class="ghost" id="clearTrades" style="margin-left:10px">Clear this day's practice trades</button></p>`;
}

/* ---------- dashboard tab ---------- */
function scenHTML(s, i) {
  const st = S.ev.status[i], ts = S.ev.trades.filter(t => t.si === i);
  return `<div class="scen"><div class="hd"><h3>${String.fromCharCode(65 + i)} · ${esc(s.name)}</h3><span class="pill ${st}">${STATUS[st]}</span><span class="prob">${s.probability != null ? s.probability + '% likely' : ''}</span></div>
    <div class="bar"><i style="width:${s.probability || 0}%"></i></div>
    <dl class="ift adv"><dt>IF</dt><dd>${T(s.trigger)}</dd><dt>THEN</dt><dd>${T(s.plan)}</dd><dt>WRONG IF</dt><dd>${T(s.invalidation)}</dd></dl>
    ${ts.map(t => `<div class="tr ${t.side > 0 ? 'long' : 'short'}">${tradeSentence(t)} <small>${t.st === 'in' ? '· triggered ' + hm(t.inM) : t.st === 'hit' ? '· reached first target ' + hm(t.outM) : t.st === 'stopped' ? '· stopped ' + hm(t.outM) : t.st === 'missed' ? '· missed: price was already past the target' : ''}</small></div>`).join('')}</div>`;
}
const bullets = a => `<ul class="b">${(a || []).map(x => `<li>${T(x)}</li>`).join('')}</ul>`;
function renderDash() {
  const d = S.day, pl = plan(), b = pl.bias || {}, reg = regimePlain(pl.regime), rl = (pl.regime && pl.regime.label) || 'neutral';
  const feed = d.live.filter(u => u.m <= S.cur).reverse(), end = S.cur > lastM();
  const pivot = b.pivot_qqq ? ` The line that decides direction is <b class="num">${P(b.pivot_qqq)}</b>.` : '';
  const newer = ['opening', 'midday'].filter(id => d[id] && d[id].at <= S.cur && S.planId !== id).map(id => id === 'opening' ? 'opening read' : 'midday read');
  let h = `<div class="dash">
  <div class="card wide"><h2>Today in plain words · ${S.planId} plan</h2>
    <p class="lead">${biasPlain(b)} Market type: <b>${reg[0].toLowerCase()}</b>.${pivot}</p>
    <p class="orig adv">DFR's headline: ${T(pl.headline)}</p>
    ${newer.length ? `<p class="plain">A newer ${newer.join(' and ')} is available. Switch with the Plan menu at the top.</p>` : ''}</div>

  <div class="card"><h2>Bias: which way DFR leans</h2>
    <div class="big ${b.direction || 'neutral'}">${(b.direction || 'neutral').toUpperCase()}</div>
    <div class="conf"><div class="bar"><i style="width:${Math.max(0, ((b.confidence || 50) - 50) * 2)}%"></i></div><span class="num">${b.confidence || 50}% confidence</span></div>
    <div class="plain">${biasPlain(b)}</div>
    <p class="orig adv">${T(b.summary)}</p>
    ${pl.bias_am ? `<p class="adv"><b>Morning only (until 12:00):</b> ${pl.bias_am.direction} ${pl.bias_am.confidence}%. <span class="orig">${T(pl.bias_am.summary)}</span></p>` : ''}
    ${pl.expected_range ? `<p class="dim">Expected range today: <span class="num">${P(pl.expected_range.low)} – ${P(pl.expected_range.high)}</span>. Most days stay inside it.</p>` : ''}</div>

  <div class="card"><h2>Regime: how the market behaves today</h2>
    <div class="big ${/neu/.test(rl) ? 'neutralreg' : rl}">${reg[0].toUpperCase()}</div>
    <p class="dim" style="margin:4px 0 0">${esc(rl.replace('_', ' '))}${pl.regime && pl.regime.strength ? ' · ' + esc(pl.regime.strength) : ''}</p>
    <div class="plain">${reg[1]}</div>
    <p class="orig adv">${T(pl.regime && pl.regime.summary)}</p>
    ${pl.regime && pl.regime.metrics ? `<details class="adv"><summary>The numbers behind it</summary><div class="tablewrap"><table>${pl.regime.metrics.map(m => `<tr><td>${T(m.name)}</td><td class="num">${esc(m.value)}</td><td class="dim">${T(m.meaning)}</td></tr>`).join('')}</table></div></details>` : ''}</div>

  <div class="card"><h2>Levels: where price is expected to react</h2>${levelsHTML()}</div>
  <div class="card"><h2>Scenarios: if this happens, then that</h2>
    <p class="dim" style="margin-top:0">Each scenario is a plan that only counts once its IF happens. The status updates as you step the replay.</p>
    ${(pl.scenarios || []).map(scenHTML).join('')}</div>

  <div class="card wide adv"><h2>Live updates so far</h2>${feed.length ? feed.map(u => `<div class="feed"><span class="t">${u.slot}</span>${T(u.headline)}${u.watch ? `<div class="orig">Watch: ${T(u.watch)}</div>` : ''}</div>`).join('') : '<p class="dim">Updates arrive every 5 minutes from 09:35 to 11:30 New York time. Step the replay forward to see them.</p>'}</div>`;

  if (end) {
    const sc = (d.callouts && d.callouts.scenarios || []).filter(x => x.source === S.planId);
    h += `<div class="card wide"><h2>End of day: how this plan did</h2><p>DFR's own grade for this plan: <b class="num">${pl.grade != null ? pl.grade + ' / 100' : 'not graded'}</b>.</p>
      ${sc.length ? `<div class="tablewrap"><table><tr><th>Scenario</th><th>Result</th><th>When</th></tr>${sc.map(x => `<tr><td>${esc(x.scenario)}</td><td>${x.status === 'hit' ? '<span class="pos">Played out</span>' : x.status === 'failed' ? '<span class="neg">Failed</span>' : 'Never triggered'}</td><td class="num">${x.at || '-'}</td></tr>`).join('')}</table></div>` : ''}</div>`;
  }
  h += `<div class="card bonus adv"><h2>What would make this wrong</h2><p class="dim" style="margin-top:0">Signs that the plan above no longer fits the day.</p>${bullets(pl.invalidation)}</div>
  <div class="card bonus adv"><h2>Events today</h2><p class="dim" style="margin-top:0">Scheduled news that can move price suddenly. Be careful around these times.</p>${bullets(pl.events)}</div>
  <div class="card bonus adv"><h2>Context</h2><p class="dim" style="margin-top:0">Background on how the market got here. Useful, but not needed to take a trade.</p>${bullets(pl.context)}</div>
  <div class="card bonus adv"><h2>Caveats</h2><p class="dim" style="margin-top:0">Weak spots in today's data that DFR itself flags.</p>${bullets(pl.caveats)}</div>
  <div class="card wide"><h2>Word list</h2><dl class="gl">${GLOSS.filter(g => !/-/.test(g[0]) && g[0] !== 'dealer' && g[0] !== 'backwardated').map(g => `<dt>${esc(g[0])}</dt><dd>${esc(g[1])}</dd>`).join('')}</dl></div></div>`;
  $('#dash').innerHTML = h;
}

/* ---------- render + events ---------- */
function planOptions() {
  const d = S.day, avail = [['morning', 'Morning read']];
  if (d.opening && d.opening.at <= S.cur) avail.push(['opening', `Opening read (${hm(d.opening.at)})`]);
  if (d.midday && d.midday.at <= S.cur) avail.push(['midday', `Midday read (${hm(d.midday.at)})`]);
  if (!avail.some(a => a[0] === S.planId)) S.planId = 'morning';
  const sel = $('#plan'), sig = avail.map(a => a[0]).join();
  if (sel.dataset.sig !== sig) { sel.innerHTML = avail.map(a => `<option value="${a[0]}">${a[1]}</option>`).join(''); sel.dataset.sig = sig; }
  sel.value = S.planId;
}
function render(opt) {
  opt = opt || {};
  planOptions();
  S.ev = evalPlan(plan(), S.planId, S.day.bars, S.cur);
  evalTrades(); saveTrades();
  $('#clock').textContent = hm(Math.min(S.cur, lastM() + 1));
  $('#replayHint').textContent = S.cur > lastM() ? 'End of the session. Open the Dashboard tab for the end-of-day review.' : 'Practice replay of a past day. Nothing here places a real order.';
  const ot = openTrade(), ls = liveSetups();
  S.box = ot ? { m: ot.openM, entry: ot.entry, stop: ot.stop, target: ot.target, mine: true } : ls.length ? { m: ls[0].inM, entry: ls[0].fill, stop: ls[0].stop, target: ls[0].targets[0], id: ls[0].id } : null;
  drawCandles(opt.fit); drawLines(); drawMarkers(); renderBrief(); renderScenMini(); placeBoxes();
  $('#levelNotes').innerHTML = levelsHTML();
  if (opt.ticket) renderTicket(); else updateTicket();
  renderJournal();
  if (S.tab === 'dash') renderDash();
}
function step(n) {
  S.cur = n <= -999 ? OPEN : Math.max(OPEN, Math.min(lastM() + 1, S.cur + n));
  if (S.cur > lastM()) stopPlay();
  render();
}
function stopPlay() { if (S.timer) { clearInterval(S.timer); S.timer = null; } $('#play').textContent = '▶ Play'; }
function togglePlay() {
  if (S.timer) return stopPlay();
  if (S.cur > lastM()) return;
  S.timer = setInterval(() => step(1), +$('#speed').value); $('#play').textContent = '⏸ Pause';
}
async function loadDay(date) {
  stopPlay();
  S.day = await openBin(date + '.bin'); S.cur = OPEN; S.planId = 'morning';
  S.trades = LS.get('dfrfv.trades.' + date, []); LS.set('dfrfv.day', date);
  $('#plan').dataset.sig = '';
  render({ fit: true, ticket: true });
}
function setTab(tab) {
  S.tab = tab; $$('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#tab-chart').hidden = tab !== 'chart'; $('#tab-dash').hidden = tab !== 'dash';
  if (tab === 'dash') renderDash(); else placeBoxes();
}
async function start() {
  $('#login').hidden = true; $('#app').hidden = false;
  initChart(); applyMode();
  chart.timeScale().subscribeVisibleLogicalRangeChange(placeBoxes); setInterval(placeBoxes, 250);
  const days = S.index.days.map(d => d.date);
  $('#day').innerHTML = days.map(d => `<option value="${d}">${weekday(d)} ${d}</option>`).join('');
  $$('#unit button').forEach(b => b.classList.toggle('on', b.dataset.unit === S.unit));
  $$('#tf button').forEach(b => b.classList.toggle('on', +b.dataset.tf === S.tf));
  const want = LS.get('dfrfv.day', null), first = days.includes(want) ? want : days[days.length - 1];
  $('#day').value = first; await loadDay(first);
  if (!LS.get('dfrfv.onboarded', 0)) openGuide(0);
}
function applyMode() {
  document.body.classList.toggle('beginner', beginner());
  $$('#mode button').forEach(x => x.classList.toggle('on', x.dataset.mode === S.mode));
}
const GUIDE = [
  ['What this is', `<p>DFR-FV replays a real past trading day, one step at a time. You read the plan, watch price move, and place <b>practice</b> trades.</p><p>Nothing here is real money and nothing places a real order. The point is to learn to read the plan and to practise deciding.</p>`],
  ['Reading the candles', `<div class="candles"><span class="cu"></span><span class="cd"></span></div><p>Each candle shows what price did in one block of time (5 minutes by default).</p><p><b>White</b> means price ended higher than it started. <b>Black</b> means it ended lower. The thin lines above and below show the highest and lowest price in that block.</p>`],
  ['The lines on the chart', `<p>Each line is a price where a reaction is expected today.</p><p><b style="color:var(--down)">Red</b> is a ceiling: price may stall or turn down there. <b style="color:var(--up)">Green</b> is a floor: price may stall or bounce. <b style="color:var(--warn)">Amber</b> is a decision zone: it can hold or break.</p><p>A thick line is a key level. The list under the chart says what each one means.</p>`],
  ['The 15-minute close', `<p>Price often pokes through a line and comes straight back. That is why most ideas only count when a <b>15-minute candle closes</b> beyond the line.</p><p>Switch the chart to <b>15m</b> to see those candles. A close beyond a line is the signal. A quick poke is not.</p>`],
  ['What a trade is made of', `<p><b>Entry</b>: the price where you get in.</p><p><b>Stop</b>: the price where you accept you were wrong and get out. It sets your loss.</p><p><b>Target</b>: the price where you take your profit.</p><p>You choose how many dollars to risk. The tool works out the size. A good trade risks a little to make more.</p>`],
  ['Using this page', `<p>Use <b>+1, +5, +15 min</b> or <b>Play</b> to move through the day.</p><p>The box on the chart says <b>Wait</b>, <b>Watch</b> or <b>Setup live</b>. When a setup is live, it is drawn on the chart and you can press <b>Take this setup</b>, or pass.</p><p><b>Beginner</b> mode shows only what you need. <b>Normal</b> shows everything. The <b>Dashboard</b> tab explains the day's plan in words.</p>`]
];
function openGuide(i) {
  const g = GUIDE[i], last = i === GUIDE.length - 1;
  $('#guideBox').innerHTML = `<div class="gstep">Step ${i + 1} of ${GUIDE.length}</div><h3>${g[0]}</h3>${g[1]}
    <div class="gnav"><button class="ghost" data-guide="close">${last ? 'Close' : 'Skip'}</button><span style="flex:1"></span>${i ? `<button data-guide="${i - 1}">Back</button>` : ''}${last ? '<button class="primary" data-guide="close">Start</button>' : `<button class="primary" data-guide="${i + 1}">Next</button>`}</div>`;
  $('#guideWrap').hidden = false;
}
function closeGuide() { $('#guideWrap').hidden = true; LS.set('dfrfv.onboarded', 1); }
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !S.day) return;
  if (b.dataset.tab) return setTab(b.dataset.tab);
  if (b.dataset.step) return step(+b.dataset.step);
  if (b.id === 'play') return togglePlay();
  if (b.dataset.unit) { S.unit = b.dataset.unit; LS.set('dfrfv.unit', S.unit); $$('#unit button').forEach(x => x.classList.toggle('on', x === b)); return render({ ticket: true }); }
  if (b.dataset.tf) { S.tf = +b.dataset.tf; LS.set('dfrfv.tf', S.tf); $$('#tf button').forEach(x => x.classList.toggle('on', x === b)); return render({ fit: true }); }
  if (b.dataset.side) { S.side = +b.dataset.side; return updateTicket(); }
  if (b.id === 'place') { if (placeTrade()) render(); return; }
  if (b.dataset.take) {
    const tr = S.ev.trades.find(x => x.id === b.dataset.take); if (!tr) return;
    fillFrom(tr);
    if (placeTrade()) render();
    return;
  }
  if (b.dataset.mode) { S.mode = b.dataset.mode; LS.set('dfrfv.mode', S.mode); applyMode(); return render({ ticket: true }); }
  if (b.id === 'guide') return openGuide(0);
  if (b.dataset.guide) { const n = b.dataset.guide; if (n === 'close') return closeGuide(); return openGuide(+n); }
  if (b.id === 'closeNow') { const t = openTrade(); if (t) { t.exitM = S.cur - 1; t.exitPx = price(); t.how = 'manual'; } return render(); }
  if (b.id === 'clearTrades') { S.trades = []; return render(); }
  if (b.id === 'logout') { LS.del('dfrfv.key'); location.reload(); }
});
document.addEventListener('change', e => {
  const t = e.target; if (!S.day) return;
  if (t.id === 'day') return loadDay(t.value);
  if (t.id === 'plan') { S.planId = t.value; return render({ ticket: true }); }
  if (t.id === 'showPlan' || t.id === 'showMarks') return render();
  if (t.id === 'speed' && S.timer) { stopPlay(); togglePlay(); }
  if (t.id === 'fill') {
    const tr = S.ev.trades.find(x => x.id === t.value); if (tr) fillFrom(tr);
  }
});
document.addEventListener('input', e => { if (['tStop', 'tTarget', 'tRisk'].includes(e.target.id)) { if (e.target.id === 'tRisk') LS.set('dfrfv.risk', Math.max(1, parseFloat(e.target.value) || 50)); updateTicket(); } });
document.addEventListener('keydown', e => {
  if (!S.day || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); togglePlay(); } else if (e.key === 'ArrowRight') step(e.shiftKey ? 15 : 1);
});
if (typeof document !== 'undefined') boot();
