// Key & BPM Finder - analysis worker. Runs Essentia.js (WebAssembly) on decoded audio.
// Nothing leaves the browser: the main thread decodes the file and posts the samples here.
// Settings were chosen by a benchmark on 209 of our own files (outbox/key-bpm-finder-2026-12-10):
// key = KeyExtractor "bgate" with the measured tuning; confidence = how many of 5 profiles agree;
// tempo = RhythmExtractor2013 "multifeature".
import { EssentiaWASM } from './essentia-wasm.es.js';
import Essentia from './essentia.js-core.es.js';

const SR = 44100;
const PROFILES = ['bgate', 'edma', 'temperley', 'krumhansl', 'shaath'];
let essentia = null;

function key(vec, profile, tuning) {
  const r = essentia.KeyExtractor(
    vec,
    true,
    4096,
    4096,
    12,
    3500,
    60,
    25,
    0.2,
    profile,
    SR,
    0.0001,
    tuning,
    'cosine',
    'hann'
  );
  return { key: r.key, scale: r.scale, strength: r.strength };
}

function same(a, b) {
  return a.key === b.key && a.scale === b.scale;
}

function analyse(samples) {
  const post = (step, pct) => self.postMessage({ type: 'progress', step, pct });
  const vec = essentia.arrayToVector(samples);
  const duration = samples.length / SR;

  post('Tuning', 10);
  const tf = essentia.TuningFrequencyExtractor(vec);
  const tunings = Array.from(essentia.vectorToArray(tf.tuningFrequency))
    .filter((x) => x > 400 && x < 480)
    .sort((a, b) => a - b);
  const tuning = tunings.length ? tunings[Math.floor(tunings.length / 2)] : 440;

  post('Key', 25);
  const profiles = {};
  for (const p of PROFILES) profiles[p] = key(vec, p, tuning);
  const main = profiles.bgate;
  const agree = PROFILES.filter((p) => same(profiles[p], main)).length;
  const others = PROFILES.map((p) => profiles[p])
    .filter((k) => !same(k, main))
    .sort((a, b) => b.strength - a.strength);
  const runnerUp = others.length
    ? { key: others[0].key, scale: others[0].scale, from: 'profiles' }
    : { from: 'relative' };

  post('Key changes', 45);
  const timeline = [];
  const W = 30 * SR,
    H = 15 * SR;
  if (samples.length > W * 1.5) {
    for (let i = 0; i + W / 2 < samples.length; i += H) {
      const w = essentia.arrayToVector(samples.subarray(i, Math.min(samples.length, i + W)));
      const k = key(w, 'bgate', tuning);
      timeline.push({
        t0: i / SR,
        t1: Math.min(samples.length, i + W) / SR,
        key: k.key,
        scale: k.scale,
        strength: k.strength,
      });
      w.delete && w.delete();
    }
  }

  post('Tempo', 60);
  const rx = essentia.RhythmExtractor2013(vec, 208, 'multifeature', 40);
  const ticks = Array.from(essentia.vectorToArray(rx.ticks));
  const curve = [];
  for (let i = 0; i + 8 < ticks.length; i += 4) {
    curve.push({ t: (ticks[i] + ticks[i + 8]) / 2, bpm: (60 * 8) / (ticks[i + 8] - ticks[i]) });
  }
  vec.delete && vec.delete();

  return {
    duration,
    tuning,
    key: main,
    agree,
    runnerUp,
    profiles,
    timeline,
    tempo: { bpm: rx.bpm, confidence: rx.confidence, ticks, curve },
  };
}

self.onmessage = (ev) => {
  const { samples } = ev.data;
  try {
    if (!essentia) essentia = new Essentia(EssentiaWASM);
    const t0 = performance.now();
    const result = analyse(samples);
    result.seconds = (performance.now() - t0) / 1000;
    self.postMessage({ type: 'result', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
