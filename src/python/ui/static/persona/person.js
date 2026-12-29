/* The realistic characters: smooth skin, hair and clothes, painted by position
 * onto the sculpts of build_person.mjs. persona.js rigs and animates them like
 * the bust; this file only knows how skin and cloth look. Who wears what is in
 * looks.js. */
import * as THREE from 'three';

/** Kinds of surface, beyond the sculpt's regions (0 head, 4 body, 7 collar, 10
 *  metal worn on the head, 11 worn at the neck, 12 hair that
 *  hangs, 13 a cape). arm is bare skin, or a glove. */
export const KIND = { arm: 8, sleeve: 9 };

const num = (x) => (Number.isInteger(x) ? `${x}.` : `${x}`), flag = (x) => (x ? 'true' : 'false');
const vec = (c) => `vec3(${c.map(num).join(', ')})`, rgb = (c) => `lin(${vec(c)})`;

/** The shader for a look: see looks.js for what one holds. */
export const paint = (look) => /* glsl */`
  precision highp float;
  uniform float uTime, uLight, uListen, uDim, uFlash, uHollow, uLevel;
  uniform vec3 uVoice; uniform sampler2D uLogo;
  varying vec3 vColor, vBary, vView, vAt, vSmooth, vRest;
  varying float vDist, vKind, vFade, vRand, vFlight, vMask;
  float hash(vec3 p) { p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
  float blob(vec2 p, vec2 c, vec2 r) { p = (p - c) / r; return exp(-dot(p, p)); }
  void main() {
    if (vFade < .02) discard;
    vec3 v = normalize(-vView), n = normalize(vSmooth);
    if (dot(n, v) < 0. && (vKind > .5)) n = -n;
    vec3 p = vRest; float ax = abs(p.x), front = smoothstep(.22, .42, p.z);
    vec3 skin = ${rgb(look.skin)}, base = skin;
    float gloss = .16, power = 22., wrap = .42, fuzz = 0., shade = 1.;
    bool head = vKind < .5 || vKind > 11.5 && vKind < 12.5, cloth = vKind > 3.5 && vKind < 7.5 || vKind > 8.5 && vKind < 11.5 || vKind > 12.5 || vKind > 7.5 && ${flag(look.gloves)};
    if (head) {
      // Blood near the surface: cheeks, nose, ears.
      float warm = blob(vec2(ax, p.y), vec2(.38, -.27), vec2(.17, .13)) * .55 + blob(p.xy, vec2(0., -.29), vec2(.11, .08)) * .5 + smoothstep(.62, .72, ax) * .5;
      base = mix(base, ${rgb(look.blush)}, warm * ${num(look.warmth ?? .55)});
      base *= .96 + .08 * noise(p * 9.);
      shade *= 1. - .30 * front * blob(vec2(ax, p.y), vec2(.17, .015), vec2(.09, .09));         // beside the bridge
      shade *= 1. - .20 * front * blob(p.xy, vec2(0., -.72), vec2(.13, .035));                   // under the lower lip
      shade *= 1. - .62 * front * smoothstep(.45, .9, blob(vec2(ax, p.y), vec2(.052, -.366), vec2(.030, .016)) * 1.25);   // nostrils
      shade *= 1. - .34 * smoothstep(-.90, -1.12, p.y) * smoothstep(-.5, .2, p.z);                // under the jaw
      // Lips.
      float s = p.x / .236, full = ${num(look.full ?? 1)}, arch = pow(max(0., 1. - pow(abs(s), 2.2)), .75);
      float up = -.565 + .060 * full * arch * (1. - .20 * exp(-pow(s / .16, 2.))), low = -.565 - .080 * full * arch;
      float lip = front * smoothstep(-.004, .012, up - p.y) * smoothstep(-.004, .016, p.y - low) * step(abs(s), 1.);
      base = mix(base, p.y > -.567 ? ${rgb(look.lips[0])} : ${rgb(look.lips[1])}, lip * ${num(look.lips[2])});
      gloss = mix(gloss, ${num(look.lips[3] ?? .26)}, lip); power = mix(power, 36., lip);
      // Eyebrows: short hairs along an arc.
      float t = (ax - .115) / .325, arc = ${num(look.brow.at)} + ${num(look.brow.arch)} * sin(clamp(t, 0., 1.) * 2.5);
      float thick = ${num(look.brow.thick)} * smoothstep(-.06, .12, t) * (1. - .70 * smoothstep(.45, 1.05, t));
      float hairs = noise(vec3(ax * 95. - p.y * 70., p.y * 34., 3.));
      float brow = front * smoothstep(1.15, .45, abs(p.y - arc) / max(thick, .002) + (hairs - .5) * .7) * smoothstep(-.06, .04, t) * smoothstep(1.05, .92, t);
      base = mix(base, ${rgb(look.brow.tone)}, brow * ${num(look.brow.dense ?? .90)}); gloss *= 1. - .7 * brow;
      // Lash line and the fold of the upper lid.
      float e = (ax - .278) / .142, lid = -.004 + ${num(look.lid ?? .056)} * pow(max(0., 1. - e * e), .8) + .014 * e;
      float over = p.y - lid, inEye = front * smoothstep(1.10, .98, abs(e));
      base = mix(base, lin(vec3(.10, .075, .07)), inEye * smoothstep(${num(look.lash ?? .017)}, .005, abs(over - .002)) * .92);
${look.face || ''}
      shade *= 1. - .26 * inEye * smoothstep(.012, .002, abs(over - .038));
      // Hair, with strands combed along the part.
      float edge = vMask + (noise(vec3(p.x * 46. + p.y * 9., p.y * 12., p.z * 16.)) - .5) * ${num(look.edge ?? .55)};
      float h = vKind > 11.5 ? 1. : smoothstep(.36, .62, edge);
      if (vKind > 11.5) shade = 1.;
      if (h > 0.) {
        float comb = ${look.comb || 'p.x * .55 + p.z * .9 - p.y * .25'};
        float strand = noise(vec3(comb * 74., p.y * 7. + p.x * 5., p.z * 5.)) * .65 + noise(vec3(comb * 170., p.y * 11., 9.)) * .35;
        base = mix(base, lin(${vec(look.hair[0])} + ${vec(look.hair[1])} * strand * strand), h);
        n = normalize(n + h * (strand - .5) * vec3(.55, .10, .30));
        gloss = mix(gloss, .30 * strand, h); power = mix(power, 16., h); wrap = mix(wrap, .15, h);
      }
    } else if (cloth) {
${look.clothes}    } else base *= .97 + .06 * noise(p * 11.);

    vec3 key = normalize(vec3(-.50, .55, .72)), fill = normalize(vec3(.85, .10, .50)), back = normalize(vec3(.45, .45, -.75));
    float kd = dot(n, key), lit = max(0., (kd + wrap) / (1. + wrap)), f = max(dot(n, fill), 0.);
    float sky = .5 + .5 * n.y, rim = pow(1. - max(dot(n, v), 0.), 3.);
    vec3 warmth = cloth ? vec3(1.) : mix(vec3(1.10, .90, .82), vec3(1.), smoothstep(.0, .55, lit));   // light bleeds through skin
    vec3 c = base * shade * (lit * lit * .92 * warmth + f * .20 * vec3(.80, .92, 1.) + mix(vec3(.13, .12, .14), vec3(.24, .27, .30), sky) + .10 * uLight);
    c += shade * gloss * pow(max(dot(n, normalize(key + v)), 0.), power) * vec3(1., .96, .92) * .55;
    c += rim * (max(dot(n, back), 0.) * .5 + .10 + fuzz) * vec3(.55, .80, .95) * (1. - .6 * uLight);
    c += uVoice * rim * (.10 * uLevel + .10 * uListen);
    // Forming, like the shards: aglow in flight, and a shock at the end.
    vec3 w = fwidth(vBary), ed = smoothstep(vec3(0.), w * 1.25, vBary);
    float seam = 1. - min(min(ed.x, ed.y), ed.z);
    c += (uVoice * .5 + vColor * .5) * vFlight * (.25 + .5 * seam);
    float shock = distance(vAt, vec3(0., -1.6, .3)) - (1. - uFlash) * 4.5;
    c += uVoice * uFlash * exp(-shock * shock * 5.) * (.25 + .6 * seam);
    if (!gl_FrontFacing && vKind < .5 && dot(normalize(vSmooth), v) < -.12) c = lin(vec3(.10, .05, .045)) * .5;                              // the hollow inside of the head
    c *= mix(1., .42, uDim) * vFade;
    gl_FragColor = vec4(c, vFade);
    #include <colorspace_fragment>
  }`;

