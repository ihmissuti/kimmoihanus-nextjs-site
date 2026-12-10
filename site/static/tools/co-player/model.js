// Shared by train.mjs and next.mjs: how a tab becomes numbers for the network and back.
//
// A token is one strike: [interval from the previous lowest note, chord shape, time to the next strike,
// pause before the next strike].
// The network sees (v2, Kimmo 2026-12-08 asked for more than the last notes: a full bar, pauses, rhythm):
//   - the last K tokens
//   - the place in the bar, the scale degree it stands on, the instrument, melody or groove
//   - the rhythm of the whole previous bar and of this bar so far (which 16ths were struck)
//   - what was struck at this same spot 1, 2 and 4 bars ago
//   - a "hint": what came next the last time these same three strikes were played in this piece
// Riffs repeat, and the last three are how a small network can know that.

export const K = 10;
export const BAR = 96;
export const BACK = [1, 2, 4]; // bars back
export const RESTS = [0, 3, 12, 24, 48];
export const GRID = 24; // steps per quarter note
export const NINT = 25; // -12 .. +12 semitones
export const IOIS = [1, 2, 3, 4, 6, 8, 12, 18, 24, 36, 48, 72, 96, 192];
export const ROLES = ['acoustic', 'clean', 'piano', 'synth', 'lead', 'bass', 'rhythm'];
export const STYLES = ['melody', 'groove']; // fast tremolo / rhythmic riff parts are not trained on (Kimmo 2026-12-08)
export const BANDS = ['cometfall', 'napalm-cunt', 'sketch', 'other'];

export function intClass(d) {
  while (d > 12) d -= 12;
  while (d < -12) d += 12;
  return d + 12;
}

export function ioiClass(v) {
  let best = 0;
  for (let i = 1; i < IOIS.length; i++) if (Math.abs(IOIS[i] - v) < Math.abs(IOIS[best] - v)) best = i;
  return best;
}

export function restClass(v) {
  let best = 0;
  for (let i = 1; i < RESTS.length; i++) if (Math.abs(RESTS[i] - v) < Math.abs(RESTS[best] - v)) best = i;
  return best;
}

export function buildVocab(songs, nShapes = 16) {
  const c = new Map();
  for (const s of songs) for (const t of s.tracks) for (const e of t.events) c.set(e.sh, (c.get(e.sh) || 0) + 1);
  const shapes = [...c.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, nShapes)
    .map((x) => x[0]);
  if (!shapes.includes('')) shapes[shapes.length - 1] = '';
  return { shapes };
}

// an unknown chord falls back to the known chord that shares its lowest notes
export function shapeClass(vocab, sh) {
  let parts = sh ? sh.split('.') : [];
  for (;;) {
    const i = vocab.shapes.indexOf(parts.join('.'));
    if (i >= 0) return i;
    parts.pop();
  }
}

export function sizes(vocab) {
  const S = vocab.shapes.length;
  const T = NINT + S + IOIS.length + RESTS.length;
  return {
    S,
    T,
    nout: T,
    nin: K * T + 12 + 1 + GRID + 4 + ROLES.length + STYLES.length + BANDS.length + 32 + (BACK.length + 1) * (T + 1),
  };
}

// Walks one part strike by strike. features() describes "what comes next?", push() adds the answer.
export class Line {
  constructor(vocab, meta) {
    this.vocab = vocab;
    this.meta = meta; // {role, style, band, tonic}
    this.sz = sizes(vocab);
    this.toks = [];
    this.last = null; // lowest pitch of the last strike
    this.now = null; // when the next strike falls, in grid steps from the first barline
    this.seen = new Map(); // last three tokens -> the token that followed
    this.at = new Map(); // onset -> {b, tok} of the strike there
    this.onsets = [];
  }

  key() {
    const n = this.toks.length;
    if (n < 3) return null;
    return this.toks
      .slice(n - 3)
      .map((t) => t.join(','))
      .join('|');
  }

  hint() {
    const k = this.key();
    return k ? this.seen.get(k) || null : null;
  }

