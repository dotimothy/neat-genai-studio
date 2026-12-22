#!/usr/bin/env node
// Sculpts the Studio's persona and writes src/python/ui/static/persona/bust.json.
//
//   npm install --no-save delaunator@5 && node scripts/persona/build_bust.mjs
//
// The figure is original geometry: a bust described by signed-distance shapes,
// sampled with irregular points and triangulated, so every triangle is one
// "Neat shard". Points are dense around the mouth and eyes and sparse on the
// skull. The lips and eyelids are explicit loops, because the rig in
// static/persona/persona.js moves them by name. The output is committed: run
// this only to change the figure.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Delaunator from 'delaunator';

const OUT = process.argv[2] || resolve(dirname(fileURLToPath(import.meta.url)),
  '../../src/python/ui/static/persona/bust.json');

// ---- small maths ----------------------------------------------------------
let seed = 20261;
const rnd = () => {                       // mulberry32: the same bust every build
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const norm = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

const smin = (a, b, k) => { const h = clamp(.5 + .5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h); };
const smax = (a, b, k) => -smin(-a, -b, k);
function ell(p, c, r) {
  const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
  const k0 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  const k1 = Math.hypot(x / r[0] ** 2, y / r[1] ** 2, z / r[2] ** 2);
  return k1 < 1e-9 ? -Math.min(...r) : k0 * (k0 - 1) / k1;
}
function cone(p, a, b, ra, rb) {          // capsule with a linear radius
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2), 0, 1);
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - (ra + (rb - ra) * t);
}

// ---- the sculpt ------------------------------------------------------------
// Units: the head is 2 tall. y = 0 is the eye line, +z faces the viewer.
function skin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .26, -.12], [.655, .72, .79]);
  d = smin(d, ell(q, [0, -.24, .20], [.525, .70, .53]), .16);
  d = smin(d, ell(q, [0, -.66, .32], [.385, .30, .38]), .16);
  d = smin(d, cone(q, [.50, -.42, .02], [.12, -.88, .50], .10, .10), .12);      // jaw line
  d = smin(d, ell(q, [0, -.875, .585], [.17, .115, .15]), .09);                 // chin
  d = smin(d, ell(q, [.375, -.17, .455], [.17, .11, .17]), .14);                // cheekbone
  d = smin(d, cone(q, [.09, .155, .705], [.42, .165, .53], .05, .045), .09);    // brow
  d = smax(d, -ell(q, [.285, .0, .84], [.185, .105, .17]), .09);                // socket
  d = smin(d, ell(q, [0, -.565, .595], [.25, .165, .205]), .10);                // muzzle
  d = smin(d, cone(q, [0, .10, .69], [0, -.27, .895], .042, .066), .07);        // nose bridge
  d = smin(d, ell(q, [0, -.295, .90], [.072, .062, .078]), .04);                // nose tip
  d = smin(d, ell(q, [.078, -.325, .815], [.05, .042, .07]), .035);             // nostril wing
  d = smin(d, ell(q, [.665, -.09, -.06], [.055, .20, .125]), .05);              // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .345, .39), .13);      // neck
  d = smin(d, cone(q, [.30, -.55, -.12], [.07, -1.62, .06], .075, .075), .12);  // neck tendon
  return d;
}
function hair(p) {
  const [x, y, z] = p;
  let d = ell(p, [0, .29, -.18], [.715, .80, .85]);
  // A side-swept front: more volume on the figure's left, parted on the right.
  d = smin(d, cone(p, [-.26, .84, .30], [.40, .66, .44], .15, .19), .16);
  d = smin(d, cone(p, [.40, .66, .44], [.63, .30, .20], .17, .10), .12);
  d = smin(d, ell(p, [-.40, .62, .16], [.27, .26, .36]), .10);
  d = smin(d, ell(p, [0, -.30, -.56], [.50, .40, .32]), .16);                   // nape
  // Hairline: forehead -> temple -> in front of the ear -> nape.
  const line = .74 * y - .67 * z + .035 + .05 * smooth(.35, .70, Math.abs(x)) - .12 * x * smooth(.3, .7, y);
  return smax(d, -line, .03);
}
const headField = (p) => Math.min(skin(p), hair(p));
function torsoField(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, -2.52, -.20], [1.02, .86, .49]);
  d = smin(d, cone(q, [0, -1.30, -.30], [.98, -1.83, -.28], .27, .23), .26);    // trapezius
  d = smin(d, ell(q, [1.14, -2.13, -.27], [.33, .40, .33]), .16);               // shoulder
  d = smin(d, cone(q, [1.22, -2.2, -.27], [1.33, -3.6, -.2], .27, .24), .12);   // upper arm
  d = smin(d, ell(q, [.42, -2.42, .10], [.48, .40, .24]), .2);                  // chest
  d = smin(d, cone(q, [.10, -1.78, .04], [.92, -1.80, -.10], .05, .05), .09);   // collarbone
  return d;
}

