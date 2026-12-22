// Timothy's counterpart: the same polo, shoulder-length dark hair parted at the
// side. An original character. Built by build_person.mjs.
import { cone, ell, join, lock, mirrored, smax, smin, smooth } from './sculpt.mjs';
import { EYES, SLIM, skin, slimmer } from './feminine.mjs';

function hair(p) {
  const [x, y, z] = p, ax = Math.abs(x);
  let d = ell(p, [0, .29, -.17], [.730, .800, .845]);
  d = smin(d, cone(p, [-.22, .90, .14], [.34, .80, .26], .10, .11), .26);       // swept over from the part
  d = smin(d, cone(p, [.34, .78, .28], [.60, .40, .14], .11, .09), .20);
  d = smin(d, ell(p, [0, -.25, -.50], [.56, .42, .34]), .18);
  const line = .74 * y - .67 * z - .005 + .22 * smooth(.42, .66, ax) - .14 * x * smooth(.3, .7, y) - .06 * Math.exp(-(((x + .24) / .14) ** 2)) * smooth(.3, .6, y);
  return smax(d, -line, .05);
}
// It hangs past the ears to the collar, and turns with the head.
const SIDE = [[.44, .70, .04, .02, .05], [.53, .60, .03, .080, .17], [.640, .38, .01, .100, .235], [.700, .08, -.03, .105, .280], [.715, -.25, -.04, .112, .300],
  [.700, -.56, -.03, .122, .300], [.655, -.82, .00, .115, .265], [.590, -1.00, .04, .080, .190], [.555, -1.07, .06, .010, .030]];
const BACK = [[0, .30, -.50, .30, .20], [0, .05, -.46, .64, .36], [0, -.35, -.43, .69, .37], [0, -.75, -.41, .67, .35], [0, -1.02, -.38, .58, .28], [0, -1.12, -.36, .20, .08]];
export default (person) => ({ skin, hair, torso: slimmer(person.torso), neck: .315, slim: SLIM, eyes: EYES,
  collar: { gap: .20, r: .415, fall: .18, tip: .15 },
  parts: () => [{ region: 12, tag: 'stiff', ...join([lock(SIDE, 20), lock(mirrored(SIDE), 20), lock(BACK, 36)]) }] });
