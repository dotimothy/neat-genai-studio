// Tools shared by the persona sculptors: distance shapes, and points on them
// triangulated into a skin.
import Delaunator from 'delaunator';

// ---- small maths ----------------------------------------------------------
let seed = 20261;
export const rnd = () => {                       // mulberry32: the same bust every build
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

export const smin = (a, b, k) => { const h = clamp(.5 + .5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h); };
export const smax = (a, b, k) => -smin(-a, -b, k);
export function ell(p, c, r) {
  const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
  const k0 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  const k1 = Math.hypot(x / r[0] ** 2, y / r[1] ** 2, z / r[2] ** 2);
  return k1 < 1e-9 ? -Math.min(...r) : k0 * (k0 - 1) / k1;
}
export function cone(p, a, b, ra, rb) {          // capsule with a linear radius
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2), 0, 1);
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - (ra + (rb - ra) * t);
}

// Distance from `c` along unit `v` to the outside of the field.
export function cast(field, c, v) {
  let t = 3.4;                            // march inwards: the outermost surface wins
  for (let i = 0; i < 90; i++) {
    const d = field([c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t]);
    if (Math.abs(d) < 4e-4 || t < .02) break;
    t -= d * .7;
  }
  return [c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t];
}

// ---- irregular points, triangulated on the sphere of directions -------------
export function shell({ field, center, floor, fixed, spacing, tries, blocked = () => false, loops = [] }) {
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

// ---- separate pieces: hair that hangs, things that are worn ----------------
/** A closed tube through rings of { c: centre, u, v: the two half axes }. */
export function tube(rings, sides, closed = false) {
  const pts = [], tris = [], n = rings.length;
  for (const { c, u, v } of rings) for (let k = 0; k < sides; k++) {
    const a = k / sides * 2 * Math.PI;
    pts.push(c.map((x, i) => x + Math.cos(a) * u[i] + Math.sin(a) * v[i]));
  }
  for (let i = 0; i + (closed ? 0 : 1) < n; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + (k + 1) % sides, c = (i + 1) % n * sides + k, d = (i + 1) % n * sides + (k + 1) % sides;
    tris.push([a, c, b], [b, c, d]);
  }
  return { pts, tris };
}
export const join = (meshes) => meshes.reduce((all, m) => {
  const base = all.pts.length;
  all.pts.push(...m.pts); all.tris.push(...m.tris.map((t) => t.map((i) => i + base)));
  return all;
}, { pts: [], tris: [] });
/** A lock of hair down a path of [x, y, z, half width, half depth]. rough: how
 *  uneven, for the figures made of shards. */
export const lock = (path, sides, rough = 0) => {
  const j = () => 1 + (rnd() - .5) * rough;
  const { pts, tris } = tube(path.map(([x, y, z, a, b]) => ({ c: [x, y + (rnd() - .5) * rough * .1, z], u: [a * j(), 0, 0], v: [0, 0, b * j()] })), sides);
  return { pts, tris: tris.map(([a, b, c]) => [a, c, b]) };        // facing outwards
};
export const mirrored = (path) => path.map(([x, ...rest]) => [-x, ...rest]);

/** A soft polo collar, after the shirts SiMa.ai people wear: the fold runs from
 *  high on the back of the neck down to a V in front, and two thin leaves lie flat
 *  on the shirt beside it. `neckline` is the fold's height at angle a (0 in front);
 *  person.js has the same curve in GLSL. */
export const NECK_Z = -.20;
export const neckline = (a, { back, dip }) => back - dip * (1 - Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / Math.PI) ** 3;
export function poloCollar({ skin, torso, r, back, dip, width, sides = 64 }) {
  const ROWS = sides < 50 ? [-1, 0, .07, .40, .75, .96, 1] : [-1, -.3, 0, .07, .2, .4, .6, .8, .95, 1], GAP = .05, pts = [], tris = [], V = ROWS.length;
  const field = (p) => Math.min(torso(p), skin(p)), e = .004;
  for (let i = 0; i <= sides; i++) for (const v of ROWS) {
    const a = GAP + i / sides * (2 * Math.PI - 2 * GAP), side = Math.sign(Math.sin(a)) || 1, s = 1 - Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / Math.PI;
    const lat = smooth(.30, .85, s), w = width * (1 + .35 * lat), roll = Math.min(1, Math.max(0, v) * 5), out = r + (v < 0 ? .045 * v * (1 - lat) - .004 : .022 * Math.sin(roll * Math.PI / 2));
    let p = [Math.sin(a) * out, neckline(a, { back, dip }) + (v < 0 ? v * .26 * (1 - lat) : .012 * Math.sin(roll * Math.PI)), NECK_Z + Math.cos(a) * out];
    for (let k = 0; k < 80 && field(p) < (v < 0 ? .006 : .020); k++) p = [p[0] + Math.sin(a) * .006, p[1], p[2] + Math.cos(a) * .006];
    if (v > .07) {
      p[0] += side * lat * w * v * .85; p[1] -= w * v * (1 - .62 * lat);
      const lift = v === 1 ? .006 : .024;
      for (let k = 0; k < 14; k++) {              // settle on the cloth
        const f = field(p), g = [0, 1, 2].map((n) => (field(p.map((x, m) => x + (m === n ? e : 0))) - f) / e), l = Math.hypot(...g) || 1;
        p = p.map((x, n) => x + g[n] / l * (lift - f) * .7);
      }
    }
    pts.push(p);
  }
  for (let i = 0; i < sides; i++) for (let j = 0; j + 1 < V; j++) { const q = i * V + j; tris.push([q, q + 1, q + V], [q + 1, q + V + 1, q + V]); }
  return { region: 7, pts, tris };
}
