/*
 * Earthworks Liquid Glass kit
 * ---------------------------
 * A small, dependency-free take on Apple's Liquid Glass material (iOS 26 / macOS Tahoe).
 *
 *   lensing   In Chromium the content behind each element is really bent: a displacement map
 *             shaped like a convex glass edge (Snell's law, n = 1.5) is drawn once per size and
 *             used from `backdrop-filter: url(#filter)`, with a little colour fringing at the rim.
 *             Safari and Firefox cannot run an SVG filter as a backdrop filter, so there the CSS
 *             alone gives a layered blur + saturate + brightness material.
 *   light     One virtual light, shared by every glass element. It follows the pointer, the tilt
 *             of the phone where the browser gives it without asking, and otherwise drifts slowly.
 *             Each element gets the light's position in its own box as CSS variables.
 *   motion    A closed-form spring drives everything that moves, so every animation can be
 *             interrupted and picked up at its current speed. Reduced motion snaps instead.
 *
 * Usage: load glass.css, then `import Glass from './glass.js'`. Elements with a `data-glass`
 * attribute are picked up automatically, now and when they are added later. See README.md.
 */

const doc = typeof document !== 'undefined' ? document : null;
const win = typeof window !== 'undefined' ? window : null;
const SVG_NS = 'http://www.w3.org/2000/svg';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

/* ------------------------------------------------------------------ settings */

const config = {
  /** 'auto' turns real refraction on where the browser can do it. true / false force it. */
  refraction: 'auto',
  /** Colour fringing at the rim, 0 to 1. */
  aberration: 1,
  /** 'auto' picks pointer, tilt or drift. 'static' keeps the light still. */
  light: 'auto',
  /** Drops the costly parts by itself when frames run slow for a while. */
  watchdog: true,
  /** Elements larger than this many CSS pixels skip colour fringing (three passes become one). */
  aberrationMaxArea: 420000,
};

const motionQuery = win && win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
let reduced = !!(motionQuery && motionQuery.matches);

/* ------------------------------------------------------------------- springs */

/** Ready-made feels. Stiffness and damping, mass 1. */
export const SPRINGS = {
  snappy: { stiffness: 520, damping: 38 },
  smooth: { stiffness: 280, damping: 30 },
  gentle: { stiffness: 150, damping: 22 },
  bouncy: { stiffness: 340, damping: 19 },
  gel: { stiffness: 210, damping: 13 },
};

const running = new Set();
const frameTasks = new Set();
let rafId = 0;
let lastTime = 0;

function kick() {
  if (!rafId && win) {
    lastTime = 0;
    rafId = win.requestAnimationFrame(frame);
  }
}

/**
 * A damped spring, stepped with the exact solution of the equation, so it stays stable at any
 * frame rate. Change the target at any moment and it carries on from its current speed.
 */
export class Spring {
  constructor(value = 0, options = {}) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.stiffness = options.stiffness ?? SPRINGS.smooth.stiffness;
    this.damping = options.damping ?? SPRINGS.smooth.damping;
    this.mass = options.mass ?? 1;
    this.precision = options.precision ?? 0.001;
    this.onUpdate = options.onUpdate || null;
    this._waiters = [];
  }

  /** Head for a new value. Options may change the feel for this and later moves. */
  to(target, options) {
    if (options) this.tune(options);
    this.target = target;
    if (reduced) return this.snap(target);
    if (this.value === target && this.velocity === 0) {
      this._resolve();
      return this;
    }
    running.add(this);
    kick();
    return this;
  }

  /** Jump to a value with no motion. */
  snap(value) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    running.delete(this);
    if (this.onUpdate) this.onUpdate(value, this);
    this._resolve();
    return this;
  }

  tune(options) {
    if (options.stiffness != null) this.stiffness = options.stiffness;
    if (options.damping != null) this.damping = options.damping;
    if (options.mass != null) this.mass = options.mass;
    if (options.velocity != null) this.velocity = options.velocity;
    return this;
  }

  get moving() {
    return running.has(this);
  }

  /** Resolves the next time the spring comes to rest. */
  settled() {
    if (!running.has(this)) return Promise.resolve(this.value);
    return new Promise((resolve) => this._waiters.push(resolve));
  }

  _resolve() {
    if (!this._waiters.length) return;
    const list = this._waiters;
    this._waiters = [];
    for (const fn of list) fn(this.value);
  }

  _step(dt) {
    const k = this.stiffness;
    const m = this.mass;
    const c = this.damping;
    const x0 = this.value - this.target;
    const v0 = this.velocity;
    const w0 = Math.sqrt(k / m);
    const zeta = c / (2 * Math.sqrt(k * m));
    let x;
    let v;
    if (zeta < 0.9999) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      const a = zeta * w0;
      const e = Math.exp(-a * dt);
      const cs = Math.cos(wd * dt);
      const sn = Math.sin(wd * dt);
      const B = (v0 + a * x0) / wd;
      x = e * (x0 * cs + B * sn);
      v = -a * x + e * (-x0 * wd * sn + B * wd * cs);
    } else if (zeta < 1.0001) {
      const e = Math.exp(-w0 * dt);
      const C = v0 + w0 * x0;
      x = e * (x0 + C * dt);
      v = e * C - w0 * x;
    } else {
      const s = w0 * Math.sqrt(zeta * zeta - 1);
      const r1 = -w0 * zeta + s;
      const r2 = -w0 * zeta - s;
      const c2 = (v0 - r1 * x0) / (r2 - r1);
      const c1 = x0 - c2;
      const e1 = Math.exp(r1 * dt);
      const e2 = Math.exp(r2 * dt);
      x = c1 * e1 + c2 * e2;
      v = c1 * r1 * e1 + c2 * r2 * e2;
    }
    const scale = Math.max(1, Math.abs(this.target));
    if (Math.abs(x) < this.precision * scale && Math.abs(v) < this.precision * scale * 20) {
      this.value = this.target;
      this.velocity = 0;
      running.delete(this);
      if (this.onUpdate) this.onUpdate(this.value, this);
      this._resolve();
      return;
    }
    this.value = this.target + x;
    this.velocity = v;
    if (this.onUpdate) this.onUpdate(this.value, this);
  }
}

/** Shorthand: `spring(0, { stiffness, damping, onUpdate })`. */
export function spring(value = 0, options = {}) {
  return new Spring(value, options);
}

/* --------------------------------------------------------------- frame loop */

/** Slow-frame watchdog: 0 = everything, 1 = no colour fringing, 2 = no refraction. */
let degradeLevel = 0;
let slowFrames = 0;

function frame(now) {
  rafId = 0;
  const dt = lastTime ? Math.min(0.064, (now - lastTime) / 1000) : 1 / 60;
  const measured = lastTime ? (now - lastTime) / 1000 : 0;
  lastTime = now;

  // Read first: element boxes, only when something moved them.
  if (rectsDirty && lightNeedsRects()) readRects();

  // Then write: springs, then the light.
  for (const s of Array.from(running)) s._step(dt);
  for (const task of Array.from(frameTasks)) task(dt, now);
  stepLight(dt, now);

  if (config.watchdog && refracting && measured > 0) watch(measured);

  if (running.size || frameTasks.size || lightActive) rafId = win.requestAnimationFrame(frame);
  else lastTime = 0;
}

function watch(dt) {
  // Count only frames in a run of animation, not the first frame after a pause.
  if (dt > 0.25) return;
  // Under 25 frames a second counts against it, 30 is neutral, anything faster pays it back.
  if (dt > 0.04) slowFrames += 1;
  else if (dt < 0.03) slowFrames = Math.max(0, slowFrames - 2);
  if (slowFrames > 90 && degradeLevel < 2) {
    slowFrames = 0;
    degradeLevel += 1;
    applyDegrade();
  }
}

function applyDegrade() {
  if (degradeLevel >= 2) {
    setRefraction(false);
  } else {
    for (const st of registry.values()) if (st.filter) rebuildFilter(st);
  }
  if (doc) doc.dispatchEvent(new CustomEvent('glass:degrade', { detail: { level: degradeLevel } }));
}

/* ------------------------------------------------------- support detection */

/**
 * `CSS.supports('backdrop-filter', 'url(#a)')` is true in every engine, because the value parses.
 * Only Blink actually runs an SVG filter over the backdrop, and there is no way to read the
 * result back to test it, so this asks which engine is running: the UA-CH brand list where the
 * page has it, the UA string otherwise (Chrome on iOS is WebKit and says "CriOS", not "Chrome/").
 */
export function supportsRefraction() {
  if (!win || !win.CSS || !CSS.supports) return false;
  if (!CSS.supports('backdrop-filter', 'url(#a)')) return false;
  const nav = win.navigator || {};
  const brands = nav.userAgentData && nav.userAgentData.brands;
  if (brands && brands.length) return brands.some((b) => /Chromium|Chrome|Edge|Opera|Brave/i.test(b.brand));
  const ua = nav.userAgent || '';
  return /(?:Headless)?Chrom(?:e|ium)\/\d+/.test(ua) && !/\bCriOS\b|\bFxiOS\b|\bEdgiOS\b/.test(ua);
}

let refracting = false;

/* -------------------------------------------------------- displacement maps */

const PROFILE_STEPS = 256;
const profiles = {};

/**
 * How far a ray is pushed sideways at each point across the glass, 0 = the outer edge, 1 = where
 * the glass turns flat (or the centre of a round lens). Scaled so the largest push is 1.
 *
 *   bezel   the edge is a convex squircle; the push comes from refracting a straight-down ray
 *           through that slope with Snell's law (n = 1.5). Most of it lands in the outer third,
 *           where the picture folds over itself the way it does at the edge of real glass.
 *   dome    a drop of glass: a gentle magnifier in the middle that gathers the view hard at the rim.
 */
