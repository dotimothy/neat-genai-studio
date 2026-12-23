/* Deep space behind the persona: small Neat stars flying past, on the GPU. */
import * as THREE from 'three';

const COUNT = 420, DEPTH = 26;
export class Space {
  constructor(noise, calm) {
    this.calm = calm; this.speed = 0;
    // The mark itself: four points, each with a light and a deep half.
    const tones = ['#2a9c4f', '#a4cc2d', '#5f9a26', '#d26728', '#d1cee6', '#3a78c9', '#5998dd', '#c0e8db'];
    const pos = [], col = [], c = new THREE.Color(), at = (i) => { const a = i * Math.PI / 4, r = i % 2 ? .25 : 1; return [Math.sin(a) * r, Math.cos(a) * r]; };
    for (let i = 0; i < 8; i++) {
      pos.push(0, 0, 0, ...at(i + 1), 0, ...at(i), 0);
      c.set(tones[i]); for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
    }
    const g = new THREE.InstancedBufferGeometry(), place = [], rand = [];
    g.instanceCount = COUNT;
    for (let i = 0; i < COUNT; i++) {
      place.push((noise() - .5) * 27, (noise() - .5) * 17, noise() * DEPTH);
      // Mostly dust, some stars, a few large ones.
      const q = noise();
      rand.push(q < .60 ? .018 + noise() * .022 : q < .94 ? .06 + noise() * .09 : .20 + noise() * .16, noise(), noise(), noise());
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aTone', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aPlace', new THREE.InstancedBufferAttribute(new Float32Array(place), 3));
    g.setAttribute('aRand', new THREE.InstancedBufferAttribute(new Float32Array(rand), 4));
    this.uniforms = { uTravel: { value: 0 }, uTime: { value: 0 }, uPulse: { value: 0 }, uLight: { value: 0 }, uDim: { value: 0 }, uWarp: { value: 0 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec3 aTone, aPlace; attribute vec4 aRand;
        uniform float uTravel, uTime, uPulse, uWarp;
        varying vec3 vTone; varying float vFade;
        void main() {
          float z = mod(aPlace.z + uTravel * (.7 + .6 * aRand.y), ${DEPTH}.) - 23.;
          float a = uTime * (aRand.z - .5) * .5 + aRand.w * 6.283, turn = cos(uTime * (.3 + aRand.y) + aRand.w * 9.);
          vec2 p = position.xy * vec2(.45 + .55 * abs(turn), 1.);
          p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p * aRand.x * (1. + uPulse * .7);
          // At speed the stars draw out away from the centre.
          vec2 out2 = normalize(aPlace.xy + 1e-3);
          p += out2 * dot(p, out2) * uWarp * 2.2;
          float near = length(aPlace.xy) < 2.8 ? -1.6 : 2.6;       // none in front of the figure
          vFade = smoothstep(-23., -15., z) * (1. - smoothstep(near - 2., near, z))
                * (.55 + .45 * sin(uTime * (.8 + 2. * aRand.z) + aRand.w * 40.) + uPulse * .4);
          vTone = aTone;
          gl_Position = projectionMatrix * viewMatrix * vec4(aPlace.xy + p, z, 1.);
        }`,
      fragmentShader: /* glsl */`
        uniform float uLight, uDim; varying vec3 vTone; varying float vFade;
        void main() {
          float a = clamp(vFade, 0., 1.) * mix(.95, .55, uLight) * (1. - .65 * uDim);
          if (a < .01) discard;
          gl_FragColor = vec4(mix(vTone * 1.25, vTone * .8, uLight), a);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -1;
  }
  /** Drifts at rest, holds its breath to listen, flows a little faster in thought, beats with the voice. */
  update(dt, time, state, level) {
    const u = this.uniforms, slow = this.calm ? .12 : 1;
    const want = { idle: .55, listening: .18, thinking: .9, loading: 3, speaking: 1.0, offline: .12 }[state] ?? .5;
    this.speed += (want - this.speed) * (1 - Math.exp(-(want > this.speed ? 2.2 : 1.6) * dt));
    u.uTravel.value = (u.uTravel.value + (this.speed + level * 1.6) * slow * dt) % (DEPTH * 1000);
    u.uWarp.value = this.calm ? 0 : Math.max(0, this.speed - 1.4) / 4;
    u.uTime.value = time;
    u.uPulse.value += (level - u.uPulse.value) * (1 - Math.exp(-12 * dt));
  }
}
