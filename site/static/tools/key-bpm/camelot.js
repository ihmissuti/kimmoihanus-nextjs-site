// Interactive Camelot wheel. Outer ring major (B), inner ring minor (A); 1 at the top, clockwise.
(function () {
  'use strict';
  const T = window.KBTheory;
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  let selected = { n: 8, l: 'A' };

  // the key for a Camelot code
  function keyOf(n, l) {
    const mode = l === 'B' ? 'major' : 'minor';
    for (let pc = 0; pc < 12; pc++) {
      const k = T.mk(pc, mode);
      if (T.camelot(k) === `${n}${l}`) return k;
    }
  }

  function matches(n, l) {
    const prev = n === 1 ? 12 : n - 1,
      next = n === 12 ? 1 : n + 1;
    return [
      { n, l, why: 'same key' },
      { n: prev, l, why: 'one step down' },
      { n: next, l, why: 'one step up' },
      { n, l: l === 'A' ? 'B' : 'A', why: l === 'A' ? 'relative major' : 'relative minor' },
    ];
  }

  function arc(r1, r2, a0, a1) {
    const p = (r, a) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
    return `M ${p(r2, a0)} A ${r2} ${r2} 0 0 1 ${p(r2, a1)} L ${p(r1, a1)} A ${r1} ${r1} 0 0 0 ${p(r1, a0)} Z`;
  }

  function draw() {
    const svg = $('cw');
    svg.innerHTML = '';
    const ok = matches(selected.n, selected.l).map((m) => `${m.n}${m.l}`);
    for (const [l, r1, r2] of [
      ['B', 140, 205],
      ['A', 72, 138],
    ]) {
      for (let n = 1; n <= 12; n++) {
        const a0 = ((n - 1.5) / 12) * 2 * Math.PI,
          a1 = ((n - 0.5) / 12) * 2 * Math.PI;
        const code = `${n}${l}`;
        const hue = ((n - 1) * 30 + 200) % 360;
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', arc(r1, r2, a0, a1));
        path.setAttribute('fill', `hsl(${hue} ${l === 'B' ? 55 : 45}% ${l === 'B' ? 42 : 30}%)`);
        path.style.opacity = ok.includes(code) ? '1' : '0.28';
        if (code === `${selected.n}${selected.l}`) {
          path.setAttribute('stroke', '#fff');
          path.setAttribute('stroke-width', '3');
        }
        path.setAttribute('tabindex', '0');
        path.setAttribute('role', 'button');
        const k = keyOf(n, l);
        path.setAttribute('aria-label', `${code} ${T.keyName(k)}`);
        path.addEventListener('click', () => {
          selected = { n, l };
          draw();
        });
        path.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selected = { n, l };
            draw();
          }
        });
        svg.appendChild(path);
        const am = (a0 + a1) / 2,
          rm = (r1 + r2) / 2;
        const t1 = document.createElementNS(NS, 'text');
        t1.setAttribute('x', (rm * Math.sin(am)).toFixed(1));
        t1.setAttribute('y', (-rm * Math.cos(am) - 7).toFixed(1));
        t1.setAttribute('class', 'code');
        t1.textContent = code;
        const t2 = document.createElementNS(NS, 'text');
        t2.setAttribute('x', (rm * Math.sin(am)).toFixed(1));
        t2.setAttribute('y', (-rm * Math.cos(am) + 8).toFixed(1));
        t2.textContent = T.pretty(T.tonicName(k)) + (l === 'A' ? 'm' : '');
        svg.appendChild(t1);
        svg.appendChild(t2);
      }
    }
    const k = keyOf(selected.n, selected.l);
    $('cw-key').textContent = `${selected.n}${selected.l}`;
    $('cw-name').textContent = `${T.pretty(T.keyName(k))} · Open Key ${T.openKey(k)}`;
    const ul = $('cw-match');
    ul.innerHTML = '';
    for (const m of matches(selected.n, selected.l)) {
      const li = document.createElement('li');
      li.innerHTML = '<b></b><span></span>';
      li.querySelector('b').textContent = `${m.n}${m.l}`;
      li.querySelector('span').textContent = `${T.pretty(T.keyName(keyOf(m.n, m.l)))}, ${m.why}`;
      ul.appendChild(li);
    }
    const boost = ((selected.n + 1) % 12) + 1;
    $('cw-more').textContent = `For an energy lift, try ${boost}${selected.l} (two steps up). Scale: ${T.scale(k)
      .map(T.pretty)
      .join(' ')}`;
  }

  document.addEventListener('DOMContentLoaded', draw);
})();
