// What the feminine characters share: a finer face and a narrower frame on the
// same rig. Used by tessa.mjs and winifred.mjs.
import { cone, ell, smax, smin } from './sculpt.mjs';

export const SLIM = .88;                   // how wide the shoulders are, against the others
export const EYES = { up: .064, dn: .044, out: .100, under: .074 };
export const slimmer = (field) => (p) => field([p[0] / SLIM, p[1], p[2]]) * SLIM;

export function skin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .26, -.12], [.640, .71, .78]);
  d = smin(d, ell(q, [0, -.22, .18], [.545, .67, .54]), .18);
  d = smin(d, ell(q, [0, -.58, .26], [.405, .33, .41]), .18);
  d = smin(d, cone(q, [.42, -.40, .04], [.11, -.84, .46], .095, .095), .20);    // a soft jaw
  d = smin(d, ell(q, [0, -.855, .545], [.130, .100, .135]), .12);               // small chin
  d = smin(d, ell(q, [.350, -.225, .47], [.190, .140, .165]), .15);             // high, full cheek
  d = smin(d, cone(q, [.10, .17, .665], [.40, .18, .515], .045, .040), .13);    // brow
  d = smax(d, -ell(q, [.285, .0, .865], [.19, .10, .15]), .12);                 // socket
  d = smin(d, ell(q, [0, -.565, .580], [.235, .160, .205]), .12);               // muzzle
  d = smin(d, cone(q, [0, .05, .655], [0, -.26, .830], .038, .056), .10);       // a finer nose
  d = smin(d, ell(q, [0, -.285, .848], [.068, .056, .070]), .05);
  d = smin(d, ell(q, [.076, -.310, .785], [.046, .038, .062]), .045);
  d = smin(d, ell(q, [.655, -.10, -.06], [.048, .165, .110]), .05);             // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .29, .35), .15);       // neck
  return d;
}
