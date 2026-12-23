// The butler's counterpart: the same livery, silver hair gathered in a bun, and
// small earrings. An original character. Built by build_person.mjs.
import { cone, ell, smax, smin, smooth } from './sculpt.mjs';
import { EYES, SLIM, skin, slimmer } from './feminine.mjs';
import { COLLAR, bead, bowTie, spectacles, torso } from './butler.mjs';

function hair(p) {
  const [x, y, z] = p, ax = Math.abs(x);
  let d = ell(p, [0, .30, -.17], [.700, .800, .840]);
  d = smin(d, cone([ax, y, z], [.10, .92, .16], [.52, .56, .22], .10, .10), .20);      // swept up and back
  d = smin(d, ell(p, [0, 1.06, -.42], [.285, .245, .270]), .05);                // the bun
  d = smin(d, ell(p, [0, -.16, -.55], [.46, .32, .28]), .18);
  const line = .74 * y - .67 * z - .035 + .13 * smooth(.35, .66, ax);
  return smax(d, -line, .05);
}
export default () => ({ skin, hair, torso: slimmer(torso), neck: .315, slim: SLIM, eyes: EYES, collar: { ...COLLAR, r: .385 },
  parts: (onFace) => [spectacles(onFace), bowTie(), ...[-1, 1].map((s) => ({ region: 10, tag: 'stiff', ...bead([s * .690, -.275, -.02], .034) }))] });