function profile(name) {
  if (profiles[name]) return profiles[name];
  const lut = new Float32Array(PROFILE_STEPS + 1);
  let max = 0;
  if (name === 'dome') {
    for (let i = 0; i <= PROFILE_STEPS; i++) {
      const rr = 1 - i / PROFILE_STEPS; // 0 at the centre, 1 at the rim
      lut[i] = 0.2 * rr + 0.8 * Math.pow(rr, 3.4);
      if (lut[i] > max) max = lut[i];
    }
  } else {
    const n = 1.5;
    const height = (u) => Math.pow(Math.max(0, 1 - Math.pow(1 - u, 4)), 0.25);
    for (let i = 0; i <= PROFILE_STEPS; i++) {
      const u = i / PROFILE_STEPS;
      const lo = Math.max(0, u - 0.002);
      const hi = Math.min(1, u + 0.002);
      const slope = (height(hi) - height(lo)) / (hi - lo);
      const t1 = Math.atan(slope);
      const t2 = Math.asin(Math.sin(t1) / n);
      lut[i] = (height(u) + 0.5) * Math.tan(t1 - t2);
      if (lut[i] > max) max = lut[i];
    }
    // Pure physics folds the picture very sharply right at the edge, which turns small bright
    // things (city lights, text) into hard streaks. A quarter of it is traded for a smooth falloff.
    const soft = 0.25;
    for (let i = 0; i <= PROFILE_STEPS; i++) {
      const u = i / PROFILE_STEPS;
      lut[i] = (1 - soft) * (lut[i] / max) + soft * Math.pow(1 - u, 2.2);
    }
    max = 0;
    for (let i = 0; i <= PROFILE_STEPS; i++) if (lut[i] > max) max = lut[i];
    lut[PROFILE_STEPS] = 0;
  }
  for (let i = 0; i <= PROFILE_STEPS; i++) lut[i] /= max;
  profiles[name] = lut;
  return lut;
}

const mapCache = new Map();
let mapCanvas = null;

/**
 * Draws the displacement map for a rounded box: red = push along x, green = push along y,
 * 128 = no push. Rays bend towards the middle of the glass, as they do under a convex edge,
 * so nothing is ever sampled from outside the element. Blue says how far in from the bent edge
 * a pixel is (0 at the rim, 255 on the flat face): the frost is laid on through it, which keeps
 * the bent rim sharp.
 */