// Distance from `c` along unit `v` to the outside of the field.
function cast(field, c, v) {
  let t = 3.4;                            // march inwards: the outermost surface wins
  for (let i = 0; i < 90; i++) {
    const d = field([c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t]);
    if (Math.abs(d) < 4e-4 || t < .02) break;
    t -= d * .7;
  }
  return [c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t];
}

// ---- irregular points, triangulated on the sphere of directions -------------
function shell({ field, center, floor, fixed, spacing, tries, blocked = () => false, loops = [] }) {
  const pts = fixed.map((f) => f.p), tags = fixed.map((f) => f.tag);
  const gap = fixed.map((f) => f.gap);
  const project = (v) => cast(field, center, v);
  for (let i = 0; i < tries; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const v = [s * Math.cos(a), u, s * Math.sin(a)];
    if (v[1] < floor) continue;
    const p = project(v), r = spacing(p);
    let ok = !blocked(p);
    for (let j = 0; j < pts.length && ok; j++) {
      const near = j < gap.length ? gap[j] : Math.min(r, spacing(pts[j]));
      if (dist(p, pts[j]) < near) ok = false;
    }
    if (ok) { pts.push(p); tags.push(''); }
  }
  // Stereographic projection from straight down keeps circles circles, so a
  // flat Delaunay there is a Delaunay on the sphere of directions.
  const flat = pts.map((p) => {
    const v = norm([p[0] - center[0], p[1] - center[1], p[2] - center[2]]);
    return [v[0] / (1 + v[1] + 1e-6), v[2] / (1 + v[1] + 1e-6)];
  });
  const t = Delaunator.from(flat).triangles, tris = [];
  for (let i = 0; i < t.length; i += 3) tris.push([t[i], t[i + 1], t[i + 2]]);
  for (const loop of loops) for (let i = 0; i < loop.length; i++) forceEdge(tris, loop[i], loop[(i + 1) % loop.length]);
  return { pts, tags, tris };
}
// Delaunay does not promise the edges of a loop: swap the diagonal of the quad
// that crosses a missing one.
function forceEdge(tris, a, b) {
  if (tris.some((t) => t.includes(a) && t.includes(b))) return;
  for (const t of tris) {
    if (!t.includes(a)) continue;
    const cd = t.filter((i) => i !== a);
    const u = tris.find((q) => q !== t && q.includes(b) && q.includes(cd[0]) && q.includes(cd[1]));
    if (!u) continue;
    t.splice(0, 3, a, cd[0], b); u.splice(0, 3, a, cd[1], b);
    return;
  }
  console.warn('loop edge not found', a, b);
}

