#!/usr/bin/env node
// Sculpts a realistic character and writes src/python/ui/static/persona/<name>.json.
//
//   npm install --no-save delaunator@5 && node scripts/persona/build_person.mjs [person|butler|tessa|winifred|hero]
//
// Original geometry on the same rig as build_bust.mjs: the names, places and
// widths of the lip and eyelid loops match, so persona.js animates both. This
// one is dense and smooth; person.js paints skin, hair and shirt onto it. Another
// character is a module with the same shapes as PERSON below, such as butler.mjs.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clamp, cone, dist, ell, poloCollar, shell, smax, smin, smooth } from './sculpt.mjs';

const WHO = process.argv[2] || 'person';
const OUT = process.argv[3] || resolve(dirname(fileURLToPath(import.meta.url)),
  `../../src/python/ui/static/persona/${WHO}.json`);
const MY = -.565, EX = .278, EY = -.004;

// ---- the sculpt: a round, friendly face, short hair, a polo shirt ------------
function personSkin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .26, -.12], [.665, .72, .79]);
  d = smin(d, ell(q, [0, -.24, .18], [.575, .70, .545]), .18);
  d = smin(d, ell(q, [0, -.60, .25], [.475, .34, .42]), .18);
  d = smin(d, cone(q, [.46, -.40, .02], [.16, -.84, .44], .11, .11), .20);       // jaw line
  d = smin(d, ell(q, [0, -.865, .54], [.19, .115, .15]), .12);                  // chin
  d = smin(d, ell(q, [.35, -.27, .47], [.20, .17, .17]), .16);                  // cheek
  d = smin(d, cone(q, [.09, .15, .685], [.42, .16, .52], .05, .045), .12);      // brow
  d = smax(d, -ell(q, [.285, .0, .865], [.19, .10, .15]), .12);                 // socket
  d = smin(d, ell(q, [0, -.565, .585], [.25, .165, .205]), .12);                // muzzle
  d = smin(d, cone(q, [0, .06, .665], [0, -.27, .85], .045, .070), .10);        // nose bridge
  d = smin(d, ell(q, [0, -.290, .865], [.080, .064, .080]), .05);               // nose tip
  d = smin(d, ell(q, [.092, -.318, .795], [.056, .044, .070]), .045);           // nostril wing
  d = smin(d, ell(q, [.675, -.09, -.06], [.055, .19, .125]), .05);              // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .37, .42), .15);       // neck
  return d;
}
function personHair(p) {
  const [x, y, z] = p;
  let d = ell(p, [0, .29, -.17], [.712, .800, .835]);
  // Short, parted on the viewer's left and swept over.
  d = smin(d, cone(p, [-.26, .88, .20], [.28, .84, .30], .10, .12), .26);
  d = smin(d, cone(p, [.28, .80, .32], [.58, .38, .20], .11, .08), .22);
  d = smin(d, ell(p, [-.38, .62, .12], [.27, .26, .34]), .20);
  d = smin(d, ell(p, [0, -.25, -.55], [.50, .38, .30]), .18);                   // nape
  const line = .74 * y - .67 * z - .045 + .11 * smooth(.35, .70, Math.abs(x)) - .13 * x * smooth(.3, .7, y) - .05 * Math.exp(-(((x + .30) / .16) ** 2)) * smooth(.3, .6, y);
  return smax(d, -line, .05);
}
function personTorso(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, -2.62, -.20], [1.02, 1.05, .50]);
  d = smin(d, cone(q, [0, -1.46, -.28], [.98, -1.86, -.26], .27, .24), .28);    // trapezius
  d = smin(d, ell(q, [1.10, -2.13, -.24], [.31, .38, .32]), .18);               // shoulder
  d = smin(d, ell(q, [.42, -2.42, .10], [.50, .42, .24]), .24);                 // chest
  d = smin(d, cone(q, [0, -2.3, -.18], [0, -3.7, -.18], .92, .90) + .42 * smooth(.2, .9, Math.abs(p[2] + .18)), .2);
  return d;
}

const PERSON = { skin: personSkin, hair: personHair, torso: personTorso, neck: .375, polo: { r: .418, back: -1.13, dip: .58, width: .18 }, parts: () => [] };
const shape = WHO === 'person' ? PERSON : (await import(`./${WHO}.mjs`)).default(PERSON);
const { skin, hair, torso: torsoField } = shape, eyes = { up: .056, dn: .040, out: .092, under: .070, ...shape.eyes };
const headField = (p) => Math.min(skin(p), hair(p));