function buildMap(w, h, r, bezel, profileName) {
  const key = `${w}|${h}|${r}|${bezel}|${profileName}`;
  const hit = mapCache.get(key);
  if (hit) return hit;

  const s = w * h > 640000 ? 0.34 : w * h > 160000 ? 0.5 : 1;
  const W = Math.max(2, Math.round(w * s));
  const H = Math.max(2, Math.round(h * s));
  if (!mapCanvas) mapCanvas = doc.createElement('canvas');
  mapCanvas.width = W;
  mapCanvas.height = H;
  const ctx = mapCanvas.getContext('2d');
  const image = ctx.createImageData(W, H);
  const data = image.data;
  const lut = profile(profileName);
  const dome = profileName === 'dome';

  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  const bz = Math.max(1, Math.min(bezel, hw, hh));
  // The direction of the push uses a corner at least as wide as the bezel, so it turns
  // smoothly through the corner instead of snapping from one axis to the other.
  const R = Math.min(Math.max(rr, bz), hw, hh);
  const sx = w / W;
  const sy = h / H;

  let i = 0;
  for (let y = 0; y < H; y++) {
    const py = (y + 0.5) * sy - hh;
    const ay = Math.abs(py);
    const signY = py < 0 ? -1 : 1;
    for (let x = 0; x < W; x++) {
      const px = (x + 0.5) * sx - hw;
      const ax = Math.abs(px);
      // Depth in from the true edge.
      const qx = ax - (hw - rr);
      const qy = ay - (hh - rr);
      const depth = qx > 0 && qy > 0 ? rr - Math.hypot(qx, qy) : rr - Math.max(qx, qy);
      let mag = 0;
      let face = 1;
      if (depth < bz) {
        const m = clamp((depth / bz - 0.3) / 0.6, 0, 1);
        face = dome ? 0 : m * m * (3 - 2 * m);
        const u = depth <= 0 ? 0 : (depth / bz) * PROFILE_STEPS;
        const i0 = u | 0;
        const f = u - i0;
        mag = lut[i0] + (lut[Math.min(PROFILE_STEPS, i0 + 1)] - lut[i0]) * f;
      }
      let dx = 0;
      let dy = 0;
      if (mag > 0) {
        const Qx = ax - (hw - R);
        const Qy = ay - (hh - R);
        let nx;
        let ny;
        if (Qx > 0 && Qy > 0) {
          const len = Math.hypot(Qx, Qy) || 1;
          nx = Qx / len;
          ny = Qy / len;
        } else if (Qx > Qy) {
          nx = 1;
          ny = 0;
        } else {
          nx = 0;
          ny = 1;
        }
        dx = -nx * (px < 0 ? -1 : 1) * mag;
        dy = -ny * signY * mag;
      }
      data[i++] = Math.round(128 + dx * 127);
      data[i++] = Math.round(128 + dy * 127);
      data[i++] = Math.round(face * 255);
      data[i++] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const url = mapCanvas.toDataURL('image/png');
  if (mapCache.size > 160) mapCache.delete(mapCache.keys().next().value);
  mapCache.set(key, url);
  return url;
}

/* ------------------------------------------------------------- SVG filters */

let defs = null;
let filterCount = 0;

function ensureDefs() {
  if (defs && defs.isConnected) return defs;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('id', 'lg-defs');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = doc.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);
  (doc.body || doc.documentElement).appendChild(svg);
  return defs;
}

/*
 * Tone curves: the adaptive part of the tint. Each channel of what is behind the glass is
 * squeezed into a band where the label colour stays readable: bright clouds are pulled down
 * under light text, black space is lifted a touch so the glass still shows. "clear" squeezes
 * less. "light" is the same idea for dark text.
 */
const TONES = {
  'dark-regular': '0.012 0.155 0.275 0.375 0.455 0.52 0.57',
  'dark-clear': '0 0.19 0.36 0.52 0.66 0.78 0.88',
  'dark-frost': '0.03 0.13 0.21 0.275 0.33 0.375 0.41',
  // Wide glass carries words. Whatever is behind it tops out near a third of full brightness,
  // so a city light under a line of text is a warm glow, never a white dot.
  'dark-regular-calm': '0.012 0.125 0.205 0.262 0.302 0.33 0.348',
  'dark-frost-calm': '0.03 0.12 0.185 0.238 0.28 0.312 0.335',
  'light-regular': '0.6 0.7 0.78 0.85 0.9 0.94 0.975',
  'light-clear': '0.2 0.42 0.58 0.71 0.82 0.91 0.98',
  'light-frost': '0.74 0.8 0.85 0.89 0.925 0.955 0.98',
};
const SATURATION = { regular: 1.55, clear: 1.3, frost: 1.7 };

function el(name, attrs) {
  const node = doc.createElementNS(SVG_NS, name);
  for (const k in attrs) node.setAttribute(k, attrs[k]);
  return node;
}

/**
 * How much of a wide piece of glass is "content" rather than a lens, 0 to 1. Pills, docks, beads and
 * the orb are lenses whatever their length: they are short. A card, a phone or a sheet is tall as
 * well as wide (past about 200px both ways it counts fully), and a hard fold at its rim shreds
 * city lights and passing text into streaks. Those keep a gentle bend and gain frost instead.
 */
function calmOf(st) {
  if (st.opts.profile === 'dome' || st.opts.calm === false) return 0;
  const m = clamp((Math.min(st.w, st.h) - 96) / 104, 0, 1);
  return m * m * (3 - 2 * m);
}

function lensScales(st) {
  // Round lenses give their depth as a share of the radius, so they keep their look at any size.
  const half = Math.min(st.w, st.h) / 2;
  // A lens never pushes further than its own edge is wide, or small pills would turn to soup.
  let depth = st.opts.depth <= 2 ? st.opts.depth * half : Math.min(st.opts.depth, Math.min(st.opts.bezel, half));
  // Wide glass keeps about a quarter of its bend.
  depth *= 1 - 0.74 * calmOf(st);
  const base = 2 * depth * st.lens;
  const ca = st.ca;
  return [base * (1 + ca), base, base * (1 - ca)];
}

function useAberration(st) {
  if (degradeLevel >= 1) return 0;
  if (st.w * st.h > config.aberrationMaxArea) return 0;
  return clamp(st.opts.aberration * config.aberration, 0, 2) * 0.055 * (1 - calmOf(st));
}

/** Builds (or rebuilds) the private filter of one element. */
function rebuildFilter(st) {
  if (!refracting || st.w < 4 || st.h < 4 || st.opts.refract === false) {
    dropFilter(st);
    return;
  }
  const host = ensureDefs();
  const w = Math.round(st.w);
  const h = Math.round(st.h);
  const radius = Math.round(Math.min(st.radius, w / 2, h / 2));
  const dome = st.opts.profile === 'dome';
  const bezel = Math.round(dome ? Math.min(w, h) / 2 : Math.min(st.opts.bezel, w / 2, h / 2));
  const url = buildMap(w, h, radius, bezel, dome ? 'dome' : 'bezel');
  st.ca = useAberration(st);

  const calm = calmOf(st);
  const wide = calm > 0.5;
  const tone = st.opts.tone === 'none' ? null : (wide && TONES[`${st.scheme}-${st.variant}-calm`]) || TONES[`${st.scheme}-${st.variant}`] || TONES['dark-regular'];
  const frost = dome ? 0 : st.frost;
  // Before it is bent, the picture is softened a hair, so a fold smears small lights instead of
  // aliasing them. Wide glass softens it more: its rim reads as a band of glow, not a barcode.
  const pre = (0.55 + 1.75 * calm).toFixed(2);
  const signature = `${st.ca > 0}|${tone}|${st.variant}|${frost}|${pre}`;

  if (!st.filter || st.filter.signature !== signature) {
    dropFilter(st);
    const id = `lg-f${++filterCount}`;
    const f = el('filter', { id, x: '0', y: '0', width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB' });
    const image = el('feImage', { x: '0', y: '0', preserveAspectRatio: 'none', result: 'map' });
    f.appendChild(image);
    const disp = [];
    f.appendChild(el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: pre, result: 'src' }));
    const add = (result) => {
      const node = el('feDisplacementMap', { in: 'src', in2: 'map', xChannelSelector: 'R', yChannelSelector: 'G', result });
      f.appendChild(node);
      disp.push(node);
      return node;
    };
    if (st.ca > 0) {
      add('dr');
      f.appendChild(el('feColorMatrix', { in: 'dr', type: 'matrix', values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'r' }));
      add('dg');
      f.appendChild(el('feColorMatrix', { in: 'dg', type: 'matrix', values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'g' }));
      add('db');
      f.appendChild(el('feColorMatrix', { in: 'db', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', result: 'b' }));
      f.appendChild(el('feComposite', { in: 'r', in2: 'g', operator: 'arithmetic', k1: '0', k2: '1', k3: '1', k4: '0', result: 'rg' }));
      f.appendChild(el('feComposite', { in: 'rg', in2: 'b', operator: 'arithmetic', k1: '0', k2: '1', k3: '1', k4: '0', result: 'bent' }));
    } else {
      add('bent');
    }
    let last = 'bent';
    if (frost > 0.05) {
      // Frost only the flat face: blur the bent picture, cut it to the face, lay it back on top.
      f.appendChild(el('feGaussianBlur', { in: 'bent', stdDeviation: String(frost), result: 'soft' }));
      f.appendChild(el('feColorMatrix', { in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'face' }));
      f.appendChild(el('feComposite', { in: 'soft', in2: 'face', operator: 'in', result: 'softFace' }));
      const merge = el('feMerge', { result: 'frosted' });
      merge.appendChild(el('feMergeNode', { in: 'bent' }));
      merge.appendChild(el('feMergeNode', { in: 'softFace' }));
      f.appendChild(merge);
      last = 'frosted';
    }
    if (tone) {
      const transfer = el('feComponentTransfer', { in: last, result: 'toned' });
      for (const ch of ['feFuncR', 'feFuncG', 'feFuncB']) transfer.appendChild(el(ch, { type: 'table', tableValues: tone }));
      f.appendChild(transfer);
      f.appendChild(el('feColorMatrix', { in: 'toned', type: 'saturate', values: String(SATURATION[st.variant] || 1.5) }));
    }
    host.appendChild(f);
    st.filter = { id, node: f, image, disp, signature, url: '' };
    st.el.style.setProperty('--lg-f', `url(#${id})`);
    st.el.setAttribute('data-lg-refract', '');
  }

  const flt = st.filter;
  if (flt.url !== url) {
    flt.image.setAttribute('href', url);
    flt.url = url;
  }
  flt.image.setAttribute('width', String(st.w));
  flt.image.setAttribute('height', String(st.h));
  writeLens(st);
}

function writeLens(st) {
  if (!st.filter) return;
  const scales = lensScales(st);
  const nodes = st.filter.disp;
  if (nodes.length === 3) {
    nodes[0].setAttribute('scale', scales[0].toFixed(2));
    nodes[1].setAttribute('scale', scales[1].toFixed(2));
    nodes[2].setAttribute('scale', scales[2].toFixed(2));
  } else {
    nodes[0].setAttribute('scale', scales[1].toFixed(2));
  }
}

function dropFilter(st) {
  if (!st.filter) return;
  st.filter.node.remove();
  st.filter = null;
  st.el.style.removeProperty('--lg-f');
  st.el.removeAttribute('data-lg-refract');
}

function setRefraction(on) {
  refracting = on;
  if (doc) doc.documentElement.toggleAttribute('data-lg-refracting', on);
  for (const st of registry.values()) {
    if (on) scheduleRebuild(st, 0);
    else dropFilter(st);
  }
}

/* ---------------------------------------------------------------- registry */

/** Per-kind optics. bezel and depth are CSS pixels; frost lives in the CSS (--lg-frost). */
const KINDS = {
  panel: { bezel: 30, depth: 42, aberration: 1 },
  button: { bezel: 15, depth: 15, aberration: 1 },
  icon: { bezel: 15, depth: 15, aberration: 1 },
  segmented: { bezel: 15, depth: 15, aberration: 1 },
  dock: { bezel: 20, depth: 20, aberration: 1 },
  field: { bezel: 15, depth: 15, aberration: 1 },
  sheet: { bezel: 38, depth: 54, aberration: 0.8 },
  toast: { bezel: 15, depth: 15, aberration: 1 },
  tip: { bezel: 10, depth: 10, aberration: 1 },
  bead: { bezel: 16, depth: 16, aberration: 1.5, tone: 'none' },
  thumb: { bezel: 12, depth: 12, aberration: 1.5, tone: 'none' },
  toggle: { bezel: 0, depth: 0, aberration: 0, refract: false },
  orb: { bezel: 999, depth: 0.5, aberration: 1.2, profile: 'dome' },
};

/** Controls that sit inside a panel or sheet are plain fills there: glass on glass only muddies. */
const FLATTENS_INSIDE = { button: 1, icon: 1, field: 1, segmented: 1 };
function isNested(node, kind) {
  if (!FLATTENS_INSIDE[kind] || !node.parentElement) return false;
  return !!node.parentElement.closest('[data-glass=""], [data-glass="panel"], [data-glass="sheet"]');
}

const registry = new Map();
let resizeObserver = null;
let visibleObserver = null;
let mutationObserver = null;

function num(value, fallback) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

function readOptions(node, kind) {
  const base = KINDS[kind] || KINDS.panel;
  const d = node.dataset;
  return {
    bezel: num(d.glassBezel, base.bezel),
    depth: num(d.glassDepth, base.depth),
    aberration: num(d.glassAberration, base.aberration),
    profile: d.glassLens || base.profile || 'bezel',
    tone: d.glassTone || base.tone || 'auto',
    calm: d.glassCalm !== 'off',
    refract: d.glassRefract === 'off' ? false : base.refract !== false && !isNested(node, kind),
  };
}

function schemeOf(node) {
  const holder = node.closest('[data-glass-scheme]');
  return holder && holder.dataset.glassScheme === 'light' ? 'light' : 'dark';
}

function variantOf(node) {
  const v = node.dataset.glassVariant;
  return v === 'clear' || v === 'frost' ? v : 'regular';
}

function kindOf(node) {
  const k = node.dataset.glass;
  return k && KINDS[k] ? k : 'panel';
}

/** Turns one element into glass. Safe to call twice. */
function enhance(node) {
  if (!node || node.nodeType !== 1 || registry.has(node)) return registry.get(node) || null;
  const kind = kindOf(node);
  const st = {
    el: node,
    kind,
    opts: readOptions(node, kind),
    scheme: schemeOf(node),
    variant: variantOf(node),
    w: 0,
    h: 0,
    radius: 0,
    frost: 0,
    lens: 1,
    ca: 0,
    filter: null,
    rect: null,
    visible: true,
    timer: 0,
    tx: 0,
    ty: 0,
    sx: 1,
    sy: 1,
    parts: null,
  };
  registry.set(node, st);
  node.setAttribute('data-lg', '');

  const setup = SETUP[kind];
  if (setup) setup(st);

  if (resizeObserver) resizeObserver.observe(node);
  if (visibleObserver) visibleObserver.observe(node);
  rectsDirty = true;
  wakeLight();
  return st;
}

function dispose(node) {
  const st = registry.get(node);
  if (!st) return;
  if (st.timer) clearTimeout(st.timer);
  dropFilter(st);
  if (resizeObserver) resizeObserver.unobserve(node);
  if (visibleObserver) visibleObserver.unobserve(node);
  if (st.cleanup) st.cleanup();
  registry.delete(node);
}

function scheduleRebuild(st, delay = 90) {
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    st.timer = 0;
    if (!st.el.isConnected) return dispose(st.el);
    if (st.w < 4 || st.h < 4) return;
    const cs = getComputedStyle(st.el);
    st.radius = num(cs.borderTopLeftRadius, 0);
    if (/%$/.test(cs.borderTopLeftRadius)) st.radius = (Math.min(st.w, st.h) * st.radius) / 100;
    st.frost = Math.max(0, num(cs.getPropertyValue('--lg-frost'), 0));
    st.scheme = schemeOf(st.el);
    st.variant = variantOf(st.el);
    st.opts = readOptions(st.el, st.kind);
    rebuildFilter(st);
  }, delay);
}

function onResize(entries) {
  for (const entry of entries) {
    const st = registry.get(entry.target);
    if (!st) continue;
    const box = entry.borderBoxSize && entry.borderBoxSize[0];
    const w = box ? box.inlineSize : entry.contentRect.width;
    const h = box ? box.blockSize : entry.contentRect.height;
    if (Math.abs(w - st.w) < 0.25 && Math.abs(h - st.h) < 0.25) continue;
    const first = st.w === 0;
    st.w = w;
    st.h = h;
    if (st.filter) {
      // Stretch the old map over the new size for now; a sharp one follows when it stops changing.
      st.filter.image.setAttribute('width', String(w));
      st.filter.image.setAttribute('height', String(h));
    }
    if (refracting) scheduleRebuild(st, first ? 0 : 110);
    if (st.onResize) st.onResize();
  }
  rectsDirty = true;
  wakeLight();
}

function onMutations(records) {
  for (const rec of records) {
    if (rec.type === 'attributes') {
      const node = rec.target;
      if (node.hasAttribute('data-glass')) {
        const st = registry.get(node);
        if (!st) enhance(node);
        else {
          st.opts = readOptions(node, st.kind);
          scheduleRebuild(st, 0);
        }
      }
      continue;
    }
    for (const node of rec.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.hasAttribute('data-glass')) enhance(node);
      if (node.firstElementChild) for (const inner of node.querySelectorAll('[data-glass]')) enhance(inner);
    }
    for (const node of rec.removedNodes) {
      if (node.nodeType !== 1) continue;
      // A node that is only being moved is connected again by now.
      if (node.isConnected) continue;
      if (registry.has(node)) dispose(node);
      if (node.firstElementChild) for (const inner of node.querySelectorAll('[data-lg]')) dispose(inner);
    }
  }
}

/* ------------------------------------------------------------------- light */

const light = { x: 0, y: 0, tx: 0, ty: 0, source: 'drift', lastPointer: 0, tilt: false };
let rectsDirty = true;
let lightActive = false;
let lastRectRead = 0;
let driftClock = 0;
let driftSkip = false;

function lightNeedsRects() {
  return config.light !== 'static' && !reduced;
}

function readRects() {
  for (const st of registry.values()) {
    if (!st.visible) continue;
    const r = st.el.getBoundingClientRect();
    st.rect = r;
  }
  rectsDirty = false;
  lastRectRead = lastTime;
}

function wakeLight() {
  if (!win || reduced || config.light === 'static') return;
  lightActive = true;
  kick();
}

function driftTarget(t) {
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  light.tx = vw * (0.5 + 0.62 * Math.cos(t * 0.21));
  light.ty = vh * (0.22 + 0.46 * Math.sin(t * 0.17 + 0.6));
}

function stepLight(dt, now) {
  if (!lightActive) return;
  if (reduced || config.light === 'static' || !registry.size) {
    lightActive = false;
    return;
  }
  const idle = now - light.lastPointer > 2600;
  let drifting = false;
  if (light.source === 'pointer' && light.coarse && idle) light.source = light.tilt ? 'tilt' : 'drift';
  if (light.source === 'drift') {
    drifting = true;
    driftClock += dt;
    driftTarget(driftClock);
  }

  const k = 1 - Math.exp(-dt * (light.source === 'pointer' ? 14 : 5));
  const dx = light.tx - light.x;
  const dy = light.ty - light.y;
  light.x += dx * k;
  light.y += dy * k;
  const still = Math.abs(dx) < 0.4 && Math.abs(dy) < 0.4;

  // Boxes can move without telling us (CSS transitions, scrolling inside a panel), so while the
  // light is moving they are read again a few times a second.
  if (now - lastRectRead > 400) rectsDirty = true;

  // The drift is slow enough to draw on every other frame.
  driftSkip = drifting ? !driftSkip : false;
  if (!driftSkip) writeLight();

  if (still && !drifting && !rectsDirty) lightActive = false;
}

function writeLight() {
  const lx = light.x;
  const ly = light.y;
  for (const st of registry.values()) {
    const r = st.rect;
    if (!r || !st.visible || r.width === 0) continue;
    const style = st.el.style;
    // Where the light sits for this element: its real place when it is over the glass, the
    // nearest point of the box when it is somewhere else, so one corner always catches it.
    const x = clamp(lx - r.left, -r.width * 0.15, r.width * 1.15);
    const y = clamp(ly - r.top, -r.height * 0.15 - 8, r.height * 1.15 + 8);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let nx = lx - cx;
    let ny = ly - cy;
    const dist = Math.hypot(nx, ny) || 1;
    const edge = Math.max(0, dist - Math.hypot(r.width, r.height) / 2);
    const near = 1 / (1 + (edge / 260) * (edge / 260));
    const reach = Math.min(1, dist / (Math.min(r.width, r.height) * 0.5 + 1));
    nx = (nx / dist) * reach;
    ny = (ny / dist) * reach;
    const qx = Math.round(x * 2) / 2;
    const qy = Math.round(y * 2) / 2;
    if (qx === st.lx && qy === st.ly) continue;
    st.lx = qx;
    st.ly = qy;
    style.setProperty('--lg-lx', `${qx}px`);
    style.setProperty('--lg-ly', `${qy}px`);
    style.setProperty('--lg-li', (0.6 + 0.4 * near).toFixed(3));
    style.setProperty('--lg-nx', nx.toFixed(3));
    style.setProperty('--lg-ny', ny.toFixed(3));
  }
}

function onPointerMove(e) {
  if (reduced || config.light !== 'auto') return;
  light.tx = e.clientX;
  light.ty = e.clientY;
  light.source = 'pointer';
  light.coarse = e.pointerType === 'touch';
  light.lastPointer = performance.now();
  if (!lightActive) {
    lightActive = true;
    kick();
  }
}

function onPointerGone() {
  // The pointer left the window: let the light wander again.
  if (reduced || config.light !== 'auto') return;
  light.source = light.tilt ? 'tilt' : 'drift';
  wakeLight();
}

function onTilt(e) {
  if (e.gamma == null || e.beta == null) return;
  if (!light.tilt) {
    light.tilt = true;
    if (light.source === 'drift') light.source = 'tilt';
  }
  if (light.source !== 'tilt') return;
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  // Held upright-ish (beta near 50) and level (gamma 0), the light sits above the middle.
  light.tx = vw * (0.5 + clamp(e.gamma / 38, -1, 1) * 0.8);
  light.ty = vh * (0.3 + clamp((e.beta - 50) / 40, -1, 1) * 0.7);
  wakeLight();
}

/**
 * iOS only hands out tilt after a permission prompt, and a prompt has to come from a tap.
 * The kit never asks by itself: call this from your own tap handler if you want tilt on iPhone.
 */
async function enableTilt() {
  const E = win && win.DeviceOrientationEvent;
  if (!E) return false;
  if (typeof E.requestPermission === 'function') {
    try {
      const answer = await E.requestPermission();
      if (answer !== 'granted') return false;
    } catch (err) {
      return false;
    }
  }
  win.addEventListener('deviceorientation', onTilt, { passive: true });
  return true;
}

/** Put the light somewhere yourself, in viewport pixels. `Glass.setLight(null)` hands it back. */
function setLight(point) {
  if (!point) {
    config.light = 'auto';
    light.source = light.tilt ? 'tilt' : 'drift';
    wakeLight();
    return;
  }
  config.light = 'manual';
  light.source = 'manual';
  light.tx = point.x;
  light.ty = point.y;
  if (point.snap) {
    light.x = point.x;
    light.y = point.y;
  }
  rectsDirty = true;
  if (reduced) {
    readRects();
    writeLight();
    return;
  }
  lightActive = true;
  kick();
}

/* ---------------------------------------------------------- press and gel */

function applyTransform(st) {
  const style = st.el.style;
  style.translate = st.tx || st.ty ? `${st.tx.toFixed(2)}px ${st.ty.toFixed(2)}px` : '';
  style.scale = st.sx !== 1 || st.sy !== 1 ? `${st.sx.toFixed(4)} ${st.sy.toFixed(4)}` : '';
}

const PRESSABLE = { button: 1.045, icon: 1.08, orb: 1.05 };
let pressed = null;

function pressState(st) {
  if (st.press) return st.press;
  const p = { scale: 1, pullX: 0, pullY: 0, magX: 0, magY: 0, stretchX: 0, stretchY: 0 };
  const write = () => {
    st.sx = p.scale * (1 + p.stretchX);
    st.sy = p.scale * (1 + p.stretchY);
    st.tx = p.pullX + p.magX;
    st.ty = p.pullY + p.magY;
    applyTransform(st);
  };
  p.sScale = new Spring(1, { ...SPRINGS.bouncy, onUpdate: (v) => ((p.scale = v), write()) });
  p.sGlow = new Spring(0, { stiffness: 190, damping: 26, onUpdate: (v) => st.el.style.setProperty('--lg-g', v.toFixed(3)) });
  p.sPullX = new Spring(0, { ...SPRINGS.gel, onUpdate: (v) => ((p.pullX = v), write()) });
  p.sPullY = new Spring(0, { ...SPRINGS.gel, onUpdate: (v) => ((p.pullY = v), write()) });
  p.sStretchX = new Spring(0, { ...SPRINGS.gel, onUpdate: (v) => ((p.stretchX = v), write()) });
  p.sStretchY = new Spring(0, { ...SPRINGS.gel, onUpdate: (v) => ((p.stretchY = v), write()) });
  p.sMagX = new Spring(0, { stiffness: 170, damping: 18, onUpdate: (v) => ((p.magX = v), write()) });
  p.sMagY = new Spring(0, { stiffness: 170, damping: 18, onUpdate: (v) => ((p.magY = v), write()) });
  st.press = p;
  return p;
}

function onPressStart(e) {
  if (e.button != null && e.button > 0) return;
  const target = e.target && e.target.closest ? e.target.closest('[data-lg]') : null;
  if (!target) return;
  const st = registry.get(target);
  if (!st || !PRESSABLE[st.kind] || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
  const r = target.getBoundingClientRect();
  const style = target.style;
  style.setProperty('--lg-gx', `${(e.clientX - r.left).toFixed(1)}px`);
  style.setProperty('--lg-gy', `${(e.clientY - r.top).toFixed(1)}px`);
  style.setProperty('--lg-gr', `${Math.round(Math.max(r.width, r.height) * 1.25)}px`);
  const p = pressState(st);
  p.sGlow.to(1, { stiffness: 260, damping: 28 });
  p.sScale.to(PRESSABLE[st.kind], SPRINGS.snappy);
  pressed = { st, x: e.clientX, y: e.clientY, w: r.width, h: r.height };
  target.setAttribute('data-lg-pressed', '');
}

function onPressMove(e) {
  if (!pressed) return;
  const { st } = pressed;
  const p = st.press;
  const dx = e.clientX - pressed.x;
  const dy = e.clientY - pressed.y;
  // Rubber band: the glass follows the finger a little and stretches the way it is pulled.
  const band = (d, size) => (Math.sign(d) * (1 - 1 / (Math.abs(d) / (size * 1.6) + 1)) * size) / 3.2;
  p.sPullX.to(band(dx, pressed.w));
  p.sPullY.to(band(dy, pressed.h));
  const ax = Math.min(0.09, Math.abs(dx) / 900);
  const ay = Math.min(0.09, Math.abs(dy) / 900);
  p.sStretchX.to(ax - ay * 0.6);
  p.sStretchY.to(ay - ax * 0.6);
}

function onPressEnd() {
  if (!pressed) return;
  const { st } = pressed;
  const p = st.press;
  pressed = null;
  st.el.removeAttribute('data-lg-pressed');
  p.sGlow.to(0, { stiffness: 90, damping: 22 });
  p.sScale.to(1, SPRINGS.bouncy);
  p.sPullX.to(0);
  p.sPullY.to(0);
  p.sStretchX.to(0);
  p.sStretchY.to(0);
}

/* ------------------------------------------------- lens strength per element */

/** Animates how strongly one element bends light: 0 = flat, 1 = its normal depth. */
function lensSpring(st, options) {
  if (st.lensSpring) return st.lensSpring;
  st.lensSpring = new Spring(st.lens, {
    ...SPRINGS.smooth,
    ...options,
    onUpdate: (v) => {
      st.lens = Math.max(0, v);
      writeLens(st);
    },
  });
  return st.lensSpring;
}

/* ----------------------------------------- segmented control and dock (bead) */

function setupBeadGroup(st) {
  const host = st.el;
  const vertical = host.dataset.glassAxis === 'y';
  const bead = doc.createElement('span');
  bead.className = 'lg-bead';
  bead.setAttribute('data-glass', 'bead');
  bead.setAttribute('aria-hidden', 'true');
  // Last in the DOM, so :first-child and :nth-child still count only your own items.
  host.appendChild(bead);
  const beadState = enhance(bead);

  const items = () => Array.from(host.children).filter((c) => c !== bead && !c.hasAttribute('data-glass-skip'));
  const isTabs = host.getAttribute('role') === 'tablist' || st.kind === 'segmented';
  if (st.kind === 'segmented' && !host.hasAttribute('role')) host.setAttribute('role', 'tablist');

  let geo = [];
  let index = -1;
  let drag = null;
  let lead = 0;
  let trail = 0;
  let cross = 0;
  let crossSize = 0;

  const write = () => {
    const a = Math.min(lead, trail);
    const size = Math.max(8, Math.abs(lead - trail));
    if (vertical) {
      bead.style.transform = `translate3d(${cross.toFixed(2)}px, ${a.toFixed(2)}px, 0)`;
      bead.style.height = `${size.toFixed(2)}px`;
      bead.style.width = `${crossSize}px`;
    } else {
      bead.style.transform = `translate3d(${a.toFixed(2)}px, ${cross.toFixed(2)}px, 0)`;
      bead.style.width = `${size.toFixed(2)}px`;
      bead.style.height = `${crossSize}px`;
    }
  };
  const sA = new Spring(0, { ...SPRINGS.snappy, precision: 0.02, onUpdate: (v) => ((lead = v), write()) });
  const sB = new Spring(0, { ...SPRINGS.smooth, precision: 0.02, onUpdate: (v) => ((trail = v), write()) });
  // "lift": 0 = resting fill, 1 = picked up as a clear lens.
  const sLift = new Spring(0, {
    ...SPRINGS.bouncy,
    onUpdate: (v) => {
      bead.style.setProperty('--lg-lift', clamp(v, 0, 1.4).toFixed(3));
      // At rest the bead is a flat fill, so the label under it stays crisp. Picked up, it is a lens.
      beadState.lens = clamp(v, 0, 1.3);
      bead.toggleAttribute('data-lg-flat', v < 0.004);
      writeLens(beadState);
    },
  });
  let dropTimer = 0;

  function measure() {
    geo = items().map((n) => ({ node: n, x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight }));
  }

  function mark(i) {
    geo.forEach((g, n) => {
      const on = n === i;
      g.node.toggleAttribute('data-active', on);
      if (isTabs) {
        g.node.setAttribute('role', g.node.getAttribute('role') || 'tab');
        g.node.setAttribute('aria-selected', on ? 'true' : 'false');
        g.node.tabIndex = on ? 0 : -1;
      } else if (on) g.node.setAttribute('aria-current', 'page');
      else g.node.removeAttribute('aria-current');
    });
  }

  function place(i, animate) {
    const g = geo[i];
    if (!g) return;
    const start = vertical ? g.y : g.x;
    const end = start + (vertical ? g.h : g.w);
    cross = vertical ? g.x : g.y;
    crossSize = vertical ? g.w : g.h;
    if (!animate || reduced) {
      sA.snap(start);
      sB.snap(end);
      lead = start;
      trail = end;
      write();
      return;
    }
    // sA holds the left/top edge, sB the right/bottom one. The edge in front moves fast,
    // the one behind lags, so the bead stretches like a drop and then gathers itself.
    const forward = start + end > sA.value + sB.value;
    sA.to(start, forward ? SPRINGS.smooth : SPRINGS.snappy);
    sB.to(end, forward ? SPRINGS.snappy : SPRINGS.smooth);
  }

  function liftFor(ms) {
    clearTimeout(dropTimer);
    sLift.to(1, SPRINGS.snappy);
    if (ms) dropTimer = setTimeout(() => sLift.to(0, SPRINGS.bouncy), ms);
  }

  function select(i, opts = {}) {
    i = clamp(i, 0, geo.length - 1);
    const changed = i !== index;
    index = i;
    mark(i);
    place(i, opts.animate !== false);
    if (opts.animate !== false && !drag) liftFor(changed ? 300 : 120);
    if (changed && !opts.silent) {
      const g = geo[i];
      host.dispatchEvent(
        new CustomEvent('glass:change', { bubbles: true, detail: { index: i, value: g.node.dataset.value ?? g.node.textContent.trim(), item: g.node } }),
      );
    }
  }

  function nearest(pos) {
    let best = 0;
    let bestD = Infinity;
    geo.forEach((g, n) => {
      const c = vertical ? g.y + g.h / 2 : g.x + g.w / 2;
      const d = Math.abs(c - pos);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    });
    return best;
  }

  function localPos(e) {
    const r = host.getBoundingClientRect();
    return vertical ? e.clientY - r.top - host.clientTop : e.clientX - r.left - host.clientLeft;
  }

  function down(e) {
    if (e.button != null && e.button > 0) return;
    if (!geo.length) return;
    drag = { start: localPos(e), moved: false, id: e.pointerId };
    liftFor(0);
  }

  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const pos = localPos(e);
    if (!drag.moved) {
      if (Math.abs(pos - drag.start) < 5) return;
      drag.moved = true;
      // Only a real drag takes the pointer, so a plain tap still clicks the item under it.
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {
        /* the pointer is already gone */
      }
    }
    const n = nearest(pos);
    const g = geo[n];
    const size = vertical ? g.h : g.w;
    const min = vertical ? geo[0].y : geo[0].x;
    const last = geo[geo.length - 1];
    const max = vertical ? last.y + last.h : last.x + last.w;
    const c = clamp(pos, min + size / 2, max - size / 2);
    sA.to(c - size / 2, SPRINGS.snappy);
    sB.to(c + size / 2, SPRINGS.snappy);
    if (n !== drag.hover) {
      drag.hover = n;
      geo.forEach((item, k) => item.node.toggleAttribute('data-active', k === n));
    }
  }

  function up(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const wasDrag = drag.moved;
    const pos = localPos(e);
    drag = null;
    if (e.type === 'pointercancel') select(index, { silent: true });
    else select(nearest(pos));
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => sLift.to(0, SPRINGS.bouncy), wasDrag ? 60 : 260);
  }

  function leave(e) {
    // The pointer went down, never dragged, and left: put the bead back down.
    if (drag && !drag.moved && e.pointerId === drag.id) {
      drag = null;
      sLift.to(0, SPRINGS.bouncy);
    }
  }

  function key(e) {
    const prev = vertical ? 'ArrowUp' : 'ArrowLeft';
    const next = vertical ? 'ArrowDown' : 'ArrowRight';
    let i = index;
    if (e.key === prev) i -= 1;
    else if (e.key === next) i += 1;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = geo.length - 1;
    else return;
    e.preventDefault();
    select(clamp(i, 0, geo.length - 1));
    if (geo[index]) geo[index].node.focus({ preventScroll: true });
  }

  function click(e) {
    // Keyboard and assistive tech arrive as clicks with no pointer; pointer taps were handled in up().
    const item = e.target.closest && geo.find((g) => g.node.contains(e.target));
    if (!item) return;
    if (e.detail === 0) select(geo.indexOf(item));
  }

  host.addEventListener('pointerdown', down);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerup', up);
  host.addEventListener('pointercancel', up);
  host.addEventListener('pointerleave', leave);
  host.addEventListener('keydown', key);
  host.addEventListener('click', click);

  function refresh(animate) {
    measure();
    if (!geo.length) return;
    let i = geo.findIndex((g) => g.node.getAttribute('aria-selected') === 'true' || g.node.hasAttribute('aria-current') || g.node.hasAttribute('data-active'));
    if (index >= 0 && index < geo.length) i = index;
    if (i < 0) i = 0;
    index = i;
    mark(i);
    place(i, animate);
  }

  st.onResize = () => refresh(false);
  st.select = (i, opts) => {
    measure();
    select(i, opts);
  };
  st.refreshItems = () => refresh(false);
  st.cleanup = () => {
    clearTimeout(dropTimer);
    dispose(bead);
  };
  refresh(false);
  beadState.lens = 0;
  sLift.snap(0);
  // Fonts loading late change the width of the labels.
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => registry.has(host) && refresh(false));
}

