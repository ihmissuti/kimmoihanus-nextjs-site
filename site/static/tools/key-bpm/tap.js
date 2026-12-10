// Tap BPM and metronome.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let taps = [];
  let actx = null;

  function ctx() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }

  // ---------------------------------------------------------------- tapping
  function tap() {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
    taps.push(now);
    const btn = $('tap-btn');
    btn.classList.add('hit');
    setTimeout(() => btn.classList.remove('hit'), 80);
    if (taps.length < 2) {
      $('tap-bpm').textContent = '…';
      $('tap-info').textContent = 'Keep tapping';
      $('tap-detail').textContent = '';
      return;
    }
    // Least-squares line through the tap times: steadier than averaging the gaps.
    const n = taps.length,
      xs = taps.map((_, i) => i),
      mx = (n - 1) / 2;
    const my = taps.reduce((a, b) => a + b, 0) / n;
    let num = 0,
      den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (taps[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    const bpm = 60000 / (num / den);
    $('tap-bpm').textContent = n < 4 ? Math.round(bpm) : bpm.toFixed(n >= 12 ? 1 : 0);
    $('tap-info').textContent = `${n} taps`;
    $('tap-detail').textContent = `Half time ${Math.round(bpm / 2)} · double time ${Math.round(bpm * 2)}`;
    setBpm(Math.round(bpm), false);
  }

  function reset() {
    taps = [];
    $('tap-bpm').textContent = 'Tap';
    $('tap-info').textContent = 'Tap on every beat, or press any key';
    $('tap-detail').textContent = '';
  }

  // ---------------------------------------------------------------- metronome
  let bpm = 120,
    running = false,
    nextTime = 0,
    beat = 0,
    timer = null;

  function setBpm(v, fromUser) {
    bpm = Math.max(30, Math.min(300, Math.round(v)));
    $('met-bpm').value = bpm;
    $('met-range').value = bpm;
    if (fromUser) reset();
  }

  function drawDots() {
    const n = parseInt($('met-beats').value, 10);
    $('met-dots').innerHTML = '';
    for (let i = 0; i < Math.max(1, n); i++) $('met-dots').appendChild(document.createElement('i'));
  }

  function click(when, accent, i) {
    const c = ctx(),
      o = c.createOscillator(),
      g = c.createGain();
    o.frequency.value = accent ? 1600 : 1000;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(accent ? 0.7 : 0.45, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g).connect(c.destination);
    o.start(when);
    o.stop(when + 0.06);
    const delay = Math.max(0, (when - c.currentTime) * 1000);
    setTimeout(() => {
      const dots = $('met-dots').children;
      for (let k = 0; k < dots.length; k++) dots[k].classList.toggle('on', k === i);
    }, delay);
  }

  function scheduler() {
    const c = ctx(),
      n = parseInt($('met-beats').value, 10);
    while (nextTime < c.currentTime + 0.12) {
      const i = n > 1 ? beat % n : 0;
      click(nextTime, n > 1 && i === 0, i);
      nextTime += 60 / bpm;
      beat++;
    }
  }

  function toggle() {
    running = !running;
    $('met-start').textContent = running ? 'Stop' : 'Start';
    if (running) {
      const c = ctx();
      nextTime = c.currentTime + 0.05;
      beat = 0;
      timer = setInterval(scheduler, 25);
    } else {
      clearInterval(timer);
      [...$('met-dots').children].forEach((d) => d.classList.remove('on'));
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('tap-btn').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      tap();
    });
    document.addEventListener('keydown', (e) => {
      if (
        e.target.closest('input, select, textarea, a, button:not(#tap-btn)') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.repeat
      )
        return;
      if (e.key === 'Escape') return reset();
      if (e.key === 'Tab') return;
      e.preventDefault();
      tap();
    });
    $('tap-reset').addEventListener('click', reset);
    $('met-up').addEventListener('click', () => setBpm(bpm + 1, true));
    $('met-down').addEventListener('click', () => setBpm(bpm - 1, true));
    $('met-bpm').addEventListener('change', () => setBpm(parseFloat($('met-bpm').value) || 120, true));
    $('met-range').addEventListener('input', () => setBpm(parseFloat($('met-range').value), true));
    $('met-beats').addEventListener('change', drawDots);
    $('met-start').addEventListener('click', toggle);
    drawDots();
  });
})();
