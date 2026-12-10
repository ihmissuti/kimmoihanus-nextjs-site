// Piano co-player: you play a note, a small network trained on Kimmo Ihanus' song sketches plays the next one.
// The network was trained with brain.js (930 inputs, 128 hidden, 60 outputs, sigmoid). Its weights are in
// next-note.json; the forward pass below gives the same answers as brain.js (checked by export-web.mjs).
import { Line, heads, IOIS, RESTS } from './model.js';
import { features as chordFeatures, decode as chordDecode } from './chords-model.js';

const $ = (id) => document.getElementById(id);
const LOW = 48,
  HIGH = 83; // C3..B5 on screen; the co-player stays inside this
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const KEYMAP = {}; // computer keyboard -> midi
'zsxdcvgbhnjm'.split('').forEach((k, i) => (KEYMAP[k] = 48 + i));
KEYMAP[','] = 60;
'q2w3er5t6y7u'.split('').forEach((k, i) => (KEYMAP[k] = 60 + i));
'i9o0p'.split('').forEach((k, i) => (KEYMAP[k] = 72 + i));
const LABEL = Object.fromEntries(Object.entries(KEYMAP).map(([k, m]) => [m, k.toUpperCase()]));

// ---------------------------------------------------------------- the network
let NET = null;
async function loadNet() {
  const w = await (await fetch('/static/tools/co-player/next-note.json')).json();
  const unpack = (p) => {
    const bin = atob(p.data),
      q = new Int16Array(bin.length / 2);
    for (let i = 0; i < q.length; i++) q[i] = ((bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) << 16) >> 16;
    return Float32Array.from(q, (v) => v * p.scale);
  };
  NET = { sizes: w.sizes, vocab: w.vocab, W1: unpack(w.W1), b1: unpack(w.b1), W2: unpack(w.W2), b2: unpack(w.b2) };
}
function run(x) {
  const [nin, nh, no] = NET.sizes,
    { W1, b1, W2, b2 } = NET;
  const on = [];
  for (let i = 0; i < nin; i++) if (x[i]) on.push(i);
  const h = new Float32Array(nh);
  for (let j = 0; j < nh; j++) {
    let s = b1[j];
    const o = j * nin;
    for (const i of on) s += W1[o + i] * x[i];
    h[j] = 1 / (1 + Math.exp(-s));
  }
  const y = new Float32Array(no);
  for (let k = 0; k < no; k++) {
    let s = b2[k];
    const o = k * nh;
    for (let j = 0; j < nh; j++) s += W2[o + j] * h[j];
    y[k] = 1 / (1 + Math.exp(-s));
  }
  return y;
}
function pick(p, temp) {
  const w = p.map((v) => Math.pow(v, 1 / temp));
  let r = Math.random() * w.reduce((a, v) => a + v, 0);
  for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return i;
  return w.length - 1;
}
function predict(line) {
  const h = heads(NET.vocab, run(line.features()));
  h[0] = h[0].map((p, i) => {
    const b = line.last + i - 12;
    return b >= LOW && b <= HIGH ? p : 0;
  });
  const s = h[0].reduce((a, v) => a + v, 0) || 1;
  h[0] = h[0].map((v) => v / s);
  return h;
}

