// Key & BPM Finder - page script. Decodes the file in the browser, sends the samples to worker.js,
// shows the result and lets you check it by ear (click track and a drone tuned to the song).
(function () {
  'use strict';
  const SR = 44100;
  const MAX_SECONDS = 15 * 60;
  const $ = (id) => document.getElementById(id);

  const {
    PC,
    MAJOR_NAMES,
    MINOR_NAMES,
    mk,
    fromEssentia,
    tonicName,
    keyName,
    relative,
    parallel,
    sameKey,
    camelot,
    openKey,
    scale,
    chords,
    capo,
    pretty,
  } = window.KBTheory;

  // ---------------------------------------------------------------- decoding
  async function decode(file) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const data = await file.arrayBuffer();
    let ctx;
    try {
      ctx = new AC({ sampleRate: SR });
    } catch (_) {
      ctx = new AC();
    }
    const buf = await new Promise((ok, fail) => ctx.decodeAudioData(data, ok, fail));
    ctx.close && ctx.close();
    let ab = buf;
    if (ab.sampleRate !== SR) {
      const off = new OfflineAudioContext(1, Math.ceil(ab.duration * SR), SR);
      const src = off.createBufferSource();
      src.buffer = ab;
      src.connect(off.destination);
      src.start();
      ab = await off.startRendering();
    }
    const n = Math.min(ab.length, MAX_SECONDS * SR);
    const out = new Float32Array(n);
    for (let c = 0; c < ab.numberOfChannels; c++) {
      const ch = ab.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += ch[i] / ab.numberOfChannels;
    }
    return { samples: out, cut: ab.length > n };
  }

  // ---------------------------------------------------------------- state
  let worker = null;
  let result = null;
  let fileName = '';
  let shownKey = null; // key the theory panel shows
  let clickMul = 1; // 0.5, 1 or 2 times the detected beat
  let actx = null,
    mediaSrc = null,
    clickOn = false,
    droneNodes = null,
    nextTick = 0,
    timer = null;

  function ensureCtx() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume();
    const audio = $('kb-audio');
    if (!mediaSrc && audio.src) {
      mediaSrc = actx.createMediaElementSource(audio);
      mediaSrc.connect(actx.destination);
    }
    return actx;
  }

  function setStatus(text, pct) {
    $('kb-status').hidden = false;
    $('kb-step').textContent = text;
    $('kb-bar').style.width = (pct || 0) + '%';
  }

  function fail(msg) {
    $('kb-status').hidden = true;
    $('kb-error').hidden = false;
    $('kb-error').textContent = msg;
    $('kb-drop').classList.remove('busy');
  }

  function startWorker() {
    if (!worker) {
      worker = new Worker('/static/tools/key-bpm/worker.js', { type: 'module' });
      worker.onerror = () =>
        fail('The analyser could not start in this browser. Try a recent Chrome, Edge, Firefox or Safari.');
    }
  }

  function begin(name) {
    stopAll();
    $('kb-error').hidden = true;
    $('kb-result').hidden = true;
    $('kb-drop').classList.add('busy');
    fileName = name;
  }

  // Send samples (mono, 44.1 kHz) to the worker; audioUrl is what the "check by ear" player plays.
  function analyse(samples, audioUrl, cut) {
    const audio = $('kb-audio');
    if (audio.dataset.url) URL.revokeObjectURL(audio.dataset.url);
    audio.dataset.url = audioUrl;
    audio.src = audioUrl;
    setStatus('Loading the analyser', 6);
    try {
      startWorker();
    } catch (e) {
      return fail('The analyser could not start in this browser. Try a recent Chrome, Edge, Firefox or Safari.');
    }
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') setStatus(m.step, m.pct);
      else if (m.type === 'error') fail('Something went wrong in the analysis: ' + m.message);
      else if (m.type === 'result') {
        $('kb-status').hidden = true;
        $('kb-drop').classList.remove('busy');
        result = m.result;
        result.cut = cut;
        show();
      }
    };
    worker.postMessage({ samples }, [samples.buffer]);
  }

  async function run(file) {
    if (!file) return;
    begin(file.name);
    setStatus('Reading the file', 3);
    let decoded;
    try {
      decoded = await decode(file);
    } catch (e) {
      return fail('Your browser could not read this file. Try an MP3, WAV, FLAC or M4A file.');
    }
    analyse(decoded.samples, URL.createObjectURL(file), decoded.cut ? 'first 15 minutes' : '');
  }

  // ---------------------------------------------------------------- listen mode (another tab or the microphone)
  const LISTEN_SECONDS = 40;
  let listening = null;

  function wavUrl(samples) {
    const n = samples.length,
      buf = new ArrayBuffer(44 + n * 2),
      v = new DataView(buf);
    const w = (o, str) => {
      for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i));
    };
    w(0, 'RIFF');
    v.setUint32(4, 36 + n * 2, true);
    w(8, 'WAVE');
    w(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, SR, true);
    v.setUint32(28, SR * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    w(36, 'data');
    v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  async function toMono44k(chunks, rate) {
    const len = chunks.reduce((a, c) => a + c.length, 0);
    const all = new Float32Array(len);
    let o = 0;
    for (const c of chunks) {
      all.set(c, o);
      o += c.length;
    }
    if (rate === SR) return all;
    const off = new OfflineAudioContext(1, Math.ceil((len / rate) * SR), SR);
    const b = off.createBuffer(1, len, rate);
    b.copyToChannel(all, 0);
    const src = off.createBufferSource();
    src.buffer = b;
    src.connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  }

  async function listen(kind) {
    if (listening) return finishListening();
    const opts = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let stream;
    try {
      if (kind === 'tab') {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
          return fail(
            'This browser cannot listen to another tab. Use Chrome or Edge on a computer, or the microphone.'
          );
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: opts,
          selfBrowserSurface: 'exclude',
          systemAudio: 'include',
        });
        if (!stream.getAudioTracks().length) {
          stream.getTracks().forEach((t) => t.stop());
          return fail(
            'No sound came with the shared tab. Share again and switch on "Share tab audio" (Chrome and Edge on a computer).'
          );
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: opts });
      }
    } catch (e) {
      return fail(
        kind === 'tab' ? 'Sharing was cancelled.' : 'The microphone is blocked. Allow it for this site and try again.'
      );
    }
    begin(kind === 'tab' ? 'Audio from another tab' : 'Audio from the microphone');
    $('kb-drop').classList.remove('busy');
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const proc = ctx.createScriptProcessor(4096, 2, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const chunks = [];
    let peak = 0;
    proc.onaudioprocess = (ev) => {
      const ib = ev.inputBuffer,
        n = ib.length,
        out = new Float32Array(n);
      for (let c = 0; c < ib.numberOfChannels; c++) {
        const ch = ib.getChannelData(c);
        for (let i = 0; i < n; i++) out[i] += ch[i] / ib.numberOfChannels;
      }
      for (let i = 0; i < n; i += 64) peak = Math.max(peak, Math.abs(out[i]));
      chunks.push(out);
    };
    src.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    const t0 = performance.now();
    listening = { stream, ctx, chunks, kind, rate: ctx.sampleRate, peakRef: () => peak, t0 };
    stream.getTracks().forEach((t) => (t.onended = () => listening && finishListening()));
    $('kb-listen-tab').hidden = kind !== 'tab';
    $('kb-listen-mic').hidden = kind !== 'mic';
    const btn = kind === 'tab' ? $('kb-listen-tab') : $('kb-listen-mic');
    btn.classList.add('on');
    btn.textContent = 'Stop and analyse';
    listening.timer = setInterval(() => {
      const sec = (performance.now() - t0) / 1000;
      if (sec > 5 && listening.peakRef() < 0.001) {
        const msg =
          kind === 'tab'
            ? 'No sound is coming from that tab. Press play there. Some players protect their audio: if it stays silent, use the microphone instead.'
            : 'The microphone hears nothing. Turn the music up.';
        setStatus(msg, (sec / LISTEN_SECONDS) * 100);
      } else {
        setStatus(
          `Listening… ${Math.max(
            0,
            Math.ceil(LISTEN_SECONDS - sec)
          )} s left. Play the song from a part with the full band.`,
          (sec / LISTEN_SECONDS) * 100
        );
      }
      if (sec >= LISTEN_SECONDS) finishListening();
    }, 250);
  }

  async function finishListening() {
    const l = listening;
    if (!l) return;
    listening = null;
    clearInterval(l.timer);
    l.stream.getTracks().forEach((t) => t.stop());
    l.ctx.close();
    ['kb-listen-tab', 'kb-listen-mic'].forEach((id) => {
      $(id).hidden = false;
      $(id).classList.remove('on');
    });
    $('kb-listen-tab').textContent = 'Listen to another tab';
    $('kb-listen-mic').textContent = 'Use the microphone';
    const secs = (performance.now() - l.t0) / 1000;
    if (secs < 12 || l.peakRef() < 0.001) {
      return fail(
        secs < 12
          ? 'That was too short. Let it listen for at least 15 seconds.'
          : 'No sound was recorded, so there is nothing to analyse.'
      );
    }
    $('kb-drop').classList.add('busy');
    setStatus('Preparing the recording', 3);
    const samples = await toMono44k(l.chunks, l.rate);
    analyse(samples, wavUrl(samples), '');
  }

  function openLink() {
    const u = $('kb-link').value.trim();
    if (
      !/^https?:\/\/(open\.spotify\.com|(www\.|m\.|music\.)?youtube\.com|youtu\.be|soundcloud\.com|music\.apple\.com|[\w-]+\.bandcamp\.com|(www\.)?deezer\.com|tidal\.com)\//i.test(
        u
      )
    ) {
      $('kb-link-note').textContent =
        'Paste a link from Spotify, YouTube, SoundCloud, Apple Music, Bandcamp, Deezer or Tidal.';
      return;
    }
    window.open(u, '_blank', 'noopener');
    $('kb-link-note').textContent =
      'Start the song in the new tab, come back here and press "Listen to another tab". Pick that tab and switch on "Share tab audio".';
  }

  // ---------------------------------------------------------------- results
  function confidenceText(agree) {
    if (agree >= 5) return ['High', 'All 5 key profiles agree. In our test this was right 87% of the time.'];
    if (agree === 4) return ['Good', '4 of 5 key profiles agree. In our test this was right 77% of the time.'];
    return ['Low', `Only ${agree} of 5 key profiles agree. Check the runner-up and use the drone below.`];
  }

  function fmtTime(s) {
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  }

  function show() {
    const r = result;
    const k = fromEssentia(r.key);
    const ru = r.runnerUp.from === 'profiles' ? fromEssentia(r.runnerUp) : relative(k);
    r.k = k;
    r.ru = ru;
    shownKey = k;
    clickMul = 1;

    $('kb-file').textContent = fileName + (r.cut ? ` (${r.cut})` : '');
    $('kb-key').textContent = pretty(keyName(k));
    $('kb-codes').textContent = `Camelot ${camelot(k)} · Open Key ${openKey(k)}`;
    const [level, why] = confidenceText(r.agree);
    $('kb-conf').innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const d = document.createElement('i');
      if (i < r.agree) d.className = 'on';
      $('kb-conf').appendChild(d);
    }
    $('kb-conf-text').textContent = `${level} confidence. ${why}`;
    $('kb-runner').textContent =
      `Runner-up: ${pretty(keyName(ru))}` +
      (sameKey(ru, relative(k)) ? ' (the relative key: same notes, other home note)' : '');

    const bpm = r.tempo.bpm;
    $('kb-bpm').textContent = bpm.toFixed(0);
    $('kb-bpm-alt').textContent = `or ${(bpm / 2).toFixed(0)} (half time) / ${(bpm * 2).toFixed(0)} (double time)`;
    const c = r.tempo.curve
      .map((x) => x.bpm)
      .filter((x) => isFinite(x))
      .sort((a, b) => a - b);
    let stab = '';
    if (c.length > 4) {
      const lo = c[Math.floor(c.length * 0.1)],
        hi = c[Math.floor(c.length * 0.9)];
      stab =
        hi / lo < 1.04
          ? Math.round(lo) === Math.round(hi)
            ? `Steady: about ${lo.toFixed(0)} BPM all the way.`
            : `Steady: ${lo.toFixed(0)}–${hi.toFixed(0)} BPM.`
          : `The tempo moves: mostly ${lo.toFixed(0)}–${hi.toFixed(0)} BPM. See the curve below.`;
    }
    $('kb-bpm-stab').textContent = stab;

    const cents = 1200 * Math.log2(r.tuning / 440);
    $('kb-tuning').textContent = `A = ${r.tuning.toFixed(1)} Hz`;
    $('kb-cents').textContent =
      Math.abs(cents) < 3
        ? 'Standard tuning'
        : `${cents > 0 ? '+' : '−'}${Math.abs(cents).toFixed(0)} cents from A = 440. Tune to ${r.tuning.toFixed(
            1
          )} Hz to play along.`;

    // key timeline: one key per 30 s window (hop 15 s); runs shorter than 45 s are folded into a neighbour
    let runs = [];
    for (const w of r.timeline) {
      const kk = fromEssentia(w);
      const last = runs[runs.length - 1];
      if (last && sameKey(last.k, kk)) last.n++;
      else runs.push({ k: kk, n: 1 });
    }
    for (let pass = 0; pass < 3; pass++) {
      const out = [];
      runs.forEach((s, i) => {
        if (s.n < 3 && runs.length > 1) {
          const tgt = out.length ? out[out.length - 1] : runs[i + 1];
          tgt.n += s.n;
        } else out.push(s);
      });
      const merged2 = [];
      for (const s of out) {
        const l = merged2[merged2.length - 1];
        if (l && sameKey(l.k, s.k)) l.n += s.n;
        else merged2.push(s);
      }
      runs = merged2;
    }
    let pos = 0;
    const merged = runs.map((s) => {
      const seg = { k: s.k, t0: pos * 15, t1: (pos + s.n) * 15 };
      pos += s.n;
      return seg;
    });
    const tl = $('kb-timeline');
    tl.innerHTML = '';
    if (merged.length > 1) {
      $('kb-timeline-wrap').hidden = false;
      const total = r.duration;
      merged.forEach((s, i) => {
        const d = document.createElement('div');
        const t0 = i === 0 ? 0 : s.t0,
          t1 = i === merged.length - 1 ? total : s.t1;
        d.style.flex = String(Math.max(1, t1 - t0));
        d.style.background = `hsl(${(parseInt(camelot(s.k)) * 30) % 360} 45% ${s.k.mode === 'major' ? 42 : 30}%)`;
        d.title = `${keyName(s.k)} from ${fmtTime(t0)}`;
        d.textContent = pretty(keyName(s.k));
        tl.appendChild(d);
      });
      $('kb-timeline-note').textContent =
        'Read in 30-second windows, so a change shows up a few seconds late. ' +
        merged
          .map((s, i) => `${pretty(keyName(s.k))} ${i === 0 ? 'from the start' : 'from about ' + fmtTime(s.t0)}`)
          .join(', ') +
        '.';
    } else {
      $('kb-timeline-wrap').hidden = true;
    }

    drawCurve();
    renderKeyChooser();
    renderTheory();
    $('kb-drone').textContent = `Drone on ${pretty(tonicName(shownKey))}`;
    $('kb-click').textContent = `Click at ${bpm.toFixed(0)} BPM`;
    $('kb-result').hidden = false;
    $('kb-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function drawCurve() {
    const cv = $('kb-curve');
    const pts = result.tempo.curve.filter((p) => isFinite(p.bpm));
    $('kb-curve-wrap').hidden = pts.length < 6;
    if (pts.length < 6) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth,
      H = cv.clientHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const main = result.tempo.bpm;
    const vals = pts.map((p) => p.bpm).sort((a, b) => a - b);
    let lo = Math.min(vals[Math.floor(vals.length * 0.02)], main * 0.92),
      hi = Math.max(vals[Math.floor(vals.length * 0.98)], main * 1.08);
    const x = (t) => (t / result.duration) * W;
    const y = (b) => H - 6 - ((Math.min(hi, Math.max(lo, b)) - lo) / (hi - lo)) * (H - 12);
    g.strokeStyle = '#262626';
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(0, y(main));
    g.lineTo(W, y(main));
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#e8622c';
    g.lineWidth = 2;
    g.beginPath();
    pts.forEach((p, i) => {
      i ? g.lineTo(x(p.t), y(p.bpm)) : g.moveTo(x(p.t), y(p.bpm));
    });
    g.stroke();
    g.fillStyle = '#9a9a9a';
    g.font = '11px ui-monospace, monospace';
    g.fillText(`${hi.toFixed(0)}`, 4, 12);
    g.fillText(`${lo.toFixed(0)}`, 4, H - 4);
  }

  function renderKeyChooser() {
    const k = result.k,
      ru = result.ru;
    const opts = [
      [k, 'Detected'],
      [ru, 'Runner-up'],
      [relative(k), 'Relative'],
      [parallel(k), 'Parallel'],
    ];
    const seen = [];
    const box = $('kb-keys');
    box.innerHTML = '';
    for (const [kk, label] of opts) {
      if (seen.some((s) => sameKey(s, kk))) continue;
      seen.push(kk);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (sameKey(kk, shownKey) ? ' on' : '');
      b.textContent = `${label}: ${pretty(keyName(kk))}`;
      b.onclick = () => {
        shownKey = kk;
        renderKeyChooser();
        renderTheory();
        retuneDrone();
      };
      box.appendChild(b);
    }
  }

  function renderTheory() {
    const k = shownKey;
    $('kb-theory-title').textContent = pretty(keyName(k));
    $('kb-scale').textContent = scale(k).map(pretty).join('  ');
    const ch = $('kb-chords');
    ch.innerHTML = '';
    for (const c of chords(k)) {
      const li = document.createElement('li');
      li.innerHTML = `<b></b><span></span>`;
      li.querySelector('b').textContent = pretty(c.name);
      li.querySelector('span').textContent = c.roman + (c.note ? ` (${c.note})` : '');
      ch.appendChild(li);
    }
    $('kb-related').textContent = `Relative ${k.mode === 'major' ? 'minor' : 'major'}: ${pretty(
      keyName(relative(k))
    )} · Parallel: ${pretty(keyName(parallel(k)))} · Camelot ${camelot(k)} · Open Key ${openKey(k)}`;
    const cp = capo(k);
    $('kb-capo').textContent = cp
      .map((x) => (x.fret === 0 ? `No capo: ${pretty(x.shape)} shapes` : `Capo ${x.fret}: ${pretty(x.shape)} shapes`))
      .join(' · ');
    const sel = $('kb-transpose');
    const names = k.mode === 'major' ? MAJOR_NAMES : MINOR_NAMES;
    sel.innerHTML = names.map((n, i) => `<option value="${i}">${pretty(n)} ${k.mode}</option>`).join('');
    sel.value = String(k.pc);
    transposeText();
    $('kb-drone').textContent = `Drone on ${pretty(tonicName(k))}`;
  }

  function transposeText() {
    const k = shownKey;
    const t = parseInt($('kb-transpose').value, 10);
    let d = (t - k.pc + 12) % 12;
    if (d > 6) d -= 12;
    $('kb-transpose-out').textContent =
      d === 0
        ? 'Same key.'
        : `${d > 0 ? 'Up' : 'Down'} ${Math.abs(d)} semitone${Math.abs(d) > 1 ? 's' : ''}` +
          ` (or ${d > 0 ? 'down' : 'up'} ${12 - Math.abs(d)}).`;
  }

  // ---------------------------------------------------------------- check by ear
  function clickAt(when, accent) {
    const o = actx.createOscillator(),
      g = actx.createGain();
    o.frequency.value = accent ? 1500 : 1000;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.5, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
    o.connect(g).connect(actx.destination);
    o.start(when);
    o.stop(when + 0.05);
  }

  function clickTimes() {
    const t = result.tempo.ticks;
    if (clickMul === 1) return t;
    if (clickMul === 0.5) return t.filter((_, i) => i % 2 === 0);
    const out = [];
    for (let i = 0; i < t.length; i++) {
      out.push(t[i]);
      if (i + 1 < t.length) out.push((t[i] + t[i + 1]) / 2);
    }
    return out;
  }

  function schedule() {
    const audio = $('kb-audio');
    if (!clickOn || audio.paused) return;
    const times = clickTimes();
    const now = audio.currentTime,
      rate = audio.playbackRate || 1;
    while (nextTick < times.length && times[nextTick] < now) nextTick++;
    while (nextTick < times.length && times[nextTick] < now + 0.2) {
      clickAt(actx.currentTime + (times[nextTick] - now) / rate, false);
      nextTick++;
    }
  }

  function resync() {
    const times = result ? clickTimes() : [];
    const now = $('kb-audio').currentTime;
    nextTick = 0;
    while (nextTick < times.length && times[nextTick] < now) nextTick++;
  }

  function toggleClick() {
    ensureCtx();
    clickOn = !clickOn;
    $('kb-click').classList.toggle('on', clickOn);
    $('kb-click').setAttribute('aria-pressed', String(clickOn));
    resync();
    if (clickOn && $('kb-audio').paused) $('kb-audio').play();
    if (!timer) timer = setInterval(schedule, 25);
  }

  function droneFreq() {
    let f = result.tuning * Math.pow(2, (shownKey.pc - 9) / 12);
    while (f > 196) f /= 2;
    while (f < 98) f *= 2;
    return f;
  }

  function startDrone() {
    ensureCtx();
    const f = droneFreq();
    const out = actx.createGain();
    out.gain.setValueAtTime(0.0001, actx.currentTime);
    out.gain.exponentialRampToValueAtTime(0.18, actx.currentTime + 0.4);
    out.connect(actx.destination);
    const parts = [
      [f, 'triangle', 1],
      [f / 2, 'sine', 0.6],
      [f * 1.5, 'sine', 0.35],
      [f * 2, 'sine', 0.25],
    ];
    const oscs = parts.map(([fr, type, lv]) => {
      const o = actx.createOscillator(),
        g = actx.createGain();
      o.type = type;
      o.frequency.value = fr;
      g.gain.value = lv;
      o.connect(g).connect(out);
      o.start();
      return o;
    });
    droneNodes = { out, oscs };
  }

  function stopDrone() {
    if (!droneNodes) return;
    const { out, oscs } = droneNodes;
    out.gain.cancelScheduledValues(actx.currentTime);
    out.gain.setValueAtTime(out.gain.value, actx.currentTime);
    out.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.3);
    oscs.forEach((o) => o.stop(actx.currentTime + 0.35));
    droneNodes = null;
  }

  function retuneDrone() {
    if (droneNodes) {
      stopDrone();
      startDrone();
    }
  }

  function toggleDrone() {
    const b = $('kb-drone');
    if (droneNodes) {
      stopDrone();
      b.classList.remove('on');
      b.setAttribute('aria-pressed', 'false');
    } else {
      startDrone();
      b.classList.add('on');
      b.setAttribute('aria-pressed', 'true');
    }
  }

  function stopAll() {
    if (actx) stopDrone();
    clickOn = false;
    ['kb-click', 'kb-drone'].forEach((id) => {
      const b = $(id);
      if (b) {
        b.classList.remove('on');
        b.setAttribute('aria-pressed', 'false');
      }
    });
    const audio = $('kb-audio');
    if (audio) audio.pause();
  }

  function copyResult() {
    const r = result;
    const txt = `${fileName}: ${keyName(r.k)} (Camelot ${camelot(r.k)}, runner-up ${keyName(
      r.ru
    )}), ${r.tempo.bpm.toFixed(0)} BPM, A = ${r.tuning.toFixed(
      1
    )} Hz. Key & BPM Finder, kimmoihanus.com/tools/key-bpm-finder/`;
    navigator.clipboard.writeText(txt).then(() => {
      $('kb-copy').textContent = 'Copied';
      setTimeout(() => {
        $('kb-copy').textContent = 'Copy the result';
      }, 1500);
    });
  }

  // ---------------------------------------------------------------- wiring
  document.addEventListener('DOMContentLoaded', () => {
    const drop = $('kb-drop'),
      input = $('kb-input');
    input.addEventListener('change', () => run(input.files[0]));
    ['dragenter', 'dragover'].forEach((t) =>
      drop.addEventListener(t, (e) => {
        e.preventDefault();
        drop.classList.add('over');
      })
    );
    ['dragleave', 'drop'].forEach((t) =>
      drop.addEventListener(t, (e) => {
        e.preventDefault();
        drop.classList.remove('over');
      })
    );
    drop.addEventListener('drop', (e) => {
      const f = e.dataTransfer.files[0];
      if (f) run(f);
    });
    $('kb-click').addEventListener('click', toggleClick);
    $('kb-listen-tab').addEventListener('click', () => listen('tab'));
    $('kb-listen-mic').addEventListener('click', () => listen('mic'));
    $('kb-link-open').addEventListener('click', openLink);
    $('kb-link').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') openLink();
    });
    if (
      !(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
    ) {
      $('kb-listen-tab').hidden = true;
    }
    $('kb-drone').addEventListener('click', toggleDrone);
    $('kb-copy').addEventListener('click', copyResult);
    $('kb-again').addEventListener('click', () => {
      stopAll();
      input.value = '';
      input.click();
    });
    $('kb-transpose').addEventListener('change', transposeText);
    document.querySelectorAll('[data-mul]').forEach((b) =>
      b.addEventListener('click', () => {
        clickMul = parseFloat(b.dataset.mul);
        document.querySelectorAll('[data-mul]').forEach((x) => x.classList.toggle('on', x === b));
        $('kb-click').textContent = `Click at ${(result.tempo.bpm * clickMul).toFixed(0)} BPM`;
        resync();
      })
    );
    const audio = $('kb-audio');
    audio.addEventListener('play', () => {
      ensureCtx();
      resync();
    });
    audio.addEventListener('seeked', resync);
    window.addEventListener('resize', () => {
      if (result) drawCurve();
    });
  });
})();