// ---- explicit loops ---------------------------------------------------------
const HEAD_C = [0, -.12, 0];
// Place a loop point seen from the front at (x, y), nudged by dz off the skin.
function onFace(x, y, dz = 0) {
  let z = 1.3;
  for (let i = 0; i < 80; i++) { const d = skin([x, y, z]); if (Math.abs(d) < 4e-4) break; z -= d * .7; }
  return [x, y, z + dz];
}
const fixed = [];
const add = (tag, p, gap) => fixed.push({ tag, p, gap });

// Mouth, modelled slightly open: the rig closes it.
const MY = -.565, N = 9;
for (const [ring, w, up, dn, dz, gap] of [
  ['in', .180, .022, .026, -.020, .03], ['mid', .208, .044, .058, .020, .04], ['out', .240, .070, .094, -.002, .088]]) {
  for (const side of ['u', 'l']) {
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1) * 2 - 1;                      // -1 .. 1 across the mouth
      if (side === 'l' && (i === 0 || i === N - 1)) continue;   // corners belong to the upper lip
      const arch = Math.pow(1 - Math.abs(s) ** 2.2, .75);
      const bow = side === 'u' && ring !== 'in' ? 1 - .20 * Math.exp(-((s / .16) ** 2)) : 1;
      const y = MY + (side === 'u' ? up * arch * bow : -dn * arch);
      add(`lip:${ring}:${i === 0 || i === N - 1 ? 'c' : side}`, onFace(s * w, y, dz * (.3 + .7 * arch)), gap);
    }
  }
}
// Eyes.
const EX = .278, EY = -.004, M = 7;
for (const sx of [-1, 1]) {
  for (const [ring, w, up, dn, dz, gap] of [['in', .140, .062, .044, .012, .03], ['out', .180, .104, .080, .006, .062]]) {
    for (const side of ['u', 'l']) {
      for (let i = 0; i < M; i++) {
        const s = i / (M - 1) * 2 - 1;
        if (side === 'l' && (i === 0 || i === M - 1)) continue;
        const arch = Math.pow(1 - Math.abs(s) ** 2, .8);
        const y = EY + (side === 'u' ? up : -dn) * arch + .014 * s;     // outer corner slightly high
        add(`eye:${ring}:${i === 0 || i === M - 1 ? 'c' : side}`, onFace(sx * (EX + s * w), y, dz), gap);
      }
    }
  }
}
// Brows and nose: a few anchors so the profile stays crisp.
for (const sx of [-1, 1]) {
  for (const [x, y] of [[.12, .135], [.21, .175], [.31, .185], [.41, .145]]) add('brow', onFace(sx * x, y, .012), .055);
  for (const [x, y] of [[.13, .185], [.22, .225], [.32, .232], [.42, .19]]) add('browtop', onFace(sx * x, y, .004), .055);
  add('', onFace(sx * .115, -.345, 0), .05);
  add('', onFace(sx * .05, -.375, 0), .04);
  add('', onFace(sx * .062, -.27, 0), .05);
  add('', onFace(sx * .045, -.05, 0), .05);
}
add('', onFace(0, -.30, 0), .05); add('', onFace(0, -.375, 0), .04);
add('', onFace(0, -.17, 0), .06); add('', onFace(0, -.03, 0), .06); add('', onFace(0, .10, 0), .07);

// Each ring in order around its opening, by index into `fixed`.
function ring(prefix, sx = 0) {
  const ids = fixed.map((f, i) => i).filter((i) => fixed[i].tag.startsWith(prefix) && (!sx || fixed[i].p[0] * sx > 0));
  const top = ids.filter((i) => !fixed[i].tag.endsWith(':l')).sort((a, b) => fixed[a].p[0] - fixed[b].p[0]);
  const low = ids.filter((i) => fixed[i].tag.endsWith(':l')).sort((a, b) => fixed[b].p[0] - fixed[a].p[0]);
  return [...top, ...low];
}
const loops = [ring('lip:in'), ring('lip:mid'), ring('lip:out')];
for (const sx of [-1, 1]) loops.push(ring('eye:in', sx), ring('eye:out', sx));
const inside = ([x, y, z]) => z > .3 && (
  (x / .235) ** 2 + ((y - MY + .012) / .085) ** 2 < 1
  || ((Math.abs(x) - EX) / .175) ** 2 + ((y - EY - .01) / .092) ** 2 < 1);

