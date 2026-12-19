/*
 * Earthworks: the small 3D scenes of the services, one for each of the four jobs.
 *
 *   found   a glass map pin rising out of a patch of city, with a few stars gathering over it
 *   site    the loose parts of a web page drawing together into a tidy one
 *   answer  chats, calls and texts arriving, a speech bubble that answers them, and a lead handed over
 *   grow    an ad card flying out, and people nearby turning towards it
 *
 * They are pictures of an idea, not of anyone's results. Each is driven by how far its group has
 * been scrolled (k, 0 to 1) and by time, and leans a little towards the pointer.
 *
 * The page keeps an empty box free for each scene (.prop in index.html) and main.js reports where
 * that box is every frame. scene.js draws this scene over the planet, so the object sits exactly
 * in its box. This file is only fetched when the services come near, and each scene is only built
 * the first time it is needed.
 */

const FOV = 24;
const DEPTH = 10;
const HALF = Math.tan((FOV * Math.PI) / 360);
const TAU = Math.PI * 2;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const range = (v, a, b) => clamp((v - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const out3 = (t) => 1 - (1 - t) ** 3;
/** Past the mark and back: how a thing lands when it has a little spring in it. */
const backOut = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ shaders */

/* Solid glass: bright where you look along its surface, with two studio lights and the planet's blue below. */
const GLASS_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const GLASS_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform vec3 uGlow;
uniform float uGlowAmt;
uniform float uAlpha;
uniform float uBody;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(vV);
  float ndv = max(dot(N, V), 0.0);
  float fres = pow(1.0 - ndv, 2.4);
  vec3 R = reflect(-V, N);
  float key = pow(max(dot(R, normalize(vec3(-0.55, 0.72, 0.42))), 0.0), 34.0);
  float soft = pow(max(dot(R, normalize(vec3(-0.55, 0.72, 0.42))), 0.0), 5.0);
  float back = pow(max(dot(R, normalize(vec3(0.75, -0.25, 0.6))), 0.0), 12.0);
  vec3 sky = mix(vec3(0.08, 0.2, 0.56), vec3(0.62, 0.76, 1.0), smoothstep(-0.5, 0.9, R.y));
  vec3 col = uTint * sky * (uBody + 0.95 * fres);
  col += vec3(1.0, 0.98, 0.95) * (key * 1.5 + soft * 0.07) + vec3(0.5, 0.68, 1.0) * back * 0.3;
  col += uGlow * uGlowAmt * (0.2 + 0.8 * ndv * ndv);
  // The back faces are seen through the front: dimmer, so the thing has an inside.
  gl_FragColor = vec4(col * uAlpha * (gl_FrontFacing ? 1.0 : 0.4), 1.0);
}`;

/* A pane: a rounded rectangle with a lit edge. Everything flat here (pages, cards, screens, buttons) is one of these. */
const PANE_VERT = /* glsl */ `
uniform vec2 uSize;
varying vec2 vP;
void main() {
  vP = position.xy * uSize;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 0.0, 1.0);
}`;

const PANE_FRAG = /* glsl */ `
uniform vec2 uSize;
uniform float uRadius;
uniform vec3 uFill;
uniform float uFillA;
uniform vec3 uRim;
uniform float uRimA;
uniform float uSheen;
uniform float uAlpha;
uniform float uOn;
varying vec2 vP;
float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  vec2 hs = uSize * 0.5;
  float d = box(vP, hs, min(uRadius, min(hs.x, hs.y)));
  float aa = max(fwidth(d), 1e-4);
  float inside = 1.0 - smoothstep(-aa, aa, d);
  float w = aa * 1.1;
  float edge = smoothstep(w * 2.4, w * 0.5, abs(d + w * 1.4));
  // The edge catches the light where it faces up and to the left, and a little on the far corner.
  vec2 n = normalize(vP / hs + 1e-4);
  float lit = 0.34 + 0.66 * smoothstep(-0.4, 1.0, dot(n, normalize(vec2(-0.6, 0.8)))) + 0.3 * smoothstep(0.55, 1.0, dot(n, normalize(vec2(0.7, -0.7))));
  float grad = 0.72 + 0.28 * (vP.y / hs.y);
  // A band of light crossing the face, when asked for.
  float band = exp(-pow((vP.x / hs.x + vP.y / hs.y * 0.5 - (uSheen * 4.0 - 2.0)) * 2.4, 2.0));
  vec3 col = uFill * uFillA * grad * inside;
  col += uRim * uRimA * edge * lit * inside;
  col += vec3(0.8, 0.9, 1.0) * band * 0.16 * inside * step(0.001, uSheen) * step(uSheen, 0.999);
  gl_FragColor = vec4(col * uAlpha * uOn, 1.0);
}`;

/* Points of light: a soft dot, or a four-pointed star. */
const DOT_VERT = /* glsl */ `
attribute vec3 color;
attribute float aSize;
attribute float aPhase;
uniform float uUnit;
uniform float uTime;
uniform float uAlpha;
uniform float uTwinkle;
varying vec3 vC;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float px = aSize * uUnit;
  gl_PointSize = max(px, 1.6);
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (0.8 + aPhase * 2.2) + aPhase * 40.0));
  vC = color * tw * uAlpha * clamp(px / 1.6, 0.0, 1.0);
}`;

const DOT_FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float d = smoothstep(1.0, 0.0, r);
  gl_FragColor = vec4(vC * (d * d * 0.45 + smoothstep(0.5, 0.0, r) * 1.25), 1.0);
}`;

