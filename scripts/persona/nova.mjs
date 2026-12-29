// Neat's counterpart, made of the same shards: a finer face, a bob that is longer
// at the front, narrower shoulders. Built by build_bust.mjs.
import { cone, ell, join, lock, mirrored, poloCollar, smax, smin, smooth } from './sculpt.mjs';
import { SLIM, slimmer } from './feminine.mjs';

function skin(p) {
  const q = [Math.abs(p[0]), p[1], p[2]];
  let d = ell(q, [0, .26, -.12], [.640, .71, .78]);
  d = smin(d, ell(q, [0, -.23, .20], [.510, .68, .53]), .16);
  d = smin(d, ell(q, [0, -.62, .32], [.350, .29, .37]), .16);
  d = smin(d, cone(q, [.45, -.40, .03], [.09, -.86, .50], .085, .085), .14);    // jaw line
  d = smin(d, ell(q, [0, -.862, .575], [.125, .100, .135]), .09);               // chin
  d = smin(d, ell(q, [.365, -.185, .455], [.175, .115, .165]), .14);            // cheekbone
  d = smin(d, cone(q, [.09, .165, .690], [.41, .175, .52], .042, .038), .10);   // brow
  d = smax(d, -ell(q, [.285, .0, .84], [.185, .105, .17]), .09);                // socket
  d = smin(d, ell(q, [0, -.565, .595], [.240, .165, .205]), .10);               // muzzle
  d = smin(d, cone(q, [0, .09, .675], [0, -.255, .865], .036, .054), .07);      // nose bridge
  d = smin(d, ell(q, [0, -.282, .872], [.062, .054, .068]), .04);
  d = smin(d, ell(q, [.068, -.312, .800], [.043, .036, .062]), .035);
  d = smin(d, ell(q, [.650, -.09, -.06], [.050, .17, .115]), .05);              // ear
  d = smin(d, cone(q, [0, -.60, -.16], [0, -1.95, -.30], .285, .35), .13);      // neck
  return d;
}
function hair(p) {
  const [x, y, z] = p, ax = Math.abs(x);
  let d = ell(p, [0, .30, -.18], [.725, .81, .85]);
  d = smin(d, cone(p, [-.24, .86, .28], [.40, .68, .42], .14, .17), .16);       // a fringe swept to the side
  d = smin(d, cone(p, [.40, .68, .42], [.64, .26, .22], .16, .11), .12);
  d = smin(d, ell(p, [0, -.26, -.50], [.54, .42, .36]), .16);
  const line = .74 * y - .67 * z + .035 + .16 * smooth(.42, .68, ax) - .12 * x * smooth(.3, .7, y);
  return smax(d, -line, .03);
}
const SIDE = [[.46, .66, .06, .03, .06], [.600, .46, .05, .10, .22], [.690, .14, .03, .115, .29], [.710, -.20, .03, .120, .31], [.690, -.50, .06, .115, .29], [.640, -.74, .13, .075, .20], [.610, -.88, .20, .012, .03]];
const BACK = [[0, .24, -.52, .30, .20], [0, -.02, -.47, .64, .37], [0, -.32, -.45, .66, .36], [0, -.58, -.43, .56, .28], [0, -.68, -.41, .22, .10]];
const body = (neat) => slimmer(neat.torso);
export default (neat) => ({ skin, hair, torso: body(neat), slim: SLIM, shirt: true, tones: { 1: '#2a2350', 2: '#d69ba6' },
  parts: () => [neat.neckTube(.266), poloCollar({ skin, torso: body(neat), r: .316, ...neat.POLO }), { region: 1, tag: 'stiff', ...join([lock(SIDE, 9, .22), lock(mirrored(SIDE), 9, .22), lock(BACK, 13, .12)]) }] });
