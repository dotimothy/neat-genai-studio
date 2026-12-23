// The mouth has to come out of the sound: feed the analyser vowels with known
// formants, a hiss, and silence. Run: node --test tests/js
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSpeech, sampleSpeech, waveformPeaks } from '../../src/python/ui/static/persona/lipsync.js';

const RATE = 44100;
/** An impulse train through resonators: the source-filter model of a vowel. */
function vowel(pitch, formants, seconds = 0.35) {
  const x = new Float32Array(RATE * seconds), period = Math.round(RATE / pitch);
  const state = formants.map(() => [0, 0]);
  let top = 0;
  for (let i = 0; i < x.length; i++) {
    let s = i % period === 0 ? 1 : 0;
    formants.forEach(([f, width], k) => {
      const r = Math.exp((-Math.PI * width) / RATE), c = 2 * r * Math.cos((2 * Math.PI * f) / RATE);
      const y = s * (1 - c + r * r) + c * state[k][0] - r * r * state[k][1];
      state[k] = [y, state[k][0]];
      s = y;
    });
    x[i] = s; top = Math.max(top, Math.abs(s));
  }
  return x.map((v) => (v / top) * 0.3);
}
let seed = 1;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function hiss(seconds) {
  const x = new Float32Array(RATE * seconds);
  let last = 0;
  for (let i = 0; i < x.length; i++) { const w = random() * 2 - 1; x[i] = (w - last) * 0.08; last = w; }
  return x;
}
const quiet = (seconds) => new Float32Array(RATE * seconds);
const AH = [[730, 90], [1090, 110], [2440, 150]], EE = [[270, 60], [2290, 120], [3010, 170]], OO = [[300, 60], [870, 100], [2240, 150]];

/** Join parts and report the mouth in the middle of each. */
function mouths(parts) {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  const middles = parts.map((p) => { all.set(p, at); const m = (at + p.length * 0.55) / RATE; at += p.length; return m; });
  const track = analyzeSpeech(all, RATE);
  return { track, at: middles.map((t) => sampleSpeech(track, t)) };
}

for (const pitch of [110, 220]) {
  test(`vowels shape the mouth at ${pitch} Hz`, () => {
    const { at: [ah, , ee, , oo, , s, , rest] } = mouths([vowel(pitch, AH), quiet(0.05), vowel(pitch, EE), quiet(0.05),
      vowel(pitch, OO), quiet(0.05), hiss(0.25), quiet(0.1), quiet(0.4)]);
    assert.ok(ah.open > 0.7 && ah.open > 2 * ee.open && ah.open > 2 * oo.open, 'ah opens the jaw most');
    assert.ok(ee.wide > 0.7 && ee.round < 0.2, 'ee spreads the lips');
    assert.ok(oo.round > 0.6 && oo.wide < 0.2, 'oo rounds the lips');
    assert.ok(s.teeth > 0.7 && s.open < 0.25, 's shows the teeth with the jaw nearly shut');
    assert.ok(rest.open < 0.05 && rest.level < 0.05, 'silence closes the mouth');
  });
}

test('a short dip between vowels presses the lips together', () => {
  const { track } = mouths([vowel(120, AH), quiet(0.06), vowel(120, AH)]);
  const middle = Math.round(0.38 / track.hop);
  assert.ok(Math.max(...track.press.slice(middle - 4, middle + 5)) > 0.5);
});

test('silence, very short and empty chunks are safe', () => {
  for (const x of [quiet(0.5), new Float32Array(0), new Float32Array(3).fill(0.2)]) {
    const track = analyzeSpeech(x, RATE);
    for (const k of ['open', 'wide', 'round', 'teeth', 'press', 'level', 'spoken']) {
      assert.ok([...track[k]].every((v) => v >= 0 && v <= 1), `${k} stays within 0..1`);
    }
  }
  assert.equal(sampleSpeech(analyzeSpeech(quiet(0.2), RATE), 0.1).open, 0);
});

test('the caption pace runs from 0 to 1, and the mouth is shut outside the chunk', () => {
  const { track } = mouths([vowel(120, AH), quiet(0.2), vowel(120, EE)]);
  for (let i = 1; i < track.frames; i++) assert.ok(track.spoken[i] >= track.spoken[i - 1]);
  assert.equal(sampleSpeech(track, track.duration + 1).spoken, 1);
  assert.equal(sampleSpeech(track, track.duration + 1).open, 0);
  assert.equal(sampleSpeech(track, -1).open, 0);
});

test('peaks are normalized to the loudest sample', () => {
  const peaks = waveformPeaks(vowel(120, AH), 32);
  assert.equal(peaks.length, 32);
  assert.equal(Math.max(...peaks), 1);
});
