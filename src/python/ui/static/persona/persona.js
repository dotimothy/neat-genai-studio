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
import { Space } from './space.js';

// The Neat mark's facets: [light half, dark half] of each point of the star.
const MARK = {
  up: ['#c0e8db', '#2a9c4f'], left: ['#5998dd', '#12202b'],
  right: ['#a4cc2d', '#12202b'], down: ['#d1cee6', '#d26728'],
};
// On skin the deep halves are lifted: a face needs its shadow side to read.
const SKIN = { up: ['#c0e8db', '#5cc7a0'], left: ['#5998dd', '#3a78c9'], right: ['#a4cc2d', '#4bb58a'], down: ['#d1cee6', '#d26728'] };
const REGION = { SKIN: 0, HAIR: 1, LIPS: 2, NECK: 3, BODY: 4, BROW: 5, LID: 6 };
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
  attribute vec4 aRand; attribute float aKind;
  uniform float uTime, uThink, uAssemble, uDrift;
  varying vec3 vColor, vBary, vView, vAt; varying float vDist, vKind, vFade, vRand;
  mat3 spin(vec3 a, float t) {
    float c = cos(t), s = sin(t), k = 1. - c;
    return mat3(c + a.x*a.x*k, a.y*a.x*k + a.z*s, a.z*a.x*k - a.y*s,
                a.x*a.y*k - a.z*s, c + a.y*a.y*k, a.z*a.y*k + a.x*s,
                a.x*a.z*k + a.y*s, a.y*a.z*k - a.x*s, c + a.z*a.z*k);
  }
  void main() {
    vec3 p = position, axis = normalize(aRand.xyz - .5 + 1e-3);
    // Below the chest the body comes apart into loose shards.
    float loose = smoothstep(-2.35, -3.3, aCenter.y + (aRand.x - .5) * .55);
    // Thinking lifts shards off the crown.
    float crown = smoothstep(.45, 1.05, aCenter.y - aCenter.z * .25) * step(.35, aRand.y);
    float think = uThink * crown * (.55 + .45 * sin(uTime * (.7 + aRand.z) + aRand.w * 6.283));
    // Assembly: shards fly in, chest first.
    float order = smoothstep(-3.2, 1.1, aCenter.y) * .55 + aRand.w * .25;
    float here = smoothstep(0., .45, uAssemble * 1.25 - order);
    float away = 1. - here;
    float turn = away * 5. * (aRand.x - .3) + think * 1.6 * (aRand.x - .5)
               + loose * (uDrift * sin(uTime * .5 + aRand.y * 6.283) * .5 + aRand.z - .5);
    vec3 q = spin(axis, turn) * (p - aCenter) * (1. - .85 * loose) * mix(.25, 1., here) * (1. - .25 * think);
    p = aCenter + q;
    p += aNormal * (think * .30 + away * (1.2 + aRand.y * 1.6));
    p += loose * vec3((aRand.x - .5) * .5, -.12 - .35 * aRand.y + uDrift * .06 * sin(uTime * .6 + aRand.x * 9.), (aRand.z - .5) * .4);
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    vView = mv.xyz; vAt = aCenter; vColor = aColor; vBary = aBary; vKind = aKind; vRand = aRand.w;
    vDist = distance(aCenter, vec3(0., -.565, .75));
    vFade = here * (1. - smoothstep(.75, 1., loose));
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform float uTime, uLight, uThink, uListen, uDim, uHollow; uniform float uWave[${WAVE}];
  uniform vec4 uSpark[${SPARKS}];
  uniform vec3 uVoice, uSeam, uRim;
  varying vec3 vColor, vBary, vView, vAt; varying float vDist, vKind, vFade, vRand;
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
    vec3 c = vColor * (.07 + 1.02 * k * k * (1.6 - .6 * k) + .20 * f + .25 * uLight);
    c += spec * .30 * mix(vec3(1.), vColor * 1.6, .78);
    c += rim * uRim * (.45 + .4 * max(dot(n, back), 0.));
    // Seams between shards: a hairline at rest, lit by the voice as it travels
    // from the mouth through the body.
    vec3 w = fwidth(vBary), e = smoothstep(vec3(0.), w * 1.25, vBary);
    float seam = 1. - min(min(e.x, e.y), e.z);
    float heard = wave(vDist) * exp(-vDist * .42);
    float quiet = vKind < .5 || vKind > 1.5 && vKind < 2.5 || vKind > 4.5 ? .16 : .55;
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
    this._rig(bust);
    this._skin(bust);
    this._mouthInside();
    this._eyes();
    this._thoughts();
    this._arms();
    this.space = new Space(noise(505), this.calm);
    this.scene.add(this.space.mesh);
    this.setTheme('dark');
    this.resize();
    this._frame = this._frame.bind(this);
  }

  // ---- rig: per-vertex weights derived from the sculpt ----------------------
  _rig(bust) {
    const n = bust.positions.length / 3;
    this.rest = Float32Array.from(bust.positions, (x) => x / 1000);
    this.now = Float32Array.from(this.rest);
    this.tags = bust.tag.map((i) => bust.tags[i]);
    this.MY = bust.mouth.y; this.EX = bust.eye.x; this.EY = bust.eye.y;
    const w = this.w = { jaw: new Float32Array(n), lips: new Float32Array(n), inner: new Float32Array(n),
      corner: new Float32Array(n), upper: new Float32Array(n), brow: new Float32Array(n),
      lid: new Float32Array(n), cheek: new Float32Array(n), head: new Float32Array(n), chest: new Float32Array(n) };
    const torsoFrom = this.tags.length && bust.region.length;     // body vertices are marked below
    const body = new Uint8Array(n);
    for (let t = 0; t < torsoFrom; t++) {
      if (bust.region[t] === REGION.BODY) for (let k = 0; k < 3; k++) body[bust.triangles[t * 3 + k]] = 1;
    }
    this.body = body;
    for (let i = 0; i < n; i++) {
      const x = this.rest[i * 3], y = this.rest[i * 3 + 1], z = this.rest[i * 3 + 2], tag = this.tags[i];
      if (body[i]) { w.chest[i] = smooth(-3.1, -2.3, y) * smooth(-.6, .3, z); continue; }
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

  // ---- skin: one flat triangle per shard, coloured like the mark --------------
  _skin(bust) {
    const T = bust.triangles, count = T.length / 3, rnd = noise(4242);
    this.tri = Uint16Array.from(T);
    const attr = (size) => new Float32Array(count * 3 * size);
    const pos = attr(3), color = attr(3), bary = attr(3), center = attr(3), normal = attr(3), rand = attr(4), kind = attr(1);
    const ink = new THREE.Color('#0d1a22'), c = new THREE.Color(), tint = new THREE.Color();
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3(), M = new THREE.Vector3();
    const at = (v, i) => v.fromArray(this.rest, i * 3);
    for (let t = 0; t < count; t++) {
      at(A, T[t * 3]); at(B, T[t * 3 + 1]); at(C, T[t * 3 + 2]);
      M.copy(A).add(B).add(C).divideScalar(3);
      N.crossVectors(B.clone().sub(A), C.clone().sub(A)).normalize();
      const r = [rnd(), rnd(), rnd(), rnd()], region = bust.region[t];
      this._shade(c, tint, ink, region, M, N, r);
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3;
        c.toArray(color, o); M.toArray(center, o); N.toArray(normal, o);
        bary[o + k] = 1;
        rand.set(r, (t * 3 + k) * 4);
        kind[t * 3 + k] = region;
      }
    }
    const g = this.geometry = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    for (const [name, data, size] of [['aColor', color, 3], ['aBary', bary, 3], ['aCenter', center, 3],
      ['aNormal', normal, 3], ['aRand', rand, 4], ['aKind', kind, 1]]) g.setAttribute(name, new THREE.BufferAttribute(data, size));
    this.uniforms = {
      uTime: { value: 0 }, uThink: { value: 0 }, uAssemble: { value: this.calm ? 1 : 0 }, uDrift: { value: this.calm ? 0 : 1 },
      uHollow: { value: 1 }, uLevel: { value: 0 }, uLight: { value: 0 }, uListen: { value: 0 }, uDim: { value: 0 }, uWave: { value: this.wave },
      uSpark: { value: Array.from({ length: SPARKS }, () => new THREE.Vector4(0, 0, 0, -1)) },
      uVoice: { value: new THREE.Color('#37e0cb') }, uSeam: { value: new THREE.Color('#05090c') }, uRim: { value: new THREE.Color('#7fd8ff') },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG,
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
      [REGION.SKIN]: ['#4f8f9c', .74, .86], [REGION.HAIR]: ['#0f2a33', .90, .72], [REGION.LIPS]: ['#c98880', 1, .0],
      [REGION.NECK]: ['#2c5f6e', .8, .8], [REGION.BODY]: ['#0e222b', 1.15, .72], [REGION.BROW]: ['#17343d', 1, .1],
      [REGION.LID]: ['#2f6673', .9, .5],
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
    c.lerp(tint.set(tone[0]), own);
    if (region === REGION.LIPS) c.set(tone[0]).multiplyScalar(M.y > this.MY ? .62 : .92);
    // A few shards keep the pure colour, like glints.
    if (r[3] > .9 && (region === REGION.BODY || region === REGION.HAIR)) c.set(MARK[pull.sort((a, b) => b[1] - a[1])[0][0]][0]);
    c.lerp(ink, region === REGION.HAIR || region === REGION.BODY ? r[0] * .35 : skin ? r[0] * .08 : 0);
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
      side: THREE.DoubleSide, uniforms: { uGlow: { value: 0 }, uVoice: this.uniforms.uVoice, uAssemble: this.uniforms.uAssemble },
      vertexShader: 'attribute vec3 color; varying float d; void main(){ d = color.r; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform float uGlow, uAssemble; uniform vec3 uVoice; varying float d; void main(){ if (uAssemble < .95) discard; vec3 c = vec3(.012,.012,.016) + uVoice * d * d * uGlow; gl_FragColor = vec4(c,1.);\n#include <colorspace_fragment>\n}',
    }));
    this.cavity.frustumCulled = false;
    const m = this.mouthUp.length, tp = new Float32Array(m * 2 * 3), ti = [];
    for (let i = 1; i < m - 2; i++) ti.push(i, m + i, i + 1, i + 1, m + i, m + i + 1);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tg.setIndex(ti);
    this.teeth = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: '#b9d6d2', side: THREE.DoubleSide }));
    this.teeth.frustumCulled = false;
    this.root.add(this.cavity, this.teeth);
  }

  // ---- eyes: dark facets with a small Neat star for an iris ------------------
  _eyes() {
    this.eyes = [-1, 1].map((sx) => {
      let z = 0, n = 0;
      this.tags.forEach((t, i) => { if (t.startsWith('eye:in') && this.rest[i * 3] * sx > 0) { z += this.rest[i * 3 + 2]; n++; } });
      const eye = new THREE.Group();
      const r = .150;
      eye.userData.home = new THREE.Vector3(sx * this.EX, this.EY + .010, z / n - r - .022);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), new THREE.MeshBasicMaterial({ color: '#06151b' }));
      // Behind it, so a turned head never shows the inside of the skull.
      const socket = new THREE.Mesh(new THREE.CircleGeometry(.19, 20), ball.material);
      socket.position.set(-sx * .035, 0, -.045); socket.scale.y = .62;
      const star = new THREE.Group();
      const long = .046, short = .014, pts = [];
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, q = i % 2 ? short : long; pts.push([Math.sin(a) * q, Math.cos(a) * q]); }
      const cols = ['#2a9c4f', '#a4cc2d', '#4f7f1f', '#d26728', '#d1cee6', '#2b5f9c', '#5998dd', '#c0e8db'];
      const pos = [], col = [], c = new THREE.Color();
      for (let i = 0; i < 8; i++) {
        const a = pts[i], b = pts[(i + 1) % 8];
        pos.push(0, 0, .012, b[0], b[1], 0, a[0], a[1], 0);
        c.set(cols[i]).lerp(new THREE.Color('#ffffff'), .35);
        for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      // The iris is light, not an eyeball: bright at the rim, soft at the centre.
      const iris = new THREE.Mesh(new THREE.CircleGeometry(.074, 32), new THREE.ShaderMaterial({
        transparent: true, uniforms: { uVoice: this.uniforms.uVoice, uDim: this.uniforms.uDim, uLevel: this.uniforms.uLevel },
        vertexShader: 'varying vec2 q; void main(){ q = position.xy / .074; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: 'uniform vec3 uVoice; uniform float uDim, uLevel; varying vec2 q; void main(){ float r = length(q); float ring = smoothstep(.35,.86,r) * smoothstep(1.,.90,r); vec3 c = mix(uVoice, vec3(1.), .25) * (.16 + ring * (.85 + .5 * uLevel)) * (1. - .75 * uDim); gl_FragColor = vec4(c, smoothstep(1.,.93,r));\n#include <colorspace_fragment>\n}',
      }));
      iris.position.z = r + .001;
      const gem = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      gem.position.z = r + .004;
      star.add(iris, gem);
      eye.add(socket, ball, star);
      eye.userData.look = star; eye.userData.gem = gem; eye.userData.iris = iris;
      this.root.add(eye);
      return eye;
    });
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
      const n = pos.length / 9, at = {}, region = part === 'sleeve' ? REGION.BODY : REGION.SKIN;
      for (const k in names) at[k] = new Float32Array(n * 3 * names[k]);
      for (let t = 0; t < n; t++) {
        const [a, b, d] = [0, 3, 6].map((o) => new THREE.Vector3().fromArray(pos, t * 9 + o));
        const mid = a.clone().add(b).add(d).divideScalar(3), nor = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
        const r = [rnd(), rnd(), rnd(), rnd()];
        this._shade(c, tint, ink, region, mid, nor, r);
        for (let k = 0; k < 3; k++) {
          const o = t * 9 + k * 3;
          c.toArray(at.aColor, o); mid.toArray(at.aCenter, o); nor.toArray(at.aNormal, o);
          at.aBary[o + k] = 1; at.aRand.set(r, (t * 3 + k) * 4); at.aKind[t * 3 + k] = region;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      for (const k in names) g.setAttribute(k, new THREE.BufferAttribute(at[k], names[k]));
      return g;
    };
    const none = { value: Array.from({ length: SPARKS }, () => new THREE.Vector4(0, 0, 0, -1)) };
    this.arms = [1, -1].map((side) => {
      const shown = { value: 0 };
      const arm = new Arm(side, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
        uniforms: { ...this.uniforms, uAssemble: shown, uThink: still, uHollow: still, uSpark: none } }), skin, rnd);
      arm.uniform = shown;
      this.root.add(arm.root);
      return arm;
    });
    this.act = null;                                 // {name, until}
  }
  /** Play a gesture (see gestures.js) for a while. */
  gesture(name, seconds = 2.6) { if (GESTURES[name]) this.act = { name, until: this.time + seconds }; }
  /** 'present', 'curious', 'excited' or '': how the current sentence is said. */
  setMood(mood) { this.mood = mood; }
  /** Make room for a picture: 'left' of it, 'under' it, or '' for centre stage. */
  stand(place) { this.place = place; }
  _gesture(dt) {
    if (this.state === 'speaking') this.spokeAt = this.time;
    else if (this.mood && this.time - (this.spokeAt ?? 0) > 9) this.mood = '';
    const p = this.pose, can = this.state === 'speaking' || this.state === 'idle';
    p.curious = ease(p.curious, can && this.mood === 'curious' ? 1 : 0, 5, dt);
    p.excited = ease(p.excited, this.state === 'speaking' && this.mood === 'excited' ? 1 : 0, 6, dt);
    const s = this.state, t = this.time, speaking = s === 'speaking';
    if (this.act && t > this.act.until) this.act = null;
    if (speaking && !this.act && !this.calm && this.mouth.level > .1) this.gesture(gestureFor('', this.lastAct, this.mood || 'present', this.rand), 1.8 + this.rand() * 1.6);
    if (this.act) this.lastAct = this.act.name;
    // Having asked something, it waits for the answer, hand on chin.
    let g = this.act ? GESTURES[this.act.name] : s === 'idle' && this.mood === 'curious' ? GESTURES.wonder : {};
    if (s === 'listening') g = { left: 'hark' };
    else if (s === 'thinking') g = { right: this.muse.hand || 'chin' };
    else if (s === 'offline' || s === 'loading' || (this.calm && !g.left && !g.right)) g = {};
    // While it talks, a hand that is not needed waits below; otherwise it comes apart.
    const wait = speaking && !this.calm, beat = wait ? Math.min(1, this.pose.nod * 5 + p.excited * Math.abs(Math.sin(t * 8)) * .7) : 0;
    const loud = s === 'listening' ? Math.min(1, this.micLevel * 2.2) : 0;
    const sway = this.calm ? 0 : g.sway ? g.sway[0] * Math.sin(t * g.sway[1]) : s === 'listening' ? -.05 * Math.sin(t * 2.1) * this.pose.strain - loud * .05 : .025 * Math.sin(t * 1.7);
    ['left', 'right'].forEach((side, i) => {
      const arm = this.arms[i];
      arm.update(dt, g[side] || (wait || s !== 'idle' ? 'low' : this.arms[i].last), { show: !!g[side] || wait, beat, sway, room: this.room + (i ? -1 : 1) * this.root.position.x });
      if (g[side]) arm.last = g[side];
      arm.uniform.value = arm.shown;
    });
    return g;
  }
  /** Straining to hear: lean in and turn an ear to it. */
  _hark(dt, listening) {
    const p = this.pose, calm = this.calm ? .3 : 1, loud = Math.min(1, this.micLevel * 2.2);
    // Quiet voices make it try harder; a clear one makes it nod along.
    p.strain = ease(p.strain, listening ? 1 - loud : 0, listening ? 2.2 : 6, dt);
    p.lean = ease(p.lean, listening ? .72 + .28 * p.strain : 0, 4.5, dt);
    // Curiosity leans in as well, and excitement cannot keep still.
    const near = p.lean + p.curious * .45 + p.excited * .25;
    this.root.position.set(p.lean * .16 * calm, (Math.abs(Math.sin(this.time * 6.5)) * .07 * p.excited - near * .16) * calm, near * 1.5 * calm);
    this.root.rotation.set(p.lean * .07 * calm, 0, 0);
    p.aside = ease(p.aside, this.place === 'left' ? 1 : 0, 3.6, dt);
    p.under = ease(p.under, this.place === 'under' ? 1 : 0, 3.6, dt);
    // Step back as far as the space that is left asks for.
    const d = this.camera.position.z, half = this.view, k = 1 + (Math.max(1, 3.1 / (.84 * half)) - 1) * p.aside + .45 * p.under;
    this.root.position.x -= .585 * half * k * p.aside;
    this.root.position.y -= 1.75 * p.under;
    this.root.position.z -= (k - 1) * d;
    return loud;
  }

  // ---- public controls --------------------------------------------------------
  setState(state) {
    if (state === this.state) return;
    if (state === 'thinking') { this.muse = MUSE[0]; this.museUntil = this.time + 1.3; this.haloToMouth = false; }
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
    const off = s === 'offline';
    // In thought: hold one for a moment, then move to another.
    if (musing && t > this.museUntil) {
      this.muse = MUSE.filter((x) => x !== this.muse)[Math.floor(this.rand() * (MUSE.length - 1))];
      this.museUntil = t + 1.1 + this.rand() * 1.3;
    }
    const mu = this.muse;
    const hark = { quirk: -.9 * p.strain, furrow: .5 * p.strain, skew: .3 };
    for (const k of MUSING) p[k] = ease(p[k], musing ? mu[k] : listening ? hark[k] || 0 : k === 'quirk' ? p.curious * .9 : 0, musing || listening ? 7 : 14, dt);
    if (!speaking) { m.round = Math.max(m.round, p.purse); m.press = Math.max(m.press, p.press); m.open = Math.max(m.open, p.part); }
    this.insight = ease(this.insight, 0, 3.2, dt);
    const heard = this._hark(dt, listening), g = this._gesture(dt);
    this.space.update(dt, t, s, m.level + p.excited * .8);
    if (listening) { m.open = Math.max(m.open, .10 + heard * .16); m.round = Math.max(m.round, .20 * p.strain); }
    this._think(dt, musing);
    // Blink, more often while speaking.
    if (this.blinkAt < 0 && t > this.nextBlink) this.blinkAt = t;
    let blink = 0;
    if (this.blinkAt >= 0) {
      const q = (t - this.blinkAt) / .17;
      blink = q < 1 ? Math.sin(Math.PI * Math.min(1, q)) ** .6 : 0;
      if (q >= 1) { this.blinkAt = -1; this.nextBlink = t + 1.6 + this.rand() * (speaking ? 2.4 : 4.2); }
    }
    p.lids = ease(p.lids ?? 0, off ? .95 : p.excited > .3 ? 0 : listening ? .02 + .24 * p.strain : musing ? mu.lids : .12, musing ? 8 : 4, dt);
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
    if (listening) { gx = -.36 * calm; gy = .05; }     // the ear is turned, the eyes stay on the speaker
    if (off) { gx = 0; gy = -.5; }
    p.gx = ease(p.gx, gx, 14, dt); p.gy = ease(p.gy, gy, 14, dt);

    // Head: slow sway, a nod on stressed syllables, a tilt while listening.
    p.nodSrc = ease(p.nodSrc ?? 0, m.level, 3, dt);
    const stress = Math.max(0, m.level - p.nodSrc);
    p.nod = ease(p.nod, stress, 9, dt);
    const yaw = this.pointer.x * .16 + Math.sin(t * .43) * .05 * calm + (listening ? (.46 + .10 * p.strain) * calm : musing ? (mu.yaw * (1 - p.aside) + .42 * p.aside) * calm : thinking ? .16 : 0) + (speaking ? Math.sin(t * .91) * .06 * calm + (g.look || 0) * .22 * calm : 0);
    const pitch = -this.pointer.y * .07 + Math.sin(t * .61) * .02 * calm + (musing ? mu.pitch * calm : thinking ? -.10 : 0) + (off ? .20 : 0) + (p.nod * .16 + this.insight * .10) * calm + (listening ? (.03 + heard * .13) * calm : 0);
    const roll = Math.sin(t * .37) * .02 * calm + (listening ? (.17 + .07 * p.strain) * calm : 0) + (musing ? mu.roll * calm : 0) + (g.roll || 0) * calm + p.curious * .15 * calm + p.excited * Math.sin(t * 6.5) * .05 * calm + (speaking ? Math.sin(t * .73) * .025 * calm : 0);
    p.yaw = ease(p.yaw, yaw, 3.2, dt); p.pitch = ease(p.pitch, pitch, 5, dt); p.roll = ease(p.roll, roll, 3, dt);
    p.brow = ease(p.brow, (listening ? .5 + heard * 1.0 : 0) + (musing ? mu.brow : thinking ? .35 : 0) + p.nod * 2.2 + this.insight * .7 + (g.brow || 0) + p.excited * .9 + p.curious * .45, 8, dt);
    p.smile = ease(p.smile, off ? 0 : speaking ? .22 + p.excited * .85 + p.curious * .12 : thinking ? .05 : .38, 3, dt);

    u.uTime.value = t; u.uLevel.value = m.level;
    u.uThink.value = ease(u.uThink.value, thinking && !this.calm ? 1 : 0, 2.4, dt);
    u.uListen.value = ease(u.uListen.value, listening ? .45 + this.micLevel * 1.4 : 0, 8, dt);
    u.uDim.value = ease(u.uDim.value, off ? 1 : 0, 2, dt); this.space.uniforms.uDim.value = u.uDim.value;
    u.uAssemble.value = Math.min(1, u.uAssemble.value + dt / 2.1);
    this.cavity.material.uniforms.uGlow.value = .06 + m.level * .55;
    this.breath = Math.sin(t * 1.35) * calm;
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
      y += w.corner[i] * (p.smile * .042 + m.wide * .012 - m.open * .01);
      y += w.cheek[i] * (p.smile * .018 + m.wide * .012);
      if (w.brow[i]) {                               // both brows, one brow, or drawn together
        const inner = Math.exp(-(((Math.abs(x) - .11) / .12) ** 2));
        y += w.brow[i] * (p.brow + Math.sign(x) * p.quirk * .8 - p.furrow * inner * .9) * .045;
        x *= 1 - w.brow[i] * inner * p.furrow * .10;
      }
      if (w.lid[i]) {
        const s = clamp((Math.abs(x) - EX) / .132, -1, 1), closed = EY - .036 * Math.pow(1 - s * s, .8) + .014 * s;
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
    this._mouthFollow();
    const v = [0, 0, 0];
    for (const eye of this.eyes) {
      const e = eye.userData.home;
      this._turn(v, 0, e.x, e.y, e.z, 1);
      eye.position.set(v[0], v[1], v[2]);
      eye.rotation.set(0, 0, 0);
      eye.setRotationFromMatrix(new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1));
      eye.userData.look.visible = p.blink < .88;
      eye.userData.look.rotation.set(-p.gy * .32, p.gx * .42 - p.yaw * .5, 0);
      eye.visible = this.uniforms.uAssemble.value > .95;
      const dim = 1 - .6 * this.uniforms.uDim.value;
      eye.userData.gem.material.color.setScalar(dim * (1 + .25 * this.mouth.level));
    }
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