// ---- loops the rig moves -----------------------------------------------------
function onFace(x, y, dz = 0) {
  let z = 1.3;
  for (let i = 0; i < 120; i++) { const d = skin([x, y, z]); if (Math.abs(d) < 2e-4) break; z -= d * .6; }
  return [x, y, z + dz];
}
const fixed = [];
const add = (tag, p, gap) => fixed.push({ tag, p, gap });
const N = 19, M = 15;
for (const [ring, w, up, dn, dz, gap] of [
  ['in', .180, .016, .020, -.022, .016], ['mid', .208, .036, .046, .014, .018], ['out', .240, .060, .080, 0, .028]]) {
  for (const side of ['u', 'l']) for (let i = 0; i < N; i++) {
    const s = Math.sin((i / (N - 1) - .5) * Math.PI);          // closer together at the corners
    if (side === 'l' && (i === 0 || i === N - 1)) continue;
    const arch = Math.pow(Math.max(0, 1 - Math.abs(s) ** 2.2), .75);
    const bow = side === 'u' && ring !== 'in' ? 1 - .20 * Math.exp(-((s / .16) ** 2)) : 1;
    add(`lip:${ring}:${i === 0 || i === N - 1 ? 'c' : side}`,
      onFace(s * w, MY + (side === 'u' ? up * arch * bow : -dn * arch), dz * (.3 + .7 * arch)), gap);
  }
}
for (const sx of [-1, 1]) for (const [ring, w, up, dn, dz, gap] of [['in', .142, eyes.up, eyes.dn, .012, .016], ['out', .180, eyes.out, eyes.under, .006, .026]]) {
  for (const side of ['u', 'l']) for (let i = 0; i < M; i++) {
    const s = Math.sin((i / (M - 1) - .5) * Math.PI);
    if (side === 'l' && (i === 0 || i === M - 1)) continue;
    const arch = Math.pow(1 - s * s, .8);
    add(`eye:${ring}:${i === 0 || i === M - 1 ? 'c' : side}`,
      onFace(sx * (EX + s * w), EY + (side === 'u' ? up : -dn) * arch + .014 * s, dz), gap);
  }
}
function ring(prefix, sx = 0) {
  const ids = fixed.map((f, i) => i).filter((i) => fixed[i].tag.startsWith(prefix) && (!sx || fixed[i].p[0] * sx > 0));
  const top = ids.filter((i) => !fixed[i].tag.endsWith(':l')).sort((a, b) => fixed[a].p[0] - fixed[b].p[0]);
  const low = ids.filter((i) => fixed[i].tag.endsWith(':l')).sort((a, b) => fixed[b].p[0] - fixed[a].p[0]);
  return [...top, ...low];
}
const loops = [ring('lip:in'), ring('lip:mid'), ring('lip:out')];
for (const sx of [-1, 1]) loops.push(ring('eye:in', sx), ring('eye:out', sx));
const inside = ([x, y, z]) => z > .3 && (
  (x / .238) ** 2 + ((y - MY + .010) / .070) ** 2 < 1
  || ((Math.abs(x) - EX) / .178) ** 2 + ((y - EY - .01) / .080) ** 2 < 1);

// ---- build -------------------------------------------------------------------
const HEAD_C = [0, -.12, 0], TORSO_C = [0, -2.35, -.20];
const head = shell({
  field: headField, center: HEAD_C, floor: -.965, fixed, loops, blocked: inside, tries: 90000,
  spacing(p) {
    if (p[2] < -.1 || p[1] < -1.05) return .085;
    const m = Math.hypot(p[0] / 1.3, p[1] - MY), e = Math.hypot(Math.abs(p[0]) - EX, p[1] - EY), n = Math.hypot(p[0], p[1] + .30);
    const line = Math.abs(hair(p) - skin(p));                    // the hairline keeps its shape
    return clamp(.022 + .16 * Math.min(m - .1, e - .12, n - .04, line * 3 + .15), .026, .068);
  },
});
head.tris = head.tris.filter((t) => {
  const g = t.map((i) => head.tags[i]);
  if (g.every((s) => s.startsWith('lip:in')) || g.every((s) => s.startsWith('eye:in'))) return false;
  const [a, b, c] = t.map((i) => head.pts[i]);
  return !(Math.max(a[1], b[1], c[1]) < -.95 && [a, b, c].every((q) => Math.hypot(q[0], q[2] + .17) < shape.neck - .005));
});
// The neck is its own tube: seen from the middle of the head, the chin hides it.
const neck = { pts: [], tags: [], tris: [] };
for (let j = 0; j <= 16; j++) for (let i = 0; i < 44; i++) {
  const y = -.62 - j / 16 * 1.15, t = (-.62 - y) / 1.15, a = i / 44 * 2 * Math.PI, r = shape.neck + .055 * t * t;
  const cords = .012 * Math.exp(-(((Math.abs(Math.sin(a)) - .55) / .16) ** 2)) * Math.max(0, Math.cos(a));       // a hint of the tendons
  neck.pts.push([Math.sin(a) * (r + cords), y, -.165 - .10 * t + Math.cos(a) * (r + cords)]); neck.tags.push('');
  if (j < 16) { const q = j * 44 + i, n = j * 44 + (i + 1) % 44; neck.tris.push([q, q + 44, n], [n, q + 44, n + 44]); }
}
const torso = shell({ field: torsoField, center: TORSO_C, floor: -.86, fixed: [], tries: 24000, spacing: (p) => (p[2] < -.35 ? .16 : .095) });
torso.tris = torso.tris.filter((t) => t.every((i) => torso.pts[i][1] > -3.75)
  && !t.every((i) => torso.pts[i][1] > -1.62 && Math.hypot(torso.pts[i][0], torso.pts[i][2] + .24) < .45));      // the neck comes through

