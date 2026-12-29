/* How each realistic character is painted. A sculpt names its look; person.js
 * turns it into a shader. Colours are sRGB, 0 to 1.
 *   skin, blush, warmth   lips: [upper, lower, strength, gloss]
 *   brow: { at, arch, thick, tone }   lash: width   hair: [dark, how much lighter]
 *   lid: height of the upper lid, full: how full the lips are
 *   edge: how ragged the hairline is, comb: which way the strands run
 *   face: more paint for the face   clothes: GLSL for the cloth
 *   gloves, sleeves ('short' or 'long'), logo
 *   tone: average colour per region, for the pieces in flight   eyes */
import { POLO, paint } from './person.js';

/** A butler's livery: black tailcoat with satin lapels, grey waistcoat, white
 *  shirt, bow tie and gloves, and half-moon spectacles in gold wire. */
const LIVERY = /* glsl */`
      if (vKind < 7.5) p.y -= .13;                                                                // LIFT in build_person.mjs
      vec3 coat = lin(vec3(.105, .110, .130)), white = lin(vec3(.945, .950, .955));
      base = coat; gloss = .05; power = 12.; wrap = .30; fuzz = .22;
      if (vKind < 6.5) {
        float ahead = smoothstep(-.12, .06, p.z);
        n = normalize(n + .10 * vec3(noise(p * vec3(5., 2.2, 4.)) - .5, noise(p * vec3(3., 2., 4.) + 7.) - .5, 0.));
        shade *= .95 + .10 * noise(p * vec3(6., 2.4, 5.));
        base *= .92 + .16 * noise(p * 130.);
        // Three layers, each opening in a V: coat, waistcoat, shirt.
        float vest = .06 + .47 * smoothstep(-3.05, -1.55, p.y), shirt = .34 * smoothstep(-2.50, -1.52, p.y);
        float lapel = .165 * smoothstep(-3.0, -2.45, p.y) * (1. + .55 * smoothstep(-2.10, -1.98, p.y) * smoothstep(-1.86, -1.90, p.y));
        float inVest = ahead * smoothstep(.007, -.007, ax - vest), inShirt = ahead * smoothstep(.006, -.006, ax - shirt);
        float onLapel = ahead * (1. - inVest) * smoothstep(.007, -.007, ax - vest - lapel);
        base = mix(base, lin(vec3(.155, .160, .185)), onLapel); gloss = mix(gloss, .30, onLapel); power = mix(power, 26., onLapel);
        shade *= 1. - .55 * ahead * smoothstep(.022, .0, ax - vest - lapel) * smoothstep(-.004, .004, ax - vest - lapel);     // the lapel's shadow
        shade *= 1. - .45 * onLapel * smoothstep(.010, .003, abs(p.y + 1.925 + .45 * (ax - vest - .08)));                       // its notch
        vec3 grey = lin(vec3(.44, .46, .50)) * (.90 + .14 * step(.5, fract(p.x * 26.)));
        base = mix(base, grey, inVest); gloss = mix(gloss, .06, inVest); wrap = mix(wrap, .45, inVest);
        shade *= 1. - .40 * inVest * smoothstep(.050, .0, vest - ax);                                                          // under the coat
        base = mix(base, white, inShirt); shade *= 1. - .10 * inShirt * smoothstep(.030, .0, shirt - ax);
        shade *= 1. - .12 * inShirt * smoothstep(.006, .002, abs(fract(ax * 13. + .5) - .5) / 13.) * step(ax, .20);            // pleats
        for (int i = 0; i < 3; i++) {
          float r = length(p.xy - vec2(0., -1.80 - .20 * float(i)));                                                          // studs
          base = mix(base, lin(vec3(.10, .11, .13)), inShirt * smoothstep(.020, .016, r));
          float q = length(p.xy - vec2(0., -2.60 - .19 * float(i)));                                                          // waistcoat buttons
          base = mix(base, lin(vec3(.80, .66, .36)), inVest * smoothstep(.026, .022, q)); gloss = mix(gloss, .5, inVest * smoothstep(.026, .022, q));
        }
        // A folded handkerchief in the breast pocket.
        vec2 h = p.xy - vec2(.62, -2.18); float peak = .045 + .035 * abs(fract(h.x * 9.) - .5) * 2.;
        float cloth = ahead * step(abs(h.x), .10) * smoothstep(.004, -.004, h.y - peak) * step(0., h.y);
        base = mix(base, white, cloth); shade *= 1. - .4 * ahead * step(abs(h.x), .115) * smoothstep(.012, .004, abs(h.y));
      } else if (vKind < 7.5) { base = white; gloss = .03; wrap = .5; fuzz = .08; }                                              // collar
      else if (vKind < 8.5) {                                                                                                 // white gloves
        base = white * (.95 + .05 * noise(p * 60.)); gloss = .03; wrap = .5; fuzz = .08;
      } else if (vKind < 9.5) {                                                                                               // sleeve, with the shirt's cuff
        base *= .92 + .16 * noise(p * 130.); shade *= .93 + .12 * noise(p * vec3(5., 3., 5.));
        float cuff = smoothstep(1.715, 1.722, p.y); base = mix(base, white, cuff); wrap = mix(wrap, .5, cuff);
        shade *= 1. - .5 * smoothstep(.03, .0, 1.72 - p.y) * (1. - cuff);
        base = mix(base, lin(vec3(.80, .66, .36)), cuff * smoothstep(.026, .020, length(vec2(p.x - .10, p.y - 1.78))) * step(0., p.z));
      } else if (vKind < 10.5) { base = lin(vec3(.80, .66, .38)); gloss = .9; power = 40.; wrap = .2; fuzz = 0.; }              // gold wire
      else { base = lin(vec3(.075, .078, .095)); gloss = .30; power = 22.; }                                                    // bow tie
`;

