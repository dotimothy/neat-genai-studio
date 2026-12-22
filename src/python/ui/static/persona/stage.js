/* The agent view: the persona, what it is doing, and what it is saying.
 *
 * newui.js runs the conversation and announces what happens as `studio:*`
 * events on window; this module only listens, so the chat works the same with
 * or without it. Every step in the trail stands for something the Studio did.
 */
import { analyzeSpeech, sampleSpeech, waveformPeaks } from './lipsync.js';
import { MANNERS, gestureFor, moodOf } from './gestures.js';
import { LiveWords, splitWords } from './livewords.js';

const $ = (id) => document.getElementById(id);
const VIEW_KEY = 'studioView', THREAD_KEY = 'studioThread', HANDS_KEY = 'studioHands', CHARACTER_KEY = 'studioCharacter';
const stage = $('agentStage');
const caption = $('agentCaption'), wave = $('agentWave'), trail = $('agentTrail');
const stateEl = $('agentState'), stateText = $('agentStateText'), mute = $('agentMute');

let persona = null, starting = null, broken = false;

// ---- speech: chunks queued on the audio clock -------------------------------
/** Consecutive chunks of one sentence share a caption. */
let lines = [];            // [{text, chunks:[{track, peaks, at, end}], voice}]
let clock = null;          // the AudioContext playing them
let browserLine = null;    // {text, since, at}: the browser's own voice, no waveform
let secondsPerChar = 0.066;
const shape = {};
const SILENT = { open: 0, wide: 0, round: 0, teeth: 0, press: 0, level: 0 };

function audibleTime() {
  if (!clock) return 0;
  return clock.currentTime - (clock.outputLatency || clock.baseLatency || 0);
}
function onSpeech({ buffer, at, context, text }) {
  voiceDue = -1e9;
  if (!inAgentView()) return;
  clock = context;
  const pcm = buffer.getChannelData(0);
  const chunk = { track: analyzeSpeech(pcm, buffer.sampleRate), peaks: waveformPeaks(pcm, 96), at, end: at + buffer.duration };
  const last = lines[lines.length - 1];
  if (last && last.text === text && chunk.at - last.chunks[last.chunks.length - 1].end < .5) last.chunks.push(chunk);
  else lines.push({ text: text || '', chunks: [chunk] });
}
/** What is audible right now: {line, chunk, done: share of the line spoken}. */
function nowSpeaking() {
  const t = audibleTime();
  while (lines.length && lines[0].chunks[lines[0].chunks.length - 1].end < t - .4) {
    const l = lines.shift(), spent = l.chunks.reduce((s, c) => s + c.end - c.at, 0);
    if (l.text.length > 20) secondsPerChar = secondsPerChar * .6 + (spent / l.text.length) * .4;
  }
  for (const line of lines) {
    let before = 0, total = 0;
    for (const c of line.chunks) total += c.end - c.at;
    // More of the sentence may still be on its way from the engine.
    if (line === lines[lines.length - 1]) total = Math.max(total, line.text.length * secondsPerChar * .8);
    for (const c of line.chunks) {
      if (t >= c.at && t < c.end) {
        sampleSpeech(c.track, t - c.at, shape);
        return { line, chunk: c, at: (t - c.at) / (c.end - c.at), done: (before + shape.spoken * (c.end - c.at)) / total };
      }
      before += c.end - c.at;
    }
  }
  return null;
}
const pendingSpeech = () => browserLine || (lines.length > 0 && lines[lines.length - 1].chunks.at(-1).end > audibleTime());

/** The browser's own voice gives no samples, so its lips can only keep time. */
function browserShape() {
  const t = (performance.now() - browserLine.since) / 1000, beat = Math.max(0, Math.sin(t * 27)) ** .7;
  const slow = .5 + .5 * Math.sin(t * 5.3);
  return { open: beat * (.35 + .4 * slow), wide: (1 - slow) * .5 * beat, round: slow * .3 * beat, teeth: 0, press: 0, level: beat * .7 };
}
function mouthNow() {
  if (browserLine) return browserShape();
  return nowSpeaking() ? shape : SILENT;
}

// ---- caption and waveform -----------------------------------------------------
let shownLine = null, words = [];
function showCaption(line, done) {
  if (line !== shownLine) {
    caption.classList.remove('is-yours');
    shownLine = line; words = [];
    caption.textContent = '';
    let chars = 0;
    // Languages written without spaces are paced by character.
    const parts = /\s/.test(line.text.trim()) ? line.text.split(/(\s+)/) : Array.from(line.text);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { caption.append(' '); chars += part.length; continue; }
      const el = document.createElement('span');
      el.textContent = part;
      words.push({ el, at: chars / line.text.length });
      chars += part.length;
      caption.append(el);
    }
  }
  for (const w of words) w.el.classList.toggle('said', done > w.at);
}
function clearCaption() { if (shownLine) { shownLine = null; words = []; caption.textContent = ''; } caption.classList.remove('is-yours'); }