/** How far below the fold of a polo collar a point on the shirt is: `neckline` in
 *  scripts/persona/sculpt.mjs. Negative inside the open V. */
export const belowNeckline = (p, back, dip) => `(${num(back)} - ${num(dip)} * pow(1. - abs(atan(${p}.x, ${p}.z + .20)) / 3.14159, 3.) - ${p}.y)`;

/** A white polo shirt, as SiMa.ai people wear it: soft, with a faint placket and
 *  the logo on the chest. */
export const POLO = /* glsl */`      if (vKind < 7.5) p.y -= .13;                                                                // LIFT in build_person.mjs
      base = lin(vec3(.870, .878, .885)); gloss = .02; power = 8.; wrap = .55; fuzz = .05;
      base *= .975 + .04 * noise(p * 150.);                                                       // piqué
      if (vKind < 6.5) {
        // Soft folds, the open neck, the placket with its buttons, the logo.
        n = normalize(n + .16 * vec3(noise(p * vec3(4., 1.8, 4.)) - .5, noise(p * vec3(2.6, 1.8, 4.) + 7.) - .5, 0.));
        shade *= .95 + .09 * noise(p * vec3(4.5, 1.8, 5.));
        float below = ${belowNeckline('p', -1.13, .58)}, ahead = smoothstep(-.1, .1, p.z), open = ahead * smoothstep(.006, -.006, below);
        float strip = ahead * smoothstep(-2.36, -2.34, p.y) * (1. - open);
        shade *= 1. - .10 * strip * smoothstep(.008, .002, abs(ax - .078)) - .12 * strip * smoothstep(.006, .001, abs(p.x - .012)) * step(p.y, -1.70);
        shade *= 1. - .09 * ahead * smoothstep(.009, .003, abs(p.y + 2.35)) * step(ax, .078);
        for (int i = 0; i < 2; i++) shade *= 1. - .14 * ahead * smoothstep(.007, .002, abs(length(p.xy - vec2(.0, -1.92 - .24 * float(i))) - .019));
        base = mix(base, skin * (.97 + .06 * noise(p * 11.)), open); shade = mix(shade, .56, open); gloss = mix(gloss, .12, open);
        vec2 q = (p.xy - vec2(.24, -2.02)) / vec2(.50, .117);
        if (ahead > .5 && q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) { vec4 l = texture2D(uLogo, q); base = mix(base, l.rgb, l.a * .94); }
      } else if (vKind > 7.5) shade *= 1. - .10 * smoothstep(.010, .003, abs(p.y - .57));          // the sleeve's hem
`;