/* ------------------------------------------------------------------ toggle */

function setupToggle(st) {
  const host = st.el;
  if (!host.hasAttribute('role')) host.setAttribute('role', 'switch');
  if (!host.hasAttribute('aria-checked')) host.setAttribute('aria-checked', 'false');
  if (host.tagName !== 'BUTTON' && !host.hasAttribute('tabindex')) host.tabIndex = 0;
  const thumb = doc.createElement('span');
  thumb.className = 'lg-thumb';
  thumb.setAttribute('data-glass', 'thumb');
  thumb.setAttribute('aria-hidden', 'true');
  host.appendChild(thumb);
  const thumbState = enhance(thumb);

  let on = host.getAttribute('aria-checked') === 'true';
  const sPos = new Spring(on ? 1 : 0, { ...SPRINGS.bouncy, damping: 24, onUpdate: (v) => host.style.setProperty('--lg-t', v.toFixed(4)) });
  const sPress = new Spring(0, {
    ...SPRINGS.bouncy,
    onUpdate: (v) => {
      host.style.setProperty('--lg-p', clamp(v, 0, 1.3).toFixed(3));
      thumbState.lens = clamp(v, 0, 1.2);
      thumb.toggleAttribute('data-lg-flat', v < 0.004);
      writeLens(thumbState);
    },
  });
  host.style.setProperty('--lg-t', on ? '1' : '0');
  let drag = null;

  function set(value, opts = {}) {
    const changed = value !== on;
    on = value;
    host.setAttribute('aria-checked', on ? 'true' : 'false');
    sPos.to(on ? 1 : 0);
    if (changed && !opts.silent) host.dispatchEvent(new CustomEvent('glass:change', { bubbles: true, detail: { checked: on } }));
  }

  function travel() {
    return Math.max(1, host.clientWidth - thumb.offsetWidth - 6);
  }

  const off = () => host.disabled || host.getAttribute('aria-disabled') === 'true';
  host.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button > 0) return;
    if (off()) return;
    drag = { x: e.clientX, from: sPos.value, moved: false, id: e.pointerId, travel: travel() };
    sPress.to(1, SPRINGS.snappy);
  });
  host.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(dx) < 4) return;
      drag.moved = true;
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {
        /* fine */
      }
    }
    sPos.to(clamp(drag.from + dx / drag.travel, 0, 1), SPRINGS.snappy);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    sPress.to(0, SPRINGS.bouncy);
    sPos.tune({ ...SPRINGS.bouncy, damping: 24 });
    if (e.type !== 'pointerup') return set(on, { silent: true });
    if (moved) {
      // A drag decides by where the thumb was let go; the click that follows is ignored.
      dragEnded = performance.now();
      set(sPos.value > 0.5);
    }
  };
  let dragEnded = 0;
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  host.addEventListener('pointerleave', end);
  host.addEventListener('click', () => {
    if (off() || performance.now() - dragEnded < 400) return;
    set(!on);
  });
  if (host.tagName !== 'BUTTON') {
    host.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        set(!on);
      }
    });
  }
  st.set = set;
  st.cleanup = () => dispose(thumb);
  thumbState.lens = 0;
  sPress.snap(0);
}

