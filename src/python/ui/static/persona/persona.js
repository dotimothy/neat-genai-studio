/* The Studio's persona: a bust whose skin is Neat shards, drawn with three.js.
 *
 * bust.json holds the sculpt (see scripts/persona/build_bust.mjs). This file
 * rigs it (jaw, lips, eyelids, brows, head), shades it with the facets of the
 * Neat mark, and animates it. It knows nothing about the page: stage.js tells it
 * the state and hands it a function that returns the mouth shape right now.
 */
import * as THREE from 'three';

// The Neat mark's facets: [light half, dark half] of each point of the star.
const MARK = {
  up: ['#c0e8db', '#2a9c4f'], left: ['#5998dd', '#12202b'],
  right: ['#a4cc2d', '#12202b'], down: ['#d1cee6', '#d26728'],
};
// On skin the deep halves are lifted: a face needs its shadow side to read.
const SKIN = { up: ['#c0e8db', '#5cc7a0'], left: ['#5998dd', '#3a78c9'], right: ['#a4cc2d', '#4bb58a'], down: ['#d1cee6', '#d26728'] };
const REGION = { SKIN: 0, HAIR: 1, LIPS: 2, NECK: 3, BODY: 4, BROW: 5, LID: 6 };
const WAVE = 48;                       // voice history that ripples over the body

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (now, to, rate, dt) => now + (to - now) * (1 - Math.exp(-rate * dt));

const VERT = /* glsl */`
  attribute vec3 aColor; attribute vec3 aBary; attribute vec3 aCenter; attribute vec3 aNormal;
  attribute vec4 aRand; attribute float aKind;
  uniform float uTime, uThink, uAssemble, uDrift, uLevel;
  varying vec3 vColor, vBary, vView; varying float vDist, vKind, vFade, vRand;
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
    vView = mv.xyz; vColor = aColor; vBary = aBary; vKind = aKind; vRand = aRand.w;
    vDist = distance(aCenter, vec3(0., -.565, .75));
    vFade = here * (1. - smoothstep(.75, 1., loose));
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform float uTime, uLight, uThink, uListen, uDim; uniform float uWave[${WAVE}];
  uniform vec3 uVoice, uSeam, uRim;
  varying vec3 vColor, vBary, vView; varying float vDist, vKind, vFade, vRand;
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
    // Listening: a slow glint climbs the figure.
    float band = exp(-pow((fract(uTime * .32) * 5. - 3.6 - vView.y - 1.) * 2.2, 2.));
    c += uListen * band * uVoice * (.10 + .5 * seam);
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
    this.pose = { yaw: 0, pitch: 0, roll: 0, brow: 0, smile: 0, blink: 0, gx: 0, gy: 0, nod: 0 };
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
    this.restCenter = Float32Array.from(center);
    this.uniforms = {
      uTime: { value: 0 }, uThink: { value: 0 }, uAssemble: { value: this.calm ? 1 : 0 }, uDrift: { value: this.calm ? 0 : 1 },
      uLevel: { value: 0 }, uLight: { value: 0 }, uListen: { value: 0 }, uDim: { value: 0 }, uWave: { value: this.wave },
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
      eye.add(ball, star);
      eye.userData.look = star; eye.userData.gem = gem; eye.userData.iris = iris;
      this.root.add(eye);
      return eye;
    });
  }

  // ---- public controls --------------------------------------------------------
  setState(state) { this.state = state; }
  setTheme(theme) {
    const light = theme === 'light', u = this.uniforms;
    u.uLight.value = light ? 1 : 0;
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

    const speaking = s === 'speaking', listening = s === 'listening', thinking = s === 'thinking' || s === 'loading';
    const off = s === 'offline';
    // Blink, more often while speaking.
    if (this.blinkAt < 0 && t > this.nextBlink) this.blinkAt = t;
    let blink = 0;
    if (this.blinkAt >= 0) {
      const q = (t - this.blinkAt) / .17;
      blink = q < 1 ? Math.sin(Math.PI * Math.min(1, q)) ** .6 : 0;
      if (q >= 1) { this.blinkAt = -1; this.nextBlink = t + 1.6 + this.rand() * (speaking ? 2.4 : 4.2); }
    }
    p.blink = Math.max(blink, ease(p.lids ?? 0, off ? .95 : listening ? .04 : .12, 4, dt));
    p.lids = ease(p.lids ?? 0, off ? .95 : listening ? .04 : .12, 4, dt);

    // Gaze: mostly the viewer, a glance now and then, up and away in thought.
    if (t > this.glance.until) {
      const away = !listening && this.rand() < (speaking ? .3 : .4);
      this.glance = { x: away ? (this.rand() - .5) * .8 : 0, y: away ? (this.rand() - .5) * .4 : 0, until: t + .7 + this.rand() * 2.2 };
    }
    const calm = this.calm ? .25 : 1;
    let gx = this.pointer.x * .35 + this.glance.x * .4, gy = Math.max(-.22, this.pointer.y * .25) + this.glance.y * .3;
    if (thinking) { gx = .42 + .12 * Math.sin(t * .8); gy = .5; }
    if (off) { gx = 0; gy = -.5; }
    p.gx = ease(p.gx, gx, 14, dt); p.gy = ease(p.gy, gy, 14, dt);

    // Head: slow sway, a nod on stressed syllables, a tilt while listening.
    p.nodSrc = ease(p.nodSrc ?? 0, m.level, 3, dt);
    const stress = Math.max(0, m.level - p.nodSrc);
    p.nod = ease(p.nod, stress, 9, dt);
    const yaw = this.pointer.x * .16 + Math.sin(t * .43) * .05 * calm + (thinking ? .16 : 0) + (speaking ? Math.sin(t * .91) * .06 * calm : 0);
    const pitch = -this.pointer.y * .07 + Math.sin(t * .61) * .02 * calm + (thinking ? -.10 : 0) + (off ? .20 : 0) + p.nod * .16 * calm;
    const roll = Math.sin(t * .37) * .02 * calm + (listening ? .085 : 0) + (speaking ? Math.sin(t * .73) * .025 * calm : 0);
    p.yaw = ease(p.yaw, yaw, 3.2, dt); p.pitch = ease(p.pitch, pitch, 5, dt); p.roll = ease(p.roll, roll, 3, dt);
    p.brow = ease(p.brow, (listening ? .6 : 0) + (thinking ? .35 : 0) + p.nod * 2.2, 8, dt);
    p.smile = ease(p.smile, off ? 0 : speaking ? .22 : thinking ? .05 : .38, 3, dt);

    u.uTime.value = t; u.uLevel.value = m.level;
    u.uThink.value = ease(u.uThink.value, thinking && !this.calm ? 1 : 0, 2.4, dt);
    u.uListen.value = ease(u.uListen.value, listening ? .45 + this.micLevel * 1.4 : 0, 8, dt);
    u.uDim.value = ease(u.uDim.value, off ? 1 : 0, 2, dt);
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
        z += (m.round * .075 - m.wide * .018 - m.press * .012) * lips;
        y += w.upper[i] * (m.teeth * .020 + m.open * .012 + m.round * .008);
        if (tags[i].endsWith(':l')) y -= m.teeth * .016 + m.round * .020;
      }
      y += w.corner[i] * (p.smile * .042 + m.wide * .012 - m.open * .01);
      y += w.cheek[i] * (p.smile * .018 + m.wide * .012);
      y += w.brow[i] * p.brow * .045;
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
