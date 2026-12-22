/* The Studio's persona: a bust whose skin is Neat shards, drawn with three.js.
 *
 * bust.json holds the sculpt (see scripts/persona/build_bust.mjs). This file
 * rigs it (jaw, lips, eyelids, brows, head), shades it with the facets of the
 * Neat mark, and animates it. It knows nothing about the page: stage.js tells it
 * the state and hands it a function that returns the mouth shape right now.
 */
import * as THREE from 'three';
import { Arm } from './arms.js';
import { GESTURES, gestureFor } from './gestures.js';
import { LOOKS } from './looks.js';
import { KIND, logoTexture, softNormals } from './person.js';
import { Space } from './space.js';

// The Neat mark's facets: [light half, dark half] of each point of the star.
const MARK = {
  up: ['#c0e8db', '#2a9c4f'], left: ['#5998dd', '#12202b'],
  right: ['#a4cc2d', '#12202b'], down: ['#d1cee6', '#d26728'],
};
// On skin the deep halves are lifted: a face needs its shadow side to read.
const SKIN = { up: ['#d6f3e9', '#a5e3cd'], left: ['#8fc3ee', '#74aee6'], right: ['#c3e29a', '#8ed8b8'], down: ['#d9d5ee', '#efc0a4'] };
const REGION = { SKIN: 0, HAIR: 1, LIPS: 2, NECK: 3, BODY: 4, BROW: 5, LID: 6, COLLAR: 7 }, CAPE = 13;
const STILL = new Set([REGION.BODY, REGION.COLLAR, 11, CAPE]);       // what does not turn with the head
const EYE = { wide: .16, tall: .56 };      // how much larger the eyes are than sculpted
const WAVE = 48;                       // voice history that ripples over the body
const SPARKS = 5;                      // thoughts crossing the skull at once
const HALO = 30;                       // shards that circle the head in thought

// What thinking looks like, one thought after another: where the eyes go, how
// the head follows, and what the brows and lips do with it.
const MUSE = [
  { gx: .75, gy: .62, yaw: .26, pitch: -.15, roll: .11, brow: .55, quirk: .8, furrow: 0, purse: .30, press: 0, part: 0, skew: .8, lids: .05 },     // recalling
  { gx: -.8, gy: .42, yaw: -.30, pitch: -.05, roll: -.12, brow: .1, quirk: -1, furrow: .45, purse: .62, press: 0, part: 0, skew: -1, lids: .20 },  // doubting
  { gx: .3, gy: -.45, yaw: .10, pitch: .17, roll: .06, brow: -.35, quirk: 0, furrow: 1, purse: .1, press: .8, part: 0, skew: 0, lids: .26 },       // concentrating
  { gx: -.1, gy: .72, yaw: -.05, pitch: -.20, roll: -.04, brow: 1, quirk: 0, furrow: 0, purse: .12, press: 0, part: .16, skew: 0, lids: 0, hand: 'point' },       // an idea
];
const HALO_DEEP = { up: '#2a9c4f', left: '#3f7fc8', right: '#86aa1c', down: '#d26728' };   // on a light page
const MUSING = ['quirk', 'furrow', 'purse', 'press', 'part', 'skew'];

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (now, to, rate, dt) => now + (to - now) * (1 - Math.exp(-rate * dt));

const VERT = /* glsl */`
  attribute vec3 aColor; attribute vec3 aBary; attribute vec3 aCenter; attribute vec3 aNormal;
  attribute vec4 aRand; attribute float aKind, aMask; attribute vec3 aSmooth, aRest;
  uniform float uTime, uThink, uAssemble, uDrift, uCloud, uSwirl, uLoose;
  varying vec3 vSmooth, vRest; varying float vMask;
  varying vec3 vColor, vBary, vView, vAt; varying float vDist, vKind, vFade, vRand, vFlight;
  mat3 spin(vec3 a, float t) {
    float c = cos(t), s = sin(t), k = 1. - c;
    return mat3(c + a.x*a.x*k, a.y*a.x*k + a.z*s, a.z*a.x*k - a.y*s,
                a.x*a.y*k - a.z*s, c + a.y*a.y*k, a.z*a.y*k + a.x*s,
                a.x*a.z*k + a.y*s, a.y*a.z*k - a.x*s, c + a.z*a.z*k);
  }
  void main() {
    vec3 p = position, axis = normalize(aRand.xyz - .5 + 1e-3);
    // Below the chest the body comes apart into loose shards.
    float loose = smoothstep(-2.35, -3.3, aCenter.y + (aRand.x - .5) * .55) * uLoose;
    // Thinking lifts shards off the crown.
    float crown = smoothstep(.45, 1.05, aCenter.y - aCenter.z * .25) * step(.35, aRand.y);
    float think = uThink * crown * (.55 + .45 * sin(uTime * (.7 + aRand.z) + aRand.w * 6.283));
    // Assembly: shards fly in, chest first, the face last.
    float order = smoothstep(-3.2, 1.1, aCenter.y) * .58 + aRand.w * .22;
    float here = smoothstep(0., .45, uAssemble * 1.25 - order);
    float away = 1. - here;
    float turn = away * 5. * (aRand.x - .3) + think * 1.6 * (aRand.x - .5)
               + loose * (uDrift * sin(uTime * .5 + aRand.y * 6.283) * .5 + aRand.z - .5);
    float cloud = uCloud * uDrift;
    turn += cloud * away * uTime * (.4 + aRand.y);
    vec3 q = spin(axis, turn) * (p - aCenter) * (1. - .85 * loose * mix(1., here, cloud)) * mix(mix(.25, .8, cloud), 1., here) * (1. - .25 * think);
    p = aCenter + q;
    p += aNormal * (think * .30 + away * uDrift * (1. - uCloud) * (1.2 + aRand.y * 1.6));
    p += loose * vec3((aRand.x - .5) * .5, -.12 - .35 * aRand.y + uDrift * .06 * sin(uTime * .6 + aRand.x * 9.), (aRand.z - .5) * .4);
    // Without a model there is no figure, only its shards adrift in a wide ring.
    // Each one spirals in to its place; the ring tightens as the figure grows.
    float r = (1.0 + 3.6 * aRand.z) * mix(1., .72, uAssemble), a = aRand.x * 6.283 + uSwirl * (.5 + .9 * aRand.y);
    vec3 far = vec3(cos(a) * r, -.55 + (aRand.w - .5) * 2.6 + sin(a + .6) * r * .16 + .15 * sin(uTime * .6 + aRand.y * 20.), sin(a) * r * .7 - .6);
    float bend = here * away * 5., cb = cos(bend), sb = sin(bend);
    vec3 way = mix(p, far + q, away);
    way.xz = mat2(cb, sb, -sb, cb) * way.xz;
    p = mix(p, way, cloud);
    vFlight = cloud * here * away * 4.;
    vSmooth = normalMatrix * aSmooth; vRest = aRest; vMask = aMask;
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    vView = mv.xyz; vAt = aCenter; vColor = aColor; vBary = aBary; vKind = aKind; vRand = aRand.w;
    vDist = distance(aCenter, vec3(0., -.565, .75));
    vFade = mix(cloud * (.45 + .5 * aRand.y), 1. - smoothstep(.75, 1., loose), here);
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform float uTime, uLight, uThink, uListen, uDim, uHollow, uFlash, uShirt; uniform sampler2D uLogo; uniform float uWave[${WAVE}];
  uniform vec4 uSpark[${SPARKS}];
  uniform vec3 uVoice, uSeam, uRim;
  varying vec3 vColor, vBary, vView, vAt, vRest; varying float vDist, vKind, vFade, vRand, vFlight;
  float wave(float d) {
    float x = clamp(d * 11., 0., ${WAVE - 1}.); int i = int(floor(x));
    float a = 0., b = 0.;
    for (int k = 0; k < ${WAVE}; k++) { if (k == i) a = uWave[k]; if (k == i + 1) b = uWave[k]; }
    return mix(a, b, fract(x));
  }
  void main() {
    if (vFade < .02) discard;
    vec3 n = normalize(cross(dFdx(vView), dFdy(vView))), v = normalize(-vView);
    if (vKind > 1.5 && vKind < 2.5) n = normalize(n + vec3(0., 0., 1.6));   // lips: softer planes
    vec3 key = normalize(vec3(-.55, .62, .62)), fill = normalize(vec3(.85, .05, .45)), back = normalize(vec3(.35, .5, -.8));
    float k = max(dot(n, key), 0.), f = max(dot(n, fill), 0.);
    float rim = pow(1. - max(dot(n, v), 0.), 2.6);
    float spec = pow(max(dot(n, normalize(key + v)), 0.), 38.);
    // A white shirt with its placket, buttons and the logo on the chest.
    float shirt = uShirt * step(3.5, vKind) * (1. - step(4.5, vKind) * step(vKind, 6.5)), onShirt = shirt * step(vKind, 4.5) * step(0., vRest.z);
    vec3 paint = vColor;
    if (onShirt > .5) {
      float ax = abs(vRest.x);
      paint *= 1. - .30 * smoothstep(.012, .004, abs(ax - .10)) * step(vRest.y, -1.45);
      for (int i = 0; i < 2; i++) paint *= 1. - .50 * smoothstep(.030, .024, length(vRest.xy - vec2(0., -1.80 - .30 * float(i))));
      vec2 q = (vRest.xy - vec2(.20, -2.02)) / vec2(.64, .150);
      if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) { vec4 l = texture2D(uLogo, q); paint = mix(paint, l.rgb, l.a); }
    }
    vec3 c = paint * (.07 + 1.02 * k * k * (1.6 - .6 * k) + .20 * f + .25 * uLight);
    // Skin is lit softly, so the face has no hard hollows.
    float soft = (vKind < .5 || vKind > 1.5 && vKind < 3.5 || vKind > 5.5 || shirt > .5) ? 1. : 0.;
    c = mix(c, paint * (.36 + .52 * pow(dot(n, key) * .5 + .5, 1.5) + .12 * f + .12 * uLight), soft * .8);
    c += spec * mix(.30, .12, soft) * mix(vec3(1.), vColor * 1.6, .78);
    c += rim * uRim * (.45 + .4 * max(dot(n, back), 0.));
    // Seams between shards: a hairline at rest, lit by the voice as it travels
    // from the mouth through the body.
    vec3 w = fwidth(vBary), e = smoothstep(vec3(0.), w * 1.25, vBary);
    float seam = 1. - min(min(e.x, e.y), e.z);
    float heard = wave(vDist) * exp(-vDist * .42);
    float quiet = vKind < .5 || vKind > 1.5 && vKind < 2.5 || vKind > 4.5 || shirt > .5 ? .16 : .55;
    c = mix(c, uSeam, seam * quiet * mix(1., .55, uLight));
    c += uVoice * heard * (seam * mix(.22, .72, smoothstep(.5, 1.6, vDist)) + .05 + .16 * step(.86, vRand));
    // Thinking: each thought is a spark that runs outward along the seams.
    float thought = 0.;
    for (int i = 0; i < ${SPARKS}; i++) {
      float age = uSpark[i].w, d = distance(vAt, uSpark[i].xyz) - age * 1.7;
      thought += step(0., age) * exp(-d * d * 60.) * exp(-age * 2.4);
    }
    thought *= smoothstep(-.75, .15, vAt.y);
    c += uVoice * thought * (seam * 1.1 + .16 + .5 * step(.8, vRand));
    // Listening: a slow glint climbs the figure.
    float band = exp(-pow((fract(uTime * .32) * 5. - 3.6 - vView.y - 1.) * 2.2, 2.));
    c += uListen * band * uVoice * (.10 + .5 * seam);
    // Forming: shards glow in flight, and a shock runs out from the chest at the end.
    c += (uVoice * .5 + vColor * .8) * vFlight * (.25 + .6 * seam);
    float shock = distance(vAt, vec3(0., -1.6, .3)) - (1. - uFlash) * 4.5;
    c += uVoice * uFlash * (exp(-shock * shock * 5.) * (.55 + .9 * seam) + .55 * seam * uFlash);
    // The head is hollow: seen through the eyes, its inside is dark.
    if (!gl_FrontFacing && vKind < 1.5) c *= 1. - .93 * uHollow;
    c *= mix(1., .42, uDim) * vFade;
    gl_FragColor = vec4(c, vFade);
    #include <colorspace_fragment>
  }`;