/* --------------------------------------------------------------------- orb */

function setupOrb(st) {
  const host = st.el;
  const make = (cls) => {
    const s = doc.createElement('span');
    s.className = cls;
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  // Behind the glass: a halo and two rings that ripple while it is ringing.
  host.prepend(make('lg-orb-halo'), make('lg-orb-ring'), make('lg-orb-ring lg-orb-ring--b'));
  // Inside the glass: slow moving light, and the bright spot a glass ball carries.
  const core = make('lg-orb-core');
  const spec = make('lg-orb-spec');
  host.prepend(core);
  host.appendChild(spec);

  // The orb leans towards a pointer that comes close, like a drop pulled by a finger.
  const p = pressState(st);
  let inside = false;
  const onMove = (e) => {
    if (reduced || e.pointerType === 'touch') return;
    const r = st.rect || host.getBoundingClientRect();
    const cx = r.left + r.width / 2 - st.tx;
    const cy = r.top + r.height / 2 - st.ty;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const reach = r.width * 1.5;
    if (dist < reach) {
      const pull = (1 - dist / reach) * 0.3;
      p.sMagX.to(dx * pull);
      p.sMagY.to(dy * pull);
      inside = true;
    } else if (inside) {
      inside = false;
      p.sMagX.to(0);
      p.sMagY.to(0);
    }
  };
  win.addEventListener('pointermove', onMove, { passive: true });
  st.cleanup = () => win.removeEventListener('pointermove', onMove);
}

/* ------------------------------------------------------------------- sheet */

let scrim = null;
const openSheets = [];

function ensureScrim() {
  if (scrim && scrim.isConnected) return scrim;
  scrim = doc.createElement('div');
  scrim.className = 'lg-scrim';
  scrim.addEventListener('click', () => {
    const top = openSheets[openSheets.length - 1];
    if (top && top.el.dataset.glassDismiss !== 'off') closeSheet(top.el);
  });
  doc.body.appendChild(scrim);
  return scrim;
}

function setupSheet(st) {
  const host = st.el;
  if (!host.hasAttribute('role')) host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  if (!host.hasAttribute('tabindex')) host.tabIndex = -1;
  let body = host.querySelector(':scope > .lg-sheet-body');
  if (!body) {
    body = doc.createElement('div');
    body.className = 'lg-sheet-body';
    while (host.firstChild) body.appendChild(host.firstChild);
    host.appendChild(body);
  }
  st.parts = { body };
  st.open = false;
  if (!host.hasAttribute('data-open')) host.hidden = true;
}

function rectOf(node) {
  const r = node.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

function sheetSprings(st) {
  if (st.morph) return st.morph;
  const host = st.el;
  const body = st.parts.body;
  const m = { x: 0, y: 0, w: 0, h: 0, r: 0, t: 0 };
  const write = () => {
    const s = host.style;
    s.transform = `translate3d(${m.x.toFixed(2)}px, ${m.y.toFixed(2)}px, 0)`;
    s.width = `${Math.max(1, m.w).toFixed(2)}px`;
    s.height = `${Math.max(1, m.h).toFixed(2)}px`;
    s.setProperty('--lg-r', `${Math.max(0, m.r).toFixed(2)}px`);
  };
  const mk = (key, feel) => new Spring(0, { ...feel, precision: 0.02, onUpdate: (v) => ((m[key] = v), (m.dirty = true)) });
  m.sx = mk('x', SPRINGS.smooth);
  m.sy = mk('y', SPRINGS.smooth);
  m.sw = mk('w', { stiffness: 300, damping: 27 });
  m.sh = mk('h', { stiffness: 250, damping: 25 });
  m.sr = mk('r', SPRINGS.smooth);
  // t: 0 = still the button, 1 = fully the sheet. Drives the content, the scrim and the lens.
  m.st = new Spring(0, {
    stiffness: 210,
    damping: 28,
    precision: 0.002,
    onUpdate: (v) => {
      m.t = v;
      const shown = clamp((v - 0.4) / 0.6, 0, 1);
      body.style.opacity = shown.toFixed(3);
      body.style.transform = `scale(${(0.94 + 0.06 * clamp(v, 0, 1.1)).toFixed(4)})`;
      if (scrim) scrim.style.opacity = clamp(v, 0, 1).toFixed(3);
      st.lens = 0.35 + 0.65 * clamp(v, 0, 1.15);
      writeLens(st);
    },
  });
  m.task = () => {
    if (m.dirty) {
      m.dirty = false;
      write();
    }
  };
  m.write = write;
  st.morph = m;
  return m;
}

function focusables(node) {
  return Array.from(node.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(
    (n) => n.offsetParent !== null || n === doc.activeElement,
  );
}

/** Opens a sheet. `from` is the element it grows out of (usually the button that was pressed). */
function openSheet(target, options = {}) {
  const host = typeof target === 'string' ? doc.querySelector(target) : target;
  const st = host && (registry.get(host) || enhance(host));
  if (!st || st.kind !== 'sheet') return null;
  if (st.open) return host;
  const from = options.from || null;
  st.open = true;
  st.from = from;
  if (!host.contains(doc.activeElement)) st.returnFocus = from && doc.activeElement === doc.body ? from : doc.activeElement;
  const m = sheetSprings(st);
  const body = st.parts.body;
  const fresh = !m.busy;

  ensureScrim();
  if (!openSheets.includes(st)) openSheets.push(st);
  scrim.hidden = false;
  scrim.setAttribute('data-open', '');

  // Measure where the sheet ends up, with nothing of ours in the way.
  const s = host.style;
  const keep = { transform: s.transform, width: s.width, height: s.height, r: s.getPropertyValue('--lg-r') };
  host.hidden = false;
  host.removeAttribute('data-morphing');
  s.transform = '';
  s.width = '';
  s.height = '';
  s.removeProperty('--lg-r');
  body.style.width = '';
  const end = rectOf(host);
  const endRadius = num(getComputedStyle(host).borderTopLeftRadius, 28);
  const start = from ? rectOf(from) : { x: end.x + end.w * 0.1, y: end.y + end.h * 0.1 + 24, w: end.w * 0.8, h: end.h * 0.8 };
  const startRadius = from ? Math.min(num(getComputedStyle(from).borderTopLeftRadius, 20), start.h / 2) : endRadius;
  st.endRect = end;
  st.endRadius = endRadius;

  host.setAttribute('data-morphing', '');
  host.setAttribute('data-open', '');
  body.style.width = `${end.w}px`;
  body.style.height = `${end.h}px`;

  // Draw the lens for the size it is growing into, and stretch that over the small box for now.
  // It then tightens into exactly the right lens as it grows, with nothing to swap at the end.
  if (refracting && st.opts.refract !== false) {
    if (st.timer) clearTimeout(st.timer);
    st.timer = 0;
    const cs = getComputedStyle(host);
    st.frost = Math.max(0, num(cs.getPropertyValue('--lg-frost'), 0));
    st.radius = endRadius;
    const now = { w: st.w, h: st.h };
    st.w = end.w;
    st.h = end.h;
    rebuildFilter(st);
    if (st.filter && fresh) {
      st.filter.image.setAttribute('width', String(start.w));
      st.filter.image.setAttribute('height', String(start.h));
    }
    if (!fresh) {
      st.w = now.w;
      st.h = now.h;
    }
  }

  if (fresh) {
    m.sx.snap(start.x);
    m.sy.snap(start.y);
    m.sw.snap(start.w);
    m.sh.snap(start.h);
    m.sr.snap(startRadius);
    m.st.snap(0);
  } else {
    // Interrupted while closing: carry on from where it is.
    s.transform = keep.transform;
    s.width = keep.width;
    s.height = keep.height;
    if (keep.r) s.setProperty('--lg-r', keep.r);
  }
  m.write();
  if (from) from.setAttribute('data-lg-source', '');

  m.busy = true;
  frameTasks.add(m.task);
  m.sx.to(end.x);
  m.sy.to(end.y);
  m.sw.to(end.w);
  m.sh.to(end.h);
  m.sr.to(endRadius);
  m.st.to(1);
  const token = (st.token = {});
  Promise.all([m.sx.settled(), m.sy.settled(), m.sw.settled(), m.sh.settled(), m.st.settled()]).then(() => {
    if (st.token !== token || !st.open) return;
    // Hand the box back to the stylesheet, so it stays responsive while open.
    m.busy = false;
    frameTasks.delete(m.task);
    host.removeAttribute('data-morphing');
    s.transform = '';
    s.width = '';
    s.height = '';
    s.removeProperty('--lg-r');
    body.style.width = '';
    body.style.height = '';
    body.style.transform = '';
    body.style.opacity = '';
  });

  const first = host.querySelector('[autofocus]') || focusables(body)[0] || host;
  if (options.focus !== false) first.focus({ preventScroll: true });
  host.dispatchEvent(new CustomEvent('glass:open', { bubbles: true }));
  rectsDirty = true;
  wakeLight();
  return host;
}

function closeSheet(target) {
  const host = typeof target === 'string' ? doc.querySelector(target) : target || (openSheets.length ? openSheets[openSheets.length - 1].el : null);
  const st = host && registry.get(host);
  if (!st || st.kind !== 'sheet' || !st.open) return;
  st.open = false;
  const m = sheetSprings(st);
  const body = st.parts.body;
  const s = host.style;
  const from = st.from && st.from.isConnected ? st.from : null;

  // Start from the box it has now.
  if (!m.busy) {
    const now = rectOf(host);
    const radius = num(getComputedStyle(host).borderTopLeftRadius, 28);
    m.sx.snap(now.x);
    m.sy.snap(now.y);
    m.sw.snap(now.w);
    m.sh.snap(now.h);
    m.sr.snap(radius);
    m.st.snap(1);
    body.style.width = `${now.w}px`;
    body.style.height = `${now.h}px`;
  }
  host.setAttribute('data-morphing', '');
  m.write();
  const end = from ? rectOf(from) : { x: m.x + m.w * 0.06, y: m.y + m.h * 0.06 + 18, w: m.w * 0.88, h: m.h * 0.88 };
  const endRadius = from ? Math.min(num(getComputedStyle(from).borderTopLeftRadius, 20), end.h / 2) : m.r;

  m.busy = true;
  frameTasks.add(m.task);
  const fast = { stiffness: 380, damping: 34 };
  m.sx.to(end.x, fast);
  m.sy.to(end.y, fast);
  m.sw.to(end.w, fast);
  m.sh.to(end.h, fast);
  m.sr.to(endRadius, fast);
  m.st.to(0, { stiffness: 300, damping: 32 });
  const token = (st.token = {});
  Promise.all([m.sx.settled(), m.sy.settled(), m.sw.settled(), m.sh.settled(), m.st.settled()]).then(() => {
    if (st.token !== token || st.open) return;
    m.busy = false;
    frameTasks.delete(m.task);
    host.hidden = true;
    host.removeAttribute('data-morphing');
    host.removeAttribute('data-open');
    s.transform = '';
    s.width = '';
    s.height = '';
    s.removeProperty('--lg-r');
    body.style.cssText = '';
    if (from) from.removeAttribute('data-lg-source');
    // Restore the spring feel for the next opening.
    m.sx.tune(SPRINGS.smooth);
    m.sy.tune(SPRINGS.smooth);
    m.sw.tune({ stiffness: 300, damping: 27 });
    m.sh.tune({ stiffness: 250, damping: 25 });
    m.sr.tune(SPRINGS.smooth);
    m.st.tune({ stiffness: 210, damping: 28 });
    const i = openSheets.indexOf(st);
    if (i >= 0) openSheets.splice(i, 1);
    if (!openSheets.length && scrim) {
      scrim.hidden = true;
      scrim.removeAttribute('data-open');
    }
    // The button it grew out of is visible again only now, so this is when focus can go back.
    const back = st.returnFocus;
    if (back && back.focus && back.isConnected && (host.contains(doc.activeElement) || doc.activeElement === doc.body)) back.focus({ preventScroll: true });
  });
  host.dispatchEvent(new CustomEvent('glass:close', { bubbles: true }));
}

function onSheetKeys(e) {
  const top = openSheets[openSheets.length - 1];
  if (!top || !top.open) return;
  if (e.key === 'Escape') {
    if (top.el.dataset.glassDismiss !== 'off') {
      e.preventDefault();
      closeSheet(top.el);
    }
    return;
  }
  if (e.key !== 'Tab') return;
  const list = focusables(top.el);
  if (!list.length) {
    e.preventDefault();
    top.el.focus();
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const active = doc.activeElement;
  if (!top.el.contains(active)) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

/* ------------------------------------------------------------------- toast */

let toastHost = null;

/**
 * Shows a small glass pill that drops in from the top, waits, and lifts away.
 * `Glass.toast('Saved', { action: { label: 'Undo', onClick }, duration: 3200, icon: '<svg…>' })`
 */
function toast(message, options = {}) {
  if (!doc) return null;
  if (!toastHost || !toastHost.isConnected) {
    toastHost = doc.createElement('div');
    toastHost.className = 'lg-toasts';
    toastHost.setAttribute('role', 'status');
    toastHost.setAttribute('aria-live', 'polite');
    doc.body.appendChild(toastHost);
  }
  if (options.position) toastHost.setAttribute('data-position', options.position);

  const slot = doc.createElement('div');
  slot.className = 'lg-toast-slot';
  const node = doc.createElement('div');
  node.setAttribute('data-glass', 'toast');
  if (options.icon) {
    const icon = doc.createElement('span');
    icon.className = 'lg-toast-icon';
    icon.innerHTML = options.icon;
    node.appendChild(icon);
  }
  const text = doc.createElement('span');
  text.className = 'lg-toast-text';
  text.textContent = message;
  node.appendChild(text);
  let closed = false;
  if (options.action) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'lg-toast-action';
    btn.textContent = options.action.label;
    btn.addEventListener('click', () => {
      if (options.action.onClick) options.action.onClick();
      close();
    });
    node.appendChild(btn);
  }
  slot.appendChild(node);
  const fromBottom = toastHost.getAttribute('data-position') === 'bottom';
  if (fromBottom) toastHost.appendChild(slot);
  else toastHost.prepend(slot);
  const st = enhance(node);
  const dir = fromBottom ? 1 : -1;

  // The slot opens up its height so the toasts below slide out of the way; the pill itself
  // drops in with a spring and its lens gathers as it lands.
  const height = node.offsetHeight + 10;
  const sSlot = new Spring(0, { ...SPRINGS.smooth, onUpdate: (v) => (slot.style.height = `${Math.max(0, v).toFixed(2)}px`) });
  const sIn = new Spring(0, {
    ...SPRINGS.bouncy,
    onUpdate: (v) => {
      const t = clamp(v, 0, 1.2);
      node.style.transform = `translate3d(0, ${(dir * (1 - v) * 46).toFixed(2)}px, 0) scale(${(0.72 + 0.28 * v).toFixed(4)})`;
      node.style.setProperty('--lg-o', clamp(v * 1.6, 0, 1).toFixed(3));
      st.lens = t;
      writeLens(st);
    },
  });
  sSlot.snap(0);
  sIn.snap(0);
  sSlot.to(height);
  sIn.to(1);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    sIn.to(0, { stiffness: 420, damping: 36 });
    sSlot.to(0, { stiffness: 300, damping: 32 });
    const done = () => slot.remove();
    if (reduced) done();
    else Promise.all([sIn.settled(), sSlot.settled()]).then(done);
  }
  let timer = options.duration === 0 ? 0 : setTimeout(close, options.duration || 3200);
  node.addEventListener('pointerenter', () => clearTimeout(timer));
  node.addEventListener('pointerleave', () => {
    if (!closed && options.duration !== 0) timer = setTimeout(close, 1400);
  });
  return { close, element: node };
}

/* ----------------------------------------------------------------- tooltip */

let tip = null;
let tipFor = null;
let tipTimer = 0;
let tipSpring = null;

function showTip(anchor) {
  const text = anchor.getAttribute('data-glass-tip');
  if (!text) return;
  if (!tip || !tip.isConnected) {
    tip = doc.createElement('div');
    tip.setAttribute('data-glass', 'tip');
    tip.setAttribute('role', 'tooltip');
    tip.id = 'lg-tip';
    doc.body.appendChild(tip);
    const st = enhance(tip);
    tipSpring = new Spring(0, {
      ...SPRINGS.bouncy,
      stiffness: 460,
      damping: 26,
      onUpdate: (v) => {
        tip.style.setProperty('--lg-o', clamp(v * 1.4, 0, 1).toFixed(3));
        tip.style.scale = (0.6 + 0.4 * v).toFixed(4);
        st.lens = clamp(v, 0, 1.2);
        writeLens(st);
        if (v <= 0.001 && !tipFor) tip.hidden = true;
      },
    });
  }
  tipFor = anchor;
  tip.textContent = text;
  tip.hidden = false;
  // One read, then one write.
  const a = anchor.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const gap = 10;
  const wants = anchor.getAttribute('data-glass-tip-side') || 'top';
  let side = wants;
  if (side === 'top' && a.top - h - gap < 6) side = 'bottom';
  if (side === 'bottom' && a.bottom + h + gap > win.innerHeight - 6) side = 'top';
  let x = a.left + a.width / 2 - w / 2;
  let y = side === 'top' ? a.top - h - gap : a.bottom + gap;
  if (side === 'left') {
    x = a.left - w - gap;
    y = a.top + a.height / 2 - h / 2;
  } else if (side === 'right') {
    x = a.right + gap;
    y = a.top + a.height / 2 - h / 2;
  }
  x = clamp(x, 8, win.innerWidth - w - 8);
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
  const ox = clamp(((a.left + a.width / 2 - x) / w) * 100, 0, 100);
  tip.style.transformOrigin = side === 'top' ? `${ox}% 130%` : side === 'bottom' ? `${ox}% -30%` : side === 'left' ? '120% 50%' : '-20% 50%';
  anchor.setAttribute('aria-describedby', 'lg-tip');
  tipSpring.to(1);
  rectsDirty = true;
  wakeLight();
}

function hideTip() {
  clearTimeout(tipTimer);
  if (!tipFor) return;
  tipFor.removeAttribute('aria-describedby');
  tipFor = null;
  if (tipSpring) tipSpring.to(0, { stiffness: 520, damping: 40 });
  if (reduced && tip) tip.hidden = true;
}

function onTipOver(e) {
  if (e.pointerType === 'touch') return;
  const anchor = e.target.closest && e.target.closest('[data-glass-tip]');
  if (!anchor || anchor === tipFor) return;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => showTip(anchor), tipFor ? 60 : 380);
}

function onTipOut(e) {
  const anchor = e.target.closest && e.target.closest('[data-glass-tip]');
  if (!anchor) return;
  if (e.relatedTarget && anchor.contains(e.relatedTarget)) return;
  clearTimeout(tipTimer);
  if (anchor === tipFor) hideTip();
}

/* ------------------------------------------------------- declarative wiring */

function onDocClick(e) {
  const t = e.target;
  if (!t || !t.closest) return;
  const opener = t.closest('[data-glass-open]');
  if (opener) {
    const sel = opener.getAttribute('data-glass-open');
    const sheet = sel && doc.querySelector(sel);
    if (sheet) {
      e.preventDefault();
      openSheet(sheet, { from: opener });
    }
    return;
  }
  const closer = t.closest('[data-glass-close]');
  if (closer) {
    const sheet = closer.closest('[data-glass="sheet"]');
    if (sheet) closeSheet(sheet);
  }
}

const SETUP = {
  segmented: setupBeadGroup,
  dock: setupBeadGroup,
  toggle: setupToggle,
  orb: setupOrb,
  sheet: setupSheet,
};

/* ------------------------------------------------------------------- start */

let started = false;

function init(options) {
  if (!doc || !win) return Glass;
  if (options) Object.assign(config, options);
  if (started) {
    scan(doc);
    return Glass;
  }
  started = true;

  const wantRefraction = config.refraction === 'auto' ? supportsRefraction() : !!config.refraction;
  refracting = wantRefraction && degradeLevel < 2;
  doc.documentElement.toggleAttribute('data-lg-refracting', refracting);
  doc.documentElement.setAttribute('data-lg-ready', '');

  resizeObserver = new ResizeObserver(onResize);
  visibleObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const st = registry.get(entry.target);
        if (st) st.visible = entry.isIntersecting;
      }
      rectsDirty = true;
      wakeLight();
    },
    { rootMargin: '120px' },
  );
  mutationObserver = new MutationObserver(onMutations);
  mutationObserver.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-glass', 'data-glass-variant', 'data-glass-depth', 'data-glass-bezel'] });

  light.x = light.tx = win.innerWidth * 0.3;
  light.y = light.ty = win.innerHeight * 0.1;

  win.addEventListener('pointermove', onPointerMove, { passive: true });
  win.addEventListener('pointerdown', onPointerMove, { passive: true });
  doc.documentElement.addEventListener('pointerleave', onPointerGone, { passive: true });
  win.addEventListener('scroll', () => ((rectsDirty = true), wakeLight()), { passive: true, capture: true });
  win.addEventListener('resize', () => ((rectsDirty = true), wakeLight()), { passive: true });
  doc.addEventListener('visibilitychange', () => {
    if (!doc.hidden) wakeLight();
  });

  doc.addEventListener('pointerdown', onPressStart, { passive: true });
  win.addEventListener('pointermove', onPressMove, { passive: true });
  win.addEventListener('pointerup', onPressEnd, { passive: true });
  win.addEventListener('pointercancel', onPressEnd, { passive: true });
  win.addEventListener('blur', onPressEnd);

  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onSheetKeys);
  doc.addEventListener('pointerover', onTipOver, { passive: true });
  doc.addEventListener('pointerout', onTipOut, { passive: true });
  doc.addEventListener('focusin', (e) => {
    const anchor = e.target.closest && e.target.closest('[data-glass-tip]');
    if (anchor && anchor.matches(':focus-visible')) showTip(anchor);
  });
  doc.addEventListener('focusout', hideTip);
  doc.addEventListener('pointerdown', hideTip, { passive: true });

  // Tilt arrives without a prompt on Android. On iOS nothing fires until enableTilt() is called.
  const E = win.DeviceOrientationEvent;
  if (E && typeof E.requestPermission !== 'function' && win.matchMedia('(pointer: coarse)').matches) {
    win.addEventListener('deviceorientation', onTilt, { passive: true });
  }

  if (motionQuery) {
    const onMotion = () => {
      reduced = motionQuery.matches;
      if (reduced) {
        for (const s of Array.from(running)) s.snap(s.target);
      } else wakeLight();
    };
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotion);
    else if (motionQuery.addListener) motionQuery.addListener(onMotion);
  }

  scan(doc);
  wakeLight();
  return Glass;
}

