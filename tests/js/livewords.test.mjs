// The live transcript: one request at a time, only for new speech, and long
// questions are cut into clips without losing words. Run: node --test tests/js
import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveWords, downsampler, encodeWav, settledWords, splitWords } from '../../src/python/ui/static/persona/livewords.js';

const settle = () => new Promise((r) => setImmediate(r));
const block = (seconds, rate = 16000) => new Float32Array(Math.round(seconds * rate)).fill(.1);

test('words are settled as far as two passes agree', () => {
  assert.equal(settledWords(splitWords('What is the cat?'), splitWords('What is the capital of')), 3);
  assert.equal(settledWords(splitWords('what is'), splitWords('What is, then')), 2);
  assert.equal(settledWords([], ['Hi']), 0);
});

test('resampling keeps its place between blocks', () => {
  for (const rate of [44100, 48000, 16000]) {
    const reduce = downsampler(rate);
    let n = 0, given = 0;
    for (let i = 0; i < 100; i++) { const x = block(.0464, rate); given += x.length; n += reduce(x).length; }
    assert.ok(Math.abs(n - given * 16000 / rate) <= 1, `${rate}: ${n}`);
  }
});

test('the clip is a valid 16 kHz mono WAV', () => {
  const v = new DataView(encodeWav(Float32Array.of(0, 2, -2)));
  assert.equal(v.byteLength, 50);
  assert.equal(v.getUint32(24, true), 16000);
  assert.deepEqual([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)], [0, 32767, -32767]);
});

test('one pass at a time, and none for silence', async () => {
  const asked = [], shown = [];
  let answer;
  const live = new LiveWords(16000, (w, s) => shown.push([w.join(' '), s]),
    { ask: (wav) => { asked.push(wav.byteLength); return new Promise((r) => { answer = r; }); } });
  live.push(block(1), false);
  assert.equal(asked.length, 0, 'silence is not sent');
  live.push(block(.5), true); live.push(block(.5), true);
  assert.equal(asked.length, 1, 'the second waits for the first');
  answer('What is the cat?'); await settle();
  live.push(block(.5), true);
  answer('What is the capital of'); await settle();
  assert.deepEqual(shown, [['What is the cat?', 0], ['What is the capital of', 3]]);
  live.push(block(2), false);
  assert.equal(asked.length, 2, 'nothing new was said');
  live.push(block(.5), true); live.stop();
  answer('late'); await settle();
  assert.equal(shown.length, 2, 'nothing arrives after the end');
});

test('a long question starts new clips and keeps its words', async () => {
  let pass = 0, longest = 0, last = [];
  const live = new LiveWords(16000, (w) => { last = w; },
    { ask: async (wav) => { longest = Math.max(longest, (wav.byteLength - 44) / 32000); return `w${++pass}`; } });
  for (let i = 0; i < 240; i++) { live.push(block(.25), true); await settle(); }
  assert.ok(longest < 25, `longest clip ${longest} s`);
  assert.ok(last.length >= 3 && last.length <= 4, last.join(' '));
});

test('it gives up quietly when transcription keeps failing', async () => {
  let asked = 0;
  const live = new LiveWords(16000, () => assert.fail('no words'), { ask: async () => { asked++; throw new Error('503'); } });
  for (let i = 0; i < 20; i++) { live.push(block(.5), true); await settle(); }
  assert.equal(asked, 3);
});
