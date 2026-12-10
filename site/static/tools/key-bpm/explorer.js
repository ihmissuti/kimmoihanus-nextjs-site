// Chords in every key: interactive part (the tables below it are static HTML).
(function () {
  'use strict';
  const T = window.KBTheory;
  const $ = (id) => document.getElementById(id);
  let actx = null;

  function current() {
    return T.mk(parseInt($('kx-tonic').value, 10), $('kx-mode').value);
  }

  function fillTonics() {
    const mode = $('kx-mode').value;
    const names = mode === 'major' ? T.MAJOR_NAMES : T.MINOR_NAMES;
    const keep = $('kx-tonic').value || '0';
    $('kx-tonic').innerHTML = names.map((n, i) => `<option value="${i}">${T.pretty(n)}</option>`).join('');
    $('kx-tonic').value = keep;
  }

  function render() {
    const k = current();
    $('kx-scale').textContent = T.scale(k).map(T.pretty).join('  ');
    const ul = $('kx-chords');
    ul.innerHTML = '';
    for (const c of T.chords(k)) {
      const li = document.createElement('li');
      li.innerHTML = '<b></b><span></span>';
      li.querySelector('b').textContent = T.pretty(c.name);
      li.querySelector('span').textContent = c.roman + (c.note ? ` (${c.note})` : '');
      ul.appendChild(li);
    }
    const rel = T.relative(k);
    $('kx-related').textContent = `Relative ${rel.mode}: ${T.pretty(T.keyName(rel))} · Parallel: ${T.pretty(
      T.keyName(T.parallel(k))
    )} · Camelot ${T.camelot(k)} · Open Key ${T.openKey(k)}`;
    $('kx-capo').textContent = T.capo(k)
      .map((x) => (x.fret === 0 ? `No capo: ${x.shape} shapes` : `Capo ${x.fret}: ${x.shape} shapes`))
      .join(' · ');
    const names = k.mode === 'major' ? T.MAJOR_NAMES : T.MINOR_NAMES;
    const to = $('kx-to');
    to.innerHTML = names.map((n, i) => `<option value="${i}">${T.pretty(n)} ${k.mode}</option>`).join('');
    to.value = String(k.pc);
    transpose();
    const slug =
      T.tonicName(k)[0].toLowerCase() +
      (T.tonicName(k).includes('#') ? '-sharp' : T.tonicName(k).length > 1 ? '-flat' : '') +
      '-' +
      k.mode;
    history.replaceState(null, '', '#' + slug);
  }

  function transpose() {
    const k = current();
    let d = (parseInt($('kx-to').value, 10) - k.pc + 12) % 12;
    if (d > 6) d -= 12;
    if (d === 0) {
      $('kx-to-out').textContent = 'Same key.';
      return;
    }
    const target = T.mk(k.pc + d, k.mode);
    const pairs = T.chords(k)
      .slice(0, 7)
      .map((c, i) => `${T.pretty(c.name)} → ${T.pretty(T.chords(target)[i].name)}`);
    $('kx-to-out').textContent = `${d > 0 ? 'Up' : 'Down'} ${Math.abs(d)} semitone${
      Math.abs(d) > 1 ? 's' : ''
    }: ${pairs.join(', ')}`;
  }

  function playScale() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const k = current();
    const steps = T.STEPS[k.mode].concat([12]);
    const base = 261.63 * Math.pow(2, (k.pc > 6 ? k.pc - 12 : k.pc) / 12);
    steps.forEach((s, i) => {
      const t = actx.currentTime + 0.05 + i * 0.32;
      const o = actx.createOscillator(),
        g = actx.createGain();
      o.type = 'triangle';
      o.frequency.value = base * Math.pow(2, s / 12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(actx.destination);
      o.start(t);
      o.stop(t + 0.32);
    });
  }

  function fromHash() {
    const m = /^#([a-g])(-sharp|-flat)?-(major|minor)$/.exec(location.hash);
    if (!m) return;
    const pc = (T.PC[m[1].toUpperCase()] + (m[2] === '-sharp' ? 1 : m[2] === '-flat' ? -1 : 0) + 12) % 12;
    $('kx-mode').value = m[3];
    fillTonics();
    $('kx-tonic').value = String(pc);
  }

  document.addEventListener('DOMContentLoaded', () => {
    fillTonics();
    fromHash();
    $('kx-tonic').addEventListener('change', render);
    $('kx-mode').addEventListener('change', () => {
      fillTonics();
      render();
    });
    $('kx-to').addEventListener('change', transpose);
    $('kx-play').addEventListener('click', playScale);
    render();
  });
})();