function scan(rootNode) {
  const list = (rootNode || doc).querySelectorAll('[data-glass]');
  for (const node of list) enhance(node);
}

/** Re-measure after you change things the kit cannot see (new items in a dock, a font swap). */
function refresh(node) {
  const each = (st) => {
    st.opts = readOptions(st.el, st.kind);
    if (st.refreshItems) st.refreshItems();
    scheduleRebuild(st, 0);
  };
  if (node) {
    const st = registry.get(node);
    if (st) each(st);
  } else for (const st of registry.values()) each(st);
  rectsDirty = true;
  wakeLight();
}

function configure(options) {
  Object.assign(config, options);
  if (!started) return Glass;
  if ('refraction' in options) {
    const want = config.refraction === 'auto' ? supportsRefraction() : !!config.refraction;
    if (want !== refracting) setRefraction(want);
  }
  if ('aberration' in options) for (const st of registry.values()) if (st.filter) scheduleRebuild(st, 0);
  if ('light' in options) {
    if (config.light === 'static') {
      // Back to the still light the stylesheet describes.
      for (const st of registry.values()) {
        st.lx = st.ly = null;
        for (const name of ['--lg-lx', '--lg-ly', '--lg-li', '--lg-nx', '--lg-ny']) st.el.style.removeProperty(name);
      }
    } else {
      rectsDirty = true;
      wakeLight();
    }
  }
  return Glass;
}