const STAR_FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  vec2 q = (gl_PointCoord - 0.5) * 2.0;
  float r = length(q);
  float rays = exp(-abs(q.x) * abs(q.y) * 70.0) * smoothstep(1.0, 0.15, r);
  float core = smoothstep(0.42, 0.0, r);
  gl_FragColor = vec4(vC * (rays * 0.85 + core * 1.3), 1.0);
}`;

/* Points strung along a path, lit only behind a moving head: a trail, or people on their way. */
const FLOW_VERT = /* glsl */ `
attribute float aT;
attribute vec2 aArc; // phase, speed
uniform float uUnit;
uniform float uTime;
uniform float uAlpha;
uniform float uHead; // below zero: each arc runs by itself, over and over
uniform vec3 uColor;
varying vec3 vC;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float head = uHead < 0.0 ? fract(uTime * aArc.y + aArc.x) * 1.4 : uHead;
  float d = head - aT;
  float len = uHead < 0.0 ? 0.36 : 0.7;
  float trail = d > 0.0 && d < len ? pow(1.0 - d / len, 2.0) : 0.0;
  float px = (0.02 + 0.03 * trail) * uUnit;
  gl_PointSize = max(px, 1.6);
  vC = uColor * trail * uAlpha * clamp(px / 1.6, 0.0, 1.0);
}`;

/* Rings spreading from a point, on a plane. */
const RIPPLE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAmt;
uniform float uAlpha;
uniform float uSpeed;
uniform float uPool;
uniform float uFrom;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float f = fract(uTime * uSpeed + float(i) / 3.0);
    // A ring is born faint, some way out, so it never starts as a dot.
    a += smoothstep(0.05, 0.0, abs(r - f)) * (1.0 - f) * (1.0 - f) * smoothstep(uFrom, uFrom + 0.16, f);
  }
  a += exp(-r * r * 16.0) * uPool;
  gl_FragColor = vec4(uColor * a * uAmt * uAlpha * smoothstep(1.0, 0.86, r), 1.0);
}`;

/* The round patch of ground the pin stands on: a hairline rim and a breath of haze. */
const PATCH_FRAG = /* glsl */ `
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float rim = smoothstep(0.014, 0.0, abs(r - 0.965));
  float haze = smoothstep(1.0, 0.1, r) * 0.05 * step(r, 0.965);
  gl_FragColor = vec4(vec3(0.5, 0.66, 1.0) * (rim * 0.34 + haze) * uAlpha, 1.0);
}`;

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/* ------------------------------------------------------------------ build */