/** What the person is saying, as it is transcribed: settled words solid, the
 *  newest ones faint until the next pass confirms them. */
let yours = null;                          // {words, settled}
const YOURS = {}, SHOWN = 30;              // a long question keeps its latest words
function hearWords(list, settled) {
  yours = list.length ? { words: list, settled } : null;
  if (!yours) return;
  if (shownLine !== YOURS) { clearCaption(); caption.textContent = ''; shownLine = YOURS; words = []; caption.classList.add('is-yours'); }
  const from = Math.max(0, list.length - SHOWN);
  let fresh = 0;
  list.forEach((word, i) => {
    let el = words[i];
    if (!el) {
      el = words[i] = document.createElement('span');
      el.className = 'fresh';
      el.style.animationDelay = `${fresh++ * 90}ms`;     // words of one pass come in one by one
      caption.append(el, ' ');
    }
    if (el.textContent !== word) el.textContent = word;
    el.classList.toggle('said', i < settled);
    el.hidden = i < from;
  });
  for (const el of words.splice(list.length)) el.remove();
}

const HINT = { text: 'Go Ahead. I’ll Answer When You Pause.' };
const micTrace = new Float32Array(96);
function drawWave(speech) {
  const g = wave.getContext('2d'), ratio = Math.min(2, devicePixelRatio || 1);
  const w = wave.clientWidth, h = wave.clientHeight;
  if (!w) return;
  if (wave.width !== Math.round(w * ratio)) { wave.width = Math.round(w * ratio); wave.height = Math.round(h * ratio); }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const peaks = speech ? speech.chunk.peaks : mic ? micTrace : null;
  if (!peaks) return;
  const n = peaks.length, step = w / n, css = getComputedStyle(stage);
  const rest = css.getPropertyValue('--border-strong');
  const paint = g.createLinearGradient(0, 0, w, 0);
  ['#16c8a6', '#4bb54a', '#a9c81c', '#3a86ec', '#f2801d'].forEach((c, i) => paint.addColorStop(i / 4, c));
  for (let i = 0; i < n; i++) {
    const tall = Math.max(2, peaks[i] * h);
    g.fillStyle = !speech || i / n <= speech.at ? paint : rest;
    g.fillRect(i * step + step * .2, (h - tall) / 2, step * .6, tall);
  }
}

// ---- hands: each phrase gets the gesture its words suggest --------------------
let phrase = '', lastGesture = '';
function gesticulate(line, done) {
  if (!line) { phrase = ''; return; }
  // A long sentence is several phrases; the audio says which one is being spoken.
  const parts = line.text.match(/[^,;:.!?]+[,;:.!?]*\s*/g) || [line.text];
  let at = 0, now = parts[0];
  for (const part of parts) { if (done * line.text.length >= at) now = part; at += part.length; }
  if (now === phrase || now.trim().length < 3) return;
  phrase = now;
  // The mark that ends the sentence may still be in a later chunk.
  let sentence = line.text.slice(line.text.indexOf(now));
  for (let i = lines.indexOf(line) + 1; i > 0 && i < lines.length && !/[.!?。！？]/.test(sentence); i++) sentence += ` ${lines[i].text}`;
  const mood = moodOf((sentence.match(/^[^.!?。！？]*[.!?。！？]*/) || [sentence])[0]);
  persona.setMood(mood);
  // Statements about a picture point it out.
  lastGesture = gestureFor(now.trim(), lastGesture, shown.big && mood === 'present' ? 'showing' : mood, Math.random, dressed);
  persona.gesture(lastGesture, Math.max(1.5, now.length * secondsPerChar + .6));
}

