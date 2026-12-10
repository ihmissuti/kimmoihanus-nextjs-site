// Music theory helpers shared by the Key & BPM Finder, Camelot wheel and key explorer pages.
// window.KBTheory = { PC, MAJOR_NAMES, MINOR_NAMES, mk, fromEssentia, tonicName, keyName, relative, parallel,
//                     sameKey, camelot, openKey, scale, chords, capo, pretty, STEPS }
(function () {
  'use strict';
  const PC = {
    C: 0,
    'C#': 1,
    Db: 1,
    D: 2,
    'D#': 3,
    Eb: 3,
    E: 4,
    F: 5,
    'F#': 6,
    Gb: 6,
    G: 7,
    'G#': 8,
    Ab: 8,
    A: 9,
    'A#': 10,
    Bb: 10,
    B: 11,
  };
  const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
  const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const TRIADS = {
    major: { q: ['', 'm', 'm', '', '', 'm', 'dim'], r: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'] },
    minor: { q: ['m', 'dim', '', 'm', 'm', '', ''], r: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'] },
  };
  const pretty = (s) =>
    s
      .replace(/##/g, '𝄪')
      .replace(/bb/g, '𝄫')
      .replace(/#/g, '♯')
      .replace(/(?<=[A-G])b/g, '♭');

  function mk(pc, mode) {
    return { pc: ((pc % 12) + 12) % 12, mode };
  }
  function fromEssentia(k) {
    return mk(PC[k.key], k.scale === 'minor' ? 'minor' : 'major');
  }
  function tonicName(k) {
    return (k.mode === 'major' ? MAJOR_NAMES : MINOR_NAMES)[k.pc];
  }
  function keyName(k) {
    return `${tonicName(k)} ${k.mode}`;
  }
  function relative(k) {
    return k.mode === 'major' ? mk(k.pc + 9, 'minor') : mk(k.pc + 3, 'major');
  }
  function parallel(k) {
    return mk(k.pc, k.mode === 'major' ? 'minor' : 'major');
  }
  function sameKey(a, b) {
    return a.pc === b.pc && a.mode === b.mode;
  }
  function relMajorPc(k) {
    return k.mode === 'major' ? k.pc : (k.pc + 3) % 12;
  }
  function camelot(k) {
    return ((relMajorPc(k) * 7 + 7) % 12) + 1 + (k.mode === 'major' ? 'B' : 'A');
  }
  function openKey(k) {
    return ((relMajorPc(k) * 7) % 12) + 1 + (k.mode === 'major' ? 'd' : 'm');
  }

  function scale(k) {
    const t = tonicName(k);
    const L = LETTERS.indexOf(t[0]);
    return STEPS[k.mode].map((iv, i) => {
      const letter = LETTERS[(L + i) % 7];
      const target = (k.pc + iv) % 12;
      let d = (target - LETTER_PC[(L + i) % 7] + 12) % 12;
      if (d > 6) d -= 12;
      return letter + (d > 0 ? '#'.repeat(d) : 'b'.repeat(-d));
    });
  }

  function chords(k) {
    const notes = scale(k);
    const t = TRIADS[k.mode];
    const list = notes.map((n, i) => ({ roman: t.r[i], name: n + t.q[i] }));
    if (k.mode === 'minor') list.push({ roman: 'V', name: notes[4], note: 'raised 7th' });
    return list;
  }

  function capo(k) {
    const shapes =
      k.mode === 'major'
        ? [
            ['C', 0],
            ['D', 2],
            ['E', 4],
            ['G', 7],
            ['A', 9],
          ]
        : [
            ['Am', 9],
            ['Em', 4],
            ['Dm', 2],
          ];
    return shapes
      .map(([s, p]) => ({ shape: s, fret: (k.pc - p + 12) % 12 }))
      .filter((x) => x.fret <= 7)
      .sort((a, b) => a.fret - b.fret)
      .slice(0, 3);
  }

  window.KBTheory = {
    PC,
    MAJOR_NAMES,
    MINOR_NAMES,
    STEPS,
    mk,
    fromEssentia,
    tonicName,
    keyName,
    relative,
    parallel,
    sameKey,
    relMajorPc,
    camelot,
    openKey,
    scale,
    chords,
    capo,
    pretty,
  };
})();
