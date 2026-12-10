// Shared by chords.mjs (training, Node) and the browser chord co-player: half bar -> numbers -> chord.
// A half bar x = { mel: [[pc, length, at], ...], hist: [melody of the half bars before, newest first],
//                  prevHeld: [pcs] | null, prevBass: pc | null, half: 0 | 1 }

export const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
// the chord shapes the answer is snapped to (a few hundred candidates, each scored against the network)
export const CHORDS = [
  ['', [0, 4, 7]],
  ['m', [0, 3, 7]],
  ['5', [0, 7]],
  ['sus2', [0, 2, 7]],
  ['sus4', [0, 5, 7]],
  ['maj7', [0, 4, 7, 11]],
  ['m7', [0, 3, 7, 10]],
  ['7', [0, 4, 7, 10]],
  ['add9', [0, 2, 4, 7]],
  ['madd9', [0, 2, 3, 7]],
  [' (single note)', [0]],
  ['dim', [0, 3, 6]],
];

function weights(notes) {
  const v = new Array(12).fill(0);
  for (const [pc, d] of notes) v[pc] += d;
  const m = Math.max(...v) || 1;
  return v.map((x) => x / m);
}

export function features(x) {
  const f = [];
  f.push(...weights(x.mel));
  const strong = new Array(12).fill(0);
  const first = x.mel.find((n) => (n[2] ?? 0) < 6) || x.mel[0];
  if (first) strong[first[0]] = 1;
  const longest = x.mel.reduce((a, n) => (n[1] > a[1] ? n : a), x.mel[0] || [0, 0]);
  if (longest) strong[longest[0]] = Math.max(strong[longest[0]], 0.7);
  f.push(...strong);
  f.push(...(x.hist[0] ? weights(x.hist[0]) : new Array(12).fill(0)));
  f.push(...(x.hist.length ? weights(x.hist.flat()) : new Array(12).fill(0)));
  const ph = new Array(12).fill(0),
    pb = new Array(12).fill(0);
  if (x.prevHeld) x.prevHeld.forEach((p) => (ph[p] = 1));
  if (x.prevBass !== null && x.prevBass !== undefined) pb[x.prevBass] = 1;
  f.push(...ph, ...pb, x.prevHeld ? 1 : 0);
  f.push(x.half ? 0 : 1, x.half ? 1 : 0);
  return f;
}

// network output (12 held + 12 bass chances) -> the chord shape and bass that fit it best
// full: only chords of three or more notes. key: how often each pitch class was heard in the melody so far;
// a chord note the melody has (almost) never played costs extra, so the chords stay in the tune's key.
export function decode(out, { full = false, key = null } = {}) {
  const km = key ? Math.max(...key) || 1 : 1;
  const heard = key ? key.reduce((a, v) => a + v, 0) : 0;
  const cost = 2.5 * Math.min(1, heard / 8); // trust the key more as more of the melody is heard
  const o = Array.isArray(out) || ArrayBuffer.isView(out) ? Array.from(out) : Object.values(out);
  const clip = (p) => Math.min(0.999, Math.max(0.001, p));
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [name, shape] of CHORDS) {
      if (full && shape.length < 3) continue;
      const pcs = shape.map((s) => (root + s) % 12);
      let s = 0;
      for (let p = 0; p < 12; p++) s += Math.log(pcs.includes(p) ? clip(o[p]) : 1 - clip(o[p]));
      if (key) for (const p of pcs) if (key[p] / km < 0.08) s -= cost;
      for (const b of pcs) {
        const sc = s + Math.log(clip(o[12 + b]));
        if (!best || sc > best.score)
          best = { score: sc, pcs, bass: b, root, name: NAMES[root] + name + (b !== root ? '/' + NAMES[b] : '') };
      }
    }
  }
  return best;
}