export function createProps(kit) {
  const { THREE, shared, signalVec, amberVec, additive, mobile } = kit;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  let W = 1;
  let H = 1;

  const WHITE = new THREE.Vector3(0.9, 0.94, 1.0);
  const AIR = new THREE.Vector3(0.42, 0.62, 1.0);
  const WARM = new THREE.Vector3(1.0, 0.86, 0.66);
  const paneGeo = new THREE.PlaneGeometry(1, 1);
  const flatGeo = new THREE.PlaneGeometry(1, 1);
  flatGeo.rotateX(-Math.PI / 2);

  /** The frame every scene shares: where it stands, how visible it is, how big a unit is on screen. */
  function stand() {
    const root = new THREE.Group();
    const lean = new THREE.Group();
    root.add(lean);
    root.visible = false;
    scene.add(root);
    return { root, lean, fade: { value: 0 }, unit: { value: 100 }, a: 0, k: -1 };
  }

  function pane(st, w, h, r, o = {}) {
    const mat = additive({
      vertexShader: PANE_VERT,
      fragmentShader: PANE_FRAG,
      side: THREE.DoubleSide,
      depthTest: false,
      uniforms: {
        uSize: { value: new THREE.Vector2(w, h) },
        uRadius: { value: r },
        uFill: { value: o.fill || WHITE },
        uFillA: { value: o.fillA ?? 0.05 },
        uRim: { value: o.rim || WHITE },
        uRimA: { value: o.rimA ?? 0.6 },
        uSheen: { value: 0 },
        uAlpha: st.fade,
        uOn: { value: 1 },
      },
    });
    const mesh = new THREE.Mesh(paneGeo, mat);
    mesh.u = mat.uniforms;
    return mesh;
  }

  function glass(st, geo, o = {}) {
    const mat = additive({
      vertexShader: GLASS_VERT,
      fragmentShader: GLASS_FRAG,
      side: THREE.DoubleSide,
      depthTest: false,
      uniforms: {
        uTint: { value: o.tint || new THREE.Vector3(0.8, 0.9, 1.0) },
        uGlow: { value: o.glow || signalVec },
        uGlowAmt: { value: o.glowAmt ?? 0 },
        uBody: { value: o.body ?? 0.07 },
        uAlpha: st.fade,
      },
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.u = mat.uniforms;
    return mesh;
  }

  /** list: [x, y, z, size, r, g, b] for each point. */
  function dots(st, list, star, twinkle = 0) {
    const n = list.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const phase = new Float32Array(n);
    list.forEach((d, i) => {
      pos.set([d[0], d[1], d[2]], i * 3);
      size[i] = d[3];
      col.set([d[4], d[5], d[6]], i * 3);
      phase[i] = (i * 0.618034) % 1;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 8);
    const mat = additive({
      vertexShader: DOT_VERT,
      fragmentShader: star ? STAR_FRAG : DOT_FRAG,
      depthTest: false,
      uniforms: { uUnit: st.unit, uTime: shared.uTime, uAlpha: st.fade, uTwinkle: { value: twinkle } },
    });
    const points = new THREE.Points(g, mat);
    points.size = size;
    points.pos = pos;
    return points;
  }

  /** Curves made of points. arcs: [{ a, c, b, phase, speed }] (start, control, end). */
  function flow(st, arcs, per, color) {
    const pos = [];
    const tt = [];
    const meta = [];
    for (const arc of arcs) {
      for (let j = 0; j < per; j++) {
        const t = j / (per - 1);
        const u = 1 - t;
        for (let i = 0; i < 3; i++) pos.push(u * u * arc.a[i] + 2 * u * t * arc.c[i] + t * t * arc.b[i]);
        tt.push(t);
        meta.push(arc.phase || 0, arc.speed || 0.2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
    g.setAttribute('aArc', new THREE.Float32BufferAttribute(meta, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 8);
    const mat = additive({
      vertexShader: FLOW_VERT,
      fragmentShader: DOT_FRAG,
      depthTest: false,
      uniforms: { uUnit: st.unit, uTime: shared.uTime, uAlpha: { value: 0 }, uHead: { value: -1 }, uColor: { value: color } },
    });
    const points = new THREE.Points(g, mat);
    points.u = mat.uniforms;
    return points;
  }

  function ripple(st, color, speed = 0.4, pool = 0.3, flat = true, from = 0.02) {
    const mat = additive({
      vertexShader: UV_VERT,
      fragmentShader: RIPPLE_FRAG,
      side: THREE.DoubleSide,
      depthTest: false,
      uniforms: { uTime: shared.uTime, uAmt: { value: 0 }, uAlpha: st.fade, uSpeed: { value: speed }, uPool: { value: pool }, uFrom: { value: from }, uColor: { value: color } },
    });
    const mesh = new THREE.Mesh(flat ? flatGeo : paneGeo, mat);
    mesh.u = mat.uniforms;
    return mesh;
  }

  /* ---------- found: a glass pin rises out of a patch of city ---------- */

  function buildFound() {
    const st = stand();
    const rand = mulberry(41);
    const tip = new THREE.Group(); // tipped towards us, so we look down on the ground a little
    tip.rotation.x = 0.44;
    tip.position.y = -0.5;
    st.lean.add(tip);
    const map = new THREE.Group();
    tip.add(map);

    // Street lights on a grid, thicker along the main roads, thinning towards the rim.
    const list = [];
    const step = 0.105;
    const n = Math.ceil(1 / step);
    for (let dir = 0; dir < 2; dir++) {
      for (let i = -n; i <= n; i++) {
        const main = (i + 40) % 4 === 0;
        const gap = main ? 0.022 : 0.04;
        for (let s = -1; s <= 1; s += gap) {
          const x = dir ? i * step : s;
          const z = dir ? s : i * step;
          const r = Math.hypot(x, z);
          if (r > 0.95 || rand() > (main ? 0.92 : 0.55) * (1 - r * r * 0.72)) continue;
          if (mobile && rand() < 0.35) continue;
          const warm = rand();
          const g = (main ? 1.0 : 0.62) * (0.55 + rand() * 0.45);
          list.push([x + (rand() - 0.5) * 0.006, 0, z + (rand() - 0.5) * 0.006, main ? 0.02 : 0.015, g, g * (0.7 + warm * 0.14), g * (0.36 + warm * 0.3)]);
        }
      }
    }
    map.add(dots(st, list, false, 0.3));
    const patch = new THREE.Mesh(flatGeo, additive({ vertexShader: UV_VERT, fragmentShader: PATCH_FRAG, side: THREE.DoubleSide, depthTest: false, uniforms: { uAlpha: st.fade } }));
    patch.scale.setScalar(2);
    map.add(patch);

    // The pin: a teardrop turned on a lathe, with the accent alight inside its head.
    const head = 0.56;
    const rad = 0.215;
    const phi = Math.asin(rad / head);
    const profile = [new THREE.Vector2(0.0001, 0)];
    for (let i = 0; i <= 26; i++) {
      const a = -phi + (i / 26) * (Math.PI / 2 + phi);
      profile.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * rad), head + Math.sin(a) * rad));
    }
    const pinGeo = new THREE.LatheGeometry(profile, mobile ? 28 : 44);
    const spots = [
      [0.06, 0.04, 1],
      [-0.56, -0.3, 0.5],
      [0.5, -0.46, 0.44],
      [-0.22, 0.56, 0.4],
    ];
    const pins = spots.map(([x, z, s], i) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const body = glass(st, pinGeo, i ? { body: 0.03, tint: new THREE.Vector3(0.5, 0.6, 0.8) } : { body: 0.1, glowAmt: 0.1 });
      g.add(body);
      g.userData = { s, body };
      map.add(g);
      return g;
    });
    const hole = glass(st, new THREE.SphereGeometry(0.082, 20, 14), { tint: new THREE.Vector3().copy(signalVec), body: 0.6, glowAmt: 0.9 });
    hole.position.y = head + 0.02;
    pins[0].add(hole);
    const glow = dots(st, [[spots[0][0], head + 0.02, spots[0][1], 0.62, signalVec.x * 0.55, signalVec.y * 0.55, signalVec.z * 0.55]], false);
    map.add(glow);
    const ring = ripple(st, signalVec, 0.36, 0.5);
    ring.position.set(spots[0][0], 0.004, spots[0][1]);
    ring.scale.setScalar(1.25);
    map.add(ring);

    // Reviews: five stars come out one by one in an arc over the pin, and a little dust rises with them.
    const arc = [];
    for (let i = 0; i < 5; i++) arc.push([(i - 2) * 0.235, 0.74 - (i - 2) ** 2 * 0.045, 0.2, 0, WARM.x, WARM.y, WARM.z]);
    const stars = dots(st, arc, true, 0.25);
    st.lean.add(stars);
    const dust = [];
    for (let i = 0; i < (mobile ? 14 : 24); i++) dust.push([(rand() - 0.5) * 1.2, rand(), (rand() - 0.5) * 0.5, 0.03 + rand() * 0.04, WARM.x, WARM.y, WARM.z]);
    const motes = dots(st, dust, true, 0.8);
    st.lean.add(motes);
    const seed = dust.map((d) => [d[0], d[1], d[2]]);

    st.tick = (k, t, px, py) => {
      const up = backOut(range(k, 0.1, 0.4));
      map.rotation.y = -0.7 + k * 1.1 + t * 0.03;
      pins.forEach((g, i) => {
        const s = i ? g.userData.s * out3(range(k, 0.02 + i * 0.03, 0.2 + i * 0.03)) : up;
        g.scale.setScalar(Math.max(0.0001, s));
        if (!i) g.position.y = Math.sin(t * 1.3) * 0.012 * up;
      });
      const lit = range(k, 0.22, 0.42);
      pins[0].userData.body.u.uGlowAmt.value = 0.05 + 0.16 * lit;
      hole.u.uGlowAmt.value = 0.3 + 0.9 * lit;
      glow.material.uniforms.uTwinkle.value = 0;
      glow.size[0] = 0.62 * lit * (0.92 + 0.08 * Math.sin(t * 2.1));
      glow.geometry.attributes.aSize.needsUpdate = true;
      ring.u.uAmt.value = lit * 0.9;
      for (let i = 0; i < 5; i++) stars.size[i] = 0.2 * Math.max(0, backOut(range(k, 0.46 + i * 0.075, 0.6 + i * 0.075)));
      stars.geometry.attributes.aSize.needsUpdate = true;
      const rise = range(k, 0.44, 0.62);
      for (let i = 0; i < seed.length; i++) {
        const y = (seed[i][1] + t * (0.04 + (i % 5) * 0.012)) % 1;
        motes.pos[i * 3 + 1] = 0.05 + y * 1.0;
        motes.size[i] = dust[i][3] * rise * Math.sin(y * Math.PI);
      }
      motes.geometry.attributes.position.needsUpdate = true;
      motes.geometry.attributes.aSize.needsUpdate = true;
      st.lean.rotation.set(py * 0.1, px * 0.2, 0);
      st.lean.position.y = Math.sin(t * 0.7) * 0.012;
    };
    return st;
  }

  /* ---------- site: loose parts draw together into a tidy page ---------- */

  function buildSite() {
    const st = stand();
    const rand = mulberry(7);
    const page = new THREE.Group();
    st.lean.add(page);
    const sig = signalVec;
    // [w, h, radius, x, y, z, options]
    const defs = [
      [1.16, 1.72, 0.13, 0, 0, 0, { fillA: 0.045, rimA: 0.75 }],
      [0.96, 0.5, 0.07, 0, 0.5, 0.1, { fill: AIR, fillA: 0.2, rim: AIR, rimA: 0.55 }],
      [0.6, 0.085, 0.03, -0.18, 0.14, 0.16, { fillA: 0.62, rimA: 0 }],
      [0.96, 0.045, 0.02, 0, 0.02, 0.13, { fillA: 0.2, rimA: 0 }],
      [0.7, 0.045, 0.02, -0.13, -0.07, 0.13, { fillA: 0.2, rimA: 0 }],
      [0.46, 0.15, 0.075, -0.25, -0.28, 0.24, { fill: sig, fillA: 0.62, rim: sig, rimA: 1 }],
      [0.29, 0.25, 0.05, -0.335, -0.61, 0.1, { fillA: 0.07, rimA: 0.34 }],
      [0.29, 0.25, 0.05, 0, -0.61, 0.1, { fillA: 0.07, rimA: 0.34 }],
      [0.29, 0.25, 0.05, 0.335, -0.61, 0.1, { fillA: 0.07, rimA: 0.34 }],
    ];
    const parts = defs.map(([w, h, r, x, y, z, o], i) => {
      const m = pane(st, w, h, r, o);
      // Where each part starts: adrift, turned, the wrong size.
      m.userData = {
        to: [x, y, z],
        from: i ? [x + (rand() - 0.5) * 1.2, y + (rand() - 0.5) * 0.9, z + 0.3 + rand() * 1.3] : [x, y, z],
        rot: i ? [(rand() - 0.5) * 1.1, (rand() - 0.5) * 1.3, (rand() - 0.5) * 0.9] : [0, 0, 0],
        grow: i ? 0.72 + rand() * 0.5 : 1,
        at: 0.12 + (i / defs.length) * 0.2,
      };
      page.add(m);
      return m;
    });
    const button = parts[5];
    const pulse = ripple(st, sig, 0.5, 0.2, false);
    pulse.position.set(-0.25, -0.28, 0.2);
    pulse.scale.setScalar(0.9);
    page.add(pulse);

    st.tick = (k, t, px, py) => {
      for (const m of parts) {
        const d = m.userData;
        const e = smooth(range(k, d.at, d.at + 0.36));
        m.position.set(lerp(d.from[0], d.to[0], e), lerp(d.from[1], d.to[1], e), lerp(d.from[2], d.to[2], e));
        const loose = 1 - e;
        m.rotation.set(d.rot[0] * loose + Math.sin(t * 0.6 + d.at * 30) * 0.05 * loose, d.rot[1] * loose, d.rot[2] * loose);
        m.scale.setScalar(lerp(d.grow, 1, e));
      }
      const tidy = range(k, 0.62, 0.74);
      // Until the page is tidy the call button is only an outline.
      button.u.uFillA.value = 0.04 + 0.6 * tidy;
      button.u.uRimA.value = 0.35 + 0.65 * tidy;
      pulse.u.uAmt.value = tidy * 0.8;
      parts[0].u.uSheen.value = range(k, 0.6, 0.92);
      page.rotation.set(0.1 + py * 0.1, lerp(-0.78, -0.4, smooth(k)) + px * 0.2 + Math.sin(t * 0.5) * 0.02, lerp(0.07, 0.02, k));
      page.position.y = Math.sin(t * 0.8) * 0.015;
    };
    return st;
  }

  /* ---------- answer: messages come in from everywhere, a speech bubble answers, and a lead comes out ---------- */

  function buildAnswer() {
    const st = stand();
    const sig = signalVec;
    const talk = new THREE.Group();
    st.lean.add(talk);

    // The speech bubble: a wide rounded glass card, with two small rounds trailing from its corner.
    const bubble = pane(st, 1.36, 0.88, 0.34, { fillA: 0.05, rimA: 0.85 });
    const tail = pane(st, 0.2, 0.2, 0.1, { fillA: 0.05, rimA: 0.7 });
    tail.position.set(-0.52, -0.58, 0);
    const tail2 = pane(st, 0.1, 0.1, 0.05, { fillA: 0.05, rimA: 0.55 });
    tail2.position.set(-0.68, -0.74, 0);
    talk.add(bubble, tail, tail2);

    // Before it answers: three dots, waiting. After: two lines of words, in the signal colour.
    const wait3 = [-0.2, 0, 0.2].map((x) => {
      const d = pane(st, 0.13, 0.13, 0.065, { fillA: 0.75, rimA: 0 });
      d.position.set(x, 0, 0.04);
      talk.add(d);
      return d;
    });
    const words = [
      [0.84, 0.13],
      [0.56, -0.07],
    ].map(([w, y], i) => {
      const l = pane(st, w, 0.07, 0.035, { fill: sig, fillA: 0.7, rim: sig, rimA: 0 });
      l.position.set(-0.42 + w / 2, y + 0.02, 0.04);
      l.userData.i = i;
      talk.add(l);
      return l;
    });

    // Chats, calls and texts arriving from three sides, amber until they are answered.
    const inColor = amberVec.clone();
    const arcs = [
      { a: [-2.1, 0.9, -1.4], c: [-1.2, 1.0, -0.4], b: [-0.3, 0.12, 0], phase: 0.0, speed: 0.22 },
      { a: [-2.3, -0.3, -1.0], c: [-1.3, 0.1, -0.2], b: [-0.3, 0.0, 0], phase: 0.33, speed: 0.19 },
      { a: [-1.6, -1.5, -1.2], c: [-1.1, -0.7, -0.3], b: [-0.3, -0.1, 0], phase: 0.66, speed: 0.21 },
    ];
    const incoming = flow(st, arcs, mobile ? 28 : 44, inColor);
    st.lean.add(incoming);

    const rings = ripple(st, amberVec, 0.5, 0, false, 0.3);
    rings.scale.setScalar(3.1);
    rings.position.z = -0.3;
    st.lean.add(rings);
    const calm = ripple(st, sig, 0.16, 0, false, 0.3);
    calm.scale.setScalar(3.1);
    calm.position.z = -0.3;
    st.lean.add(calm);

    // What the owner gets: a small lead card that comes forward with a tick on it.
    const lead = new THREE.Group();
    st.lean.add(lead);
    const card = pane(st, 0.92, 0.44, 0.12, { fill: sig, fillA: 0.14, rim: sig, rimA: 1 });
    const disc = pane(st, 0.24, 0.24, 0.12, { fill: sig, fillA: 0.6, rim: sig, rimA: 1 });
    disc.position.set(-0.26, 0, 0.03);
    const tick1 = pane(st, 0.07, 0.028, 0.014, { fillA: 0.95, rimA: 0 });
    tick1.position.set(-0.298, -0.012, 0.06);
    tick1.rotation.z = -0.82;
    const tick2 = pane(st, 0.13, 0.028, 0.014, { fillA: 0.95, rimA: 0 });
    tick2.position.set(-0.236, 0.008, 0.06);
    tick2.rotation.z = 0.86;
    const l1 = pane(st, 0.4, 0.05, 0.025, { fillA: 0.6, rimA: 0 });
    l1.position.set(0.12, 0.06, 0.03);
    const l2 = pane(st, 0.28, 0.04, 0.02, { fillA: 0.25, rimA: 0 });
    l2.position.set(0.06, -0.06, 0.03);
    lead.add(card, disc, tick1, tick2, l1, l2);

    st.tick = (k, t, px, py) => {
      const ans = smooth(range(k, 0.36, 0.48));
      const waiting = (1 - ans) * range(k, 0.02, 0.12);
      rings.u.uAmt.value = waiting * 0.55;
      calm.u.uAmt.value = ans * 0.3;
      incoming.u.uAlpha.value = st.fade.value * range(k, 0.0, 0.1) * (1 - 0.55 * ans);
      inColor.copy(amberVec).lerp(sig, ans);
      wait3.forEach((d, i) => {
        const blink = 0.35 + 0.65 * Math.max(0, Math.sin(t * 5 - i * 0.9));
        d.u.uOn.value = (1 - ans) * blink;
      });
      for (const l of words) {
        const on = range(k, 0.44 + l.userData.i * 0.06, 0.52 + l.userData.i * 0.06);
        l.u.uOn.value = on;
        l.scale.x = Math.max(0.0001, on);
        l.position.x = -0.42 + (l.scale.x * (l.userData.i ? 0.56 : 0.84)) / 2;
      }
      bubble.u.uRim.value = WHITE;
      bubble.u.uFill.value = sig;
      bubble.u.uFillA.value = 0.03 + 0.05 * ans;
      bubble.u.uSheen.value = range(k, 0.4, 0.7);
      talk.position.set(0, 0.22 + Math.sin(t * 0.8) * 0.014, 0);
      // It wobbles a little while it waits, like something about to speak.
      talk.rotation.z = Math.sin(t * 9) * 0.012 * waiting;

      const e = Math.max(0, backOut(range(k, 0.6, 0.76)));
      const on = range(k, 0.6, 0.66);
      for (const m of [card, disc, l1, l2]) m.u.uOn.value = on;
      tick1.u.uOn.value = tick2.u.uOn.value = range(k, 0.7, 0.78);
      lead.scale.setScalar(Math.max(0.0001, e));
      lead.position.set(lerp(0.1, 0.5, e), lerp(0.1, -0.56, e) + Math.sin(t * 0.9 + 1) * 0.012, lerp(0, 0.4, e));
      st.lean.rotation.set(0.06 + py * 0.1, lerp(0.5, 0.28, smooth(k)) + px * 0.2, 0);
      st.lean.position.set(-0.1, Math.sin(t * 0.75) * 0.014, 0);
    };
    return st;
  }

  /* ---------- grow: an ad card flies out, and people nearby turn towards it ---------- */

  function buildGrow() {
    const st = stand();
    const rand = mulberry(99);
    const sig = signalVec;
    const card = new THREE.Group();
    st.lean.add(card);
    // A wide card, as an ad is: picture on the left, a name, two lines and one thing to press.
    const face = pane(st, 1.5, 0.86, 0.11, { fillA: 0.055, rimA: 0.85 });
    const image = pane(st, 0.6, 0.66, 0.06, { fill: AIR, fillA: 0.2, rim: AIR, rimA: 0.5 });
    image.position.set(-0.35, 0, 0.06);
    const name = pane(st, 0.44, 0.075, 0.03, { fillA: 0.6, rimA: 0 });
    name.position.set(0.24, 0.24, 0.08);
    const line = pane(st, 0.6, 0.04, 0.02, { fillA: 0.2, rimA: 0 });
    line.position.set(0.32, 0.1, 0.08);
    const line2 = pane(st, 0.42, 0.04, 0.02, { fillA: 0.2, rimA: 0 });
    line2.position.set(0.23, 0.01, 0.08);
    const call = pane(st, 0.4, 0.14, 0.07, { fill: sig, fillA: 0.62, rim: sig, rimA: 1 });
    call.position.set(0.22, -0.22, 0.14);
    card.add(face, image, name, line, line2, call);

    // Its path: out of the distance at the lower left, round and up to the middle.
    const A = [-1.05, -0.7, -3.4];
    const C = [0.75, 0.55, -1.6];
    const B = [0.02, 0.06, 0];
    const at = (u, i) => (1 - u) * (1 - u) * A[i] + 2 * (1 - u) * u * C[i] + u * u * B[i];
    const trail = flow(st, [{ a: A, c: C, b: B }], mobile ? 60 : 110, WHITE);
    st.lean.add(trail);

    // People nearby: points of light on a wide ring round the card. Once it has landed, some set off towards it.
    const crowd = [];
    const arcs = [];
    const count = mobile ? 26 : 44;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + rand() * 0.1;
      const r = 1.18 + rand() * 0.28;
      const p = [Math.cos(a) * r, -0.5 + (rand() - 0.5) * 0.16, Math.sin(a) * r * 0.62 - 0.1];
      const g = 0.55 + rand() * 0.45;
      crowd.push([p[0], p[1], p[2], 0.03 + rand() * 0.02, g * 0.82, g * 0.9, g]);
      if (i % 4 === 0) arcs.push({ a: p, c: [(p[0] + B[0]) * 0.5, 0.42 + rand() * 0.3, (p[2] + B[2]) * 0.5], b: [0.22, -0.16, 0.14], phase: rand(), speed: 0.16 + rand() * 0.1 });
    }
    const people = dots(st, crowd, false, 0.55);
    st.lean.add(people);
    const coming = flow(st, arcs, mobile ? 30 : 46, sig);
    st.lean.add(coming);
    const reach = ripple(st, AIR, 0.22, 0);
    reach.scale.setScalar(3.2);
    reach.position.set(0, -0.5, -0.1);
    st.lean.add(reach);

    st.tick = (k, t, px, py) => {
      const e = out3(range(k, 0.06, 0.58));
      card.position.set(at(e, 0), at(e, 1) + Math.sin(t * 0.85) * 0.014 * e, at(e, 2));
      const loose = 1 - e;
      card.rotation.set(0.5 * loose + 0.04, lerp(-1.5, 0.3, e), 0.5 * loose - 0.03);
      trail.u.uHead.value = e * 1.0;
      trail.u.uAlpha.value = st.fade.value * Math.min(1, loose * 2.2) * range(k, 0.03, 0.12);
      const landed = range(k, 0.56, 0.7);
      coming.u.uAlpha.value = st.fade.value * landed;
      reach.u.uAmt.value = range(k, 0.4, 0.6) * 0.3;
      call.u.uFillA.value = 0.3 + 0.4 * landed + 0.08 * Math.sin(t * 4) * landed;
      face.u.uSheen.value = range(k, 0.52, 0.86);
      st.lean.rotation.set(0.16 + py * 0.1, px * 0.2 + Math.sin(t * 0.4) * 0.03, 0);
    };
    return st;
  }

  /* ------------------------------------------------------------------ run */

  const BUILD = { found: buildFound, site: buildSite, answer: buildAnswer, grow: buildGrow };
  const made = {};

  function resize(w, h) {
    W = Math.max(1, w);
    H = Math.max(1, h);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
  }

  /**
   * slots: [{ id, on, x, y, w, h, k }] with the middle and size of each box in page pixels.
   * Returns true when there is anything to draw.
   */
  function update(slots, state) {
    const { t, dt, px, py } = state;
    const ease = 1 - Math.exp(-dt * 7);
    let any = false;
    for (const s of slots) {
      let st = made[s.id];
      if (!st) {
        if (!s.on || !BUILD[s.id]) continue;
        st = made[s.id] = BUILD[s.id]();
      }
      st.a += ((s.on ? 1 : 0) - st.a) * ease;
      if (!s.on && st.a < 0.01) {
        st.root.visible = false;
        st.a = 0;
        continue;
      }
      any = true;
      st.root.visible = true;
      st.fade.value = st.a;
      if (s.on) {
        // One unit of the scene is half the shorter side of its box.
        const world = (2 * HALF * DEPTH) / H;
        const size = (Math.min(s.w, s.h) / 2) * world;
        st.root.position.set((s.x - W / 2) * world, (H / 2 - s.y) * world, -DEPTH);
        st.root.scale.setScalar(size);
        st.unit.value = (Math.min(s.w, s.h) / 2) * shared.uPx.value;
        st.k = st.k < 0 ? s.k : st.k + (s.k - st.k) * ease;
      }
      // The whole scene turns a little as its group goes by, on top of its own story and the pointer.
      const kk = Math.max(0, st.k);
      st.root.rotation.set((0.5 - kk) * 0.2, (kk - 0.5) * 0.6, 0);
      st.tick(kk, t, px, py);
    }
    return any;
  }

  // Build the scenes ahead of need, one in each idle moment, and have their shaders compiled,
  // so nothing stutters when one first scrolls into view.
  const idle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 1200 }) : (fn) => setTimeout(fn, 200);
  const waiting = Object.keys(BUILD);
  const warm = () => {
    const id = waiting.shift();
    if (!id) return;
    if (!made[id]) {
      const st = (made[id] = BUILD[id]());
      st.root.visible = true;
      kit.renderer.compile(scene, camera);
      st.root.visible = false;
    }
    idle(warm);
  };
  idle(warm);

  return { scene, camera, resize, update };
}