// ---------------------------------------------------------------- the chord network
// A second brain.js network (87-48-24) trained on the tabs where a melody moves over held notes or chords.
// It hears the melody of each half bar (and the bars before) and picks the chord to hold under it.
let CH = null;
async function loadChords() {
  CH = await (await fetch('/static/tools/co-player/chords.json')).json();
}
function runChords(x) {
  const h = CH.W1.map((row, j) => 1 / (1 + Math.exp(-(CH.b1[j] + row.reduce((a, w, i) => a + w * x[i], 0)))));
  return CH.W2.map((row, k) => 1 / (1 + Math.exp(-(CH.b2[k] + row.reduce((a, w, j) => a + w * h[j], 0)))));
}
const CS = { origin: null, half: -1, mel: [], hist: [], cur: null, key: new Array(12).fill(0) };
function resetChords() {
  Object.assign(CS, { origin: null, half: -1, mel: [], hist: [], cur: null, key: new Array(12).fill(0) });
  $('cp-chord').textContent = '';
}
// every melody note (yours or the co-player's) goes through here; a chord starts with the first note of each half bar
function chordFor(midi, t) {
  if (!S.chords || !CH) return;
  const H = (2 * 60) / S.bpm;
  if (CS.origin === null) CS.origin = t;
  const idx = Math.floor((t - CS.origin) / H + 0.03);
  const at = Math.max(0, Math.round((t - CS.origin - idx * H) / step()));
  if (idx !== CS.half) {
    if (CS.mel.length) CS.hist.unshift(CS.mel);
    if (idx > CS.half + 2) CS.hist = []; // a long silence: start fresh
    CS.hist = CS.hist.slice(0, 8);
    CS.half = idx;
    CS.mel = [];
  }
  CS.mel.push([midi % 12, 12, at]);
  CS.key[midi % 12]++;
  if (CS.mel.length > 1) return; // the chord holds for the rest of the half bar
  const heard = CS.key.reduce((a, v) => a + v, 0);
  const g = chordDecode(
    runChords(chordFeatures({ mel: CS.mel, hist: CS.hist, prevHeld: null, prevBass: null, half: idx % 2 })),
    {
      full: true,
      key: heard >= 2 ? CS.key : null,
    }
  );
  const bass = 36 + g.bass;
  const upper = g.pcs.filter((p) => p !== g.bass || g.pcs.length === 1).map((p) => 48 + p);
  const end = CS.origin + (idx + 1) * H;
  const ev = {
    who: 'chord',
    b: bass,
    sh: upper.map((m) => m - bass).join('.'),
    t,
    d: Math.max(0.2, end - t),
    name: g.name,
  };
  CS.cur = ev;
  events.push(ev);
  [bass, ...upper].forEach((m) => tone(m, Math.max(now(), t), ev.d, 'chord'));
  upper.forEach((m) => flash(m, 'chord', ev.d * 0.9));
  $('cp-chord').textContent = 'Chord: ' + g.name;
}

// ---------------------------------------------------------------- settings
const S = { bpm: 100, temp: 0.8, mode: 'note', band: 'sketch', tonic: 'auto', click: false, chords: false };
const step = () => 60 / S.bpm / 24; // seconds per grid step (24 per quarter note)

// ---------------------------------------------------------------- sound
let actx = null,
  master = null;