/** The logo for the chest, from the Studio's own icon. */
export function logoTexture() {
  const t = new THREE.TextureLoader().load(new URL('../icons/logo_dark.png', import.meta.url).href);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Normals of a triangle soup, averaged where corners meet. */
export function softNormals(pos) {
  const sum = new Map(), key = (o) => `${Math.round(pos[o] * 2e3)},${Math.round(pos[o + 1] * 2e3)},${Math.round(pos[o + 2] * 2e3)}`;
  const out = new Float32Array(pos.length), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < pos.length; t += 9) {
    a.fromArray(pos, t); b.fromArray(pos, t + 3).sub(a); c.fromArray(pos, t + 6).sub(a); b.cross(c);
    for (let k = 0; k < 9; k += 3) { const s = sum.get(key(t + k)) || [0, 0, 0]; s[0] += b.x; s[1] += b.y; s[2] += b.z; sum.set(key(t + k), s); }
  }
  for (let o = 0; o < pos.length; o += 3) { const s = sum.get(key(o)), l = Math.hypot(...s) || 1; for (let k = 0; k < 3; k++) out[o + k] = s[k] / l; }
  return out;
}

/** A smooth limb around rings [x, y, z, half width, half depth]; round: a closed, rounded end. */
export function smoothLimb(path, round, sides = 16) {
  const at = (t) => {                                          // Catmull-Rom through the rings
    const i = Math.min(path.length - 2, Math.floor(t)), f = t - i, P = (k) => path[Math.min(path.length - 1, Math.max(0, k))];
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    return p1.map((_, k) => .5 * (2 * p1[k] + (p2[k] - p0[k]) * f + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f * f + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * f * f * f));
  };
  const rings = [], cap = (r, up, amount) => { for (let i = 1; i <= 4; i++) { const a = i / 4 * Math.PI / 2, w = Math.max(.02, Math.cos(a)); rings.push([r[0], r[1] + up * Math.sin(a) * r[3] * amount, r[2], r[3] * w, r[4] * w]); } };
  cap(path[0], -1, .75); rings.reverse();
  const n = (path.length - 1) * 4;
  for (let i = 0; i <= n; i++) rings.push(at(i / 4));
  if (round) cap(path.at(-1), 1, .95); else cap(path.at(-1), 1, .55);
  const p = (r, k) => { const a = k / sides * Math.PI * 2; return [r[0] + Math.cos(a) * r[3], r[1], r[2] + Math.sin(a) * r[4]]; };
  const pos = [];
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < sides; k++) {
    const a = p(rings[i], k), b = p(rings[i], (k + 1) % sides), c = p(rings[i + 1], k), d = p(rings[i + 1], (k + 1) % sides);
    pos.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
  return pos;
}