/** A hero's suit in SiMa.ai's colours, the mark on a chip across the chest, and a cape. */
const SUIT = /* glsl */`
      if (vKind < 7.5 || vKind > 10.5) p.y -= .13;                                                 // LIFT in build_person.mjs
      vec3 deep = lin(vec3(.070, .215, .270)), teal = lin(vec3(.105, .430, .470)), lime = lin(vec3(.655, .800, .185)), green = lin(vec3(.165, .612, .310));
      base = deep; gloss = .30; power = 16.; wrap = .30; fuzz = .16;
      float weave = .5 + .5 * sin(p.x * 210.) * sin(p.y * 210.);
      if (vKind < 6.5) {
        float ahead = smoothstep(-.12, .06, p.z);
        // Side panels, edged in lime.
        float side = .60 + .16 * smoothstep(-2.6, -1.7, p.y) + .10 * smoothstep(-2.6, -3.4, p.y);
        base = mix(base, teal, smoothstep(-.006, .006, ax - side)); base = mix(base, lime, ahead * smoothstep(.018, .012, abs(ax - side)));
        base *= .90 + .14 * weave;
        shade *= 1. - .28 * ahead * smoothstep(.10, .0, abs(p.y + 2.60 - .16 * (ax - .42) * (ax - .42) * 4.)) * smoothstep(.02, .20, ax) * smoothstep(.86, .60, ax);   // under the chest
        shade *= 1. - .20 * ahead * smoothstep(.05, .0, ax) * smoothstep(-1.9, -2.3, p.y);
        // The chip: contacts on all four sides, and the mark in the middle.
        vec2 q = p.xy - vec2(0., -2.10); vec2 a = abs(q); float far = max(a.x, a.y), near = min(a.x, a.y);
        float pins = smoothstep(.345, .340, far) * smoothstep(.27, .275, far) * smoothstep(.022, .017, abs(fract(near / .092) - .5) * .092) * step(near, .230);
        float r = length(max(a - .225, 0.)) + min(max(a.x, a.y) - .225, 0.), body = smoothstep(.064, .058, r), rim = body * smoothstep(.040, .046, r);
        base = mix(base, lime, ahead * pins); base = mix(base, lin(vec3(.945, .965, .960)), ahead * body); base = mix(base, lime, ahead * rim);
        shade *= mix(1., 1.08, ahead * body);
        vec2 m = (q + .195) / .390;
        if (ahead > .5 && m.x > 0. && m.x < 1. && m.y > 0. && m.y < 1.) { vec4 l = texture2D(uLogo, vec2(m.x * .2345, m.y)); base = mix(base, l.rgb, l.a); }
      } else if (vKind < 7.5) { base = teal; }                                                      // collar
      else if (vKind < 8.5) { base = green * (.92 + .12 * noise(p * 50.)); gloss = .22; }            // gloves
      else if (vKind < 9.5) {                                                                       // sleeve, and the glove's long cuff
        float cuff = smoothstep(1.150, 1.156, p.y);
        base = mix(teal * (.90 + .14 * weave), green, cuff); base = mix(base, lime, smoothstep(.030, .024, abs(p.y - 1.175)));
      } else if (vKind < 11.5) { base = lime; gloss = .8; power = 34.; wrap = .3; fuzz = 0.; }        // clasps
      else {                                                                                        // cape
        base = green * (.88 + .16 * noise(p * vec3(70., 6., 20.))); gloss = .10; power = 10.; wrap = .55; fuzz = .20;
        shade *= .62 + .38 * smoothstep(-.95, -.70, p.z + .08 * cos(p.x * 11.));                      // deep in the folds
      }
`;
/** A mask around the eyes, edged in lime. */
const MASKED = /* glsl */`
      float top = .112 + .050 * smoothstep(.02, .46, ax), foot = -.075 - .095 * smoothstep(.03, .20, ax) + .175 * smoothstep(.34, .66, ax);
      float in_ = min(top - p.y, p.y - foot) * smoothstep(.02, .16, p.z), worn = smoothstep(.0, .006, in_) * smoothstep(.0, .1, p.z);
      base = mix(base, lin(vec3(.070, .215, .270)), worn); base = mix(base, lin(vec3(.655, .800, .185)), worn * smoothstep(.022, .016, in_));
      base = mix(base, lin(vec3(.105, .430, .470)), smoothstep(-1.33, -1.35, p.y));                  // the suit, under the collar
      gloss = mix(gloss, .34, worn); shade = mix(shade, 1., worn * .5);
      base = mix(base, lin(vec3(.03, .03, .035)), inEye * smoothstep(.020, .006, abs(over - .002)) * .95);
`;

