/* Words on screen while someone is still talking.
 *
 * The board's speech-to-text takes whole clips, so the clip so far is sent again
 * and again, one request at a time. The end of an unfinished clip is a guess
 * that the next pass may change: words two passes agree on count as settled.
 * This only feeds the screen; the question itself is transcribed as before.
 */
const RATE = 16000;
const LONG = 9, LONGEST = 24;            // seconds: start a new clip at a pause, or regardless

const plain = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const splitWords = (text) => (text || '').trim().split(/\s+/).filter(Boolean);
/** How many leading words two passes agree on. */
export function settledWords(before, after) {
  let n = 0;
  while (n < before.length && n < after.length && plain(before[n]) === plain(after[n])) n++;
  return n;
}

/** Reduce to 16 kHz by averaging; keeps its place between blocks. */
export function downsampler(rate) {
  const ratio = rate / RATE;
  let sum = 0, count = 0, next = ratio;
  let seen = 0;
  return (block) => {
    const out = [];
    for (const x of block) {
      sum += x; count++; seen++;
      if (seen >= next) { out.push(sum / count); sum = 0; count = 0; next += ratio; }
    }
    return Float32Array.from(out);
  };
}

export function encodeWav(samples, rate = RATE) {
  const bytes = new ArrayBuffer(44 + samples.length * 2), v = new DataView(bytes);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return bytes;
}

async function transcribe(wav, language) {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'live.wav');
  form.append('response_format', 'verbose_json');
  if (language) form.append('language', language);
  const r = await fetch('/v1/audio/transcriptions', { method: 'POST', body: form });
  if (!r.ok) throw new Error(`transcription: ${r.status}`);
  const result = await r.json();
  return result.ignored ? '' : result.text;
}

export class LiveWords {
  /** @param {(words: string[], settled: number) => void} onWords */
  constructor(rate, onWords, { language = '', ask = transcribe } = {}) {
    this.reduce = downsampler(rate);
    this.onWords = onWords; this.language = language; this.ask = ask;
    this.blocks = []; this.length = 0;     // the current clip
    this.voicedTo = 0; this.voiced = 0;    // where speech was last heard, and how much of it
    this.sentTo = 0; this.done = []; this.last = [];
    this.stopped = false; this.waiting = false; this.failures = 0;
  }
  push(block, talking) {
    if (this.stopped) return;
    const x = this.reduce(block);
    this.blocks.push(x); this.length += x.length;
    if (talking) { this.voicedTo = this.length; this.voiced += x.length; }
    this._next();
  }
  stop() { this.stopped = true; this.blocks = []; }

  async _next() {
    // Nothing new was said since the last pass: leave the accelerator alone, so
    // the question is not kept waiting when the turn ends.
    if (this.waiting || this.voiced < RATE * .45 || this.voicedTo <= this.sentTo || this.failures > 2) return;
    this.waiting = true;
    const clip = new Float32Array(this.length);
    let at = 0;
    for (const b of this.blocks) { clip.set(b, at); at += b.length; }
    this.sentTo = clip.length;
    try {
      const words = splitWords(await this.ask(encodeWav(clip), this.language));
      this.failures = 0;
      if (this.stopped) return;
      const settled = this.done.length + settledWords(this.last, words);
      this.last = words;
      this.onWords([...this.done, ...words], settled);
      const paused = this.voicedTo <= this.sentTo && this.length - this.voicedTo > RATE * .4;
      if (clip.length > RATE * LONGEST || (clip.length > RATE * LONG && paused)) this._cut(clip.length);
    } catch { this.failures++; } finally { this.waiting = false; }
  }
  /** Keep the words so far and start a new clip after them. */
  _cut(upTo) {
    this.done.push(...this.last); this.last = [];
    while (this.blocks.length && upTo >= this.blocks[0].length) { upTo -= this.blocks[0].length; this.length -= this.blocks[0].length; this.blocks.shift(); }
    this.voicedTo = Math.max(0, this.voicedTo - this.sentTo); this.voiced = this.voicedTo ? this.length : 0; this.sentTo = 0;
  }
}