  token(e) {
    return [
      intClass(this.last === null ? 0 : e.b - this.last),
      shapeClass(this.vocab, e.sh),
      ioiClass(e.ioi),
      restClass(e.r || 0),
    ];
  }

  push(e) {
    if (this.now === null) this.now = e.pos || 0;
    const t = this.token(e);
    const k = this.key();
    if (k) this.seen.set(k, t);
    this.toks.push(t);
    this.at.set(this.now, { b: e.b, tok: t });
    this.onsets.push(this.now);
    this.last = e.b;
    this.now += e.ioi;
    return t;
  }

  // the strike at this same spot n bars ago, as a token whose interval is counted from where we stand now
  back(n) {
    const p = this.at.get(this.now - n * BAR);
    return p && this.last !== null ? [intClass(p.b - this.last), p.tok[1], p.tok[2], p.tok[3]] : null;
  }

  put(x, o, t) {
    const S = this.sz.S;
    x[o + t[0]] = 1;
    x[o + NINT + t[1]] = 1;
    x[o + NINT + S + t[2]] = 1;
    x[o + NINT + S + IOIS.length + t[3]] = 1;
  }

  features() {
    const { T, nin } = this.sz;
    const x = new Float32Array(nin);
    const n = this.toks.length;
    const now = this.now ?? 0;
    const pos = now % BAR;
    for (let j = 0; j < K; j++) {
      const t = this.toks[n - 1 - j];
      if (!t) break;
      this.put(x, j * T, t);
    }
    let o = K * T;
    if (this.last !== null) {
      x[o + ((((this.last - this.meta.tonic) % 12) + 12) % 12)] = 1;
      x[o + 12] = Math.max(0, Math.min(1, (this.last - 24) / 60));
    }
    o += 13;
    x[o + (pos % GRID)] = 1;
    o += GRID;
    x[o + Math.min(3, Math.floor(pos / GRID) % 4)] = 1;
    o += 4;
    x[o + Math.max(0, ROLES.indexOf(this.meta.role))] = 1;
    o += ROLES.length;
    x[o + Math.max(0, STYLES.indexOf(this.meta.style))] = 1;
    o += STYLES.length;
    x[o + Math.max(0, BANDS.indexOf(this.meta.band))] = 1;
    o += BANDS.length;
    // rhythm: the 16ths struck in the previous bar (16) and in this bar so far (16)
    const bar0 = now - pos;
    for (let i = this.onsets.length - 1; i >= 0 && this.onsets[i] >= bar0 - BAR; i--) {
      const t = this.onsets[i];
      x[o + (t >= bar0 ? 16 : 0) + Math.min(15, Math.floor((t - (t >= bar0 ? bar0 : bar0 - BAR)) / 6))] = 1;
    }
    o += 32;
    for (const t of [this.hint(), ...BACK.map((b) => this.back(b))]) {
      if (t) {
        this.put(x, o, t);
        x[o + T] = 1;
      }
      o += T + 1;
    }
    return x;
  }
}

export function target(vocab, tok) {
  const { S, T } = sizes(vocab);
  const y = new Float32Array(T);
  y[tok[0]] = 1;
  y[NINT + tok[1]] = 1;
  y[NINT + S + tok[2]] = 1;
  y[NINT + S + IOIS.length + tok[3]] = 1;
  return y;
}

// network output -> four probability lists: note, chord, length, pause (each sums to 1)
export function heads(vocab, out) {
  const { S } = sizes(vocab);
  const norm = (a) => {
    const s = a.reduce((p, v) => p + v, 0) || 1;
    return a.map((v) => v / s);
  };
  const o = Array.isArray(out) || ArrayBuffer.isView(out) ? Array.from(out) : Object.values(out);
  return [
    norm(o.slice(0, NINT)),
    norm(o.slice(NINT, NINT + S)),
    norm(o.slice(NINT + S, NINT + S + IOIS.length)),
    norm(o.slice(NINT + S + IOIS.length)),
  ];
}

export const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (m) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
