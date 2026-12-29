// The shape of the butler: tall and spare, a long face with a high forehead and
// silver hair at the sides, a tailcoat, a bow tie and half-moon spectacles.
// An original character, not a portrait. Built by build_person.mjs.
import { cone, ell, join, smax, smin, smooth, tube } from './sculpt.mjs';

function skin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .27, -.13], [.610, .745, .775]);
  d = smin(d, ell(q, [0, -.24, .16], [.505, .72, .545]), .18);
  d = smin(d, ell(q, [0, -.66, .24], [.375, .37, .41]), .16);
  d = smin(d, cone(q, [.43, -.42, .02], [.13, -.93, .44], .095, .10), .18);     // a long jaw
  d = smin(d, ell(q, [0, -.955, .53], [.165, .125, .145]), .11);                // chin
  d = smin(d, ell(q, [.36, -.21, .45], [.165, .095, .165]), .12);               // high cheekbone
  d = smax(d, -ell(q, [.47, -.49, .56], [.15, .20, .16]), .16);                 // hollow cheek
  d = smin(d, cone(q, [.08, .165, .690], [.42, .175, .52], .055, .050), .11);   // brow
  d = smax(d, -ell(q, [.285, .0, .865], [.185, .100, .15]), .12);               // socket
  d = smin(d, ell(q, [.455, -.01, .40], [.125, .20, .155]), .10);               // temple, behind the corner of the eye
  d = smin(d, ell(q, [0, -.565, .575], [.235, .170, .200]), .12);               // muzzle
  d = smin(d, cone(q, [0, .07, .675], [0, -.29, .890], .046, .074), .10);       // a long, straight nose
  d = smin(d, ell(q, [0, -.315, .892], [.084, .064, .082]), .055);
  d = smin(d, ell(q, [.094, -.335, .805], [.056, .046, .074]), .05);
  d = smin(d, cone(q, [.03, -.455, .795], [.195, -.500, .690], .030, .016), .035);   // moustache
  d = smin(d, ell(q, [.625, -.09, -.06], [.060, .215, .130]), .05);             // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .32, .37), .15);       // neck
  return d;
}
function hair(p) {
  const x = Math.abs(p[0]), y = p[1], z = p[2];
  let d = ell(p, [0, .275, -.155], [.640, .765, .800]);
  d = smin(d, ell([x, y, z], [.555, .13, -.16], [.115, .27, .36]), .12);        // fuller above the ears
  d = smin(d, ell(p, [0, -.22, -.55], [.45, .36, .28]), .18);                   // nape
  // Far back on top, further at the temples, forward again above the ears.
  const line = .74 * y - .67 * z - .335 + .36 * smooth(.40, .62, x) - .07 * Math.exp(-(((x - .32) / .12) ** 2));
  return smax(d, -line, .05);
}
export function torso(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, -2.62, -.20], [.94, 1.05, .47]);
  d = smin(d, cone(q, [0, -1.48, -.28], [.98, -1.84, -.26], .24, .23), .24);
  d = smin(d, ell(q, [1.08, -2.08, -.24], [.30, .33, .31]), .15);               // a padded shoulder
  d = smin(d, ell(q, [.40, -2.36, .08], [.46, .42, .25]), .24);
  d = smin(d, cone(q, [0, -2.3, -.18], [0, -3.7, -.18], .86, .80) + .42 * smooth(.2, .9, Math.abs(p[2] + .18)), .2);
  return d;
}

/** A ball, worn as an earring. */
export const bead = (c, r) => tube([-1, -.8, -.4, 0, .4, .8, 1].map((k) => ({ c: [c[0], c[1] + r * k, c[2]], u: [r * Math.sqrt(1.001 - k * k), 0, 0], v: [0, 0, r * Math.sqrt(1.001 - k * k)] })), 10);

/** A wire of radius r along a line. */
function wire(line, r, closed = false) {
  const n = line.length;
  return tube(line.map((c, i) => {
    const a = line[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = line[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const t = b.map((x, k) => x - a[k]), l = Math.hypot(...t) || 1; t.forEach((x, k) => { t[k] = x / l; });
    const side = Math.abs(t[2]) > .8 ? [1, 0, 0] : [0, 0, 1], dot = side.reduce((s, x, k) => s + x * t[k], 0);
    const u = side.map((x, k) => x - dot * t[k]), m = Math.hypot(...u); u.forEach((x, k) => { u[k] = x / m * r; });
    return { c, u, v: [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]] };
  }), 6, closed);
}

export function spectacles(onFace) {
  const X = .272, TOP = -.125, W = .150, H = .105, R = .0095, nose = onFace(0, -.15)[2] + .012, z = (x) => nose - .015 - .50 * Math.max(0, Math.abs(x) - .10) ** 1.6;
  const parts = [];
  for (const s of [-1, 1]) {
    const rim = [];
    for (let i = 0; i <= 16; i++) { const a = i / 16 * Math.PI; rim.push([s * (X + W * Math.cos(a)), TOP - H * Math.sin(a) ** .8]); }
    for (let i = 1; i < 10; i++) { const k = -1 + i / 5; rim.push([s * (X + W * k), TOP + .012 * (1 - k * k)]); }
    parts.push(wire(rim.map(([x, y]) => [x, y, z(x)]), R, true));
    const x = X + W;
    parts.push(wire([[s * x, TOP, z(x)], [s * (x + .06), TOP + .02, z(x) - .05], [s * .610, TOP + .06, .36], [s * .648, TOP + .10, .10], [s * .650, TOP + .09, -.06]], R * .9));
  }
  parts.push(wire([-1, -.6, -.2, .2, .6, 1].map((k) => [k * (X - W), TOP + .035 * (1 - k * k), nose + .010 * (1 - k * k) + (z(X - W) - nose) * k * k]), R));
  return { region: 10, tag: 'stiff', ...join(parts) };
}
export function bowTie() {
  const Y = -1.60, Z = .475, ring = (x, h, d, z = 0, y = 0) => ({ c: [x, Y + y, Z + z], u: [0, h, 0], v: [0, 0, d] });
  const wing = (s) => tube([[.02, .035, .035], [.06, .048, .046], [.12, .078, .052], [.19, .105, .046], [.25, .112, .034], [.275, .100, .016], [.278, .004, .003]]
    .map(([x, h, d]) => ring(s * x, h, d, -.45 * x * x)), 14);
  const knot = tube([[-.052, .004, .004], [-.048, .040, .040], [-.02, .052, .058], [.02, .052, .058], [.048, .040, .040], [.052, .004, .004]].map(([x, h, d]) => ring(x, h, d, .012)), 14);
  return { region: 11, ...join([wing(-1), wing(1), knot]) };
}

export const COLLAR = { gap: .07, r: .405, fall: .15, tip: .07 };
export default () => ({ skin, hair, torso, neck: .350, collar: COLLAR, parts: (onFace) => [spectacles(onFace), bowTie()] });