// ---- build -----------------------------------------------------------------
const isHair = (p) => hair(p) < skin(p) - .004;
const head = shell({
  field: headField, center: HEAD_C, floor: -.965, fixed, loops, blocked: inside, tries: 26000,
  spacing(p) {
    if (isHair(p)) return .17;
    if (p[1] < -1.02) return .17;
    if (p[2] < .1) return .17;
    const m = Math.hypot(p[0] / 1.3, p[1] - MY), e = Math.hypot(Math.abs(p[0]) - EX, p[1] - EY);
    return clamp(.05 + .30 * Math.min(m - .1, e - .12, Math.hypot(p[0], p[1] + .25)), .068, .175);
  },
});
const tagOf = (i) => head.tags[i];
head.tris = head.tris.filter((t) => {
  const g = t.map(tagOf);
  if (g.every((s) => s.startsWith('lip:in'))) return false;                         // mouth opening
  if (g.every((s) => s.startsWith('eye:in'))) return false;                         // eye opening
  // The open rim of the neck, hidden inside the collar, closes with slivers.
  const [a, b, c] = t.map((i) => head.pts[i]);
  if (Math.max(a[1], b[1], c[1]) < -.95 && Math.max(dist(a, b), dist(b, c), dist(c, a)) > .42) return false;
  return true;
});
const torso = shell({
  field: torsoField, center: [0, -2.35, -.22], floor: -.80, fixed: [], tries: 9000,
  spacing: (p) => (p[2] < -.35 ? .30 : .205),
});
torso.tris = torso.tris.filter((t) => t.reduce((s, i) => s + torso.pts[i][1], 0) / 3 > -3.35);

// One vertex list. Regions: 0 skin, 1 hair, 2 lips, 3 neck, 4 body, 5 brow, 6 lid.
const v = [], tag = [], tri = [], region = [];
for (const [part, mesh] of [['head', head], ['torso', torso]]) {
  const base = v.length;
  mesh.pts.forEach((p, i) => { v.push(p); tag.push(mesh.tags[i]); });
  const c0 = part === 'head' ? HEAD_C : [0, -2.35, -.22];
  for (let t of mesh.tris) {
    const [a, b, c] = t.map((i) => mesh.pts[i]);
    const m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    if (n[0] * (m[0] - c0[0]) + n[1] * (m[1] - c0[1]) + n[2] * (m[2] - c0[2]) < 0) t = [t[0], t[2], t[1]];
    const g = t.map((i) => mesh.tags[i]);
    let r = 0;
    if (part === 'torso') r = 4;
    else if (g.every((s) => s.startsWith('lip:'))) r = 2;
    else if (g.every((s) => s.startsWith('eye:'))) r = 6;
    else if (g.every((s) => s.startsWith('brow'))) r = 5;
    else if (isHair(m) || t.filter((i) => isHair(mesh.pts[i])).length >= 2) r = 1;
    else if (m[1] < -1.0 || (m[1] < -.75 && m[2] < .25)) r = 3;
    tri.push(t.map((i) => i + base)); region.push(r);
  }
}
const names = [...new Set(tag)];
const out = {
  note: 'Generated by scripts/persona/build_bust.mjs. Units: thousandths.',
  tags: names,
  positions: v.flat().map((x) => Math.round(x * 1000)),
  tag: tag.map((t) => names.indexOf(t)),
  triangles: tri.flat(),
  region,
  mouth: { y: MY }, eye: { x: EX, y: EY },
};
writeFileSync(OUT, JSON.stringify(out) + '\n');
console.log(`${v.length} vertices, ${tri.length} shards -> ${OUT}`);