// The collar: a polo's, or a band that rises around the neck and folds over, open in front.
const collar = shape.polo ? { ...poloCollar({ skin, torso: torsoField, ...shape.polo }), tags: [] } : { pts: [], tags: [], tris: [] };
if (shape.collar) {
  const U = 56, V = 9, { gap: GAP, r: R, fall, tip: point } = shape.collar;
  for (let i = 0; i <= U; i++) for (let j = 0; j <= V; j++) {
    const a = GAP + (i / U) * (2 * Math.PI - 2 * GAP), front = (Math.cos(a) + 1) / 2, tip = Math.exp(-(((Math.min(a, 2 * Math.PI - a) - GAP) / .34) ** 2));
    const top = -1.13 - .27 * front ** 1.3, v = (j - 2) / (V - 2);          // j < 2: the inside of the band
    const r = R + (v < 0 ? .015 * v : .030 * Math.sin(Math.min(1, v * 3) * Math.PI / 2) + v * (.15 + .05 * tip));
    let p = [Math.sin(a) * r, top + (v < 0 ? v * .35 : .03 * Math.sin(Math.min(1, v * 4) * Math.PI) - v * (fall + point * tip)), -.20 + Math.cos(a) * r * 1.02 + .05 * front];
    if (v >= 0) p[0] += Math.sign(p[0]) * tip * v * .10;
    // Lie on the shirt, not in it.
    const c = [0, p[1] - .15, -.24], away = [p[0] - c[0], .12, p[2] - c[2]], l = Math.hypot(...away);
    const lift = v < 0 ? .012 : .028 + .012 * v;
    for (let k = 0; k < 60 && Math.min(torsoField(p), skin(p)) < lift; k++) p = p.map((x, n) => x + away[n] / l * .008);
    collar.pts.push(p); collar.tags.push('');
    if (i < U && j < V) { const q = i * (V + 1) + j; collar.tris.push([q, q + V + 1, q + 1], [q + 1, q + V + 1, q + V + 2]); }
  }
}

// Regions: 0 head, 4 shirt, 7 collar (persona.js keeps 4 and up still).
const LIFT = .13;                          // the shoulders sit this much higher than modelled
const v = [], tag = [], tri = [], region = [], mask = [];
for (const [r, mesh, c0] of [[0, head, HEAD_C], [1, neck, null], [4, torso, TORSO_C], [7, collar, [0, -1.45, -.22]],
  ...shape.parts(onFace).map((m) => [m.region, { ...m, tags: m.pts.map(() => m.tag || '') }, null])]) {
  const base = v.length;
  mesh.pts.forEach((p, i) => { v.push(r >= 4 && mesh.tag !== 'stiff' ? [p[0], p[1] + LIFT, p[2]] : p); tag.push(mesh.tags[i] || ''); mask.push(r ? 0 : Math.round(100 * clamp((skin(p) - hair(p)) / .035 + .15, 0, 1))); });
  for (let t of mesh.tris) {
    const [a, b, c] = t.map((i) => mesh.pts[i]), m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3 - (c0 ? c0[k] : 0));
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    if (r === 1) { m[0] = (a[0] + b[0] + c[0]) / 3; m[1] = 0; m[2] = (a[2] + b[2] + c[2]) / 3 + .21; }
    if (r < 7 && n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) t = [t[0], t[2], t[1]];
    tri.push(t.map((i) => i + base)); region.push(r === 1 ? 0 : r);
  }
}
const names = [...new Set(tag)];
writeFileSync(OUT, JSON.stringify({
  note: 'Generated by scripts/persona/build_person.mjs. Units: thousandths; mask: hair, percent.', style: 'person', ...(WHO === 'person' ? {} : { look: WHO }), ...(shape.slim ? { slim: shape.slim } : {}),
  tags: names, positions: v.flat().map((x) => Math.round(x * 1000)), tag: tag.map((t) => names.indexOf(t)),
  triangles: tri.flat(), region, mask, mouth: { y: MY }, eye: { x: EX, y: EY },
}) + '\n');
console.log(`${v.length} vertices, ${tri.length} triangles -> ${OUT}`);