function audio() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    master = actx.createDynamicsCompressor();
    master.connect(actx.destination);
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function tone(midi, when, dur, who) {
  const c = audio();
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const g = c.createGain(),
    lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.min(9000, f * 9), when);
  lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), when + 1.2);
  const pad = who === 'chord';
  const end = when + Math.max(0.25, Math.min(pad ? 8 : 2.5, dur + 0.35));
  const level = pad ? 0.075 : who === 'co' ? 0.2 : 0.24;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + (pad ? 0.03 : 0.006));
  g.gain.exponentialRampToValueAtTime(level * (pad ? 0.7 : 0.45), when + (pad ? 0.6 : 0.25));
  g.gain.setTargetAtTime(0.0001, when + dur, 0.18);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  for (const [mul, type, lv, det] of [
    [1, 'triangle', 1, 0],
    [1, 'sine', 0.6, 3],
    [2, 'sine', 0.18, -2],
    [3, 'sine', 0.06, 0],
  ]) {
    const o = c.createOscillator(),
      og = c.createGain();
    o.type = type;
    o.frequency.value = f * mul;
    o.detune.value = det;
    og.gain.value = lv;
    o.connect(og).connect(lp);
    o.start(when);
    o.stop(end + 0.05);
  }
  lp.connect(g).connect(master);
}
function clickAt(when, accent) {
  const c = audio(),
    o = c.createOscillator(),
    g = c.createGain();
  o.frequency.value = accent ? 1500 : 1000;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(0.25, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
  o.connect(g).connect(c.destination);
  o.start(when);
  o.stop(when + 0.05);
}

// ---------------------------------------------------------------- the tune
// events: {b: midi, t: seconds from the start, d: seconds, who: 'you'|'co', sh: chord shape ('' = single note)}
let events = [];
let t0 = null; // audio-clock time of the first note
let planned = []; // timeout ids of co-player notes not yet played
let replyTimer = null;

function now() {
  return audio().currentTime;
}
function rel(t) {
  return t - t0;
}

function cancelPlans() {
  planned.forEach(clearTimeout);
  planned = [];
  clearTimeout(replyTimer);
  replyTimer = null;
  setStatus('');
}

function tonicPc() {
  if (S.tonic !== 'auto') return +S.tonic;
  const m = events.find((e) => e.who !== 'chord');
  return m ? m.b % 12 : 4;
}

// The history as the network sees it: every strike with its quantised gap to the next one.
function buildLine(evts, lastIoi) {
  const line = new Line(NET.vocab, { role: 'piano', style: 'melody', band: S.band, tonic: tonicPc() });
  for (let i = 0; i < evts.length; i++) {
    const e = evts[i];
    const gap = i + 1 < evts.length ? Math.round((evts[i + 1].t - e.t) / step()) : lastIoi;
    line.push({ b: e.b, sh: e.sh || '', ioi: Math.max(1, Math.min(192, gap)), r: 0, pos: i === 0 ? 0 : undefined });
  }
  return line;
}

function allEvents() {
  return events;
}
function reply(bars) {
  const all = allEvents();
  const events = all.filter((e) => e.who !== 'chord'); // the melody network only hears the melody
  if (!NET || !events.length) return;
  const ext = bars > 0; // continue mode: you play a phrase, it carries on for whole bars
  const last = events[events.length - 1];
  // When to answer: the gap the network itself expects after your last note.
  const before = buildLine(events.slice(0, -1), 0);
  let gap = 24;
  if (events.length > 1) {
    const h = predict(before);
    gap = IOIS[h[2].indexOf(Math.max(...h[2]))];
  }
  gap = Math.max(6, Math.min(S.mode === 'note' && !ext ? 24 : 48, gap));
  const line = buildLine(events, gap);
  const mode = ext ? 'ext' : S.mode;
  // grid steps to fill; in continue mode it finishes the open bar first, so the tune ends on a barline
  const at = Math.round((last.t - events[0].t) / step()) + gap;
  const total = ext ? bars * 96 + ((96 - (at % 96)) % 96) : mode === 'note' ? 1 : mode === 'bar' ? 96 : 192;
  let t = Math.max(last.t + gap * step(), now() + 0.08), // never in the past (Continue pressed mid-phrase)
    used = 0,
    n = 0;
  // keep to your rhythm: no notes faster than the quickest note you played yourself (at least a 16th)
  const yours = events.filter((e) => e.who === 'you');
  let fastest = 24;
  for (let i = 1; i < yours.length; i++) {
    const g = Math.round((yours[i].t - yours[i - 1].t) / step());
    if (g >= 3) fastest = Math.min(fastest, g);
  }
  const minIoi = Math.max(6, fastest * 0.75);
  const notes = [];
  while (mode === 'note' ? n < 1 : used < total) {
    const h = predict(line);
    h[2] = h[2].map((p, i) => (IOIS[i] >= minIoi ? p : 0));
    // a piano melody, not a guitar pedal riff: the same note again gets less likely each time it repeats
    let same = 0;
    for (let i = line.toks.length - 1; i >= 0 && line.toks[i][0] === 12; i--) same++;
    if (same) h[0][12] *= Math.pow(0.4, same);
    let ioi = IOIS[pick(h[2], S.temp)];
    if (mode !== 'note' && used + ioi > total) ioi = Math.max(1, total - used);
    const r = Math.min(RESTS[pick(h[3], S.temp)], ioi - 1);
    const b = line.last + pick(h[0], S.temp) - 12;
    const sh = NET.vocab.shapes[pick(h[1], Math.min(S.temp, 0.6))];
    const e = { b, sh, ioi, r };
    line.push(e);
    notes.push({ b, sh, t, d: Math.max(6, ioi - r) * step(), who: 'co' });
    t += ioi * step();
    used += ioi;
    n++;
  }
  for (const nt of notes) {
    const ms = Math.max(0, (nt.t - now()) * 1000 - 30);
    planned.push(
      setTimeout(() => {
        const chord = [nt.b, ...(nt.sh ? nt.sh.split('.').map((x) => nt.b + +x) : [])].filter(
          (m) => m >= LOW && m <= HIGH
        );
        chord.forEach((m) => tone(m, Math.max(now(), nt.t), nt.d, 'co'));
        chord.forEach((m) => flash(m, 'co', nt.d));
        all.push(nt);
        chordFor(nt.b, nt.t);
        drawRoll();
        setStatus(`Co-player: ${chord.map(name).join(' + ')}`);
      }, ms)
    );
  }
}

function name(m) {
  return NAMES[m % 12] + (Math.floor(m / 12) - 1);
}

// ---------------------------------------------------------------- playing
function userNote(midi) {
  if (!NET) return;
  const c = audio();
  const t = c.currentTime;
  if (t0 === null || !events.length) t0 = t;
  cancelPlans();
  tone(midi, t, 0.5, 'you');
  flash(midi, 'you', 0.3);
  events.push({ b: midi, t, d: 0.4, who: 'you', sh: '' });
  chordFor(midi, t);
  drawRoll();
  setStatus(`You: ${name(midi)}`);
  if (S.mode === 'none') return; // chords only: the co-player keeps out of the melody
  // In phrase modes wait for you to stop: a new note cancels and restarts this.
  if (S.mode === 'extend') {
    setStatus(`You: ${name(midi)}. Play more, then press Continue (or Enter).`);
    return;
  }
  replyTimer = setTimeout(reply, S.mode === 'note' ? 0 : 60);
}

// metronome
let clickTimer = null,
  nextClick = 0,
  clickN = 0;
function toggleClick() {
  S.click = !S.click;
  $('cp-click').classList.toggle('on', S.click);
  clearInterval(clickTimer);
  if (S.click) {
    nextClick = now() + 0.05;
    clickN = 0;
    clickTimer = setInterval(() => {
      while (nextClick < now() + 0.12) {
        clickAt(nextClick, clickN % 4 === 0);
        nextClick += 60 / S.bpm;
        clickN++;
      }
    }, 25);
  }
}

// ---------------------------------------------------------------- keyboard UI
function buildKeyboard() {
  const kb = $('cp-keys');
  kb.innerHTML = '';
  const whites = [];
  for (let m = LOW; m <= HIGH; m++) if (![1, 3, 6, 8, 10].includes(m % 12)) whites.push(m);
  const W = 100 / whites.length;
  whites.forEach((m, i) => {
    const k = document.createElement('button');
    k.type = 'button';
    k.className = 'cp-w';
    k.dataset.m = m;
    k.style.left = i * W + '%';
    k.style.width = W + '%';
    k.setAttribute('aria-label', name(m));
    k.innerHTML = `<span>${LABEL[m] || ''}</span>${m % 12 === 0 ? `<i>${name(m)}</i>` : ''}`;
    kb.appendChild(k);
  });
  for (let m = LOW; m <= HIGH; m++) {
    if (![1, 3, 6, 8, 10].includes(m % 12)) continue;
    const i = whites.indexOf(m - 1);
    const k = document.createElement('button');
    k.type = 'button';
    k.className = 'cp-b';
    k.dataset.m = m;
    k.style.left = (i + 1) * W - W * 0.32 + '%';
    k.style.width = W * 0.64 + '%';
    k.setAttribute('aria-label', name(m));
    k.innerHTML = `<span>${LABEL[m] || ''}</span>`;
    kb.appendChild(k);
  }
  kb.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('[data-m]');
    if (!k) return;
    e.preventDefault();
    userNote(+k.dataset.m);
  });
}
function flash(m, who, dur) {
  const k = document.querySelector(`[data-m="${m}"]`);
  if (!k) return;
  const cls = who === 'co' ? 'co' : who === 'chord' ? 'ch' : 'you';
  k.classList.add(cls);
  setTimeout(() => k.classList.remove(cls), Math.max(180, dur * 1000));
}
function setStatus(t) {
  $('cp-status').textContent = t;
}

