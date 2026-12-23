#!/usr/bin/env node
// Sculpts the Studio's persona and writes src/python/ui/static/persona/bust.json,
// or its counterpart nova.json.
//
//   npm install --no-save delaunator@5 && node scripts/persona/build_bust.mjs [bust|nova]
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
import { clamp, cone, dist, ell, shell, smax, smin, smooth } from './sculpt.mjs';

const WHO = process.argv[2] || 'bust';
const OUT = process.argv[3] || resolve(dirname(fileURLToPath(import.meta.url)),
  `../../src/python/ui/static/persona/${WHO}.json`);

// ---- the sculpt ------------------------------------------------------------
// Units: the head is 2 tall. y = 0 is the eye line, +z faces the viewer.
function neatSkin(p) {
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
function neatHair(p) {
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
function neatTorso(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, -2.52, -.20], [1.02, .86, .49]);
  d = smin(d, cone(q, [0, -1.30, -.30], [.98, -1.83, -.28], .27, .23), .26);    // trapezius
  d = smin(d, ell(q, [1.14, -2.13, -.27], [.33, .40, .33]), .16);               // shoulder
  d = smin(d, cone(q, [1.22, -2.2, -.27], [1.33, -3.6, -.2], .27, .24), .12);   // upper arm
  d = smin(d, ell(q, [.42, -2.42, .10], [.48, .40, .24]), .2);                  // chest
  d = smin(d, cone(q, [.10, -1.78, .04], [.92, -1.80, -.10], .05, .05), .09);   // collarbone
  d = smin(d, ell(q, [0, -1.68, -.10], [.56, .30, .385]), .14);                 // up to the neckline
  return d;
}

// A whole neck just under the skin, so no gap between shards shows through, and
// the neckline of a T-shirt: a ribbed band that hugs the base of the neck, high
// at the back, dipping in front, and lying on the shoulders below.
function neckTube(radius) {
  const S = 14, V = 7, pts = [], tris = [];
  for (let j = 0; j <= V; j++) for (let k = 0; k < S; k++) {
    const uneven = Math.sin(j * 12.99 + k * 78.23), y = -.80 - j / V * .69 + (j && j < V ? .035 * uneven : 0);
    const a = (k + (j % 2) * .5 + .16 * uneven) / S * 2 * Math.PI, r = radius + .055 * (j / V) ** 2;
    pts.push([Math.sin(a) * r, y, -.175 - .06 * (j / V) + Math.cos(a) * r]);
    if (j < V) { const q = j * S + k, n = j * S + (k + 1) % S; tris.push(...(j % 2 ? [[q, q + S, n + S], [q, n + S, n]] : [[q, q + S, n], [n, q + S, n + S]])); }
  }
  return { region: 3, pts, tris };
}
// The top edge at angle a around the neck, 0 in front. persona.js draws the ribs
// and the seam from the same curve.
const NECK_Z = -.205, BAND = .105, topEdge = (a) => -1.10 - .34 * ((Math.cos(a) + 1) / 2) ** 2;
function neckband(skin, torso, radius) {
  const U = 48, ROWS = [[1.5, -.130, 0], [.9, -.012, 0], [.04, -.004, 0], [0, .010, .010], [.10, .026, .024], [.55, .034, .030], [.94, .032, .026], [1.06, .012, .002]];   // down, out, off the cloth
  const pts = [], tris = [], V = ROWS.length;
  for (let i = 0; i < U; i++) for (const [t, out, lift] of ROWS) {
    const a = i / U * 2 * Math.PI, r = radius + out + .055 * t;
    let p = [Math.sin(a) * r, topEdge(a) - BAND * t, NECK_Z + Math.cos(a) * r];
    for (let k = 0; k < 90 && lift && Math.min(torso(p), skin(p)) < lift; k++) p = [p[0] + Math.sin(a) * .006, p[1] + .0012, p[2] + Math.cos(a) * .006];
    pts.push(p);
  }
  for (let i = 0; i < U; i++) for (let j = 0; j + 1 < V; j++) {
    const q = i * V + j, n = (i + 1) % U * V + j;
    tris.push(...((i + j) % 2 ? [[q, q + 1, n], [q + 1, n + 1, n]] : [[q, n + 1, n], [q, q + 1, n + 1]]));
  }
  return { region: 7, pts, tris };
}
/** Tucks the cloth that would show inside the neckline under the band; true if it moved. */
function tuck(p, radius) {
  const a = Math.atan2(p[0], p[2] - NECK_Z), y = topEdge(a) - BAND * .6, r = radius + .045;
  if (Math.hypot(p[0], p[2] - NECK_Z) > r || p[1] < y) return false;
  p[0] = Math.sin(a) * r; p[1] = y; p[2] = NECK_Z + Math.cos(a) * r;
  return true;
}

const NEAT = { skin: neatSkin, hair: neatHair, torso: neatTorso, shirt: true, neckline: .405, parts: () => [neckTube(.322), neckband(neatSkin, neatTorso, .405)], neckTube, neckband };
const shape = WHO === 'bust' ? NEAT : (await import(`./${WHO}.mjs`)).default(NEAT);
const { skin, hair, torso: torsoField } = shape;
const headField = (p) => Math.min(skin(p), hair(p));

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
const tucked = torso.pts.map((p) => !!shape.neckline && tuck(p, shape.neckline));
torso.tris = torso.tris.filter((t) => t.reduce((s, i) => s + torso.pts[i][1], 0) / 3 > -3.35 && !t.every((i) => tucked[i]));

// One vertex list. Regions: 0 skin, 1 hair, 2 lips, 3 neck, 4 body, 5 brow, 6 lid.
const v = [], tag = [], tri = [], region = [];
for (const [part, mesh] of [['head', head], ['torso', torso], ...(shape.parts?.() || []).map((m) => [m.region, { ...m, tags: m.pts.map(() => m.tag || '') }])]) {
  const base = v.length;
  mesh.pts.forEach((p, i) => { v.push(p); tag.push(mesh.tags[i]); });
  const c0 = part === 'head' ? HEAD_C : [0, -2.35, -.22];
  for (let t of mesh.tris) {
    const [a, b, c] = t.map((i) => mesh.pts[i]);
    const m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    if (typeof part === 'string' && n[0] * (m[0] - c0[0]) + n[1] * (m[1] - c0[1]) + n[2] * (m[2] - c0[2]) < 0) t = [t[0], t[2], t[1]];
    const g = t.map((i) => mesh.tags[i]);
    let r = 0;
    if (typeof part === 'number') r = part;
    else if (part === 'torso') r = 4;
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
  ...(shape.shirt ? { shirt: true } : {}),
  ...(shape.slim ? { slim: shape.slim, tones: shape.tones } : {}),
};
writeFileSync(OUT, JSON.stringify(out) + '\n');
console.log(`${v.length} vertices, ${tri.length} shards -> ${OUT}`);