/** Deterministic noise, so the figure looks the same on every visit. */
function noise(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

export class Persona {
  /** @param {HTMLCanvasElement} canvas @param {object} bust parsed bust.json */
  constructor(canvas, bust, { reducedMotion = false } = {}) {
    this.canvas = canvas;
    this.calm = reducedMotion;
    this.state = 'idle';
    this.mouthSource = null;           // () => {open, wide, round, teeth, press, level}
    this.mouth = { open: 0, wide: 0, round: 0, teeth: 0, press: 0, level: 0 };
    this.micLevel = 0;
    this.pointer = { x: 0, y: 0 };
    this.pose = { yaw: 0, pitch: 0, roll: 0, brow: 0, smile: 0, blink: 0, gx: 0, gy: 0, nod: 0,
      quirk: 0, furrow: 0, purse: 0, press: 0, part: 0, skew: 0, lean: 0, strain: 0, curious: 0, excited: 0, aside: 0, under: 0 };
    this.place = '';
    this.mood = '';
    this.form = 0;                     // how much of the figure there should be, 0 to 1
    this.hands = true;                 // a setting: may it use its hands
    this.whole = false;                // it is all there, eyes open
    this.muse = MUSE[0]; this.museUntil = 0; this.insight = 0;
    this.wave = new Float32Array(WAVE);
    this.rand = noise(77);
    this.time = 0; this.nextBlink = 1.5; this.blinkAt = -1; this.glance = { x: 0, y: 0, until: 0 };
    this.slow = 0; this.running = false; this.last = 0;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.maxRatio = Math.min(2, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(this.maxRatio);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, .1, 60);
    this._build(bust);
    this.space = new Space(noise(505), this.calm);
    this.scene.add(this.space.mesh);
    this.setTheme('dark');
    this.resize();
    this._frame = this._frame.bind(this);
  }

  _build(bust) {
    this.person = bust.style === 'person';
    this.look = this.person ? LOOKS[bust.look || 'person'] : null;
    this.eye = this.person ? { wide: 0, tall: 0 } : EYE;
    this.slim = bust.slim || 1; this.tones = bust.tones || {}; this.shirt = !!bust.shirt;
    this._rig(bust);
    this._skin(bust);
    this._mouthInside();
    this._eyes();
    if (!this.person) this._brows(); else this.brows = null;
    this._thoughts();
    this._arms();
  }
  /** Put on another character. Best done while there is no figure to see. */
  become(bust) {
    const old = this.uniforms, gone = (o) => { o.geometry?.dispose(); o.material?.dispose?.(); };
    this.root.traverse(gone); gone(this.halo);
    this.scene.remove(this.root, this.halo);
    this._build(bust);
    const u = this.uniforms;
    for (const k of ['uTime', 'uAssemble', 'uSwirl', 'uLight', 'uDim']) u[k].value = old[k].value;
    for (const k of ['uVoice', 'uSeam', 'uRim']) u[k].value.copy(old[k].value);
    this.whole = false;
  }

  // ---- rig: per-vertex weights derived from the sculpt ----------------------
  _rig(bust) {
    const n = bust.positions.length / 3;
    this.rest = Float32Array.from(bust.positions, (x) => x / 1000);
    this.tags = bust.tag.map((i) => bust.tags[i]);
    this.EX = bust.eye.x; this.EY = bust.eye.y;
    this.MY = bust.mouth.y + (this.person ? 0 : this._soften(bust.mouth.y));
    this.now = Float32Array.from(this.rest);
    const w = this.w = { jaw: new Float32Array(n), lips: new Float32Array(n), inner: new Float32Array(n),
      corner: new Float32Array(n), upper: new Float32Array(n), brow: new Float32Array(n),
      lid: new Float32Array(n), cheek: new Float32Array(n), cape: new Float32Array(n), head: new Float32Array(n), chest: new Float32Array(n) };
    const torsoFrom = this.tags.length && bust.region.length;     // body vertices are marked below
    const body = new Uint8Array(n);
    for (let t = 0; t < torsoFrom; t++) {
      if (STILL.has(bust.region[t])) for (let k = 0; k < 3; k++) body[bust.triangles[t * 3 + k]] = 1;
      if (bust.region[t] === CAPE) for (let k = 0; k < 3; k++) { const v = bust.triangles[t * 3 + k]; w.cape[v] = smooth(-1.65, -3.3, this.rest[v * 3 + 1]); }
    }
    this.body = body;
    for (let i = 0; i < n; i++) {
      const x = this.rest[i * 3], y = this.rest[i * 3 + 1], z = this.rest[i * 3 + 2], tag = this.tags[i];
      if (body[i]) { w.chest[i] = smooth(-3.1, -2.3, y) * smooth(-.6, .3, z); continue; }
      if (tag === 'stiff') { w.head[i] = 1; continue; }         // worn on the head: it only turns with it
      const face = smooth(-.05, .40, z);
      w.head[i] = smooth(-1.75, -1.02, y);
      w.jaw[i] = smooth(this.MY + .09, this.MY - .07, y) * face * smooth(-1.22, -.98, y);
      w.lips[i] = Math.exp(-((x / .30) ** 2 + ((y - this.MY) / .17) ** 2)) * smooth(.45, .62, z);
      w.corner[i] = Math.exp(-(((Math.abs(x) - .24) / .13) ** 2 + ((y - this.MY) / .12) ** 2)) * smooth(.4, .6, z);
      w.cheek[i] = Math.exp(-(((Math.abs(x) - .36) / .16) ** 2 + ((y + .27) / .16) ** 2)) * face;
      w.brow[i] = Math.exp(-(((Math.abs(x) - .27) / .24) ** 2 + ((y - .19) / .11) ** 2)) * face;
      if (tag.startsWith('lip:')) {
        const [, ring, side] = tag.split(':');
        const half = { in: .180, mid: .208, out: .240 }[ring];
        w.jaw[i] = side === 'u' ? 0 : .34 + .66 * Math.pow(Math.max(0, 1 - (x / half) ** 2), .7);
        w.lips[i] = 1;
        w.upper[i] = side === 'u' ? 1 : 0;
        w.inner[i] = ring === 'in' ? 1 : ring === 'mid' ? .35 : 0;
      }
      if (tag.startsWith('eye:') && tag.endsWith(':u')) w.lid[i] = tag.includes(':in:') ? 1 : .32;
    }
  }

  /** A kinder face than the sculpt: larger eyes, fuller cheeks, a shorter chin.
   *  Returns how far the mouth, at height `mouth`, moved up. */
  _soften(mouth) {
    const p = this.rest, lift = (y) => .075 * smooth(-.30, -.85, y) * smooth(-1.75, -1.05, y);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (y < -1.75) continue;
      const front = smooth(.15, .50, z), sx = Math.sign(x) * this.EX, dx = x - sx, dy = y - this.EY;
      const near = Math.exp(-(((dx / .20) ** 2 + (dy / .15) ** 2) ** 2)) * front;
      p[i] += dx * EYE.wide * near + x * .07 * Math.exp(-(((y + .36) / .24) ** 2)) * smooth(.28, .45, Math.abs(x));
      p[i + 1] += dy * EYE.tall * near + lift(y);
    }
    return lift(mouth);
  }

  // ---- skin: one flat triangle per shard, coloured like the mark --------------
  _skin(bust) {
    const T = bust.triangles, count = T.length / 3, rnd = noise(4242);
    this.tri = Uint16Array.from(T);
    const attr = (size) => new Float32Array(count * 3 * size);
    const pos = attr(3), color = attr(3), bary = attr(3), center = attr(3), normal = attr(3), rand = attr(4), kind = attr(1);
    const rest = attr(3), mask = attr(this.person ? 1 : 0);
    const ink = new THREE.Color('#0d1a22'), c = new THREE.Color(), tint = new THREE.Color();
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3(), M = new THREE.Vector3();
    const at = (v, i) => v.fromArray(this.rest, i * 3);
    for (let t = 0; t < count; t++) {
      at(A, T[t * 3]); at(B, T[t * 3 + 1]); at(C, T[t * 3 + 2]);
      M.copy(A).add(B).add(C).divideScalar(3);
      N.crossVectors(B.clone().sub(A), C.clone().sub(A)).normalize();
      const r = [rnd(), rnd(), rnd(), rnd()], region = bust.region[t];
      if (this.person) c.set(region === 0 && bust.mask[T[t * 3]] > 50 ? this.look.tone.hair : this.look.tone[region]); else this._shade(c, tint, ink, region, M, N, r);
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3;
        c.toArray(color, o); M.toArray(center, o); N.toArray(normal, o);
        bary[o + k] = 1;
        rand.set(r, (t * 3 + k) * 4);
        kind[t * 3 + k] = region;
        rest.set(this.rest.subarray(T[t * 3 + k] * 3, T[t * 3 + k] * 3 + 3), o);
        if (this.person) { mask[t * 3 + k] = bust.mask[T[t * 3 + k]] / 100; }
      }
    }
    const g = this.geometry = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    for (const [name, data, size] of [['aColor', color, 3], ['aBary', bary, 3], ['aCenter', center, 3],
      ['aNormal', normal, 3], ['aRand', rand, 4], ['aKind', kind, 1]]) g.setAttribute(name, new THREE.BufferAttribute(data, size));
    g.setAttribute('aRest', new THREE.BufferAttribute(rest, 3));
    if (this.person) {
      g.setAttribute('aMask', new THREE.BufferAttribute(mask, 1));
      g.setAttribute('aSmooth', new THREE.BufferAttribute(attr(3), 3).setUsage(THREE.DynamicDrawUsage));
      this.normals = new Float32Array(this.rest.length);
    }
    this.uniforms = {
      uTime: { value: 0 }, uThink: { value: 0 }, uAssemble: { value: 0 }, uDrift: { value: this.calm ? 0 : 1 },
      uLoose: { value: this.person ? 0 : 1 }, uLogo: { value: this.look?.logo || this.shirt ? logoTexture() : null }, uShirt: { value: this.shirt ? 1 : 0 },
      uCloud: { value: 1 }, uSwirl: { value: 0 }, uFlash: { value: 0 },
      uHollow: { value: 1 }, uLevel: { value: 0 }, uLight: { value: 0 }, uListen: { value: 0 }, uDim: { value: 0 }, uWave: { value: this.wave },
      uSpark: { value: Array.from({ length: SPARKS }, () => new THREE.Vector4(0, 0, 0, -1)) },
      uVoice: { value: new THREE.Color('#37e0cb') }, uSeam: { value: new THREE.Color('#05090c') }, uRim: { value: new THREE.Color('#7fd8ff') },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: this.person ? this.look.FRAG : FRAG,
      uniforms: this.uniforms, side: THREE.DoubleSide, transparent: false }));
    this.mesh.frustumCulled = false;
    this.root = new THREE.Group();
    this.root.add(this.mesh);
    this.scene.add(this.root);
  }

  /** Each facet takes the colour of the star point it faces: up, left, right or
   *  down, as in the mark. Facets that face the viewer take the region's own tone. */
  _shade(c, tint, ink, region, M, N, r) {
    const skin = region === REGION.SKIN || region === REGION.NECK || region === REGION.LID;
    const tone = {                       // own tone, how much of it faces us, floor of colour
      [REGION.SKIN]: ['#8ed3cd', .80, .80], [REGION.HAIR]: ['#0f2a33', .90, .72], [REGION.LIPS]: ['#dc9c92', 1, .0],
      [REGION.NECK]: ['#5fa9ab', .8, .8], [REGION.BODY]: ['#14404a', 1.15, .72], [REGION.BROW]: ['#2b6670', 1, .1],
      [REGION.LID]: ['#7cc4c0', .9, .6], [REGION.COLLAR]: ['#f3f7f7', 1, .7],
    }[region];
    const j = () => (r[2] - .5) * .22;
    const pull = [
      ['up', Math.max(0, N.y + j())], ['down', Math.max(0, -N.y + j()) * .9],
      ['left', Math.max(0, -N.x + j())], ['right', Math.max(0, N.x + j())],
    ].map(([k, w]) => [k, w ** 1.6]);
    const sum = pull.reduce((s, [, w]) => s + w, 0) || 1;
    c.setRGB(0, 0, 0);
    for (const [k, w] of pull) {
      // The mark halves each point: light on one side of its axis, deep on the other.
      const deep = k === 'up' || k === 'down' ? M.x + (r[1] - .5) * .5 > 0 : r[1] > .82;
      tint.set((skin ? SKIN : MARK)[k][deep ? 1 : 0]);
      c.r += tint.r * w / sum; c.g += tint.g * w / sum; c.b += tint.b * w / sum;
    }
    const facing = Math.max(0, N.z);                          // 1: towards the viewer
    const own = clamp(tone[1] * facing ** (skin ? 1.4 : .8) + (1 - tone[2]) * .6 + (r[3] - .5) * .16, 0, 1);
    if (this.shirt && (region === REGION.BODY || region === REGION.COLLAR)) {       // white cloth: the mark's colours only tint it
      c.lerp(tint.set('#f3f7f7'), clamp(.62 + .34 * own, 0, .96)).multiplyScalar(.93 + .07 * r[2]);
      return;
    }
    c.lerp(tint.set(this.tones[region] || tone[0]), own);
    if (region === REGION.LIPS) c.set(this.tones[region] || tone[0]).multiplyScalar(M.y > this.MY ? .84 : 1);
    // A few shards keep the pure colour, like glints.
    if (r[3] > .9 && (region === REGION.BODY || region === REGION.HAIR)) c.set(MARK[pull.sort((a, b) => b[1] - a[1])[0][0]][0]);
    c.lerp(ink, region === REGION.HAIR || region === REGION.BODY ? r[0] * .35 : skin ? r[0] * .03 : 0);
  }

  // ---- inside the mouth: a dark funnel that glows with the voice, and teeth ---
  _mouthInside() {
    const loop = [];
    const pick = (side) => this.tags.map((t, i) => [t, i]).filter(([t]) => t === `lip:in:${side}`).map(([, i]) => i);
    const byX = (a, b) => this.rest[a * 3] - this.rest[b * 3];
    const [left, right] = pick('c').sort(byX), up = pick('u').sort(byX), low = pick('l').sort(byX);
    loop.push(left, ...up, right, ...low.reverse());
    this.mouthLoop = loop; this.mouthUp = [left, ...up, right];
    const n = loop.length, tris = [], col = [];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; tris.push(i, j, n + i, j, n + j, n + i, n + i, n + j, 2 * n); }
    for (let i = 0; i < 2 * n + 1; i++) col.push(i < n ? 0 : i < 2 * n ? .45 : 1, 0, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((2 * n + 1) * 3), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(tris);
    this.cavity = new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { uGlow: { value: 0 }, uVoice: this.person ? { value: new THREE.Color('#7a2f2c') } : this.uniforms.uVoice, uAssemble: this.uniforms.uAssemble },
      vertexShader: 'attribute vec3 color; varying float d; void main(){ d = color.r; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform float uGlow, uAssemble; uniform vec3 uVoice; varying float d; void main(){ if (uAssemble < .95) discard; vec3 c = vec3(.012,.012,.016) + uVoice * d * d * uGlow; gl_FragColor = vec4(c,1.);\n#include <colorspace_fragment>\n}',
    }));
    this.cavity.frustumCulled = false;
    const m = this.mouthUp.length, tp = new Float32Array(m * 2 * 3), ti = [];
    for (let i = 1; i < m - 2; i++) ti.push(i, m + i, i + 1, i + 1, m + i, m + i + 1);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tg.setIndex(ti);
    this.teeth = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: this.person ? '#efeae2' : '#b9d6d2', side: THREE.DoubleSide }));
    this.teeth.frustumCulled = false;
    this.root.add(this.cavity, this.teeth);
  }

  // ---- eyes: soft whites, a wide iris, and a Neat star for the glint ---------
  _eyes() {
    const person = this.person, EYES = this.look?.eyes, size = person ? EYES.size : .102;
    this.shut = { value: 0 };          // closed lids meet in a dark line, not a white one
    this.eyes = [-1, 1].map((sx) => {
      let z = 0, n = 0;
      this.tags.forEach((t, i) => { if (t.startsWith('eye:in') && this.rest[i * 3] * sx > 0) { z += this.rest[i * 3 + 2]; n++; } });
      const eye = new THREE.Group();
      const r = .165;
      eye.userData.home = new THREE.Vector3(sx * this.EX, this.EY + .010, z / n - r - .022);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { uDim: this.uniforms.uDim, uShut: this.shut,
          uCorner: { value: person ? new THREE.Color('#9a7f78') : new THREE.Color().setRGB(.20, .36, .40) },
          uWhite: { value: person ? new THREE.Color(EYES.white) : new THREE.Color().setRGB(.80, .90, .89) },
          uLash: { value: person ? new THREE.Color('#2a1a16') : new THREE.Color().setRGB(.07, .20, .22) } },
        vertexShader: 'varying vec3 q; void main(){ q = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        // Shaded by the upper lid, and towards the corners.
        fragmentShader: 'uniform float uDim, uShut; uniform vec3 uCorner, uWhite, uLash; varying vec3 q; void main(){ float s = smoothstep(.10,-.02,q.y) * smoothstep(.16,.05,abs(q.x)); gl_FragColor = vec4(mix(mix(uCorner, uWhite, s), uLash, uShut) * (1. - .7 * uDim), 1.);\n#include <colorspace_fragment>\n}',
      }));
      // Behind it, so a turned head never shows the inside of the skull.
      const socket = new THREE.Mesh(new THREE.CircleGeometry(.23, 24), ball.material);
      socket.position.set(-sx * .055, 0, -.02); socket.scale.y = .62;
      const star = new THREE.Group();
      const long = .046, short = .014, pts = [];
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, q = i % 2 ? short : long; pts.push([Math.sin(a) * q, Math.cos(a) * q]); }
      const cols = ['#2a9c4f', '#a4cc2d', '#4f7f1f', '#d26728', '#d1cee6', '#2b5f9c', '#5998dd', '#c0e8db'];
      const pos = [], col = [], c = new THREE.Color();
      for (let i = 0; i < 8; i++) {
        const a = pts[i], b = pts[(i + 1) % 8];
        pos.push(0, 0, .012, b[0], b[1], 0, a[0], a[1], 0);
        c.set(cols[i]).lerp(new THREE.Color('#ffffff'), .85);
        for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const iris = new THREE.Mesh(new THREE.CircleGeometry(size, 40), new THREE.ShaderMaterial({
        transparent: true, uniforms: { uVoice: person ? { value: new THREE.Color(EYES.iris) } : this.uniforms.uVoice, uSize: { value: size }, uSecond: { value: person ? .05 : .55 },
          uRimTone: { value: person ? new THREE.Color('#170c08') : new THREE.Color().setRGB(.015, .07, .09) }, uDim: this.uniforms.uDim, uLevel: person ? { value: 0 } : this.uniforms.uLevel },
        vertexShader: 'uniform float uSize; varying vec2 q; void main(){ q = position.xy / uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        // A dark rim, light pooled low in the iris, a wide pupil and a second, soft glint.
        fragmentShader: `uniform vec3 uVoice, uRimTone; uniform float uSecond, uDim, uLevel; varying vec2 q; void main(){
          float r = length(q);
          vec3 c = mix(uVoice * .30, mix(uVoice, vec3(1.), .36 * uSecond), smoothstep(.7, -.9, q.y)) * (.80 + .35 * uLevel);
          c = mix(c, uRimTone, smoothstep(.76, .98, r));
          c = mix(uRimTone * .5, c, smoothstep(.46, .56, r));
          c += uSecond * smoothstep(.17, .08, length(q - vec2(.34,-.36)));
          gl_FragColor = vec4(c * (1. - .75 * uDim), smoothstep(1., .93, r));
          #include <colorspace_fragment>
        }`,
      }));
      iris.position.z = r + .001;
      const gem = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      gem.position.set(-.032, .034, r + .004); gem.scale.setScalar(.85);
      if (person) { gem.geometry = new THREE.CircleGeometry(.0115, 16); gem.material = new THREE.MeshBasicMaterial({ color: '#ffffff' }); gem.position.set(-.021, .024, r + .004); }
      star.add(iris, gem);
      eye.add(socket, ball, star);
      eye.userData.look = star; eye.userData.gem = gem; eye.userData.iris = iris;
      this.root.add(eye);
      return eye;
    });
  }

  // ---- eyebrows: a few shards each, riding on the skin beneath them -----------
  _brows() {
    const ARC = [[.115, .150, .020], [.185, .186, .030], [.265, .204, .029], [.345, .194, .024], [.425, .150, .004]];   // x, height, half thickness
    const pos = [], col = [], c = new THREE.Color(), tones = ['#1d4f5a', '#26626b', '#17434e', '#2d6f74'];
    this.browPins = [];
    for (const sx of [-1, 1]) {
      const pins = ARC.flatMap(([x, y, h]) => [1, -1].map((k) => this._pin(sx * x, this.EY + y + k * h)));
      for (let i = 0; i + 3 < pins.length; i += 2) {
        for (const t of [[i, i + 1, i + 2], [i + 2, i + 1, i + 3]]) {
          c.set(tones[(i + t[2]) % 4]);
          for (const k of t) { this.browPins.push(pins[k]); pos.push(0, 0, 0); col.push(c.r, c.g, c.b); }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.brows = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.brows.frustumCulled = false;
    this.root.add(this.brows);
  }
  /** A point just off the face at (x, y), tied to the skin vertices around it. */
  _pin(x, y) {
    const p = this.rest, near = [];
    for (let i = 0; i < p.length / 3; i++) {
      if (this.body[i] || p[i * 3 + 2] < .3) continue;
      near.push([i, 1 / ((p[i * 3] - x) ** 2 + (p[i * 3 + 1] - y) ** 2 + 1e-4)]);
    }
    near.sort((a, b) => b[1] - a[1]); near.length = 4;
    const sum = near.reduce((s, [, w]) => s + w, 0), at = [0, 0, 0];
    for (const n of near) { n[1] /= sum; for (let k = 0; k < 3; k++) at[k] += p[n[0] * 3 + k] * n[1]; }
    return { near, off: [x - at[0], y - at[1], .035] };
  }
  _browsFollow() {
    this.brows.visible = this.uniforms.uAssemble.value > .95;
    if (!this.brows.visible) return;
    const at = this.brows.geometry.attributes.position, a = at.array, R = this.R, now = this.now;
    this.browPins.forEach(({ near, off }, i) => {
      for (let k = 0; k < 3; k++) {
        let v = R[k * 3] * off[0] + R[k * 3 + 1] * off[1] + R[k * 3 + 2] * off[2];
        for (const [n, w] of near) v += now[n * 3 + k] * w;
        a[i * 3 + k] = v;
      }
    });
    at.needsUpdate = true;
    this.brows.material.color.setScalar(1 - .6 * this.uniforms.uDim.value);
  }

  // ---- thoughts: loose shards that circle the head, and sparks inside it ------
  _thoughts() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0, -.42, -.55, 0, .42, -.3, 0], 3));
    this.halo = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), HALO);
    this.halo.frustumCulled = false; this.halo.visible = false;
    this.haloAt = 0; this.haloToMouth = false;
    this.skull = [];
    for (let i = 0; i < this.tags.length; i++) if (!this.body[i] && this.rest[i * 3 + 1] > .22) this.skull.push(i);
    const r = noise(911), names = Object.keys(MARK);
    this.shards = Array.from({ length: HALO }, (_, i) => ({
      angle: i / HALO * Math.PI * 2 + r() * .25, radius: 1.02 + r() * .22, lift: (r() - .5) * .20, size: .042 + r() * .058,
      speed: .55 + r() * .35, wait: r() * .4, spin: 1 + r() * 2.5, tilt: r() * 6.3,
      home: this.skull[Math.floor(r() * this.skull.length)], tone: names[i % 4],
    }));
    this.scene.add(this.halo);
    this.dummy = new THREE.Object3D(); this.ink = new THREE.Color();
  }
  /** One thought: a spark somewhere in the skull. Called for real reasoning too. */
  spark() {
    const s = this.uniforms.uSpark.value.reduce((a, b) => (b.w < 0 || (a.w >= 0 && b.w > a.w) ? b : a));
    if (s.w >= 0 && s.w < .25) return;             // all of them have only just begun
    const o = this.skull[Math.floor(this.rand() * this.skull.length)] * 3;
    s.set(this.now[o], this.now[o + 1], this.now[o + 2], 0);
  }
  _think(dt, thinking) {
    if (thinking && this.time > (this.nextSpark ?? 0)) { this.spark(); this.nextSpark = this.time + (this.calm ? 1.4 : .28 + this.rand() * .4); }
    for (const s of this.uniforms.uSpark.value) if (s.w >= 0) { s.w += dt; if (s.w > 1.8) s.w = -1; }
    const to = thinking && !this.calm ? 1 : 0;
    this.haloAt = clamp(this.haloAt + (to ? dt / .9 : -dt / .65), 0, 1);
    this.halo.visible = this.haloAt > 0;
    if (!this.halo.visible) return;
    const d = this.dummy, now = this.now, lip = this.mouthLoop[0] * 3, lip2 = this.mouthLoop[this.mouthUp.length - 1] * 3;
    this.shards.forEach((s, i) => {
      const q = smooth(0, 1, (this.haloAt * 1.4 - s.wait)), a = s.angle + this.time * s.speed;
      // The ring tips back, so it passes above the brow and behind the head.
      const x = Math.sin(a) * s.radius, z = Math.cos(a) * s.radius * .95, y = .74 + s.lift - Math.cos(a) * .10 + Math.sin(this.time * 1.3 + s.tilt) * .03;
      const from = (k) => (this.haloToMouth ? (now[lip + k] + now[lip2 + k]) / 2 : now[s.home * 3 + k]);
      d.position.set(from(0) + (x - from(0)) * q, from(1) + (y - from(1)) * q, from(2) + (z - from(2)) * q + (1 - q) * q * .9);
      d.rotation.set(this.time * s.spin * .6 + s.tilt, this.time * s.spin, s.tilt);
      d.scale.setScalar(s.size * smooth(0, .35, q) * 1.5 + 1e-5);
      d.updateMatrix();
      this.halo.setMatrixAt(i, d.matrix);
      const glint = Math.abs(d.matrix.elements[10]) / (d.scale.z || 1);      // turned to the viewer: bright
      this.halo.setColorAt(i, this.ink.set(this.uniforms.uLight.value ? HALO_DEEP[s.tone] : MARK[s.tone][0]).multiplyScalar(.45 + .6 * glint));
    });
    this.halo.instanceMatrix.needsUpdate = true; this.halo.instanceColor.needsUpdate = true;
  }

  // ---- arms: one shard geometry per limb, sharing the skin's shader ----------
  _arms() {
    const rnd = noise(3131), names = { aColor: 3, aBary: 3, aCenter: 3, aNormal: 3, aRand: 4, aKind: 1 };
    const ink = new THREE.Color('#0d1a22'), c = new THREE.Color(), tint = new THREE.Color(), still = { value: 0 };
    const skin = (pos, part) => {
      const n = pos.length / 9, at = {}, long = this.look?.sleeves === 'long', region = this.person ? (part === 'cuff' || long && part === 'sleeve' ? KIND.sleeve : KIND.arm) : part === 'sleeve' || part === 'forearm' && !this.shirt ? REGION.BODY : REGION.SKIN;
      for (const k in names) at[k] = new Float32Array(n * 3 * names[k]);
      for (let t = 0; t < n; t++) {
        const [a, b, d] = [0, 3, 6].map((o) => new THREE.Vector3().fromArray(pos, t * 9 + o));
        const mid = a.clone().add(b).add(d).divideScalar(3), nor = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
        const r = [rnd(), rnd(), rnd(), rnd()];
        if (this.person) c.set(this.look.tone[region]); else this._shade(c, tint, ink, region, mid, nor, r);
        if (region === REGION.BODY && !this.person && !this.shirt) c.lerp(tint.set('#1b4c57'), r[3] > .93 ? .15 : .78);     // the shirt's own colour
        for (let k = 0; k < 3; k++) {
          const o = t * 9 + k * 3;
          c.toArray(at.aColor, o); mid.toArray(at.aCenter, o); nor.toArray(at.aNormal, o);
          at.aBary[o + k] = 1; at.aRand.set(r, (t * 3 + k) * 4); at.aKind[t * 3 + k] = region;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      for (const k in names) g.setAttribute(k, new THREE.BufferAttribute(at[k], names[k]));
      if (this.person) { g.setAttribute('aRest', g.attributes.position); g.setAttribute('aSmooth', new THREE.BufferAttribute(softNormals(pos), 3)); }
      return g;
    };
    const none = { value: Array.from({ length: SPARKS }, () => new THREE.Vector4(0, 0, 0, -1)) };
    this.arms = [1, -1].map((side) => {
      const shown = { value: 0 };
      const arm = new Arm(side, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: this.person ? this.look.FRAG : FRAG, side: THREE.DoubleSide,
        uniforms: { ...this.uniforms, uAssemble: shown, uCloud: still, uThink: still, uHollow: still, uSpark: none } }), skin, rnd, this.person, this.look?.sleeves === 'long');
      arm.uniform = shown;
      arm.root.scale.x *= this.slim;
      this.root.add(arm.root);
      return arm;
    });
    this.act = null;                                 // {name, until}
  }
  /** Play a gesture (see gestures.js) for a while. */
  gesture(name, seconds = 2.6) {
    // A gesture that has only just begun is finished first.
    if (!GESTURES[name] || (this.act && this.time - this.act.since < .8)) return;
    this.act = { name, since: this.time, until: this.time + seconds };
    this.lead = this.rand() < .5 ? 0 : 1;            // the hand that moves first
  }
  /** 'present', 'curious', 'excited' or '': how the current sentence is said. */
  setMood(mood) { this.mood = mood; }
  /** Make room for a picture: 'left' of it, 'under' it, or '' for centre stage. */
  stand(place) { this.place = place; }
  _gesture(dt) {
    if (this.state === 'speaking') this.spokeAt = this.time;
    else if (this.mood && this.time - (this.spokeAt ?? 0) > 9) this.mood = '';
    const calm = this.calm ? .3 : 1;
    const p = this.pose, can = this.whole && (this.state === 'speaking' || this.state === 'idle');
    p.curious = ease(p.curious, can && this.mood === 'curious' ? 1 : 0, 5, dt);
    p.excited = ease(p.excited, this.state === 'speaking' && this.mood === 'excited' ? 1 : 0, 6, dt);
    const s = this.whole ? this.state : 'loading', t = this.time, speaking = s === 'speaking';
    if (this.act && t > this.act.until) { this.act = null; this.restUntil = t + .5 + this.rand() * 1.1; }     // hands rest between thoughts
    if (speaking && !this.act && t > (this.restUntil ?? 0) && !this.calm && this.mouth.level > .1) this.gesture(gestureFor('', this.lastAct, this.mood || 'present', this.rand, this.manner), 1.8 + this.rand() * 1.6);
    if (this.act) this.lastAct = this.act.name;
    let g = this.act ? GESTURES[this.act.name] : {};
    if (s === 'listening') g = {};                   // it listens with its face; the hands rest
    else if (s === 'thinking') g = this.ponder ? { right: 'chin' } : this.muse.hand ? { right: this.muse.hand } : {};
    else if (s === 'offline' || s === 'loading' || (this.calm && !g.left && !g.right)) g = {};
    if (!this.hands) g = { ...g, left: '', right: '' };          // the face still plays its part
    // While it talks, a hand that is not needed waits below; otherwise it comes apart.
    const wait = speaking && !this.calm && this.hands, beat = wait ? Math.min(1, this.pose.nod * 5 + p.excited * Math.abs(Math.sin(t * 8)) * .7) : 0;
    // A wave starts once the hand is up, is never quite even, and dies away.
    const age = this.act ? t - this.act.since : 0, fade = this.act ? smooth(.25, .7, age) * smooth(0, .6, this.act.until - t) : 0;
    const swing = (i) => (this.calm || !g.sway ? 0 : g.sway[0] * fade * (1 + .25 * Math.sin(t * 1.3 + i)) * Math.sin(age * g.sway[1] + .5 * Math.sin(age * 2.1) + i * .7));
    ['left', 'right'].forEach((side, i) => {
      const arm = this.arms[i];
      const second = g.left && g.right && i !== this.lead;
      arm.update(dt, g[side] || (this.person && !wait ? 'side' : 'low'), { show: this.person ? this.uniforms.uAssemble.value > .5 : !!g[side] || wait, beat: beat * (second ? .6 : 1), sway: swing(i), lag: second ? .11 : 0, life: this.calm ? 0 : 1, rand: this.rand, room: this.room + (i ? -1 : 1) * this.root.position.x });
      arm.uniform.value = arm.shown;
    });
    // A bow goes down slowly, waits, and comes up again.
    p.bow = ease(p.bow ?? 0, g.bow && age < (this.act.until - this.act.since) * .55 ? g.bow : 0, 3.6, dt);
    this.root.rotation.x += p.bow * .20 * calm; this.root.position.y -= p.bow * .10 * calm;
    return g;
  }
  /** Listening closely: lean in, head tilted. */
  _hark(dt, listening) {
    const p = this.pose, calm = this.calm ? .3 : 1, loud = Math.min(1, this.micLevel * 2.2);
    // Quiet voices make it try harder; a clear one makes it nod along.
    p.strain = ease(p.strain, listening ? 1 - loud : 0, listening ? 2.2 : 6, dt);
    p.lean = ease(p.lean, listening ? .80 + .06 * p.strain : 0, 3, dt);
    // Curiosity leans in as well, and excitement cannot keep still.
    const near = p.lean + p.curious * .45 + p.excited * .25;
    this.root.position.set(p.lean * .16 * calm, (Math.abs(Math.sin(this.time * 6.5)) * .07 * p.excited - near * .16) * calm, near * 1.5 * calm);
    // The shoulders go with the hands.
    const [a, b] = this.arms, up = (arm) => (arm.root.visible && arm.name !== 'low' && arm.name !== 'side' ? arm.shown : 0);
    p.turn = ease(p.turn ?? 0, up(b) - up(a), 3, dt); p.rise = ease(p.rise ?? 0, (up(a) + up(b)) / 2, 4, dt);
    this.root.position.y += p.rise * .035 * calm;
    this.root.rotation.set(p.lean * .07 * calm, p.turn * -.07 * calm, p.turn * .018 * calm);
    p.aside = ease(p.aside, this.place === 'left' ? 1 : 0, 3.6, dt);
    p.under = ease(p.under, this.place === 'under' ? 1 : 0, 3.6, dt);
    // Step back as far as the space that is left asks for.
    const d = this.camera.position.z, half = this.view, k = 1 + (Math.max(1, 3.1 / (.84 * half)) - 1) * p.aside + .45 * p.under;
    this.root.position.x -= .585 * half * k * p.aside;
    this.root.position.y -= 1.75 * p.under;
    this.root.position.z -= (k - 1) * d;
    return p.heard = ease(p.heard ?? 0, loud, 2.5, dt);       // a slow nod along, not one per syllable
  }

  // ---- public controls --------------------------------------------------------
  setState(state) {
    if (state === this.state) return;
    // A hand on the chin now and then, never twice in a row.
    if (state === 'thinking') { this.ponder = !this.ponder && this.rand() < .3; this.muse = MUSE[0]; this.museUntil = this.time + 1.3; this.haloToMouth = false; }
    // The thought is found: it gathers at the mouth and is spoken.
    if (this.state === 'thinking' && state === 'speaking') { this.insight = 1; this.haloToMouth = true; }
    this.state = state;
  }
  setTheme(theme) {
    const light = theme === 'light', u = this.uniforms;
    u.uLight.value = light ? 1 : 0; this.space.uniforms.uLight.value = u.uLight.value;
    u.uSeam.value.set(light ? '#f4f8f8' : '#05090c');
    u.uRim.value.set(light ? '#ffffff' : '#7fd8ff');
  }
  setVoiceColor(css) { try { this.uniforms.uVoice.value.set(css); } catch { /* keep the last one */ } }
  setPointer(x, y) { this.pointer.x = clamp(x, -1, 1); this.pointer.y = clamp(y, -1, 1); }

  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    const cam = this.camera, aspect = w / h;
    cam.aspect = aspect;
    // Fit head to chest; on a narrow stage fit the shoulders instead.
    const tall = 4.45, wide = 3.1, half = Math.tan((cam.fov * Math.PI) / 360);
    const d = Math.max(tall / 2 / half, wide / 2 / half / aspect);
    cam.position.set(0, -.62, d);
    cam.lookAt(0, -.82, 0);
    cam.updateProjectionMatrix();
    this.view = half * d * aspect;                   // half the visible width at the figure
    this.room = half * (d - .9) * aspect;            // half the width a raised hand may use
    if (!this.running) this.render(0);
  }

  start() { if (this.running) return; this.running = true; this.last = performance.now(); requestAnimationFrame(this._frame); }
  stop() { this.running = false; }
  _frame(t) {
    if (!this.running) return;
    requestAnimationFrame(this._frame);
    const raw = (t - this.last) / 1000;
    if (this.slow > 1 && raw < .03) return;          // a slow GPU: settle at ~30 fps
    this.last = t;
    this._keepUp(raw);
    this.render(clamp(raw, 0, .1));
  }
  /** Trade sharpness for frame rate on weak GPUs (the board's own browser). */
  _keepUp(raw) {
    this.avg = (this.avg ?? .016) * .95 + clamp(raw, 0, .2) * .05;
    if ((this.held = (this.held || 0) + 1) < 90) return;
    if (this.avg > .034 && this.slow < 3) {
      this.slow++; this.held = 0; this.avg = .016;
      this.renderer.setPixelRatio(Math.max(.5, this.maxRatio * [1, .7, .5, .4][this.slow]));
      this.resize();
    }
  }

  // ---- animation ---------------------------------------------------------------
  render(dt) {
    this.time += dt;
    this._act(dt);
    this._deform();
    this.renderer.render(this.scene, this.camera);
  }

  _act(dt) {
    const t = this.time, p = this.pose, u = this.uniforms, m = this.mouth, s = this.state;
    const want = this.mouthSource ? this.mouthSource() : null;
    for (const k of ['open', 'wide', 'round', 'teeth', 'press', 'level']) {
      m[k] = want ? want[k] || 0 : ease(m[k], 0, 16, dt);
    }
    // The voice, remembered: index 0 is now, later indices are further out.
    this.waveClock = (this.waveClock || 0) + dt;
    while (this.waveClock > 1 / 60) {
      this.waveClock -= 1 / 60;
      this.wave.copyWithin(1, 0, WAVE - 1);
      this.wave[0] = m.level;
    }

    const speaking = s === 'speaking', listening = s === 'listening', musing = s === 'thinking', thinking = musing || s === 'loading';
    const off = s === 'offline', asleep = off || !this.whole;    // the eyes open once it is whole
    // In thought: hold one for a moment, then move to another.
    if (musing && t > this.museUntil) {
      this.muse = MUSE.filter((x) => x !== this.muse)[Math.floor(this.rand() * (MUSE.length - 1))];
      this.museUntil = t + 1.1 + this.rand() * 1.3;
    }
    const mu = this.muse;
    const hark = { quirk: -.4 * p.strain, furrow: .12 * p.strain };
    for (const k of MUSING) p[k] = ease(p[k], musing ? mu[k] : listening ? hark[k] || 0 : k === 'quirk' ? p.curious * .9 : 0, musing || listening ? 7 : 14, dt);
    if (!speaking) { m.round = Math.max(m.round, p.purse); m.press = Math.max(m.press, p.press); m.open = Math.max(m.open, p.part); }
    this.insight = ease(this.insight, 0, 3.2, dt);
    const heard = this._hark(dt, listening), g = this._gesture(dt);
    this.space.update(dt, t, s, m.level + p.excited * .8 + u.uFlash.value * 1.6);
    if (listening) { m.open = Math.max(m.open, .02 + heard * .03); }
    this._think(dt, musing);
    // Blink, more often while speaking.
    if (this.blinkAt < 0 && t > this.nextBlink) this.blinkAt = t;
    let blink = 0;
    if (this.blinkAt >= 0) {
      const q = (t - this.blinkAt) / .17;
      blink = q < 1 ? Math.sin(Math.PI * Math.min(1, q)) ** .6 : 0;
      if (q >= 1) { this.blinkAt = -1; this.nextBlink = t + 1.6 + this.rand() * (speaking ? 2.4 : 4.2); }
    }
    p.lids = ease(p.lids ?? 0, asleep ? .95 : p.excited > .3 ? 0 : listening ? .02 + .24 * p.strain : musing ? mu.lids : .14, musing ? 8 : 4, dt);
    p.blink = Math.max(blink, p.lids);

    // Gaze: mostly the viewer, a glance now and then, up and away in thought.
    if (t > this.glance.until) {
      const away = !listening && this.rand() < (speaking ? .3 : .4);
      this.glance = { x: away ? (this.rand() - .5) * .8 : 0, y: away ? (this.rand() - .5) * .4 : 0, until: t + .7 + this.rand() * 2.2 };
    }
    const calm = this.calm ? .25 : 1;
    let gx = this.pointer.x * .35 + this.glance.x * .4, gy = Math.max(-.22, this.pointer.y * .25) + this.glance.y * .3;
    if (thinking) { gx = .42 + .12 * Math.sin(t * .8); gy = .5; }
    // Eyes in thought never rest: small jumps around the place they went to.
    if (musing) { const jump = Math.floor(t * 2.6); gx = mu.gx + .16 * Math.sin(jump * 7.3); gy = mu.gy + .10 * Math.sin(jump * 4.1);
      if (p.aside > .3) { gx = 1.0 + .22 * Math.sin(jump * 7.3); gy = .05 + .30 * Math.sin(jump * 4.1); } }     // studying the picture
    if (speaking && g.look) gx += g.look * calm;
    if (listening) { gx = -.08 * calm; gy = .05; }     // the eyes stay on the speaker
    if (asleep) { gx = 0; gy = -.5; }
    p.gx = ease(p.gx, gx, 14, dt); p.gy = ease(p.gy, gy, 14, dt);

    // Head: slow sway, a nod on stressed syllables, a tilt while listening.
    p.nodSrc = ease(p.nodSrc ?? 0, m.level, 3, dt);
    const stress = Math.max(0, m.level - p.nodSrc);
    p.nod = ease(p.nod, stress, 9, dt);
    const yaw = this.pointer.x * .16 + Math.sin(t * .43) * .05 * calm + (listening ? (.10 + .01 * p.strain) * calm : musing ? (mu.yaw * (1 - p.aside) + .42 * p.aside) * calm : thinking ? .16 : 0) + (speaking ? Math.sin(t * .91) * .06 * calm + (g.look || 0) * .22 * calm : 0);
    const pitch = -this.pointer.y * .07 + Math.sin(t * .61) * .02 * calm + (musing ? mu.pitch * calm : thinking ? -.10 : 0) + (off ? .20 : 0) + (p.nod * .16 + this.insight * .10) * calm + (listening ? (.03 + heard * .035) * calm : 0) + (p.bow ?? 0) * .30 * calm;
    const roll = Math.sin(t * .37) * .02 * calm + (listening ? (.12 + .01 * p.strain) * calm : 0) + (musing ? mu.roll * calm : 0) + (g.roll || 0) * calm + p.curious * .15 * calm + p.excited * Math.sin(t * 6.5) * .05 * calm + (speaking ? Math.sin(t * .73) * .025 * calm : 0);
    p.yaw = ease(p.yaw, yaw, 3.2, dt); p.pitch = ease(p.pitch, pitch, 5, dt); p.roll = ease(p.roll, roll, 3, dt);
    p.brow = ease(p.brow, (listening ? .45 + heard * .25 : 0) + (musing ? mu.brow : thinking ? .35 : .22) + p.nod * 2.2 + this.insight * .7 + (g.brow || 0) + p.excited * .9 + p.curious * .45, 8, dt);
    p.smile = ease(p.smile, off ? 0 : speaking ? .95 + p.excited * .35 + p.curious * .12 : thinking ? .35 : listening ? .8 : 1.05, 3, dt);

    u.uTime.value = t; u.uLevel.value = m.level;
    u.uThink.value = ease(u.uThink.value, thinking && this.whole && !this.calm && !this.person ? 1 : 0, 2.4, dt);
    u.uListen.value = ease(u.uListen.value, listening ? .45 + this.micLevel * 1.4 : 0, 8, dt);
    u.uDim.value = ease(u.uDim.value, off ? 1 : 0, 2, dt); this.space.uniforms.uDim.value = u.uDim.value;
    this._form(dt);
    this.cavity.material.uniforms.uGlow.value = .06 + m.level * .55;
    this.breath = Math.sin(t * 1.35) * calm;
  }

  /** Come together, or apart, towards `form`; never faster than the eye can follow. */
  _form(dt) {
    const u = this.uniforms, at = u.uAssemble.value, gap = this.form - at;
    u.uAssemble.value = at + clamp(gap, -dt / 2, dt / 2.6);
    this.churn = ease(this.churn ?? .12, Math.abs(gap) > .002 || this.state === 'loading' && !this.whole ? .75 : .12, 1.5, dt);
    u.uSwirl.value += this.churn * dt;
    u.uFlash.value = Math.max(0, u.uFlash.value - dt / 1.5);
    if (!this.whole && u.uAssemble.value > .995) { this.whole = true; if (!this.calm) u.uFlash.value = 1; }
    else if (this.whole && u.uAssemble.value < .97) this.whole = false;
  }

  _deform() {
    const { rest, now, w, tags, pose: p, mouth: m, MY, EX, EY } = this;
    const n = rest.length / 3;
    const jaw = m.open * .215 + m.teeth * .035 + m.round * .05, cj = Math.cos(jaw), sj = Math.sin(jaw);
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cx = Math.cos(p.pitch), sx = Math.sin(p.pitch), cz = Math.cos(p.roll), sz = Math.sin(p.roll);
    // Rotation Rz * Ry * Rx about the top of the neck.
    const R = [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
      sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
    this.R = R;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      let x = rest[o], y = rest[o + 1], z = rest[o + 2];
      if (this.body[i]) {
        const hang = w.cape[i] * (this.calm ? .25 : 1);
        if (hang) {                                  // a breeze; a raised hand lets it fly
          const t = this.time, fly = 1 + 1.4 * (p.rise ?? 0) + .8 * p.excited;
          z += hang * fly * (.075 * Math.sin(t * 1.5 - y * 2.1 + x * 2.6) + .035 * Math.sin(t * 2.7 - y * 3.4 - x * 4.1) - .05 * (fly - 1));
          x += hang * fly * (.050 * Math.sin(t * 1.1 - y * 1.8) + Math.sign(x) * .06 * (fly - 1));
        }
        z += w.chest[i] * this.breath * .018; y += this.breath * .010 * smooth(-3.2, -2, y);
        now[o] = x; now[o + 1] = y; now[o + 2] = z; continue;
      }
      const lips = w.lips[i], inner = w.inner[i];
      if (inner) {                                   // the sculpt's lips are parted: bring them together
        const meet = MY + (1 - w.upper[i]) * -.001;
        y += (meet - y) * inner * (tags[i].startsWith('lip:in') ? 1 : .55);
        z -= m.press * .035 * inner;
      }
      if (lips > .01) {
        const wide = m.wide * .17 - m.round * .40 + p.smile * .05;
        x *= 1 + wide * lips;
        x += p.skew * .030 * lips;
        z += (m.round * .075 - m.wide * .018 - m.press * .012) * lips;
        y += w.upper[i] * (m.teeth * .020 + m.open * .012 + m.round * .008);
        if (tags[i].endsWith(':l')) y -= m.teeth * .016 + m.round * .020;
      }
      y += w.corner[i] * (p.smile * .058 + m.wide * .012 - m.open * .01);
      y += w.cheek[i] * (p.smile * .026 + m.wide * .012);
      if (w.brow[i]) {                               // both brows, one brow, or drawn together
        const inner = Math.exp(-(((Math.abs(x) - .11) / .12) ** 2));
        y += w.brow[i] * (p.brow + Math.sign(x) * p.quirk * .8 - p.furrow * inner * .9) * .045;
        x *= 1 - w.brow[i] * inner * p.furrow * .10;
      }
      if (w.lid[i]) {
        const s = clamp((Math.abs(x) - EX) / (.132 * (1 + this.eye.wide)), -1, 1), closed = EY - .036 * Math.pow(1 - s * s, .8) + .014 * s;
        const shut = clamp(p.blink - p.gy * .06, 0, 1);
        y += (closed - y) * w.lid[i] * shut; z += .012 * w.lid[i] * shut;
      }
      if (w.jaw[i]) {                                // the jaw swings about the ears
        const dy = y + .20, dz = z + .02, k = w.jaw[i];
        y += (dy * cj - dz * sj - dy) * k; z += (dy * sj + dz * cj - dz) * k;
      }
      const h = w.head[i];
      this._turn(now, o, x, y, z, h);
    }
    const pos = this.geometry.attributes.position, a = pos.array, cen = this.geometry.attributes.aCenter, c = cen.array, T = this.tri;
    for (let t = 0; t < T.length; t += 3) {
      const A = T[t] * 3, B = T[t + 1] * 3, C = T[t + 2] * 3, o = t * 3;
      for (let k = 0; k < 3; k++) {
        a[o + k] = now[A + k]; a[o + 3 + k] = now[B + k]; a[o + 6 + k] = now[C + k];
        c[o + k] = c[o + 3 + k] = c[o + 6 + k] = (now[A + k] + now[B + k] + now[C + k]) / 3;
      }
    }
    pos.needsUpdate = true; cen.needsUpdate = true;
    if (this.person) this._normals();
    this._mouthFollow();
    if (this.brows) this._browsFollow();
    this.shut.value = smooth(.55, .85, p.blink);
    const v = [0, 0, 0];
    for (const eye of this.eyes) {
      const e = eye.userData.home;
      this._turn(v, 0, e.x, e.y, e.z, 1);
      eye.position.set(v[0], v[1], v[2]);
      eye.rotation.set(0, 0, 0);
      eye.setRotationFromMatrix(new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1));
      eye.userData.look.visible = p.blink < .88;
      eye.userData.look.rotation.set(-p.gy * .32, p.gx * .42 - p.yaw * .5, 0);
      const lit = smooth(.93, 1, this.uniforms.uAssemble.value);     // they ignite last
      eye.visible = lit > 0;
      eye.userData.look.scale.setScalar(.01 + .99 * lit);
      const dim = 1 - .6 * this.uniforms.uDim.value;
      eye.userData.gem.material.color.setScalar(dim * (1 + .25 * this.mouth.level));
    }
  }

  /** Smooth normals of the skin as it is now. */
  _normals() {
    const { now, tri: T, normals: N } = this, at = this.geometry.attributes.aSmooth, a = at.array;
    N.fill(0);
    for (let t = 0; t < T.length; t += 3) {
      const A = T[t] * 3, B = T[t + 1] * 3, C = T[t + 2] * 3;
      const ux = now[B] - now[A], uy = now[B + 1] - now[A + 1], uz = now[B + 2] - now[A + 2];
      const vx = now[C] - now[A], vy = now[C + 1] - now[A + 1], vz = now[C + 2] - now[A + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      N[A] += x; N[A + 1] += y; N[A + 2] += z; N[B] += x; N[B + 1] += y; N[B + 2] += z; N[C] += x; N[C + 1] += y; N[C + 2] += z;
    }
    for (let i = 0; i < T.length; i++) {
      const o = T[i] * 3, x = N[o], y = N[o + 1], z = N[o + 2], l = Math.sqrt(x * x + y * y + z * z) || 1;
      a[i * 3] = x / l; a[i * 3 + 1] = y / l; a[i * 3 + 2] = z / l;
    }
    at.needsUpdate = true;
  }

  _turn(out, o, x, y, z, h) {
    const R = this.R, py = -1.12, pz = -.22, dy = y - py, dz = z - pz;
    out[o] = x + (R[0] * x + R[1] * dy + R[2] * dz - x) * h;
    out[o + 1] = y + (R[3] * x + R[4] * dy + R[5] * dz - dy) * h;
    out[o + 2] = z + (R[6] * x + R[7] * dy + R[8] * dz - dz) * h;
  }

  _mouthFollow() {
    const now = this.now, L = this.mouthLoop, n = L.length, R = this.R;
    const pos = this.cavity.geometry.attributes.position, a = pos.array;
    let mx = 0, my = 0, mz = 0;
    for (const i of L) { mx += now[i * 3] / n; my += now[i * 3 + 1] / n; mz += now[i * 3 + 2] / n; }
    const back = [-R[2], -R[5], -R[8]];              // into the head
    L.forEach((i, k) => {
      const x = now[i * 3], y = now[i * 3 + 1], z = now[i * 3 + 2], q = (n + k) * 3;
      a[k * 3] = x + back[0] * .006; a[k * 3 + 1] = y + back[1] * .006; a[k * 3 + 2] = z + back[2] * .006;
      a[q] = mx + (x - mx) * 1.02 + back[0] * .13; a[q + 1] = my + (y - my) * 1.02 + back[1] * .13; a[q + 2] = mz + (z - mz) * 1.02 + back[2] * .13;
    });
    const e = 2 * n * 3;
    a[e] = mx + back[0] * .24; a[e + 1] = my + back[1] * .24; a[e + 2] = mz + back[2] * .24;
    pos.needsUpdate = true;
    // Upper teeth hang from the upper lip, just behind it.
    const tp = this.teeth.geometry.attributes.position, b = tp.array, U = this.mouthUp, m = U.length;
    const show = clamp(this.mouth.open * 1.6 + this.mouth.teeth * 1.2 + this.mouth.wide - this.mouth.round * 1.2 - .1, 0, 1);
    const drop = .036 * show;
    U.forEach((i, k) => {
      const f = 1 - Math.abs(k / (m - 1) * 2 - 1) ** 3;
      for (let j = 0; j < 3; j++) {
        const base = now[i * 3 + j] + back[j] * .035;
        b[k * 3 + j] = base + R[j * 3 + 1] * .004;
        b[(m + k) * 3 + j] = base - R[j * 3 + 1] * drop * f;
      }
    });
    tp.needsUpdate = true;
    this.teeth.visible = show > .02 && this.uniforms.uAssemble.value > .95;
  }

  dispose() { this.stop(); this.renderer.dispose(); }
}