// ---- the microphone: level for the persona, and hands-free end of turn ---------
let mic = null;
function onRecording({ on, stream }) {
  if (mic) { mic.live.stop(); mic.source.disconnect(); mic.context.close().catch(() => {}); mic = null; }
  micTrace.fill(0);
  if (!on || !stream || !inAgentView()) return;
  yours = null;
  const context = new (window.AudioContext || window.webkitAudioContext)();
  const source = context.createMediaStreamSource(stream), analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  mic = { context, source, analyser, data: new Float32Array(1024), floor: .01, level: 0, heard: 0, quiet: 0, last: performance.now(), talking: false };
  mic.live = new LiveWords(context.sampleRate, hearWords, { language: $('languageSelect')?.value });
  tapMicrophone(mic);
}
async function tapMicrophone(m) {
  try {
    await m.context.audioWorklet.addModule(new URL('./mic-tap.js', import.meta.url));
    if (m !== mic) return;
    const tap = new AudioWorkletNode(m.context, 'mic-tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    tap.port.onmessage = ({ data }) => m.live.push(data, m.talking);
    m.source.connect(tap);
  } catch (err) { console.warn('No live transcript:', err); }
}
function listen() {
  if (!mic) return 0;
  mic.analyser.getFloatTimeDomainData(mic.data);
  let e = 0;
  for (const x of mic.data) e += x * x;
  const rms = Math.sqrt(e / mic.data.length), now = performance.now(), dt = Math.min(.1, (now - mic.last) / 1000);
  mic.last = now;
  // The room's own noise: falls at once, rises slowly.
  mic.floor = Math.max(.002, Math.min(rms, mic.floor * (1 + .25 * dt) + 1e-5));
  const talking = rms > Math.max(.012, mic.floor * 3.2);
  mic.level += (Math.min(1, rms * 9) - mic.level) * Math.min(1, dt * 18);
  micTrace.copyWithin(0, 1); micTrace[95] = mic.level;
  mic.talking = talking;
  if (talking) { mic.heard += dt; mic.quiet = 0; } else mic.quiet += dt;
  if (live.trying) return 0;                          // not sure yet that this is a question
  // Said something, then stopped: hand the turn over without a second tap.
  if (mic.heard > .35 && mic.quiet > 1.3) { mic.heard = 0; $('recordButton').click(); }
  return mic.level;
}

// ---- the activity trail ----------------------------------------------------------
const turn = { active: false, steps: new Map() };
const seconds = (ms) => `${(ms / 1000).toFixed(ms < 9950 ? 2 : 1)} s`;
function step(id, label, detail = '', status = 'busy') {
  let s = turn.steps.get(id);
  if (!s) {
    const el = document.createElement('li');
    el.innerHTML = '<span class="agent-step-mark" aria-hidden="true"></span><span class="agent-step-label"></span><span class="agent-step-detail"></span>';
    s = { el, since: performance.now() };
    turn.steps.set(id, s);
    trail.append(el);
  }
  s.status = status;
  s.el.className = `agent-step is-${status}`;
  s.el.children[1].textContent = label;
  s.el.children[2].textContent = detail;
  return s;
}
const has = (id) => turn.steps.has(id);
const busy = (id) => has(id) && turn.steps.get(id).status === 'busy';
const since = (id) => performance.now() - turn.steps.get(id).since;

function onTurn({ voice, image, picture, recall, model }) {
  if (picture) showPicture(picture); else hidePicture();
  if (!voice) yours = null;
  persona?.setMood('');
  turn.steps.clear(); trail.textContent = '';
  Object.assign(turn, { active: true, model, tokens: 0, thoughts: 0, recall });
  if (voice) step('hear', 'Transcribing Your Question');
  if (image) step('look', 'Looking at the Image');
  if (recall) step('recall', 'Searching Your Documents');
  if (!voice && !recall) step('think', 'Thinking', model);
}
function onHeard({ text }) {
  step('hear', 'Heard You', `“${text}”`, 'done');
  // The question stays up until the answer begins.
  if (inAgentView()) { const list = splitWords(text); hearWords(list, list.length); }
  if (turn.recall && has('recall')) turn.steps.get('recall').since = performance.now();
  else step('think', 'Thinking', turn.model);
}
function onRecall({ used, hits }) {
  if (has('recall')) step('recall', used ? `Found ${hits} Passage${hits === 1 ? '' : 's'}` : 'No Documents Searched', '', 'done');
  if (turn.active && !turn.tokens && !turn.thoughts) step('think', 'Thinking', turn.model);
}
function onToken({ thinking }) {
  if (!turn.active) return;
  if (thinking) persona?.spark();
  if (busy('recall')) step('recall', 'Searched Your Documents', '', 'done');
  if (!turn.tokens && !turn.thoughts) {
    const waited = has('think') ? seconds(since('think')) : '';
    if (busy('look')) step('look', 'Looked at the Image', '', 'done');
    if (thinking) step('think', 'Reasoning');
    else step('think', 'Started Answering', waited ? `First Word in ${waited}` : '', 'done');
  }
  if (thinking) { turn.thoughts++; step('think', 'Reasoning', `${turn.thoughts} Tokens`); return; }
  if (busy('think')) step('think', 'Reasoned', `${turn.thoughts} Tokens`, 'done');
  turn.tokens++;
  step('write', 'Writing', `${turn.tokens} Tokens`);
}
function onEnd({ message, stopped } = {}) {
  if (!turn.active) return;
  turn.active = false;
  if (stopped) { message = 'Stopped'; lastSpoke = -1e9; persona?.setMood(''); hidePicture(); }
  yours = null;
  for (const id of ['hear', 'look', 'recall', 'think']) if (busy(id)) step(id, turn.steps.get(id).el.children[1].textContent, message || '', message ? 'failed' : 'done');
  if (has('write')) {
    const rate = parseFloat($('tpsValue').textContent);
    step('write', stopped ? 'Stopped Writing' : 'Wrote the Answer', `${turn.tokens} Tokens${rate > 0 ? ` · ${rate.toFixed(1)} Tok/s` : ''}`, 'done');
  }
}
function onFail({ message }) { onEnd({ message: message || 'Failed' }); }
function onSilence() {
  lines = []; browserLine = null; voiceDue = -1e9; clearCaption();
  if (busy('speak')) step('speak', 'Stopped Speaking', '', 'done');
}
function trackSpeaking(speech) {
  const talking = !!(speech || browserLine);
  if (talking && !busy('speak')) step('speak', 'Speaking');
  if (busy('speak')) {
    const s = turn.steps.get('speak'), rtf = parseFloat($('rtfValue').textContent);
    const voice = $('ttsEngineName').textContent.trim();
    const detail = [browserLine ? 'Browser Voice, Lips Approximate' : voice, !browserLine && rtf > 0 ? `${(1 / rtf).toFixed(1)}× Real Time` : ''].filter(Boolean).join(' · ');
    if (s.el.children[2].textContent !== detail) s.el.children[2].textContent = detail;
    if (!talking && !pendingSpeech() && !turn.active) step('speak', 'Spoke the Answer', detail, 'done');
  }
}

// ---- state ---------------------------------------------------------------------
const LABEL = { idle: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', loading: 'Loading Model', unloading: 'Unloading Model', offline: 'No Model Loaded' };
let greeted = false, lastTick = 0;
let state = '', lastSpoke = -1e9, voiceDue = -1e9;
function readState(speech) {
  const now = performance.now();
  if (speech || browserLine) lastSpoke = now;
  if (mic && !live.trying) return 'listening';
  // Queued sound is speech too, and so is a breath while more is being written.
  if (speech || pendingSpeech() || (turn.active && now - lastSpoke < 600)) return 'speaking';
  if (turn.active) return 'thinking';
  // Speech has arrived but is not audible yet: the first reply also has to
  // start the audio device.
  if (now - voiceDue < 3000) return 'thinking';
  if (load || (window.serverBusy && window.serverBusy())) return 'loading';
  if (window.modelReady && !window.modelReady()) return 'offline';
  return 'idle';
}

// ---- the figure exists only while a model does ----------------------------------
let load = null;                           // {out, keep, fall, pct, since, line}
function onModel({ phase, of, keep = false }) {
  // An unload may still be tidying up when the next load has begun.
  if (phase === 'end') { if (load && load.out === (of === 'unload')) load = null; return; }
  greeted = keep && greeted;
  // Another model takes over: the figure comes apart first, then forms anew.
  load = { out: phase === 'unload', keep, fall: phase === 'load', pct: null, since: performance.now(), line: null };
}
function onProgress({ pct, text }) {
  if (!load) return;
  if (typeof pct === 'number') load.pct = pct;
  if (text && text !== load.line?.text) load.line = { text };
}
/** How much of the figure there should be now. The face waits for the model. */
function formed() {
  if (document.body.classList.contains('splash-on')) return 0;      // it makes its entrance after the splash
  if (load?.keep) return 1;
  if (!load) return window.modelReady && !window.modelReady() && !(window.serverBusy && window.serverBusy()) ? 0 : 1;
  const waited = (performance.now() - load.since) / 1000;
  const share = load.pct == null ? 1 - Math.exp(-waited / 20) : load.pct / 100;
  if (load.out) return .75 * (1 - share);
  if (load.fall && persona.uniforms.uAssemble.value > .01) return 0;
  load.fall = false;
  return .06 + .64 * share;
}

function tick() {
  if (!inAgentView() || !persona) return;
  requestAnimationFrame(tick);
  const speech = nowSpeaking();
  persona.micLevel = listen();
  const next = readState(speech);
  // A wave for whoever has just arrived.
  changeOver();
  persona.form = incoming ? 0 : formed();
  if (next === 'idle' && persona.whole && !greeted) { greeted = true; setTimeout(() => { if (state === 'idle') persona?.gesture(MANNERS[dressed]?.instead.hello || 'hello', 2.8); }, 900); }
  const label = LABEL[load?.out ? 'unloading' : next];
  if (stateText.textContent !== label) stateText.textContent = label;
  if (next !== state) {
    state = next;
    stage.dataset.state = state;
    persona.setState(state);
  }
  runLive(next, Math.min(.1, (performance.now() - lastTick) / 1000));
  lastTick = performance.now();
  trackSpeaking(speech);
  keepPicture(next);
  lightMetrics();
  if (speech || browserLine) yours = null;
  gesticulate(speech ? speech.line : browserLine, speech ? speech.done : 0);
  if (speech) showCaption(speech.line, speech.done);
  else if (browserLine) showCaption(browserLine, browserLine.at / Math.max(1, browserLine.text.length));
  else if (yours) { /* hearWords keeps it current */ }
  else if (load?.line) showCaption(load.line, 2);
  else if (mic) showCaption(HINT, 2);
  else if (!pendingSpeech()) clearCaption();
  drawWave(speech);
}

// ---- live mode: the microphone reopens after every answer ---------------------
const live = { on: false, trying: false, since: 0, watch: null };
const liveButton = $('agentLive');
function setLive(on) {
  if (on === live.on) return;
  live.on = on; live.trying = false; live.since = performance.now();
  liveButton.setAttribute('aria-pressed', String(on));
  $('agentLiveText').textContent = on ? 'End Live' : 'Go Live';
  liveButton.title = on ? 'End the Live Conversation' : 'Go Live: Keep Talking, Hands-Free';
  if (!on) { unwatch(); if (mic) discardRecording(); }
}
/** Listens for an interruption while the persona talks, on a copy of the
 *  microphone track: the original stays muted between questions. */
function watch() {
  const track = mediaStream?.getAudioTracks()[0];
  if (live.watch || !track) return;
  const copy = track.clone(), context = new AudioContext(), analyser = context.createAnalyser();
  copy.enabled = true; analyser.fftSize = 1024;
  context.createMediaStreamSource(new MediaStream([copy])).connect(analyser);
  live.watch = { copy, context, analyser, data: new Float32Array(1024), echo: .012, voiced: 0, quiet: 0 };
}
function unwatch() {
  if (!live.watch) return;
  live.watch.copy.stop(); live.watch.context.close().catch(() => {});
  live.watch = null;
}
function runLive(state, dt) {
  liveButton.disabled = !live.on && $('recordButton').disabled;
  if (!live.on) return;
  const now = performance.now();
  if (state === 'offline' || state === 'loading') { live.since = now; return; }
  if (live.trying || state === 'speaking' || state === 'thinking') {
    live.since = now;
    watch();
    const w = live.watch;
    if (!w) return;
    w.analyser.getFloatTimeDomainData(w.data);
    let e = 0;
    for (const x of w.data) e += x * x;
    const rms = Math.sqrt(e / w.data.length);
    // What the microphone still hears of the persona's own voice is the level to beat.
    const voice = rms > Math.max(.025, w.echo * 3.5);
    if (!voice) w.echo += (rms - w.echo) * Math.min(1, dt * (rms > w.echo ? 4 : .6));
    if (voice) { w.voiced += dt; w.quiet = 0; } else w.quiet += dt;
    // Record from the first sound, so the question keeps its first word; it only
    // counts as an interruption once it lasts.
    if (voice && !mic && !live.trying) { live.trying = true; $('recordButton').click(); }
    if (live.trying && w.voiced > .4) { live.trying = false; w.voiced = 0; if (turn.active || pendingSpeech()) abortResponse(); unwatch(); }
    else if (w.quiet > .45) { w.voiced = 0; if (live.trying) { live.trying = false; if (mic) discardRecording(); } }
    return;
  }
  unwatch();
  if (mic) {
    // Nobody is talking: start the clip over, or it would be mostly silence.
    if (mic.heard < .1 && mic.quiet > 2 && now - live.since > 9000) { live.since = now; discardRecording(true); }
  } else if (state === 'idle' && now - live.since > 350) {
    live.since = now;
    $('recordButton').click();
    setTimeout(() => { if (live.on && !mic && !turn.active) { setLive(false); notice('Microphone Unavailable — Allow Access'); } }, 1500);
  }
}
liveButton.addEventListener('click', () => setLive(!live.on));

// ---- settings that only matter to the persona: Settings > Appearance -----------
const appearance = document.querySelector('.settings-tab-panel[data-tab="appearance"]');
function settingRow(id, label, control, before) {
  const row = document.createElement('div'), text = document.createElement('label');
  row.className = 'setting-row'; text.className = 'setting-label'; text.htmlFor = control.id = id;
  text.textContent = label;
  if (before) { text.textContent = ` ${label}`; text.prepend(control); row.append(text); } else row.append(text, control);
  appearance?.append(row);
}
const hands = document.createElement('input');
hands.type = 'checkbox'; hands.checked = localStorage.getItem(HANDS_KEY) !== 'off';
hands.addEventListener('change', () => { localStorage.setItem(HANDS_KEY, hands.checked ? 'on' : 'off'); if (persona) persona.hands = hands.checked; });

const daytime = () => { const h = new Date().getHours(); return h >= 4 && h < 12 ? 'Good Morning' : h >= 12 && h < 18 ? 'Good Afternoon' : 'Good Evening'; };
/** Who is on stage. A character is a sculpt on the shared rig, and how it says hello. */
const CHARACTERS = {
  neat: { name: 'Neat', about: 'Made of Shards', file: './bust.json', hello: 'Hi, I’m Neat. Ask Me Anything, Out Loud or Typed.' },
  nova: { name: 'Nova', about: 'Made of Shards', file: './nova.json', hello: 'Hi, I’m Nova. Ask Me Anything, Out Loud or Typed.' },
  timothy: { name: 'Timothy', about: 'Realistic, SiMa.ai Polo', file: './person.json', hello: 'Hi, I’m Timothy’s AI Double. Ask Me Anything, Out Loud or Typed.' },
  tessa: { name: 'Tessa', about: 'Realistic, SiMa.ai Polo', file: './tessa.json', hello: 'Hi, I’m Tessa. Ask Me Anything, Out Loud or Typed.' },
  butler: { name: 'Whitmore', about: 'The Butler', file: './butler.json', hello: () => `${daytime()}. Whitmore, at Your Service. How May I Help?` },
  winifred: { name: 'Winifred', about: 'The Lady Butler', file: './winifred.json', hello: () => `${daytime()}. Winifred, at Your Service. How May I Help?` },
  hero: { name: 'SiMaSuperman', about: 'The Hero', file: './hero.json', hello: 'SiMaSuperman, Ready for Takeoff. How Can I Help?' },
};
let character = CHARACTERS[localStorage.getItem(CHARACTER_KEY)] ? localStorage.getItem(CHARACTER_KEY) : 'neat';
let dressed = '', incoming = null;             // who the figure is now, and the sculpt waiting to replace it
const sculpts = {};
const sculpt = (id) => (sculpts[id] ??= fetch(new URL(CHARACTERS[id].file, import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`${CHARACTERS[id].file}: ${r.status}`);
  return r.json();
}).catch((err) => { delete sculpts[id]; throw err; }));
const chooser = document.createElement('select'), swapper = document.createElement('button');
chooser.className = 'setting-select';
for (const [id, c] of Object.entries(CHARACTERS)) chooser.append(new Option(`${c.name} (${c.about})`, id));
chooser.addEventListener('change', () => cast(chooser.value));
swapper.type = 'button'; swapper.className = 'agent-tool agent-swap';
swapper.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.3"/><path d="M5.5 19.5a6.5 6.5 0 0113 0M2 6h3.500M4 4l2 2-2 2M22 11h-3.500M20 9l-2 2 2 2"/></svg>';
swapper.addEventListener('click', () => { const ids = Object.keys(CHARACTERS); cast(ids[(ids.indexOf(character) + 1) % ids.length]); });
mute.before(swapper);
settingRow('characterSelect', 'Agent view: character', chooser);
settingRow('toggleHands', 'Agent view: hand gestures', hands, true);
function credits() {
  const hello = document.querySelector('.agent-hello'), ids = Object.keys(CHARACTERS), after = CHARACTERS[ids[(ids.indexOf(character) + 1) % ids.length]];
  chooser.value = character;
  stage.dataset.character = character;
  swapper.title = `Switch Character to ${after.name}`; swapper.setAttribute('aria-label', swapper.title);
  if (hello) { const line = CHARACTERS[character].hello; hello.textContent = typeof line === 'function' ? line() : line; }
}
/** The one on stage comes apart, and the other forms from the pieces. */
async function cast(id) {
  if (!CHARACTERS[id] || id === character) return;
  const before = character;
  character = id; credits();
  try {
    const bust = await sculpt(id);
    if (id !== character) return;                       // changed again meanwhile
    localStorage.setItem(CHARACTER_KEY, id);
    incoming = id === dressed ? null : { id, bust };
  } catch (err) {
    console.warn('That character could not be loaded:', err);
    if (id === character) { character = before; credits(); notice('Character Unavailable'); }
  }
}
function changeOver() {
  if (!incoming || persona.uniforms.uAssemble.value > .01) return;
  persona.become(incoming.bust); persona.manner = dressed = incoming.id; incoming = null; greeted = false;
}
credits();

// ---- view switch -----------------------------------------------------------------
function inAgentView() { return document.body.classList.contains('agent-view'); }
async function startPersona() {
  if (persona || broken) return;
  starting ??= (async () => {
    const who = character;
    const [{ Persona }, bust] = await Promise.all([
      import('./persona.js'),
      sculpt(who).then((b) => { dressed = who; return b; }).catch(() => { dressed = character = 'neat'; credits(); return sculpt('neat'); }),
    ]);
    persona = new Persona($('agentCanvas'), bust, { reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
    persona.mouthSource = mouthNow; persona.manner = dressed;
    persona.hands = hands.checked;
    recolor();
    if (character !== dressed) { const id = character; character = dressed; cast(id); }     // changed while it was loading
    new ResizeObserver(() => { persona.resize(); placePicture(); }).observe($('agentCanvas'));
    $('agentCanvas').addEventListener('webglcontextlost', () => fallBack(new Error('the graphics context was lost')));
  })();
  try { await starting; } catch (err) { fallBack(err); }
}
/** No WebGL, or it failed: the chat is complete on its own, so show that. */
function fallBack(err) {
  console.warn('Agent view is unavailable:', err);
  broken = true;
  if (persona) { persona.stop(); persona = null; }
  $('viewAgent').disabled = true;
  $('viewAgent').title = 'The Agent View Needs WebGL, Which This Browser Does Not Offer';
  setView('chat', false);
}
async function setView(view, save = true) {
  const agent = view === 'agent' && !broken;
  document.body.classList.toggle('agent-view', agent);
  $('viewAgent').setAttribute('aria-pressed', String(agent));
  $('viewChat').setAttribute('aria-pressed', String(!agent));
  if (save) localStorage.setItem(VIEW_KEY, agent ? 'agent' : 'chat');
  if (!agent) { setLive(false); persona?.stop(); onSilence(); return; }
  await startPersona();
  if (!persona || !inAgentView()) return;
  persona.resize();
  if (!persona.running) { persona.start(); requestAnimationFrame(tick); }
}
function recolor() {
  if (!persona) return;
  persona.setTheme(document.documentElement.dataset.theme);
  persona.setVoiceColor(getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim() || '#37e0cb');
}

// ---- wiring ------------------------------------------------------------------------
const on = (type, fn) => window.addEventListener(`studio:${type}`, (e) => fn(e.detail || {}));
on('turn', onTurn); on('heard', onHeard); on('recall', onRecall); on('token', onToken);
on('end', onEnd); on('fail', onFail); on('silence', onSilence); on('speech', onSpeech); on('recording', onRecording);
on('model', onModel); on('progress', onProgress);
on('voice', () => { voiceDue = performance.now(); });
on('newchat', () => { turn.active = false; turn.steps.clear(); trail.textContent = ''; onSilence(); hidePicture(); });
on('utterance', ({ text, phase, at }) => {
  if (phase === 'start') browserLine = { text, since: performance.now(), at: 0 };
  else if (phase === 'word' && browserLine) browserLine.at = at + 1;
  else browserLine = null;
});
$('viewAgent').addEventListener('click', () => setView('agent'));
$('viewChat').addEventListener('click', () => setView('chat'));

// ---- the picture: small while the camera runs, large while it is talked about ---
// The rail that also shows the camera is closed here.
const view = $('agentCamera'), feed = $('agentCameraVideo'), label = $('agentCameraText');
const still = document.createElement('img');
still.className = 'agent-picture'; still.alt = 'The picture this answer is about';
view.prepend(still);
const shown = { big: false, until: 0, notice: '', timer: 0 };
function renderView() {
  view.classList.toggle('is-error', !!shown.notice);
  view.classList.toggle('is-big', shown.big && !shown.notice);
  label.textContent = shown.notice || (shown.big ? 'What I See' : 'Live Camera');
  view.hidden = !shown.notice && !shown.big && !feed.srcObject;
  placePicture();
}
function showPicture(src) {
  still.src = src;
  shown.big = true; shown.until = performance.now() + 60000;
  renderView();
}
function hidePicture() { if (shown.big) { shown.big = false; renderView(); } }
/** It stays up for the answer and a moment longer; a silent one takes longer to read. */
function keepPicture(state) {
  if (!shown.big) return;
  const now = performance.now();
  if (turn.active || state === 'speaking' || state === 'thinking') shown.until = now + ($('toggleTTS')?.checked === false ? 15000 : 5000);
  else if (now > shown.until) hidePicture();
}
/** As large as fits beside the persona, or above it on a tall, narrow stage. */
function placePicture() {
  const w = stage.clientWidth, h = stage.clientHeight, tall = h > w * 1.15, big = view.classList.contains('is-big');
  stage.classList.toggle('has-picture', big);
  $('chatSection').classList.toggle('has-picture', big);
  persona?.stand(!big ? '' : tall ? 'under' : 'left');
  if (!big) { view.style.width = ''; return; }
  const ratio = still.naturalWidth / still.naturalHeight || 4 / 3;
  const room = tall ? { w: w - 24, h: h * .40 } : { w: w * .58, h: h - 64 - (h > 520 ? 272 : 110) };
  const width = Math.round(Math.min(room.w, Math.max(90, room.h) * ratio));
  view.style.width = `${width}px`;
  $('chatSection').style.setProperty('--picture-w', `${width}px`);
  $('chatSection').style.setProperty('--picture-h', `${Math.round(width / ratio)}px`);
}
still.addEventListener('load', placePicture);
view.addEventListener('click', () => { if (still.getAttribute('src') && !shown.notice) { shown.big = !shown.big; shown.until = performance.now() + 15000; renderView(); } });
/** Say briefly why something could not start. */
function notice(text) {
  clearTimeout(shown.timer);
  shown.notice = text;
  shown.timer = setTimeout(() => { shown.notice = ''; renderView(); }, 6000);
  renderView();
}
on('camera', ({ stream, error }) => {
  feed.srcObject = stream || null;
  if (error) notice(error); else renderView();
});

// ---- live metrics, floating in the scene beside the persona ---------------------
const metrics = $('metricsSection');
const [heardGroup, answeredGroup, spokeGroup] = metrics.querySelectorAll('.metric-group');
const tilt = { x: 0, y: 0 };
function lightMetrics() {
  heardGroup.classList.toggle('is-live', !!mic || busy('hear'));
  answeredGroup.classList.toggle('is-live', busy('think') || busy('write'));
  spokeGroup.classList.toggle('is-live', busy('speak'));
  // They hang in the same space as the figure: sway with it, and glow with the voice.
  const t = performance.now() / 1000, still = persona.calm ? 0 : 1;
  tilt.x += ((persona.pointer.x * 5 + Math.sin(t * .5) * 1.6) * still - tilt.x) * .06;
  tilt.y += ((persona.pointer.y * 4 + Math.sin(t * .7) * 1.2) * still - tilt.y) * .06;
  metrics.style.setProperty('--turn', `${tilt.x.toFixed(2)}deg`);
  metrics.style.setProperty('--nod', `${tilt.y.toFixed(2)}deg`);
  metrics.style.setProperty('--voice', Math.min(1, persona.mouth.level).toFixed(2));
}
const dimEmpty = () => {
  for (const v of metrics.querySelectorAll('.metric-value')) {
    v.parentElement.classList.toggle('is-empty', /^(—|0s?|)$/.test(v.textContent.trim()));
    v.parentElement.classList.toggle('is-waiting', v.textContent === '...');
  }
};
new MutationObserver(dimEmpty).observe(metrics, { subtree: true, characterData: true, childList: true });
dimEmpty();

// The transcript folds away completely; a dot says a reply landed in it meanwhile.
const thread = $('agentThread');
const threadHidden = () => document.body.classList.contains('thread-hidden');
function showThread(show) {
  document.body.classList.toggle('thread-hidden', !show);
  thread.setAttribute('aria-expanded', String(show));
  thread.title = show ? 'Hide Conversation' : 'Show Conversation';
  thread.setAttribute('aria-label', thread.title);
  if (!show) return;
  thread.classList.remove('has-new');
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}
thread.addEventListener('click', () => {
  showThread(threadHidden());
  localStorage.setItem(THREAD_KEY, threadHidden() ? 'hidden' : 'shown');
});
const markNew = () => { if (threadHidden()) thread.classList.add('has-new'); };
on('end', markNew); on('fail', markNew);
on('newchat', () => thread.classList.remove('has-new'));
showThread(!threadHidden());

const tts = $('toggleTTS');
const showMute = () => {
  mute.setAttribute('aria-pressed', String(!tts.checked));
  mute.title = tts.checked ? 'Turn Voice Off' : 'Turn Voice On';
  mute.setAttribute('aria-label', mute.title);
};
if (tts) {
  mute.addEventListener('click', () => { tts.checked = !tts.checked; tts.dispatchEvent(new Event('change')); });
  tts.addEventListener('change', showMute);
  showMute();
} else mute.hidden = true;

window.addEventListener('pointermove', (e) => {
  if (!persona || e.pointerType === 'touch') return;
  const r = stage.getBoundingClientRect();
  persona.setPointer((e.clientX - r.left - r.width / 2) / (r.width * .7), -(e.clientY - r.top - r.height * .34) / (r.height * .7));
});
new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

setView(localStorage.getItem(VIEW_KEY) === 'chat' ? 'chat' : 'agent', false);