const Glass = {
  init,
  scan,
  enhance: (node) => (enhance(node), node),
  dispose,
  refresh,
  configure,
  supportsRefraction,
  get refracting() {
    return refracting;
  },
  get reducedMotion() {
    return reduced;
  },
  spring,
  Spring,
  SPRINGS,
  /** Run a function on every animation frame while it returns anything but false. */
  onFrame(fn) {
    const task = (dt, now) => {
      if (fn(dt, now) === false) frameTasks.delete(task);
    };
    frameTasks.add(task);
    kick();
    return () => frameTasks.delete(task);
  },
  setLight,
  enableTilt,
  toast,
  open: openSheet,
  close: closeSheet,
  /** Select an item of a segmented control or dock: `Glass.select(el, 2)`. */
  select(node, index, options) {
    const st = registry.get(node);
    if (st && st.select) st.select(index, options);
  },
  /** Set a toggle: `Glass.toggle(el, true)`. */
  toggle(node, value, options) {
    const st = registry.get(node);
    if (st && st.set) st.set(value == null ? node.getAttribute('aria-checked') !== 'true' : !!value, options);
  },
  /** How strongly one element bends light, 0 to 1, with a spring. */
  lens(node, amount, options) {
    const st = registry.get(node);
    if (st) lensSpring(st, options).to(amount, options);
  },
};

if (doc && win) {
  win.Glass = win.Glass || Glass;
  const manual = doc.documentElement.hasAttribute('data-glass-manual');
  if (!manual) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => init(), { once: true });
    else init();
  }
}

export { Glass };
export default Glass;
