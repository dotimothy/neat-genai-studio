/* Mouth shapes from the synthesized waveform.
 *
 * The speech engine on the Modalix returns PCM, not phonemes. This reads the
 * mouth out of that PCM the way a vocal tract puts it in:
 *
 *   loudness           how much is being said; silence closes the lips
 *   first formant F1   how far the jaw is open     ("ah" high, "ee"/"oo" low)
 *   second formant F2  lips spread or rounded      ("ee" high, "oo"/"oh" low)
 *   frication          energy far above the voice  ("s", "sh", "f": teeth)
 *   short dips         lips pressed together       ("m", "b", "p")
 *
 * A whole chunk is analysed before it plays, so the mouth can lead the sound
 * slightly, as real mouths do, and playback only samples a finished track.
 * No DOM and no three.js here: it runs under Node for tests.
 */

const HOP = 0.01;           // seconds between frames
const WINDOW = 0.025;       // seconds analysed per frame
const LEAD = 0.035;         // the lips move this long before the sound
const ORDER = 12;           // LPC order at ~11-12 kHz: about five formants
const F_LO = 200, F_HI = 3400, F_STEP = 40;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ramp = (a, b, x) => clamp01((x - a) / (b - a));
function percentile(values, q) {
  if (!values.length) return NaN;
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** Average groups of samples down to roughly 11-12 kHz, where formants live. */
function decimate(x, rate) {
  const n = Math.max(1, Math.floor(rate / 11025));
  const out = new Float32Array(Math.floor(x.length / n));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += x[i * n + j];
    out[i] = s / n;
  }
  return { x: out, rate: rate / n };
}

/** The first two resonances of one frame, from its linear-prediction envelope. */
function makeFormantFinder(rate, size) {
  const taper = Float32Array.from({ length: size },
    (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1)));
  const bins = Math.floor((Math.min(F_HI, rate / 2 - 200) - F_LO) / F_STEP);
  const cos = new Float32Array(bins * (ORDER + 1)), sin = new Float32Array(bins * (ORDER + 1));
  for (let b = 0; b < bins; b++) {
    const w = (2 * Math.PI * (F_LO + b * F_STEP)) / rate;
    for (let k = 0; k <= ORDER; k++) { cos[b * (ORDER + 1) + k] = Math.cos(w * k); sin[b * (ORDER + 1) + k] = Math.sin(w * k); }
  }
  const frame = new Float32Array(size), r = new Float64Array(ORDER + 1);
  const a = new Float64Array(ORDER + 1), prev = new Float64Array(ORDER + 1), env = new Float32Array(bins);

  return (x, at) => {
    for (let i = 0; i < size; i++) {
      const s = x[at + i] || 0, before = x[at + i - 1] || 0;
      frame[i] = (s - 0.95 * before) * taper[i];
    }
    for (let k = 0; k <= ORDER; k++) {
      let s = 0;
      for (let i = k; i < size; i++) s += frame[i] * frame[i - k];
      r[k] = s;
    }
    if (r[0] < 1e-9) return null;
    // Levinson-Durbin.
    a.fill(0); a[0] = 1;
    let err = r[0] * 1.0001;
    for (let i = 1; i <= ORDER; i++) {
      let acc = r[i];
      for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
      const k = -acc / err;
      prev.set(a);
      for (let j = 1; j < i; j++) a[j] = prev[j] + k * prev[i - j];
      a[i] = k;
      err *= 1 - k * k;
      if (err <= 0) return null;
    }
    for (let b = 0; b < bins; b++) {
      let re = 0, im = 0;
      const o = b * (ORDER + 1);
      for (let k = 0; k <= ORDER; k++) { re += a[k] * cos[o + k]; im += a[k] * sin[o + k]; }
      env[b] = -Math.log(re * re + im * im + 1e-12);
    }
    let f1 = 0, f2 = 0;
    for (let b = 1; b < bins - 1; b++) {
      if (env[b] < env[b - 1] || env[b] <= env[b + 1]) continue;
      const f = F_LO + b * F_STEP;
      if (!f1) { if (f <= 1050) f1 = f; else { f2 = f; break; } } else if (f > f1 + 180) { f2 = f; break; }
    }
    return f1 || f2 ? { f1, f2 } : null;
  };
}

/** Attack fast, release slower: lips snap to a shape and ease out of it. */
function glide(track, up, down) {
  const kUp = 1 - Math.exp(-HOP / up), kDown = 1 - Math.exp(-HOP / down);
  let y = 0;
  for (let i = 0; i < track.length; i++) {
    y += (track[i] - y) * (track[i] > y ? kUp : kDown);
    track[i] = y;
  }
  return track;
}
function median3(track) {
  const src = Float32Array.from(track);
  for (let i = 1; i < track.length - 1; i++) {
    const [a, b, c] = [src[i - 1], src[i], src[i + 1]];
    track[i] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  }
  return track;
}

/**
 * Analyse one chunk of speech.
 * @param {Float32Array} samples mono PCM
 * @param {number} rate sample rate
 * @returns {{hop:number, frames:number, duration:number, open:Float32Array,
 *   wide:Float32Array, round:Float32Array, teeth:Float32Array, press:Float32Array,
 *   level:Float32Array, spoken:Float32Array}}
 *   All tracks are 0..1. `spoken` is the share of the chunk's sound energy
 *   already uttered, which paces the caption.
 */