/** Age: lines across the forehead, beside the eyes and mouth, and a trim moustache. */
const DISTINGUISHED = /* glsl */`
      float wave = .010 * sin(p.x * 16.) + .02 * (1. - ax);
      for (int i = 0; i < 3; i++) shade *= 1. - .16 * front * smoothstep(.40, .22, ax) * smoothstep(.013, .002, abs(p.y - .345 - .085 * float(i) - wave));
      shade *= 1. - .30 * front * smoothstep(.018, .003, abs(ax - .155 - .30 * (-.30 - p.y) * step(p.y, -.30))) * smoothstep(-.30, -.36, p.y) * smoothstep(-.62, -.52, p.y);
      shade *= 1. - .22 * front * blob(vec2(ax, p.y), vec2(.275, -.098), vec2(.12, .018));
      for (int i = 0; i < 3; i++) shade *= 1. - .18 * front * smoothstep(.43, .46, ax) * smoothstep(.55, .50, ax) * smoothstep(.007, .001, abs(p.y + .005 - (float(i) - 1.) * (ax - .40) * .42));
      shade *= 1. - .16 * front * smoothstep(.010, .002, abs(ax - .030)) * smoothstep(.10, .14, p.y) * smoothstep(.24, .20, p.y);
      float m = smoothstep(.0, .03, ax) * smoothstep(.222, .195, ax), top = -.440 - .30 * max(0., ax - .06), foot = -.503 - .17 * ax;
      float whisker = noise(vec3(p.x * 110., p.y * 34. + ax * 40., 5.));
      float tash = front * m * smoothstep(.012, -.010, p.y - top + (whisker - .5) * .022) * smoothstep(-.012, .008, p.y - foot + (whisker - .5) * .018);
      base = mix(base, lin(vec3(.52, .52, .54) + .34 * whisker), tash * .95); gloss *= 1. - .7 * tash; shade *= 1. - .25 * front * m * smoothstep(.016, .0, foot - p.y) * step(p.y, foot);
`;

/** The same years, worn more lightly. */
const GRACEFUL = /* glsl */`
      shade *= 1. - .14 * front * smoothstep(.018, .003, abs(ax - .150 - .30 * (-.30 - p.y) * step(p.y, -.30))) * smoothstep(-.31, -.37, p.y) * smoothstep(-.60, -.50, p.y);
      shade *= 1. - .12 * front * blob(vec2(ax, p.y), vec2(.275, -.100), vec2(.12, .018));
      for (int i = 0; i < 2; i++) shade *= 1. - .10 * front * smoothstep(.40, .22, ax) * smoothstep(.012, .002, abs(p.y - .36 - .09 * float(i) - .008 * sin(p.x * 16.)));
`;
/** A little make-up: shadow on the lid, and lashes that sweep outwards. */
const MADE_UP = /* glsl */`
      base = mix(base, base * vec3(.80, .68, .66), front * inEye * smoothstep(.060, .010, abs(over - .024)) * .55);
      float wing = front * smoothstep(1.24, 1.12, e) * smoothstep(.86, .98, e) * smoothstep(.013, .004, abs(p.y + .004 - .070 * (e - .90)));
      base = mix(base, lin(vec3(.10, .075, .07)), wing * .85);
`;