// ---------------------------------------------------------------- piano roll, playback, MIDI, links
function drawRoll() {
  const cv = $('cp-roll');
  const dpr = window.devicePixelRatio || 1,
    W = cv.clientWidth,
    H = cv.clientHeight;
  cv.width = W * dpr;
  cv.height = H * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);
  $('cp-roll-empty').hidden = events.length > 0;
  $('cp-count').textContent = events.length
    ? `${events.filter((e) => e.who === 'you').length} yours, ${
        events.filter((e) => e.who === 'co').length
      } by the co-player${
        events.some((e) => e.who === 'chord') ? `, ${events.filter((e) => e.who === 'chord').length} chords` : ''
      }`
    : '';
  if (!events.length) return;
  const start = events[0].t,
    end = Math.max(...events.map((e) => e.t + e.d)),
    span = Math.max(4, end - start);
  const x = (t) => 8 + ((t - start) / span) * (W - 16);
  const lo = events.some((e) => e.who === 'chord') ? 36 : LOW;
  const y = (m) => H - 8 - ((m - lo) / (HIGH - lo)) * (H - 16);
  g.strokeStyle = '#1e1e1e';
  for (let s = 0; (s * 60) / S.bpm < span; s += 4) {
    const xx = x(start + (s * 60) / S.bpm);
    g.beginPath();
    g.moveTo(xx, 0);
    g.lineTo(xx, H);
    g.stroke();
  }
  for (const e of events) {
    g.fillStyle = e.who === 'co' ? '#e8622c' : e.who === 'chord' ? 'rgba(95,179,161,.55)' : '#d9d9d9';
    const ms = [e.b, ...(e.sh ? e.sh.split('.').map((v) => e.b + +v) : [])];
    for (const m of ms) g.fillRect(x(e.t), y(m) - 3, Math.max(4, x(e.t + e.d) - x(e.t)), 6);
  }
}

