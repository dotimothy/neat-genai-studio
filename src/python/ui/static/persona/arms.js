/* The persona's arms and hands: jointed limbs cut from the same shards. */
import * as THREE from 'three';
import { POSES } from './gestures.js';
import { smoothLimb } from './person.js';

const LONG = 1.85;                       // elbow to wrist
const SHOULDER = new THREE.Vector3(-1.20, -2.10, -.18), UP = new THREE.Vector3(0, 1, 0);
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

const CONTACT = new Set(['chin', 'chest', 'fist', 'hips']);
// Elbow, wrist, fingers: how soon each follows, how stiff it is, how far it drifts.
const FOLLOW = [16, 9, 7], STIFF = [7, 9.5, 11.5], DRIFT = [.012, .028, .03];

export class Arm {
  /** @param {(positions: number[], part: 'skin'|'forearm'|'sleeve'|'cuff') => THREE.BufferGeometry} skin */
  constructor(side, material, skin, rnd, smooth = false, long = false) {
    this.smooth = smooth;
    this.shoulder = smooth ? new THREE.Vector3(-1.07, -1.90, -.22) : SHOULDER;
    this.shown = 0;                      // 0: in pieces, 1: whole
    this.pose = POSES.low.slice(); this.aim = POSES.low.slice(); this.vary = new Array(15).fill(0);
    this.speed = new Float32Array(15);
    this.name = this.next = 'low'; this.lag = 0; this.time = 0; this.phase = side * 1.9;
    this.root = new THREE.Group(); this.root.scale.x = side; this.root.visible = false;
    const joint = (parent, x, y, z, path, tip, part = 'skin') => {
      const g = new THREE.Group();
      g.position.set(x, y, z); g.rotation.order = 'ZXY';
      const mesh = new THREE.Mesh(skin(smooth ? smoothLimb(path, tip) : limb(path, tip, rnd), part), material);
      mesh.frustumCulled = false;
      g.add(mesh); parent.add(g);
      return g;
    };
    // A long sleeve is wider than the arm, and ends short of the hand.
    this.elbow = joint(this.root, 0, 0, 0, long ? [[0, 0, 0, .235, .225], [0, .42, 0, .240, .215], [0, .88, 0, .212, .185], [0, 1.38, 0, .178, .150], [0, 1.80, 0, .158, .125]]
      : [[0, 0, 0, .20, .19], [0, .42, 0, .215, .19], [0, .88, 0, .185, .16], [0, 1.38, 0, .140, .115], [0, LONG, 0, .108, .080]], false, long ? 'sleeve' : 'forearm');
    // The upper arm spans from the shoulder to wherever the elbow is: one unit long, stretched to fit.
    this.upper = joint(this.root, this.shoulder.x, this.shoulder.y, this.shoulder.z, [[0, 0, 0, .29, .27], [0, .25, 0, .28, .26], [0, .5, 0, .25, .235], [0, .76, 0, .22, .21], [0, 1, 0, .20, .19]], false, 'sleeve');
    if (smooth && !long) {               // a short sleeve over it
      const cuff = new THREE.Mesh(skin(smoothLimb([[0, -.02, 0, .33, .33], [0, .2, 0, .335, .325], [0, .42, 0, .325, .31], [0, .62, 0, .315, .30]], false, 24), 'cuff'), material);
      cuff.frustumCulled = false; this.upper.add(cuff);
    }
    this.reach = new THREE.Vector3();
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
  /** Move towards a pose. beat: a stressed syllable, sway: an added swing,
   *  lag: seconds until this hand follows, life: how much it drifts when held. */
  update(dt, name, { show, beat = 0, sway = 0, lag = 0, life = 1, room = 9, rand = Math.random }) {
    if (!this.root.visible && show) { const from = this.smooth ? 'side' : 'low'; this.pose = POSES[from].slice(); this.aim = POSES[from].slice(); this.speed.fill(0); this.name = from; }
    if (name !== this.next) { this.next = name; this.lag = lag; }
    this.lag -= dt;
    if (this.lag <= 0 && this.name !== this.next) {
      this.name = this.next;
      // Nobody makes the same gesture twice. A hand that touches the face or chest stays on it.
      const vary = CONTACT.has(name) ? .15 : 1, r = (k) => (rand() - .5) * k * vary;
      this.vary = [r(.16), r(.24), r(.14), r(.12), r(.24), r(.14), r(.16), r(.12), r(.18), 0, 0, 0, 0, 0, 0];
    }
    const to = POSES[this.name] || POSES.low, p = this.pose, t = this.time += dt;
    // Muscles: each joint speeds up, slows down and settles, and the motion runs
    // outwards, from the elbow to the wrist to the fingers.
    for (let left = dt; left > 1e-5; left -= 1 / 60) {
      const h = Math.min(left, 1 / 60);
      for (let i = 0; i < p.length; i++) {
        const part = i < 6 ? 0 : i < 9 ? 1 : 2;
        let goal = to[i] + this.vary[i] + life * DRIFT[part] * (Math.sin(t * .9 + i * 2.1 + this.phase) + .6 * Math.sin(t * 1.73 + i * 4.7 + this.phase));
        if (i === 1) goal -= beat * .12; else if (i === 3) goal += beat * .20; else if (i === 6) goal += beat * .26;
        this.aim[i] += (goal - this.aim[i]) * (1 - Math.exp(-FOLLOW[part] * h));
        this.speed[i] += ((this.aim[i] - p[i]) * STIFF[part] ** 2 - 2 * .82 * STIFF[part] * this.speed[i]) * h;
        p[i] += this.speed[i] * h;
      }
    }
    this.shown = Math.min(1, Math.max(0, this.shown + (show ? dt / .6 : -dt / .8)));
    this.root.visible = this.shown > .02;
    if (!this.root.visible) return;
    // Keep the hand on stage when the stage is narrow.
    const over = Math.max(0, LONG * Math.sin(p[5]) * Math.cos(p[3]) - p[0] + .32 + .85 * Math.max(0, Math.sin(p[5] + p[8])) - room);
    this.elbow.position.set(p[0] + over, p[1], p[2]);
    this.elbow.rotation.set(p[3], p[4], p[5] + sway * .7);
    this.reach.copy(this.elbow.position).sub(this.shoulder);
    const span = this.reach.length();
    this.upper.scale.y = span;
    this.upper.quaternion.setFromUnitVectors(UP, this.reach.divideScalar(span));
    this.wrist.rotation.set(p[6], p[7], p[8] + sway * .9);
    this.fingers.forEach((f, i) => {
      const c = Math.max(-.05, p[9 + i]);
      f.base.rotation.set(.10 + c * 1.40, 0, f.fan * (.35 + p[14]));
      f.end.rotation.set(.16 + c * 1.65, 0, 0);
    });
    this.thumb.rotation.set(.25 + p[13] * .75, 0, -.95 + p[13] * 1.15);
    this.thumbEnd.rotation.set(.15 + p[13] * .5, 0, .15 + p[13] * .5);
  }
}