const look = (o) => ({ ...o, FRAG: paint(o) });
export const LOOKS = {
  person: look({
    skin: [.925, .715, .585], blush: [.875, .545, .450], lips: [[.735, .440, .400], [.815, .520, .475], .80],
    brow: { at: .150, arch: .036, thick: .037, tone: [.135, .110, .105] }, hair: [[.085, .072, .072], [.085, .085, .085]],
    clothes: POLO, logo: true, sleeves: 'short',
    tone: { 0: '#d9a27e', 4: '#f1f3f3', 7: '#ffffff', 8: '#d9a27e', 9: '#f1f3f3', hair: '#1b1716' },
    eyes: { iris: '#4a2614', white: '#ece7e2', size: .068 },
  }),
  butler: look({
    skin: [.925, .745, .655], blush: [.850, .540, .480], warmth: .34, lips: [[.700, .450, .420], [.770, .530, .495], .62],
    brow: { at: .148, arch: .040, thick: .046, tone: [.50, .50, .52] }, hair: [[.44, .44, .46], [.44, .44, .45]],
    edge: .5, comb: 'p.y * .95 + p.z * .30', face: DISTINGUISHED,
    clothes: LIVERY, gloves: true, sleeves: 'long',
    tone: { 0: '#dcab95', 4: '#1c1e26', 7: '#ffffff', 8: '#f4f5f6', 9: '#1c1e26', 10: '#cda75c', 11: '#14151a', hair: '#a9aab0' },
    eyes: { iris: '#5d7f97', white: '#ebe6e0', size: .066 },
  }),
  hero: look({
    skin: [.880, .660, .520], blush: [.830, .490, .400], lips: [[.690, .400, .355], [.770, .475, .425], .78],
    brow: { at: .186, arch: .034, thick: .038, tone: [.17, .115, .085] }, face: MASKED,
    hair: [[.155, .098, .068], [.200, .140, .100]], edge: .35, comb: 'p.x * .80 + p.z * .20 - p.y * .10',
    clothes: SUIT, logo: true, gloves: true, sleeves: 'long',
    tone: { 0: '#cf9a78', 4: '#12373f', 7: '#1b6e78', 8: '#2a9c4f', 9: '#1b6e78', 11: '#a4cc2d', 13: '#2a9c4f', hair: '#3a271c' },
    eyes: { iris: '#3f7f8f', white: '#efece8', size: .068 },
  }),
  tessa: look({
    skin: [.935, .735, .620], blush: [.890, .550, .480], lips: [[.720, .360, .360], [.800, .440, .435], .85, .42], full: 1.14,
    brow: { at: .172, arch: .040, thick: .027, tone: [.16, .125, .115] }, lid: .064, lash: .027, face: MADE_UP,
    hair: [[.115, .082, .070], [.150, .115, .095]], edge: .25, comb: 'abs(p.x) * .95 + p.z * .55 + p.y * .10',
    clothes: POLO, logo: true, sleeves: 'short',
    tone: { 0: '#dea888', 4: '#f1f3f3', 7: '#ffffff', 8: '#dea888', 9: '#f1f3f3', 12: '#2a1d18', hair: '#2a1d18' },
    eyes: { iris: '#5a3218', white: '#efeae6', size: .073 },
  }),
  winifred: look({
    skin: [.930, .755, .675], blush: [.880, .560, .510], lips: [[.700, .350, .370], [.775, .440, .450], .78, .36], full: 1.06,
    brow: { at: .170, arch: .042, thick: .025, tone: [.47, .46, .47] }, lid: .064, lash: .024, face: MADE_UP + GRACEFUL,
    hair: [[.50, .50, .52], [.42, .42, .43]], edge: .25, comb: 'p.x * .75 + p.z * .15',
    clothes: LIVERY, gloves: true, sleeves: 'long',
    tone: { 0: '#dfb09c', 4: '#1c1e26', 7: '#ffffff', 8: '#f4f5f6', 9: '#1c1e26', 10: '#cda75c', 11: '#14151a', hair: '#b4b5ba' },
    eyes: { iris: '#5f7a63', white: '#ede8e3', size: .071 },
  }),
};