let playing = [];
function playBack() {
  stopPlayback();
  if (!events.length) return;
  const c = audio(),
    base = c.currentTime + 0.1,
    start = events[0].t;
  for (const e of events) {
    const ms = [e.b, ...(e.sh ? e.sh.split('.').map((v) => e.b + +v) : [])];
    ms.forEach((m) => tone(m, base + e.t - start, e.d, e.who));
    playing.push(setTimeout(() => ms.forEach((m) => flash(m, e.who, e.d)), (e.t - start + 0.1) * 1000));
  }
}
function stopPlayback() {
  playing.forEach(clearTimeout);
  playing = [];
}

function clearAll() {
  cancelPlans();
  stopPlayback();
  events = [];
  t0 = null;
  resetChords();
  drawRoll();
  setStatus('');
  history.replaceState(null, '', location.pathname);
}

function midiFile() {
  const tpq = 480,
    spb = 60 / S.bpm;
  const evs = [];
  const start = events[0].t;
  for (const e of events) {
    const ms = [e.b, ...(e.sh ? e.sh.split('.').map((v) => e.b + +v) : [])];
    const on = Math.round(((e.t - start) / spb) * tpq),
      off = on + Math.max(30, Math.round((e.d / spb) * tpq));
    const ch = e.who === 'co' ? 1 : e.who === 'chord' ? 2 : 0;
    ms.forEach((m) => {
      evs.push([on, 0x90 | ch, m, e.who === 'co' ? 80 : e.who === 'chord' ? 64 : 96]);
      evs.push([off, 0x80 | ch, m, 0]);
    });
  }
  evs.sort((a, b) => a[0] - b[0] || (a[1] & 0xf0) - (b[1] & 0xf0));
  const vlq = (n) => {
    const b = [n & 127];
    while ((n >>= 7)) b.unshift((n & 127) | 128);
    return b;
  };
  const us = Math.round(spb * 1e6);
  let tr = [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xc0, 0, 0, 0xc1, 0, 0, 0xc2, 0];
  let last = 0;
  for (const [t, st, m, v] of evs) {
    tr.push(...vlq(t - last), st, m, v);
    last = t;
  }
  tr.push(0, 0xff, 0x2f, 0);
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, tpq >> 8, tpq & 255];
  const len = tr.length;
  const bytes = new Uint8Array([
    ...hdr,
    0x4d,
    0x54,
    0x72,
    0x6b,
    (len >> 24) & 255,
    (len >> 16) & 255,
    (len >> 8) & 255,
    len & 255,
    ...tr,
  ]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
  a.download = 'co-player-tune.mid';
  a.click();
}

// share link: #t=<bpm>.<note>,<note>... each note = who(y/c) + midi + '@' + onset in 16ths + '-' + length in 16ths (+ '~' chord)
function shareLink() {
  const start = events[0].t,
    sx = 60 / S.bpm / 4;
  const parts = events.map(
    (e) =>
      `${e.who === 'co' ? 'c' : e.who === 'chord' ? 'h' : 'y'}${e.b}@${Math.round((e.t - start) / sx)}-${Math.max(
        1,
        Math.round(e.d / sx)
      )}${e.sh ? '~' + e.sh.replace(/\./g, '_') : ''}`
  );
  const url = `${location.origin}${location.pathname}#t=${S.bpm}.${parts.join(',')}`;
  history.replaceState(null, '', url);
  navigator.clipboard.writeText(url).then(() => {
    $('cp-share').textContent = 'Link copied';
    setTimeout(() => ($('cp-share').textContent = 'Copy a link to this tune'), 1600);
  });
}
function loadLink() {
  const m = /#t=(\d+)\.(.+)$/.exec(location.hash);
  if (!m) return false;
  S.bpm = Math.max(40, Math.min(240, +m[1]));
  $('cp-bpm').value = S.bpm;
  const sx = 60 / S.bpm / 4;
  events = m[2]
    .split(',')
    .map((p) => /^([ych])(\d+)@(\d+)-(\d+)(?:~([\d_]+))?$/.exec(p))
    .filter(Boolean)
    .map((x) => ({
      who: x[1] === 'c' ? 'co' : x[1] === 'h' ? 'chord' : 'you',
      b: +x[2],
      t: +x[3] * sx,
      d: +x[4] * sx,
      sh: x[5] ? x[5].replace(/_/g, '.') : '',
    }))
    .filter((e) => e.b >= 21 && e.b <= 108)
    .slice(0, 2000);
  t0 = 0;
  drawRoll();
  setStatus(events.length ? 'A shared tune. Press Play to hear it, or keep playing to add to it.' : '');
  return events.length > 0;
}

