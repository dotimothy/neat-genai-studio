/* The persona's forearms and hands: jointed limbs cut from the same shards. */
import * as THREE from 'three';
import { POSES } from './gestures.js';

const LONG = 1.45;                       // elbow to wrist
const FINGERS = [[.150, .40, -.10], [.052, .45, -.02], [-.050, .42, .06], [-.145, .33, .15]];   // x, length, fan

/** Flat shards around a path of rings [x, y, z, half width, half depth]. */
function limb(path, tip, rnd) {
  const pos = [], add = (...v) => { for (const p of v) pos.push(p.x, p.y, p.z); };
  const rings = path.map(([x, y, z, w, d], i) => Array.from({ length: 6 }, (_, k) => {
    const a = (k + (i % 2) * .5) / 6 * Math.PI * 2, j = 1 + (rnd() - .5) * .14;
    return new THREE.Vector3(x + Math.cos(a) * w * j, y + (rnd() - .5) * .018, z + Math.sin(a) * d * j);
  }));
  const cap = (ring, at, flip) => { for (let k = 0; k < 6; k++) { const a = ring[k], b = ring[(k + 1) % 6]; flip ? add(a, at, b) : add(a, b, at); } };
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < 6; k++) {
    const a = rings[i], b = rings[i + 1], n = (k + 1) % 6;
    if (i % 2) { add(a[k], b[k], a[n]); add(a[n], b[k], b[n]); } else { add(a[k], b[k], b[n]); add(a[k], b[n], a[n]); }
  }
  const [x0, y0, z0, w0] = path[0], [x, y, z, w] = path.at(-1);
  cap(rings[0], new THREE.Vector3(x0, y0 - w0 * .5, z0), false);        // closed ends hide the joints
  cap(rings.at(-1), new THREE.Vector3(x, y + w * (tip ? .8 : .5), z), true);
  return pos;
}

export class Arm {
  /** @param {(positions: number[], part: 'skin'|'sleeve') => THREE.BufferGeometry} skin */
  constructor(side, material, skin, rnd) {
    this.shown = 0;                      // 0: in pieces, 1: whole
    this.pose = POSES.low.slice();
    this.root = new THREE.Group(); this.root.scale.x = side; this.root.visible = false;
    const joint = (parent, x, y, z, path, tip, part = 'skin') => {
      const g = new THREE.Group();
      g.position.set(x, y, z); g.rotation.order = 'ZXY';
      const mesh = new THREE.Mesh(skin(limb(path, tip, rnd), part), material);
      mesh.frustumCulled = false;
      g.add(mesh); parent.add(g);
      return g;
    };
    this.elbow = joint(this.root, 0, 0, 0, [[0, 0, 0, .22, .20], [0, .38, 0, .215, .19], [0, .78, 0, .175, .15], [0, 1.14, 0, .135, .11], [0, LONG, 0, .108, .080]], false, 'sleeve');
    this.wrist = joint(this.elbow, 0, LONG, 0, [[0, 0, 0, .110, .080], [0, .13, 0, .165, .088], [0, .29, 0, .215, .080], [0, .45, .01, .205, .062]], false);
    this.fingers = FINGERS.map(([x, long, fan]) => {
      const a = long * .52, b = long * .48;
      const base = joint(this.wrist, x, .43 - Math.abs(x) * .22, .01, [[0, 0, 0, .056, .056], [0, a * .5, 0, .051, .050], [0, a, 0, .049, .047]], false);
      const end = joint(base, 0, a, 0, [[0, 0, 0, .048, .046], [0, b * .5, 0, .043, .040], [0, b * .85, 0, .034, .031]], true);
      return { base, end, fan };
    });
    this.thumb = joint(this.wrist, .13, .12, .03, [[0, 0, 0, .070, .062], [0, .12, 0, .062, .056], [0, .21, 0, .053, .048]], false);
    this.thumbEnd = joint(this.thumb, 0, .21, 0, [[0, 0, 0, .052, .047], [0, .09, 0, .047, .042], [0, .15, 0, .036, .032]], true);
  }
  /** Move towards a pose. beat: a stressed syllable, sway: an added swing. */
  update(dt, name, { show, beat = 0, sway = 0, rate = 6.5, room = 9 }) {
    const to = POSES[name] || POSES.low, p = this.pose;
    if (!this.root.visible && show) for (let i = 0; i < p.length; i++) p[i] = to[i];      // assemble in place
    for (let i = 0; i < p.length; i++) p[i] += (to[i] - p[i]) * (1 - Math.exp(-(i < 6 ? rate : rate * 1.5) * dt));   // the hand leads the arm
    this.shown = Math.min(1, Math.max(0, this.shown + (show ? dt / .75 : -dt / .5)));
    this.root.visible = this.shown > .02;
    if (!this.root.visible) return;
    // Keep the hand on stage when the stage is narrow.
    const over = Math.max(0, LONG * Math.sin(p[5]) * Math.cos(p[3]) - p[0] + .66 - room);
    this.elbow.position.set(p[0] + over, p[1] - beat * .10, p[2]);
    this.elbow.rotation.set(p[3] + beat * .22, p[4], p[5] + sway);
    this.wrist.rotation.set(p[6] + beat * .30, p[7], p[8] + sway * .5);
    this.fingers.forEach((f, i) => {
      const c = p[9 + i];
      f.base.rotation.set(.10 + c * 1.40, 0, f.fan * (.35 + p[14]));
      f.end.rotation.set(.16 + c * 1.65, 0, 0);
    });
    this.thumb.rotation.set(.25 + p[13] * .75, 0, -.95 + p[13] * 1.15);
    this.thumbEnd.rotation.set(.15 + p[13] * .5, 0, .15 + p[13] * .5);
  }
}
