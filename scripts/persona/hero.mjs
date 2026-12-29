// The shape of the hero: a square jaw, swept-up hair, broad shoulders, a suit
// and a cape held by two clasps. An original character in SiMa.ai's colours, not
// a copy of any comic's hero. Built by build_person.mjs.
import { cone, ell, join, smax, smin, smooth, tube } from './sculpt.mjs';

function skin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .26, -.12], [.650, .72, .785]);
  d = smin(d, ell(q, [0, -.26, .18], [.555, .70, .540]), .18);
  d = smin(d, ell(q, [0, -.64, .26], [.450, .34, .41]), .15);
  d = smin(d, cone(q, [.51, -.42, .03], [.17, -.89, .47], .108, .108), .15);    // a square jaw
  d = smin(d, ell(q, [0, -.920, .545], [.215, .120, .155]), .09);               // a broad chin
  d = smin(d, ell(q, [.365, -.21, .46], [.180, .115, .170]), .14);              // cheekbone
  d = smin(d, cone(q, [.09, .155, .695], [.43, .165, .53], .056, .050), .10);   // brow
  d = smax(d, -ell(q, [.285, .0, .865], [.19, .10, .15]), .12);                 // socket
  d = smin(d, ell(q, [0, -.565, .585], [.25, .165, .205]), .12);                // muzzle
  d = smin(d, cone(q, [0, .07, .675], [0, -.28, .865], .044, .066), .09);       // a straight nose
  d = smin(d, ell(q, [0, -.300, .875], [.076, .060, .078]), .05);
  d = smin(d, ell(q, [.088, -.322, .798], [.053, .043, .070]), .045);
  d = smin(d, ell(q, [.665, -.09, -.06], [.055, .19, .125]), .05);              // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .39, .46), .15);       // a strong neck
  return d;
}
function hair(p) {
  const [x, y, z] = p, ax = Math.abs(x);
  let d = ell(p, [0, .29, -.17], [.700, .795, .830]);
  d = smin(d, cone(p, [-.26, .86, .24], [.26, .92, .18], .14, .15), .30);       // swept up and back
  d = smin(d, cone(p, [.26, .90, .18], [.52, .52, .08], .12, .08), .28);
  d = smin(d, ell(p, [0, -.25, -.55], [.50, .38, .30]), .18);                   // nape
  const line = .74 * y - .67 * z - .075 + .13 * smooth(.35, .70, ax) - .06 * Math.exp(-(((ax - .36) / .12) ** 2)) * smooth(.3, .6, y);
  return smax(d, -line, .05);
}
function torso(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, -2.55, -.20], [1.03, 1.00, .50]);
  d = smin(d, cone(q, [0, -1.42, -.28], [1.00, -1.82, -.26], .29, .27), .24);   // trapezius
  d = smin(d, ell(q, [1.13, -2.08, -.24], [.35, .38, .35]), .13);               // shoulder
  d = smin(d, ell(q, [.42, -2.28, .14], [.50, .37, .27]), .12);                 // chest
  d = smin(d, cone(q, [0, -2.3, -.18], [0, -3.7, -.18], .92, .74) + .42 * smooth(.2, .9, Math.abs(p[2] + .18)), .2);
  return d;
}

// The cape runs around the neck from clasp to clasp, over the shoulders, and
// falls behind the arms. s: across, -1 to 1; t: from the neck down, 0 to 1.
const CLASP = 1.02;
const arm = (p) => cone([Math.abs(p[0]), p[1], p[2]], [1.10, -2.06, -.22], [1.50, -3.5, -.18], .34, .30);
function capeAt(s, t) {
  const a = Math.PI - s * (Math.PI - CLASP), out = Math.abs(s);
  const p0 = [Math.sin(a) * .50, -1.46 - .16 * (Math.cos(a) + 1) / 2, -.22 + Math.cos(a) * .50];
  const p1 = [s * 1.12, -1.66, -.30 - .36 * (1 - out)], p2 = [s * 1.52, -2.32, -.74 - .05 * (1 - out)];
  let p;
  if (t < .36) { const u = t / .36, w = 1 - u; p = p0.map((x, k) => w * w * x + 2 * u * w * p1[k] + u * u * p2[k]); }
  else { const u = (t - .36) / .64; p = [p2[0] + s * .42 * u, p2[1] - 1.75 * u, p2[2] - .16 * u]; }
  const fall = smooth(.16, .75, t);
  p[2] += .085 * fall * Math.cos(s * 17); p[0] += .030 * fall * Math.sin(s * 17);      // folds
  for (let k = 0; k < 90 && Math.min(torso(p), arm(p)) < .035; k++) p = [p[0], p[1] + (t < .30 ? .006 : 0), p[2] - (t < .16 ? 0 : .008)];
  return p;
}
function cape() {
  const U = 72, V = 26, pts = [], tris = [];
  for (let i = 0; i <= U; i++) for (let j = 0; j <= V; j++) {
    pts.push(capeAt(i / U * 2 - 1, j / V));
    if (i < U && j < V) { const q = i * (V + 1) + j; tris.push([q, q + 1, q + V + 1], [q + 1, q + V + 2, q + V + 1]); }
  }
  return { region: 13, pts, tris };
}
function clasps() {
  const disc = (s) => {
    let [x, y, z] = capeAt(s, .03); z += .055;
    return tube([[-.045, .070], [.0, .088], [.020, .080], [.034, .045], [.038, .002]].map(([dz, r]) => ({ c: [x + s * dz * .35, y, z + dz], u: [r, 0, 0], v: [0, r, 0] })), 18);
  };
  return { region: 11, ...join([disc(-1), disc(1)]) };
}
export default () => ({ skin, hair, torso, neck: .385, collar: { gap: .004, r: .445, fall: .13, tip: .05 }, parts: () => [cape(), clasps()] });