// ---------------------------------------------------------------- wiring
function continueTune() {
  if (!NET) return;
  if (!events.length) {
    setStatus('Play a few notes first, then press Continue.');
    return;
  }
  cancelPlans();
  reply(+$('cp-len').value);
  setStatus('The co-player continues…');
}
function showMode() {
  const ext = S.mode === 'extend';
  $('cp-ext').hidden = !ext;
  $('cp-hint').textContent = ext
    ? 'Play a phrase at your own pace (Click helps keep it in time), then press Continue. Press it again to let it go on.'
    : '';
}

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key === 'Enter' && S.mode === 'extend' && !e.target.closest('button')) {
    e.preventDefault();
    continueTune();
    return;
  }
  const m = KEYMAP[e.key.toLowerCase()];
  if (m !== undefined) {
    e.preventDefault();
    userNote(m);
  }
});

async function midiIn() {
  try {
    const acc = await navigator.requestMIDIAccess();
    let n = 0;
    acc.inputs.forEach((inp) => {
      n++;
      inp.onmidimessage = (ev) => {
        const [st, note, vel] = ev.data;
        if ((st & 0xf0) === 0x90 && vel > 0) userNote(Math.max(LOW, Math.min(HIGH, note)));
      };
    });
    $('cp-midi').textContent = n ? `MIDI keyboard on (${n})` : 'No MIDI keyboard found';
  } catch (_) {
    $('cp-midi').textContent = 'MIDI is not available in this browser';
  }
}

async function init() {
  buildKeyboard();
  $('cp-mode').addEventListener('change', (e) => {
    S.mode = e.target.value;
    cancelPlans();
    if (S.mode === 'none' && !S.chords) $('cp-chords').click(); // chords only needs the chords on
    showMode();
  });
  $('cp-continue').addEventListener('click', continueTune);
  $('cp-chords').addEventListener('click', async () => {
    S.chords = !S.chords;
    $('cp-chords').classList.toggle('on', S.chords);
    if (S.chords && !CH) await loadChords().catch(() => setStatus('The chord player could not load.'));
    resetChords();
  });
  showMode();
  $('cp-band').addEventListener('change', (e) => (S.band = e.target.value));
  $('cp-tonic').addEventListener('change', (e) => (S.tonic = e.target.value));
  $('cp-temp').addEventListener('input', (e) => {
    S.temp = +e.target.value;
    $('cp-temp-out').textContent = S.temp < 0.6 ? 'safe' : S.temp > 1.0 ? 'adventurous' : 'balanced';
  });
  $('cp-bpm').addEventListener('change', (e) => {
    S.bpm = Math.max(40, Math.min(240, +e.target.value || 100));
    e.target.value = S.bpm;
  });
  $('cp-click').addEventListener('click', toggleClick);
  $('cp-play').addEventListener('click', playBack);
  $('cp-clear').addEventListener('click', clearAll);
  $('cp-midi-file').addEventListener('click', () => events.length && midiFile());
  $('cp-share').addEventListener('click', () => events.length && shareLink());
  $('cp-midi').addEventListener('click', midiIn);
  if (!navigator.requestMIDIAccess) $('cp-midi').hidden = true;
  window.addEventListener('resize', drawRoll);
  setStatus('Loading the co-player…');
  try {
    await loadNet();
  } catch (e) {
    setStatus('The co-player could not load. Reload the page.');
    return;
  }
  if (!loadLink()) setStatus('Play a note: click a key or use your computer keyboard.');
  drawRoll();
}
init();