export function analyzeSpeech(samples, rate) {
  const duration = samples.length / rate;
  const frames = Math.max(1, Math.ceil(duration / HOP));
  const make = () => new Float32Array(frames);
  const t = { hop: HOP, frames, duration, open: make(), wide: make(), round: make(),
    teeth: make(), press: make(), level: make(), spoken: make() };

  // Loudness, and the mean frequency of the energy (its first difference grows
  // with frequency, so their ratio locates the energy without an FFT).
  const half = Math.floor((WINDOW * rate) / 2);
  const db = make(), tone = make();
  for (let i = 0; i < frames; i++) {
    const mid = Math.floor(i * HOP * rate);
    const from = Math.max(1, mid - half), to = Math.min(samples.length, mid + half);
    let e = 0, d = 0;
    for (let j = from; j < to; j++) { e += samples[j] ** 2; d += (samples[j] - samples[j - 1]) ** 2; }
    db[i] = 10 * Math.log10(e / Math.max(1, to - from) + 1e-10);
    tone[i] = e > 1e-9 ? (rate / Math.PI) * Math.asin(Math.min(1, Math.sqrt(d / e) / 2)) : 0;
  }
  const peak = percentile(db, 0.95);
  if (!(peak > -60)) return t;                         // silence: the lips stay closed
  for (let i = 0; i < frames; i++) t.level[i] = ramp(-30, -2, db[i] - peak);

  // Formants of the voiced frames, scaled to this speaker's own range so a deep
  // voice and a high one both use the whole mouth.
  const low = decimate(samples, rate), size = Math.round(WINDOW * low.rate);
  const find = makeFormantFinder(low.rate, size);
  const f1 = make(), f2 = make(), voiced1 = [], voiced2 = [];
  let last = { f1: 450, f2: 1500 };
  for (let i = 0; i < frames; i++) {
    const voiced = t.level[i] > 0.35 && tone[i] < 2200;
    const got = voiced ? find(low.x, Math.floor(i * HOP * low.rate - size / 2)) : null;
    if (got) {
      last = { f1: got.f1 || last.f1, f2: got.f2 || last.f2 };
      if (got.f1) voiced1.push(got.f1);
      if (got.f2) voiced2.push(got.f2);
    }
    f1[i] = last.f1; f2[i] = last.f2;
  }
  median3(f1); median3(f2);
  const range = (v, lo, hi) => (v.length < 12 ? [lo, hi]
    : [Math.min(lo, percentile(v, 0.1)), Math.max(hi, percentile(v, 0.9))]);
  const [a1, b1] = range(voiced1, 330, 680), [a2, b2] = range(voiced2, 1000, 2100);

  for (let i = 0; i < frames; i++) {
    const loud = t.level[i];
    const hiss = ramp(2400, 4800, tone[i]) * ramp(0.05, 0.4, loud);
    const voice = loud * (1 - hiss);
    const jaw = ramp(a1, b1, f1[i]), front = ramp(a2, b2, f2[i]);
    t.open[i] = clamp01(voice * (0.22 + 0.78 * jaw));
    t.wide[i] = clamp01(voice * ramp(0.55, 1, front) * (1 - 0.35 * jaw) + 0.35 * hiss);
    t.round[i] = clamp01(voice * ramp(0.5, 0.05, front) * (1 - 0.85 * jaw));
    t.teeth[i] = hiss;
    // Lips together: quiet here, with sound close by on both sides.
    let before = 0, after = 0;
    for (let k = 3; k <= 11; k++) {
      before = Math.max(before, t.level[i - k] || 0);
      after = Math.max(after, t.level[i + k] || 0);
    }
    t.press[i] = clamp01((Math.min(before, after) - loud) * 1.7 - 0.25) * (1 - hiss);
  }
  glide(t.open, 0.022, 0.055); glide(t.wide, 0.04, 0.07); glide(t.round, 0.04, 0.07);
  glide(t.teeth, 0.02, 0.045); glide(t.press, 0.014, 0.035); glide(t.level, 0.012, 0.05);

  let sum = 0;
  for (let i = 0; i < frames; i++) { sum += t.level[i]; t.spoken[i] = sum; }
  if (sum > 0) for (let i = 0; i < frames; i++) t.spoken[i] /= sum;
  return t;
}

const SHAPES = ['open', 'wide', 'round', 'teeth', 'press'];

/** Sample a track `time` seconds into its chunk (linear, with the lip lead). */
export function sampleSpeech(track, time, into = {}) {
  const at = (arr, s) => {
    const f = s / track.hop, i = Math.floor(f);
    if (i < 0 || i >= track.frames) return 0;
    const next = i + 1 < track.frames ? arr[i + 1] : 0;
    return arr[i] + (next - arr[i]) * (f - i);
  };
  for (const k of SHAPES) into[k] = at(track[k], time + LEAD);
  into.level = at(track.level, time);
  into.spoken = time >= track.duration ? 1 : at(track.spoken, Math.max(0, time));
  return into;
}

/** Peaks for drawing a chunk's waveform: `count` values, 0..1. */
export function waveformPeaks(samples, count) {
  const out = new Float32Array(count), step = samples.length / count;
  let top = 1e-6;
  for (let i = 0; i < count; i++) {
    let m = 0;
    for (let j = Math.floor(i * step), end = Math.floor((i + 1) * step); j < end; j++) m = Math.max(m, Math.abs(samples[j]));
    out[i] = m; top = Math.max(top, m);
  }
  for (let i = 0; i < count; i++) out[i] /= top;
  return out;
}
