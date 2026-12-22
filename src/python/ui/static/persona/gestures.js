/* What the persona's hands do, and which words call for it. No three.js here.
 *
 * Poses are for the arm on the viewer's left; the other arm mirrors them.
 *   e: elbow position        f: forearm turn [towards viewer, twist, sideways]
 *   h: hand turn at the wrist c: curl of index..little finger, 0 straight
 *   t: thumb, 0 out .. 1 in  s: how far the fingers spread
 */
const pose = (e, f, h, c, t, s = .3) => [...e, ...f, ...h, ...c, t, s];
export const POSES = {
  low: pose([-1.35, -4.7, .7], [.3, 0, .05], [.2, 0, 0], [.4, .4, .45, .5], .4),
  hark: pose([-1.72, -1.94, .06], [0, 0, -.384], [.10, 0, .34], [.14, .16, .20, .26], .1, .5),
  chin: pose([-1.06, -2.80, .84], [-.04, 2.75, -.42], [.10, 0, -.06], [.10, .95, 1, 1], .35, 0),
  open: pose([-1.28, -2.62, .95], [.10, .15, .22], [-.10, 0, .12], [.10, .10, .14, .20], .05, .9),
  offer: pose([-1.20, -2.55, .85], [.62, 2.5, .12], [.25, 0, .10], [.12, .16, .22, .28], .0, .5),
  point: pose([-1.22, -2.55, .95], [.05, .25, .06], [0, 0, 0], [0, 1, 1, 1], .95, 0),
  pinch: pose([-1.18, -2.58, 1.0], [.12, .55, -.02], [.05, 0, .05], [.72, .22, .14, .08], .62, .6),
  chop: pose([-1.10, -2.60, 1.0], [.22, 1.25, -.10], [.10, 0, 0], [.10, .10, .12, .16], .2, 0),
  chest: pose([-1.62, -2.72, 1.05], [-.10, 2.9, -1.02], [.12, 0, -.22], [.16, .18, .22, .28], .15, .4),
  wide: pose([-1.22, -2.62, .85], [.12, .20, .34], [-.15, 0, .34], [.05, .05, .08, .12], 0, 1),
  present: pose([-1.12, -2.62, .95], [.42, 1.9, .40], [-.10, 0, .30], [.06, .08, .12, .16], 0, .5),
  cheer: pose([-1.32, -2.05, .75], [-.05, .30, .06], [.05, 0, -.04], [1, 1, 1, 1], .95, 0),
  jazz: pose([-1.38, -2.12, .85], [-.05, .10, .12], [-.12, 0, .06], [0, 0, 0, .04], 0, 1.3),
  indicate: pose([-1.10, -2.45, .95], [.18, .35, .62], [0, 0, .30], [0, 1, 1, 1], .9, 0),
  hello: pose([-1.42, -2.35, .85], [0, 0, .10], [-.05, 0, .05], [.02, .02, .04, .08], .05, .9),
  one: pose([-1.22, -2.55, .95], [.05, .2, .04], [0, 0, 0], [0, 1, 1, 1], .95, .2),
  two: pose([-1.22, -2.55, .95], [.05, .2, .04], [0, 0, 0], [0, 0, 1, 1], .95, .9),
  three: pose([-1.22, -2.55, .95], [.05, .2, .04], [0, 0, 0], [0, 0, 0, 1], .95, .9),
};
/** Which pose each hand takes. sway: an added swing [forearm, speed]. */
export const GESTURES = {
  hello: { left: 'hello', sway: [.24, 8.5], brow: .6, roll: -.06 },
  me: { right: 'chest' },
  you: { left: 'offer', right: 'offer' },
  idea: { right: 'point', brow: .7 },
  no: { right: 'point', sway: [.20, 9], brow: -.3 },
  shrug: { left: 'wide', right: 'wide', brow: .8, roll: .10 },
  big: { left: 'wide', right: 'wide', brow: .3 },
  one: { right: 'one' }, two: { right: 'two' }, three: { right: 'three' },
  open: { left: 'open' }, offer: { right: 'offer' }, both: { left: 'open', right: 'open' },
  // Presenting: an open hand shows the way, and the eyes go with it.
  present: { left: 'present', look: -.5 }, unveil: { right: 'present', look: .5 }, showcase: { left: 'present', right: 'present' },
  // Beside a picture, which stands on the viewer's right.
  indicate: { right: 'indicate', look: .8 }, regard: { right: 'present', look: .9 },
  wonder: { right: 'chin' }, ask: { left: 'offer', roll: .05 },
  cheer: { left: 'cheer', right: 'cheer', sway: [.10, 13] }, jazz: { left: 'jazz', right: 'jazz', sway: [.09, 17] },
  precise: { right: 'pinch' }, chop: { left: 'chop' }, frame: { left: 'chop', right: 'chop' },
};
// Hands for each manner of speaking, when no single word asks for a gesture.
export const MOODS = {
  present: { hands: ['present', 'both', 'showcase', 'precise', 'chop', 'unveil', 'frame'] },
  showing: { hands: ['regard', 'indicate'] },
  curious: { hands: ['wonder', 'ask', 'shrug'] },
  excited: { hands: ['jazz', 'cheer', 'big'] },
};
/** How a sentence is said: a question is curious, an exclamation excited, and
 *  anything else is presented. Covers the marks of the languages it speaks. */
export function moodOf(sentence) {
  const s = sentence || '';
  if (/[?？؟]\W*$|¿/.test(s)) return 'curious';
  return /[!！]\W*$|¡/.test(s) ? 'excited' : 'present';
}
const CUES = [
  ['hello', /^\W*(hello|hi|hey|welcome|good (morning|afternoon|evening)|goodbye|bye)\b/i],
  ['one', /\b(first(ly)?|number one|step one|to start)\b|^\W*1[.):]/i, 'present'],
  ['two', /\b(second(ly)?|step two)\b|^\W*2[.):]/i, 'present'],
  ['three', /\b(third(ly)?|step three)\b|^\W*3[.):]/i, 'present'],
  ['no', /\b(no|not|never|don['’]t|cannot|can['’]t|isn['’]t|avoid)\b/i, 'present'],
  ['shrug', /\b(maybe|perhaps|depends|not sure|might)\b/i, 'present'],
  ['idea', /\b(important(ly)?|remember|key|note|because|therefore|idea)\b/i, 'present'],
  ['big', /\b(all|every(thing|one)?|world|huge|large|vast|entire|universe|many)\b/i, 'present'],
  ['me', /\b(I|I['’]m|my|me)\b/, 'present'],
  ['you', /\b(you|your|together|help)\b/i],
];
/** The gesture for a spoken phrase; `last` is not repeated. */
export function gestureFor(text, last = '', mood = 'present', random = Math.random) {
  for (const [name, cue, only] of CUES) if (name !== last && (!only || only === mood) && cue.test(text || '')) return name;
  const rest = MOODS[mood].hands.filter((name) => name !== last);
  return rest[Math.floor(random() * rest.length)];
}
