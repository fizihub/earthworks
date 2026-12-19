/*
 * Earthworks: the 3D world behind the page.
 *
 * Five acts, one canvas:
 *   orbit  - a real-time Earth (day/night shader, city lights, clouds, atmosphere, stars),
 *            satellites on their orbits, and a globe that can be turned by hand
 *   city   - a procedural city at night: street lights, towers, business pins, customer arcs
 *   ground - far out again, the planet low in the frame, behind the plain sections and their glass
 *   night  - low over the night side, in the window between the plain sections
 *   dawn   - the limb at sunrise, behind the closing call to action
 *
 * The page is cut into bands, one act each. Where two acts meet on screen, each is drawn on its
 * own side of the join and a line of light is laid over it.
 *
 * main.js owns the animation loop and the scroll maths. It calls update(state) once a frame.
 * Nothing here listens to scroll or touches layout, apart from the pin labels it positions.
 */
import * as THREE from 'three';
import { BEATS } from './storyboard.js';

/* ------------------------------------------------------------------ helpers */

const D2R = Math.PI / 180;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const range = (v, a, b) => clamp((v - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

/** A smooth curve through [progress, value] keys (cubic Hermite, flat at both ends). */
function track(keys) {
  const n = keys.length;
  const m = keys.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    return (keys[i + 1][1] - keys[i - 1][1]) / (keys[i + 1][0] - keys[i - 1][0]);
  });
  return (p) => {
    if (p <= keys[0][0]) return keys[0][1];
    if (p >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (p > keys[i + 1][0]) i++;
    const [p0, v0] = keys[i];
    const [p1, v1] = keys[i + 1];
    const h = p1 - p0;
    const t = (p - p0) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * m[i + 1];
  };
}

/** Seeded random numbers, so the city is the same city on every visit. */
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Latitude and longitude in degrees to a point on the textured sphere. */
function ll(lat, lon, r = 1) {
  const phi = (90 - lat) * D2R;
  const th = (lon + 180) * D2R;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
}

/* ------------------------------------------------------- the scroll storyboard */

/** The place the camera comes down over. Lights are dense here, and it is night in the hero. */
const TARGET = { lat: 38.6, lon: -85.4 };
/** Where the sun stands in the orbit act: over east Africa, so the Americas are in the dark. */
const SUN_ORBIT = ll(11, 34).normalize();

/* Camera keys for the orbit act: the point on the ground below the camera, and its height. */
const orbitLat = track([[0, 13], [0.14, 21], [0.26, 32], [0.35, TARGET.lat], [0.375, TARGET.lat]]);
const orbitLon = track([[0, -52], [0.14, -64], [0.26, -78], [0.35, TARGET.lon], [0.375, TARGET.lon]]);
const orbitLogAlt = track([
  [0, Math.log(2.75)],
  [0.14, Math.log(1.62)],
  [0.26, Math.log(0.92)],
  [0.335, Math.log(0.2)],
  [0.375, Math.log(0.04)],
]);
/* How far the planet sits off-centre (fraction of the viewport), so the words get calm space. */
const shiftWide = track([[0, 0.31], [0.14, 0.2], [0.26, 0.14], [0.35, 0.04], [0.375, 0]]);
const shiftTall = track([[0, 0.25], [0.14, 0.15], [0.26, 0.1], [0.35, 0.02], [0.375, 0]]);

/* Camera keys for the city act: an orbit around the neighbourhood, coming down as it turns. */
const cityAngle = track([[0.37, -0.34], [0.55, -0.16], [0.9, 0.22], [1, 0.36]]);
const cityRadius = track([[0.37, 16], [0.46, 40], [0.56, 47], [0.9, 43], [1, 50]]);
const cityHeight = track([[0.37, 150], [0.44, 62], [0.54, 25], [0.72, 17], [0.9, 15], [1, 19]]);

/**
 * Businesses in the city. The first four each stand for one way a customer gets missed.
 * They all stand to the right of the neighbourhood's middle, clear of the words on a wide screen.
 */
export const PINS = [
  { name: 'Plumber', x: 11, z: 4.5, miss: 'Missed call, 9:42 pm', won: 'Call answered' },
  { name: 'Restaurant', x: -4, z: -5.5, miss: 'No reviews yet', won: 'New review' },
  { name: 'Auto shop', x: 4.5, z: 14.5, miss: 'Site still loading', won: 'Site loads fast' },
  { name: 'Hair salon', x: -5.5, z: 6.5, miss: 'Asked at 11 pm, no reply', won: 'Answered at 11 pm' },
  { name: 'Dental office', x: 17, z: -8, miss: '', won: 'Booked for Thursday' },
  { name: 'Bakery', x: 9.5, z: -19, miss: '', won: 'Found on the map' },
  { name: 'Gym', x: 0.5, z: -15, miss: '', won: 'New member asked' },
];

/* City-light amber, for a customer who is being lost. Green stays for the ones who get through. */
const LOST_AMBER = [1.0, 0.82, 0.61];

/* Cities that ping on the night side while the camera crosses to it: people searching. */
const PING_CITIES = [
  40.7, -74, 34, -118.2, 41.9, -87.6, 29.8, -95.4, 33.4, -112, 40, -75.2, 29.4, -98.5, 32.7, -117.2, 32.8, -96.8,
  25.8, -80.2, 33.7, -84.4, 42.4, -71.1, 47.6, -122.3, 39.7, -105, 42.3, -83, 45, -93.3, 38.6, -90.2, 36.2, -86.8,
  35.2, -80.8, 43.7, -79.4, 45.5, -73.6, 19.4, -99.1, 25.7, -100.3, 23.1, -82.4, 4.7, -74.1, 39.1, -94.6, 28.5, -81.4,
  30, -90.1, 40.8, -111.9, 36.2, -115.1, 45.5, -122.7, 37.8, -122.4, 40, -83, 39.8, -86.2, 40.4, -80, 38.9, -77,
  35.8, -78.6, 35.5, -97.5, 30.3, -97.7, 31.8, -106.5, 35.1, -106.6, 41.3, -96, 35.1, -90, 38.3, -85.8, 39.1, -84.5,
  41.5, -81.7, 42.9, -78.9, 30.3, -81.7, 10.5, -66.9, 18.5, -69.9, 14.6, -90.5, 20.7, -103.3, 49.3, -123.1, 51, -114.1,
];

/**
 * Satellites. Each rides a ring round the planet: its radius (Earth radii), how far the ring is
 * tipped, which way the tip faces, turns per second, where it starts, and whether it carries the accent.
 */
const ORBITS = [
  { r: 1.46, tip: 1.02, node: 0.5, speed: 0.021, phase: 0.62, accent: true },
  { r: 1.25, tip: -0.42, node: 2.3, speed: 0.034, phase: 0.2, accent: false },
  { r: 1.78, tip: 0.3, node: -1.15, speed: 0.013, phase: 0.86, accent: false },
];
/** How fast the globe turns by itself in the hero, radians a second. */
const SPIN_AUTO = 0.014;

/* ------------------------------------------------------------------ shaders */

const EARTH_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vP;
void main() {
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const EARTH_FRAG = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uClouds;
uniform sampler2D uSpec;
uniform sampler2D uBump;
uniform vec3 uSun;
uniform float uCloud;
uniform float uDetail;
uniform float uBumpAmt;
uniform float uExposure;
uniform float uRim;
uniform vec3 uGlint;
uniform float uGlintAmt;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vP;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Fine points of light that only resolve once the camera is close: one jittered dot per grid cell.
// A point stays a point: about two pixels across, however close the camera comes.
float sparkle(vec2 uv, float glow, vec2 grid, float seed) {
  vec2 g = uv * grid;
  float cell = fwidth(g.y);
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash(id + seed);
  vec2 j = vec2(hash(id + seed + 3.1), hash(id + seed + 7.7)) - 0.5;
  float d = length(f - j * 0.72);
  float on = step(1.0 - clamp(glow * 1.5, 0.0, 0.5), h);
  float r = clamp(cell * 1.9, 0.006, 0.3);
  return on * smoothstep(r, r * 0.3, d) * (0.4 + h) * smoothstep(0.6, 0.2, cell);
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 G = normalize(vN);
  vec3 N = G;
  vec3 V = normalize(cameraPosition - vP);

  if (uBumpAmt > 0.0) {
    float h = texture2D(uBump, vUv).r;
    vec3 dpx = dFdx(vP);
    vec3 dpy = dFdy(vP);
    vec3 r1 = cross(dpy, G);
    vec3 r2 = cross(G, dpx);
    float det = dot(dpx, r1);
    vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    N = normalize(abs(det) * G - uBumpAmt * grad);
  }

  float gl = dot(G, uSun);
  float nl = dot(N, uSun);
  float dayAmt = smoothstep(-0.16, 0.2, gl);

  // Clouds drift slowly east. Their shadow is the same map, sampled a little towards the sun.
  vec2 cuv = vUv + vec2(uCloud, 0.0);
  float cloud = texture2D(uClouds, cuv).r;
  vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), G) + vec3(1e-5));
  vec3 north = cross(G, east);
  float shadow = texture2D(uClouds, cuv + vec2(dot(uSun, east), dot(uSun, north)) * 0.0035).r;
  cloud = smoothstep(0.03, 0.9, cloud);

  vec3 albedo = texture2D(uDay, vUv).rgb;
  float ocean = texture2D(uSpec, vUv).r;

  // Day side.
  float diff = max(nl, 0.0);
  vec3 day = albedo * (diff * 1.25 + 0.015);
  day *= 1.0 - 0.5 * smoothstep(0.05, 0.8, shadow) * (1.0 - cloud);
  vec3 H = normalize(uSun + V);
  float nh = max(dot(G, H), 0.0);
  day += vec3(1.0, 0.9, 0.76) * (pow(nh, 140.0) * 0.85 + pow(nh, 18.0) * 0.045) * ocean * (1.0 - cloud);
  day = mix(day, vec3(1.0) * (max(gl, 0.0) * 1.2 + 0.03), cloud * 0.94);
  float dusk = smoothstep(-0.2, 0.02, gl) * (1.0 - smoothstep(0.02, 0.36, gl));
  day *= mix(vec3(1.0), vec3(1.32, 0.66, 0.36), dusk * 0.8);

  // Night side: the lights, a faint moonlit surface under them, and finer lights up close.
  vec3 nt = texture2D(uNight, vUv).rgb;
  float glow = max(max(nt.r, nt.g) - 0.035, 0.0);
  vec3 lights = pow(glow, 1.05) * vec3(1.0, 0.7, 0.38) * 3.1;
  if (uDetail > 0.0) {
    // Four grids, coarse to fine: as one thins out on the way down, the next one resolves.
    float sp = sparkle(vUv, glow, vec2(2200.0, 1100.0), 9.0) * 1.5
      + sparkle(vUv, glow, vec2(4600.0, 2300.0), 5.0) * 1.3
      + sparkle(vUv, glow, vec2(11000.0, 5500.0), 0.0)
      + sparkle(vUv, glow, vec2(26000.0, 13000.0), 2.0);
    lights = mix(lights, min(lights, vec3(0.5)) * 0.08 + vec3(1.0, 0.74, 0.44) * sp * (1.3 + min(glow, 0.5) * 2.0), uDetail);
  }
  lights *= 1.0 - cloud * 0.8;
  vec3 night = albedo * vec3(0.012, 0.02, 0.042) + cloud * vec3(0.012, 0.017, 0.03) + lights;

  vec3 col = mix(night, day, dayAmt);

  // A light that follows the pointer: a tight glance off open water, and only where the sun is up.
  // On the night side it would read as a smudge on the dark ocean, so it fades out at the terminator.
  if (uGlintAmt > 0.0) {
    float ng = max(dot(G, normalize(uGlint + V)), 0.0);
    float wet = mix(0.14, 1.0, ocean) * (1.0 - cloud * 0.7);
    float sunlit = smoothstep(-0.04, 0.22, gl);
    col += vec3(0.72, 0.84, 1.0) * (pow(ng, 900.0) * 0.42 * wet + pow(ng, 150.0) * (0.0105 * wet + 0.003 * cloud) + pow(ng, 22.0) * 0.0012) * uGlintAmt * sunlit;
  }

  // Air seen edge-on, over the surface.
  float rim = pow(1.0 - max(dot(G, V), 0.0), 3.2);
  float lit = smoothstep(-0.3, 0.45, gl);
  float band = smoothstep(-0.3, -0.02, gl) * (1.0 - smoothstep(-0.02, 0.3, gl));
  vec3 air = mix(vec3(0.26, 0.52, 1.0), vec3(1.0, 0.5, 0.24), band * 0.8);
  col += air * rim * (0.03 + 0.97 * lit) * 0.85 * uRim;
  col += vec3(0.08, 0.17, 0.42) * rim * 0.1;

  // Written out as display values, like every other shader here, whatever the render target.
  gl_FragColor = sRGBTransferOETF(vec4(aces(col * uExposure), 1.0));
}`;

const ATMO_VERT = /* glsl */ `
varying vec3 vP;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/* The glow is worked out per view ray: how close it passes to the surface, and how lit that point is. */
const ATMO_FRAG = /* glsl */ `
uniform vec3 uSun;
uniform float uStrength;
uniform vec3 uGlintN;
uniform float uGlintAmt;
varying vec3 vP;
void main() {
  vec3 C = cameraPosition;
  vec3 D = normalize(vP - C);
  float t = -dot(C, D);
  vec3 near = C + D * max(t, 0.0);
  float b = length(near);
  float h = max(b - 1.0, 0.0);
  float dens = exp(-h / 0.032) * 0.85 + exp(-h / 0.008) * 0.75;
  vec3 n = normalize(near);
  float sunAmt = dot(n, uSun);
  float lit = smoothstep(-0.32, 0.3, sunAmt);
  float band = smoothstep(-0.34, -0.04, sunAmt) * (1.0 - smoothstep(-0.04, 0.3, sunAmt));
  vec3 col = mix(vec3(0.24, 0.5, 1.0), vec3(1.0, 0.46, 0.18), band * 0.85);
  float fwd = pow(max(dot(D, uSun), 0.0), 7.0);
  col = mix(col, vec3(1.0, 0.72, 0.42), fwd * 0.75);
  float a = dens * (0.045 + lit * 0.95) * (1.0 + fwd * 2.6);
  a *= smoothstep(0.985, 1.0, b);
  // The air brightens a little where the pointer's light meets the edge of the planet.
  a *= 1.0 + uGlintAmt * pow(max(dot(n, uGlintN), 0.0), 90.0) * 0.7 * smoothstep(-0.1, 0.25, sunAmt);
  // Rolled off rather than clipped, so the brightest part of the limb keeps its colour instead of going to a white bar.
  gl_FragColor = vec4(1.0 - exp(-col * a * uStrength * 1.15), 1.0);
}`;

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aTint;
uniform float uTime;
uniform float uPx;
uniform float uFade;
varying vec3 vC;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float tw = 0.82 + 0.18 * sin(uTime * (0.5 + aPhase) + aPhase * 30.0);
  vC = aTint * tw * uFade;
  gl_PointSize = aSize * uPx;
}`;

const STAR_FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float d = smoothstep(1.0, 0.0, r);
  gl_FragColor = vec4(vC * (d * d * 0.8 + pow(d, 5.0) * 0.5), 1.0);
}`;

/*
 * The Milky Way. It is drawn once into a long strip (longitude along the band, 45 degrees either
 * side of it), then that strip is wrapped round the sky. One texture read a pixel while it shows.
 */
const MILKY_BAKE_FRAG = /* glsl */ `
varying vec2 vUv;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    v += a * noise(p);
    p = p * 2.02 + vec3(3.1, 1.7, 5.3);
    a *= 0.5;
  }
  return v;
}
void main() {
  float lon = vUv.x * 6.2831853;
  float lat = (vUv.y - 0.5) * 1.5707963;
  vec3 d = vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));
  float n1 = fbm(d * 3.2 + 2.0);
  float n2 = fbm(d * 9.0 + 7.0);
  float n3 = fbm(d * 24.0 + 1.0);
  // The bright heart of it sits at the middle of the strip.
  float core = exp(-pow(acos(clamp(d.x, -1.0, 1.0)) / 0.8, 2.0));
  float w = (0.07 + 0.09 * core) * (0.5 + 1.0 * n1);
  float body = exp(-lat * lat / (w * w));
  float haze = exp(-lat * lat / (w * w * 8.0)) * 0.16;
  // Star clouds: bright clumps with a fine mottle over them.
  float clump = smoothstep(0.3, 0.76, n2);
  float mottle = 0.55 + 0.9 * n3;
  // Dark dust lanes run along the middle of the band.
  float lane = smoothstep(0.45, 0.61, fbm(d * 5.5 + vec3(11.0, 4.0, 9.0) + n1 * 1.8));
  float dust = lane * exp(-lat * lat / (w * w * 0.5));
  float lum = (body * (0.2 + 1.55 * clump) * mottle + haze) * (0.4 + 0.9 * core) * (1.0 - 0.9 * dust);
  vec3 cool = vec3(0.42, 0.57, 1.0);
  vec3 warm = vec3(1.0, 0.78, 0.56);
  vec3 col = mix(cool, warm, clamp(core * 0.34 + lane * body * 0.4, 0.0, 0.8));
  float edge = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
  gl_FragColor = vec4(clamp(col * lum * 0.5 * edge, 0.0, 1.0), 1.0);
}`;

const MILKY_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uFade;
uniform float uGain;
uniform float uClear; // on a wide screen, how far to dim the left side, where the words sit
uniform float uW;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uMap, vUv).rgb * uGain;
  float sx = gl_FragCoord.x / uW;
  c *= mix(1.0, 0.3, uClear * smoothstep(0.52, 0.3, sx));
  // A grain of noise, so the faint gradient never shows steps.
  vec2 q = fract(gl_FragCoord.xy * vec2(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  float grain = fract((q.x + q.y) * q.x) - 0.5;
  gl_FragColor = vec4(max(c * uFade + grain / 255.0, 0.0), 1.0);
}`;

const PING_VERT = /* glsl */ `
attribute float aPhase;
uniform float uTime;
uniform float uH;
uniform float uAmt;
uniform vec3 uSun;
varying float vA;
varying float vF;
void main() {
  vec3 n = normalize(position);
  float night = smoothstep(0.02, -0.14, dot(n, uSun));
  float facing = smoothstep(0.05, 0.35, dot(n, normalize(cameraPosition - position)));
  float f = fract(uTime * 0.2 + aPhase);
  vF = f;
  vA = night * facing * uAmt;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (0.012 + 0.058 * f) * projectionMatrix[1][1] * uH * 0.5 / -mv.z;
}`;

const PING_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vA;
varying float vF;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float ring = smoothstep(0.16, 0.0, abs(r - 0.8)) * (1.0 - vF) * (1.0 - vF);
  float core = smoothstep(0.3, 0.0, r * (0.4 + vF * 3.0)) * (1.0 - vF);
  gl_FragColor = vec4(uColor * (ring + core) * vA, 1.0);
}`;

/* An orbit: a hairline ring, brightest just behind its satellite, like a trail. */
const ORBIT_VERT = /* glsl */ `
attribute float aU;
uniform float uHead;
varying float vA;
varying float vB;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float behind = fract(uHead - aU);
  vB = behind;
  vA = 0.1 + 0.9 * exp(-behind * 9.0) + 0.2 * exp(-behind * 2.2);
}`;

const ORBIT_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAmt;
uniform float uClear; // on a wide screen, fade the ring out before it reaches the words on the left
uniform float uW;
uniform float uDraw; // 0 to 1: at the opening each satellite lays its own ring behind it
varying float vA;
varying float vB;
void main() {
  float keep = mix(1.0, smoothstep(0.46, 0.62, gl_FragCoord.x / uW), uClear);
  float drawn = 1.0 - smoothstep(uDraw * 1.08 - 0.08, uDraw * 1.08, vB);
  float tip = (1.0 - uDraw) * exp(-abs(vB - uDraw) * 40.0) * 1.6;
  gl_FragColor = vec4(uColor * (vA + tip) * uAmt * keep * drawn, 1.0);
}`;

const SAT_VERT = /* glsl */ `
attribute vec3 color;
uniform float uPx;
uniform float uAmt;
uniform float uTime;
varying vec3 vC;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = 34.0 * uPx;
  // Sunlight flashing off a panel now and then.
  float flash = pow(max(sin(uTime * 0.9 + position.x * 7.0 + position.z * 5.0), 0.0), 24.0);
  vC = color * uAmt * (1.0 + flash * 1.6);
}`;

const SAT_FRAG = /* glsl */ `
uniform float uClear;
uniform float uW;
varying vec3 vC;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  float core = smoothstep(0.2, 0.0, r);
  float halo = exp(-r * r * 10.0) * 0.3;
  float ray = exp(-abs(q.y) * 70.0) * exp(-abs(q.x) * 8.0) + exp(-abs(q.x) * 70.0) * exp(-abs(q.y) * 8.0);
  float keep = mix(1.0, smoothstep(0.46, 0.62, gl_FragCoord.x / uW), uClear);
  gl_FragColor = vec4(vC * (core * 1.7 + halo + ray * 0.5) * keep, 1.0);
}`;

/*
 * The join between two acts: both fall away into the dark towards it, and a line of light runs
 * along it, with a brighter run travelling across and sparks lifting off either side.
 * Drawn with "one, one minus alpha": the colour is added, the alpha takes the frame down.
 */
const SWEEP_FRAG = /* glsl */ `
uniform float uY; // where the join is, 0 at the bottom of the screen and 1 at the top
uniform float uAspect;
uniform float uTime;
uniform vec3 uSignal;
uniform float uSparks;
varying vec2 vUv;
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void main() {
  float d = vUv.y - uY;
  float ad = abs(d);
  float shade = exp(-ad * ad / 0.016) * 0.94;
  float x = vUv.x;
  float ends = smoothstep(0.0, 0.2, x) * smoothstep(1.0, 0.8, x);
  float run = exp(-pow((fract(x * 0.5 - uTime * 0.045) - 0.5) * 5.0, 2.0) * 3.0);
  float core = exp(-ad * 1100.0);
  float glow = exp(-ad * 46.0) * 0.26 + exp(-ad * 11.0) * 0.07;
  vec3 air = vec3(0.56, 0.72, 1.0);
  vec3 col = (mix(air, vec3(1.0), 0.72) * core * (0.3 + 1.2 * run) + air * glow * (0.3 + 0.9 * run)) * ends;

  // Sparks: one to a column, each rising off the line or sinking below it as it fades.
  if (uSparks > 0.0) {
    float cols = 54.0;
    float gx = x * uAspect * cols;
    for (int k = 0; k < 2; k++) {
      float id = floor(gx) + float(k) * 0.5 + float(k) * 113.0;
      float fx = fract(gx + float(k) * 0.5) - 0.5;
      float h1 = hash(id);
      float h2 = hash(id + 7.3);
      float h3 = hash(id + 13.7);
      float life = fract(uTime * (0.05 + 0.09 * h1) + h2);
      float side = h3 > 0.5 ? 1.0 : -1.0;
      float py = side * life * (0.03 + 0.11 * h1);
      float px = (fx + (h2 - 0.5) * 0.6 + sin(uTime * 0.6 + id) * 0.1 * life) / cols;
      float dist = length(vec2(px, d - py));
      float s = smoothstep(0.0042, 0.0, dist) * (1.0 - life) * (1.0 - life) * step(0.5, h1);
      col += mix(vec3(0.86, 0.92, 1.0), uSignal, step(0.82, h3)) * s * 1.5 * ends * uSparks;
    }
  }
  gl_FragColor = vec4(col, shade);
}`;

const SUN_FRAG = /* glsl */ `
uniform float uAmt;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float core = smoothstep(0.075, 0.03, r);
  float halo = exp(-r * 7.0) * 0.9 + exp(-r * 2.6) * 0.22;
  float streak = exp(-abs(p.y) * 46.0) * exp(-abs(p.x) * 2.2) * 0.55;
  float edge = smoothstep(1.0, 0.55, r);
  vec3 col = vec3(1.0, 0.95, 0.86) * core * 2.0 + vec3(1.0, 0.74, 0.46) * (halo + streak);
  gl_FragColor = vec4(col * uAmt * edge, 1.0);
}`;

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const LIGHT_VERT = /* glsl */ `
attribute vec3 color;
attribute float aSize;
attribute float aPhase;
uniform float uTime;
uniform float uH;
uniform float uFade;
uniform float uBoost;
varying vec3 vC;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = aSize * projectionMatrix[1][1] * uH * 0.5 / dist * 2.6 * uBoost;
  float tw = 0.84 + 0.16 * sin(uTime * (0.5 + aPhase * 1.9) + aPhase * 41.0);
  float blink = aSize < 0.0 ? step(0.5, fract(uTime * 0.55 + aPhase)) : 1.0;
  px = abs(px);
  float small = clamp(px / 2.2, 0.12, 1.0);
  float fog = exp(-dist * 0.0062);
  gl_PointSize = max(px, 2.2);
  vC = color * small * fog * tw * blink * uFade;
}`;

const LIGHT_FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float d = smoothstep(1.0, 0.0, r);
  float core = smoothstep(0.55, 0.0, r);
  gl_FragColor = vec4(vC * (core * core * 1.5 + d * d * 0.42), 1.0);
}`;

const CAR_VERT = /* glsl */ `
attribute vec3 aDir;
attribute vec3 color;
attribute float aPhase;
attribute float aSpeed;
uniform float uTime;
uniform float uH;
uniform float uFade;
uniform float uBoost;
varying vec3 vC;
void main() {
  float f = fract(uTime * aSpeed + aPhase);
  vec3 p = position + aDir * f;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = 0.62 * projectionMatrix[1][1] * uH * 0.5 / dist * uBoost;
  gl_PointSize = max(px, 2.0);
  vC = color * 1.4 * clamp(px / 2.0, 0.0, 1.0) * exp(-dist * 0.0068) * smoothstep(0.0, 0.06, f) * smoothstep(1.0, 0.94, f) * uFade;
}`;

const ARC_VERT = /* glsl */ `
attribute float aT;
attribute vec3 aArc; // phase, speed, pin index
uniform float uTime;
uniform float uH;
uniform float uFade;
uniform float uOn[7];
uniform float uMiss[7];
uniform float uBoost;
uniform vec3 uSignal;
uniform vec3 uAmber;
varying vec3 vC;
void main() {
  int pin = int(aArc.z + 0.5);
  float on = 0.0;
  float miss = 0.0;
  for (int i = 0; i < 7; i++) { if (i == pin) { on = uOn[i]; miss = uMiss[i]; } }
  float head = fract(uTime * aArc.y + aArc.x) * 1.35;
  float d = head - aT;
  float trail = d > 0.0 && d < 0.34 ? pow(1.0 - d / 0.34, 2.2) : 0.0;
  // A customer who never arrives: the trail gives out part of the way there.
  float lost = 1.0 - smoothstep(0.3, 0.62, aT);
  float a = trail * mix(lost * (0.55 + 0.35 * miss), 1.0, on) + 0.05 * on;
  vec3 col = mix(mix(vec3(0.62, 0.7, 0.84), uAmber, miss), uSignal, on);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float px = (0.3 + 0.55 * trail) * projectionMatrix[1][1] * uH * 0.5 / dist * uBoost;
  gl_PointSize = max(px, 2.0);
  vC = col * a * 1.3 * clamp(px / 2.0, 0.0, 1.0) * uFade;
}`;

const RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uOn;
uniform float uFocus;
uniform float uMiss;
uniform float uFade;
uniform vec3 uSignal;
uniform vec3 uAmber;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  vec3 col = mix(mix(vec3(0.66, 0.74, 0.9), uAmber, uMiss), uSignal, uOn);
  float base = smoothstep(0.035, 0.0, abs(r - 0.15)) * 0.9 + smoothstep(0.09, 0.0, r) * 0.9;
  float f = fract(uTime * 0.42 + uPhase);
  float pulse = smoothstep(0.05, 0.0, abs(r - 0.15 - f * 0.8)) * (1.0 - f);
  float f2 = fract(uTime * 0.42 + uPhase + 0.5);
  pulse += smoothstep(0.05, 0.0, abs(r - 0.15 - f2 * 0.8)) * (1.0 - f2);
  float pool = exp(-r * r * 9.0) * 0.28;
  float a = base * mix(0.28, 1.0, max(uOn, uFocus)) + pulse * max(uOn, uFocus * 0.5) + pool * uOn;
  gl_FragColor = vec4(col * a * uFade, 1.0);
}`;

const BEAM_FRAG = /* glsl */ `
uniform float uOn;
uniform float uFocus;
uniform float uMiss;
uniform float uFade;
uniform vec3 uSignal;
uniform vec3 uAmber;
varying vec2 vUv;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float core = exp(-x * x * 26.0) + exp(-x * x * 300.0) * 1.4;
  float fall = mix(1.0, 0.25, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
  vec3 col = mix(mix(vec3(0.66, 0.74, 0.9), uAmber, uMiss), uSignal, uOn);
  float a = core * fall * mix(0.07, 0.62, max(uOn, uFocus * 0.5));
  gl_FragColor = vec4(col * a * uFade, 1.0);
}`;

const GROUND_VERT = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GROUND_FRAG = /* glsl */ `
uniform float uFade;
uniform vec2 uCore;
varying vec3 vW;
void main() {
  float r = length((vW.xz - uCore) * vec2(0.9, 1.0)) / 62.0;
  float g = exp(-r * r * 2.4);
  vec3 c = vec3(0.005, 0.008, 0.018) + vec3(0.075, 0.044, 0.02) * g;
  float dist = length(vW - cameraPosition);
  c = mix(c, vec3(0.04, 0.04, 0.062), 1.0 - exp(-dist * 0.0042));
  gl_FragColor = vec4(c * uFade, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform float uFade;
varying vec3 vW;
void main() {
  float y = normalize(vW - cameraPosition).y;
  float h = exp(-max(y, 0.0) * 7.0);
  vec3 c = mix(vec3(0.006, 0.009, 0.022), vec3(0.04, 0.04, 0.062), h);
  gl_FragColor = vec4(c * uFade, 1.0);
}`;

const VEIL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const VEIL_FRAG = /* glsl */ `
uniform float uAmt;
uniform float uRush;
uniform float uAspect;
uniform float uTime;
uniform float uWarm;
uniform vec2 uPar;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}
/* One deck of cloud. x: how much cloud is here. y: how far this spot faces the moon, up and to the left
   (the cloud thins that way), which is what gives each deck a lit side and a shaded side. */
vec2 deck(vec2 q, float seed) {
  q += fbm(q * 0.6 + seed) * 0.8;
  float n = fbm(q);
  return vec2(n, (n - fbm(q + vec2(-0.1, 0.08))) * 7.0);
}
void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  float tall = uAspect < 1.0 ? 1.7 : 1.0;
  float r = uRush;
  // Three decks, each at its own distance: the far one hardly moves, the near one sweeps past the lens.
  // They also slide against each other with the pointer.
  vec2 qa = (p + uPar * 0.012) * mix(2.5, 1.8, r) * tall + vec2(uTime * 0.01, r * 0.7);
  vec2 qb = (p + uPar * 0.034) * mix(3.6, 1.5, r) * tall + vec2(7.3 - uTime * 0.022, 3.1 + r * 2.2);
  vec2 qc = (p + uPar * 0.08) * mix(4.4, 0.85, r * r) * tall + vec2(1.9 + uTime * 0.05, 8.4 + r * 5.0);
  vec2 a = deck(qa, 4.0);
  vec2 b = deck(qb, 1.7);
  vec2 c = deck(qc, 6.3);

  // The far deck is the one that closes the sky; the other two ride in front of it.
  float cut = 1.0 - uAmt * 1.3;
  float aa = clamp((a.x - cut) / 0.34, 0.0, 1.0);
  float on = smoothstep(0.06, 0.7, uAmt);
  float ab = smoothstep(0.45, 0.68, b.x) * on;
  float ac = smoothstep(0.5, 0.76, c.x) * on * 0.9;

  // The city is under all of it. Its glow comes up through the thin places, unevenly, the way
  // districts and main roads show through an overcast.
  vec2 d = p - vec2(0.12, 0.0);
  float below = exp(-dot(d, d) * 1.1);
  float town = smoothstep(0.34, 0.8, fbm(qa * 2.6 + 21.0) * 1.4);
  vec3 warm = vec3(1.0, 0.67, 0.36) * uWarm;

  // Far deck: in the shadow of the ones above.
  float bodyA = smoothstep(0.3, 0.68, a.x);
  float la = clamp(0.5 + a.y, 0.0, 1.0);
  vec3 far = mix(vec3(0.018, 0.026, 0.052), vec3(0.105, 0.135, 0.21), bodyA * (0.3 + 0.7 * la));
  far += warm * pow(1.0 - bodyA, 1.6) * (0.12 + 0.88 * below) * (0.05 + 0.44 * town);

  // Middle deck: dark shapes against that glow, a cool edge on the moon side, warm underneath.
  float lb = clamp(0.5 + b.y, 0.0, 1.0);
  vec3 mid = mix(vec3(0.028, 0.038, 0.072), vec3(0.2, 0.245, 0.35), lb * lb);
  mid += warm * (1.0 - lb) * (1.0 - smoothstep(0.52, 0.84, b.x)) * (0.1 + 0.9 * below) * 0.36;

  // Near deck: moonlit tops, soft dark undersides with a little of the city in them.
  float lc = clamp(0.5 + c.y, 0.0, 1.0);
  vec3 near = mix(vec3(0.055, 0.07, 0.125), vec3(0.5, 0.56, 0.7), lc * lc * (3.0 - 2.0 * lc));
  near += warm * (1.0 - lc) * below * 0.14;

  vec3 col = mix(far, mid, ab);
  col = mix(col, near, ac);
  gl_FragColor = vec4(col, max(aa, max(ab, ac)));
}`;

/* A light bloom on a desktop: bright things are pulled out small, softened, and laid back over the frame. */
const BLOOM_DOWN_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uMap, vUv).rgb * 4.0;
  c += texture2D(uMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.125;
  if (uThreshold > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uThreshold - 0.14, uThreshold + 0.1, l);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const BLOOM_UP_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uMap, vUv + uTexel * vec2(-2.0, 0.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(2.0, 0.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(0.0, -2.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb * 2.0;
  c += texture2D(uMap, vUv + uTexel * vec2(1.0, 1.0)).rgb * 2.0;
  c += texture2D(uMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb * 2.0;
  c += texture2D(uMap, vUv + uTexel * vec2(1.0, -1.0)).rgb * 2.0;
  gl_FragColor = vec4(c * (uWeight / 12.0), 1.0);
}`;

const BLOOM_MIX_FRAG = /* glsl */ `
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uScene, vUv).rgb + texture2D(uBloom, vUv).rgb * uStrength;
  vec2 q = fract(gl_FragCoord.xy * vec2(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  c += (fract((q.x + q.y) * q.x) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------ build */

function additive(params) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    ...params,
  });
}

/**
 * Stars on a sphere. A third of them gather along one band, like the Milky Way seen from orbit:
 * `pole` is the direction the band runs around, and `core` (optional) is where it is thickest.
 */
function makeStars(count, radius, upperOnly, rand, pole, core) {
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const tint = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const inBand = i % 3 === 0;
    for (;;) {
      v.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
      const l = v.length();
      if (l > 1 || l < 0.05) continue;
      v.divideScalar(l);
      if (upperOnly && v.y < 0.02) continue;
      if (inBand) {
        if (Math.abs(v.dot(pole)) > 0.08 + rand() * 0.24) continue;
        if (core && rand() > 0.3 + 0.7 * Math.max(0, v.dot(core)) ** 2) continue;
      }
      break;
    }
    pos.set([v.x * radius, v.y * radius, v.z * radius], i * 3);
    const mag = Math.pow(rand(), 2.4);
    size[i] = 1.6 + mag * 3.6;
    phase[i] = rand() * 6.28;
    const warm = rand();
    const b = 0.6 + mag * 0.4;
    tint.set([b * (0.82 + warm * 0.18), b * 0.9, b * (1.0 - warm * 0.22)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
  return g;
}

/** The city: street lights on two street grids, homes, a river, a downtown of lit towers. */
function buildCity(mobile, rand) {
  const P = [];
  const C = [];
  const S = [];
  const towers = [];
  const cars = { pos: [], dir: [], col: [], phase: [], speed: [] };
  const CORE = { x: -7, z: -30 };
  const EXT = 118;
  const keep = mobile ? 0.6 : 1;

  const hash = (x, z) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const vnoise = (x, z) => {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    const xf = x - xi;
    const zf = z - zi;
    const u = xf * xf * (3 - 2 * xf);
    const w = zf * zf * (3 - 2 * zf);
    return lerp(lerp(hash(xi, zi), hash(xi + 1, zi), u), lerp(hash(xi, zi + 1), hash(xi + 1, zi + 1), u), w);
  };
  const riverZ = (x) => 27 + 8 * Math.sin(x * 0.043 + 0.6) + 4 * Math.sin(x * 0.11 + 2);
  const inRiver = (x, z) => Math.abs(z - riverZ(x)) < 2.6;
  const inPark = (x, z) => ((x - 24) / 9) ** 2 + ((z + 20) / 5.5) ** 2 < 1;
  const density = (x, z) => {
    const dx = (x - CORE.x) * 0.9;
    const dz = z - CORE.z;
    const r = Math.hypot(dx, dz) / 66;
    let v = Math.exp(-r * r * 2.1);
    v *= 0.42 + 0.58 * vnoise(x * 0.045 + 3, z * 0.045 + 9);
    // The neighbourhood the pins stand in stays well lit.
    v = Math.max(v, 0.62 * Math.exp(-((x * x + z * z) / (34 * 34)) * 1.4));
    return v;
  };

  const AMBER = [1.0, 0.6, 0.26];
  const WARM = [1.0, 0.8, 0.56];
  const COOL = [0.74, 0.86, 1.0];
  const push = (x, y, z, c, s, gain) => {
    P.push(x, y, z);
    C.push(c[0] * gain, c[1] * gain, c[2] * gain);
    S.push(s);
  };

  const grids = [
    { ang: 0, ox: 0, oz: 0, sp: 2.5, inside: (x, z) => x < 30 + z * 0.35 },
    { ang: 0.52, ox: 30, oz: 0, sp: 2.2, inside: (x, z) => x >= 30 + z * 0.35 },
  ];
  for (const g of grids) {
    const ca = Math.cos(g.ang);
    const sa = Math.sin(g.ang);
    const lines = Math.ceil((EXT * 1.5) / g.sp);
    for (let dir = 0; dir < 2; dir++) {
      for (let i = -lines; i <= lines; i++) {
        const main = i % 5 === 0;
        const step = main ? 0.62 : 1.05;
        const off = i * g.sp;
        if (!main && rand() < 0.06) continue;
        for (let s = -EXT * 1.5; s <= EXT * 1.5; s += step) {
          const lx = dir === 0 ? s : off;
          const lz = dir === 0 ? off : s;
          const x = g.ox + lx * ca - lz * sa;
          const z = g.oz + lx * sa + lz * ca;
          if (Math.abs(x) > EXT || Math.abs(z) > EXT || !g.inside(x, z)) continue;
          if (inRiver(x, z) && !(main && dir === 1)) continue;
          if (inPark(x, z)) continue;
          const d = density(x, z);
          if (rand() > (main ? 0.22 + d * 1.5 : d * 1.25) * keep) continue;
          const c = main ? (rand() < 0.7 ? WARM : COOL) : rand() < 0.86 ? AMBER : WARM;
          const j = main ? 0.05 : 0.12;
          push(x + (rand() - 0.5) * j, 0.12, z + (rand() - 0.5) * j, c, main ? 0.34 : 0.25, (main ? 1.5 : 1.15) * (0.6 + rand() * 0.5));
        }
        // Traffic on the main roads: white coming, red going.
        if (main && Math.abs(off) < 90) {
          const n = mobile ? 3 : 6;
          for (let k = 0; k < n; k++) {
            const a = -70 + rand() * 80;
            const len = 30 + rand() * 40;
            const fwd = rand() < 0.5;
            const lx0 = dir === 0 ? (fwd ? a : a + len) : off + (fwd ? 0.12 : -0.12);
            const lz0 = dir === 0 ? off + (fwd ? 0.12 : -0.12) : fwd ? a : a + len;
            const ddx = dir === 0 ? (fwd ? len : -len) : 0;
            const ddz = dir === 0 ? 0 : fwd ? len : -len;
            const x0 = g.ox + lx0 * ca - lz0 * sa;
            const z0 = g.oz + lx0 * sa + lz0 * ca;
            if (!g.inside(x0, z0) || density(x0, z0) < 0.2) continue;
            cars.pos.push(x0, 0.1, z0);
            cars.dir.push(ddx * ca - ddz * sa, 0, ddx * sa + ddz * ca);
            cars.col.push(...(fwd ? [0.95, 0.93, 0.85] : [0.9, 0.16, 0.1]));
            cars.phase.push(rand());
            cars.speed.push(0.03 + rand() * 0.03);
          }
        }
      }
    }
  }

  // Homes and small buildings inside the blocks.
  const homes = Math.floor(24000 * keep);
  for (let i = 0; i < homes; i++) {
    const x = (rand() * 2 - 1) * EXT;
    const z = (rand() * 2 - 1) * EXT;
    if (inRiver(x, z) || inPark(x, z)) continue;
    if (rand() > density(x, z) * 0.95) continue;
    push(x, 0.1 + rand() * 0.35, z, rand() < 0.7 ? WARM : AMBER, 0.18, 0.5 + rand() * 0.5);
  }

  // Downtown: dark towers with lit windows, tallest in the middle.
  const blocks = 13;
  for (let bx = -blocks; bx <= blocks; bx++) {
    for (let bz = -blocks; bz <= blocks; bz++) {
      const cx = CORE.x + bx * 2.5 + 1.25;
      const cz = CORE.z + bz * 2.5 + 1.25;
      const r = Math.hypot(bx, bz) / blocks;
      if (r > 1 || inRiver(cx, cz) || cx >= 30 + cz * 0.35) continue;
      if (rand() > 0.85 - r * 0.62) continue;
      const w = 1.0 + rand() * 0.75;
      const dp = 1.0 + rand() * 0.75;
      const h = 1.4 + Math.pow(rand(), 1.6) * 21 * Math.pow(1 - r, 1.7) + rand() * 1.5;
      towers.push({ x: cx, z: cz, w, d: dp, h });
      const tone = rand() < 0.68 ? WARM : COOL;
      const lit = 0.24 + rand() * 0.4;
      const floors = Math.floor(h / 0.46);
      const cols = 4;
      for (let f = 1; f < floors; f++) {
        if (mobile && f % 2 === 0) continue;
        for (let side = 0; side < 4; side++) {
          for (let k = 0; k < cols; k++) {
            if (rand() > lit) continue;
            const u = (k + 0.5) / cols - 0.5;
            const e = 0.03;
            let x = cx;
            let z = cz;
            if (side === 0) { x += u * w; z += dp / 2 + e; }
            else if (side === 1) { x += u * w; z -= dp / 2 + e; }
            else if (side === 2) { x += w / 2 + e; z += u * dp; }
            else { x -= w / 2 + e; z += u * dp; }
            push(x, f * 0.46, z, tone, 0.15, 0.8 + rand() * 0.6);
          }
        }
      }
      if (h > 13) push(cx, h + 0.3, cz, [1.0, 0.14, 0.1], -0.3, 1); // negative size = blinking beacon
    }
  }

  return { P, C, S, towers, cars, CORE };
}

/* ------------------------------------------------------------------ world */

export function createWorld({ canvas, labels, mobile = false, signal = '#7ce0ff' }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !mobile,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.autoClear = false;
  renderer.setClearColor(0x02040a, 1);

  const signalColor = new THREE.Color(signal);
  // Shaders that skip colour management write display values, so hand them the sRGB triplet.
  const signalVec = new THREE.Vector3().setFromColor(signalColor.clone().convertLinearToSRGB());
  const amberVec = new THREE.Vector3(...LOST_AMBER);
  const amberColor = new THREE.Color().setRGB(...LOST_AMBER, THREE.SRGBColorSpace);
  const shared = { uTime: { value: 0 }, uH: { value: 800 }, uW: { value: 1280 }, uPx: { value: 1 }, uBoost: { value: 1 } };
  // Every shader here writes display values, so the built-in materials are made to do the same,
  // whether the frame goes straight to the screen or through the bloom's render target.
  const displayOut = (material) => {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', 'gl_FragColor = sRGBTransferOETF( gl_FragColor );');
    };
    return material;
  };
  const clearScreen = new THREE.Color(0x02040a);
  const clearTarget = new THREE.Color().setRGB(2 / 255, 4 / 255, 10 / 255, THREE.LinearSRGBColorSpace);
  const rand = mulberry(20261216);

  let W = 1;
  let H = 1;
  let dpr = 1;
  const maxDpr = mobile ? 1.5 : 2;

  /* ---------- orbit and dawn: the globe ---------- */

  const globe = new THREE.Scene();
  const gCam = new THREE.PerspectiveCamera(34, 1, 0.005, 400);
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;

  const earthMat = new THREE.ShaderMaterial({
    vertexShader: EARTH_VERT,
    fragmentShader: EARTH_FRAG,
    uniforms: {
      uDay: { value: blank },
      uNight: { value: blank },
      uClouds: { value: blank },
      uSpec: { value: blank },
      uBump: { value: blank },
      uSun: { value: SUN_ORBIT.clone() },
      uCloud: { value: 0 },
      uDetail: { value: 0 },
      uBumpAmt: { value: 0 },
      uExposure: { value: 1.0 },
      uRim: { value: 1.0 },
      uGlint: { value: new THREE.Vector3(0, 1, 0) },
      uGlintAmt: { value: 0 },
    },
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, mobile ? 96 : 160, mobile ? 64 : 100), earthMat);
  // The planet and everything fixed to its surface turn together when the globe is spun by hand.
  const earthGroup = new THREE.Group();
  earthGroup.add(earth);
  globe.add(earthGroup);

  const atmoMat = additive({
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
    side: THREE.BackSide,
    uniforms: { uSun: earthMat.uniforms.uSun, uStrength: { value: 1 }, uGlintN: { value: new THREE.Vector3(0, 1, 0) }, uGlintAmt: earthMat.uniforms.uGlintAmt },
  });
  globe.add(new THREE.Mesh(new THREE.SphereGeometry(1.24, 96, 64), atmoMat));

  // The sky: the stars and the Milky Way sit in one group, so each act can turn the whole sky to suit its frame.
  // In the group's own space the band runs round the Y axis and is brightest towards +X.
  const space = new THREE.Group();
  globe.add(space);
  const starMat = additive({
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    depthTest: true,
    uniforms: { uTime: shared.uTime, uPx: shared.uPx, uFade: { value: 1 } },
  });
  const stars = new THREE.Points(makeStars(mobile ? 2200 : 6000, 90, false, rand, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)), starMat);
  space.add(stars);

  const milkyMap = (() => {
    const rt = new THREE.WebGLRenderTarget(mobile ? 1024 : 2048, mobile ? 256 : 512, { depthBuffer: false });
    rt.texture.wrapS = THREE.RepeatWrapping;
    const mat = new THREE.ShaderMaterial({ vertexShader: VEIL_VERT, fragmentShader: MILKY_BAKE_FRAG, depthTest: false, depthWrite: false });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(quad);
    renderer.setRenderTarget(rt);
    renderer.render(scene, new THREE.Camera());
    renderer.setRenderTarget(null);
    mat.dispose();
    quad.geometry.dispose();
    return rt.texture;
  })();
  const milkyMat = additive({
    vertexShader: UV_VERT,
    fragmentShader: MILKY_FRAG,
    side: THREE.BackSide,
    uniforms: { uMap: { value: milkyMap }, uFade: { value: 1 }, uGain: { value: 0.4 }, uClear: { value: 0 }, uW: shared.uW },
  });
  // A strip of sphere, 45 degrees either side of the band.
  space.add(new THREE.Mesh(new THREE.SphereGeometry(95, 96, 24, 0, Math.PI * 2, Math.PI / 4, Math.PI / 2), milkyMat));

  const sunMat = additive({ vertexShader: UV_VERT, fragmentShader: SUN_FRAG, uniforms: { uAmt: { value: 0 } } });
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), sunMat);
  sun.scale.setScalar(46);
  globe.add(sun);

  const pingGeo = new THREE.BufferGeometry();
  {
    const n = PING_CITIES.length / 2;
    const pos = new Float32Array(n * 3);
    const ph = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = ll(PING_CITIES[i * 2], PING_CITIES[i * 2 + 1], 1.002);
      pos.set([v.x, v.y, v.z], i * 3);
      ph[i] = rand();
    }
    pingGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pingGeo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
  }
  const pingMat = additive({
    vertexShader: PING_VERT,
    fragmentShader: PING_FRAG,
    depthTest: false,
    uniforms: {
      uTime: shared.uTime,
      uH: shared.uH,
      uAmt: { value: 0 },
      uSun: earthMat.uniforms.uSun,
      uColor: { value: signalVec },
    },
  });
  earthGroup.add(new THREE.Points(pingGeo, pingMat));

  // Satellites: a hairline ring each, and a point of light riding it. One carries the accent, like the logo's.
  const orbitAmt = { value: 0 };
  const orbitClear = { value: 0 };
  const orbitDraw = { value: 1 };
  const satGeo = new THREE.BufferGeometry();
  const satPos = new Float32Array(ORBITS.length * 3);
  const satCol = new Float32Array(ORBITS.length * 3);
  const orbits = ORBITS.map((def, i) => {
    const n = mobile ? 160 : 288;
    const pos = new Float32Array(n * 3);
    const u = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU;
      pos.set([Math.cos(a) * def.r, 0, Math.sin(a) * def.r], k * 3);
      u[k] = k / n;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aU', new THREE.BufferAttribute(u, 1));
    const color = def.accent ? signalVec.clone() : new THREE.Vector3(0.74, 0.84, 1.0);
    const mat = additive({
      vertexShader: ORBIT_VERT,
      fragmentShader: ORBIT_FRAG,
      uniforms: { uHead: { value: 0 }, uColor: { value: color }, uAmt: orbitAmt, uClear: orbitClear, uDraw: orbitDraw, uW: shared.uW },
    });
    const ring = new THREE.LineLoop(g, mat);
    ring.rotation.set(def.tip, def.node, 0, 'YXZ');
    ring.updateMatrix();
    globe.add(ring);
    satCol.set(def.accent ? [color.x * 1.25, color.y * 1.25, color.z * 1.25] : [1, 1, 1], i * 3);
    return { def, ring, mat };
  });
  satGeo.setAttribute('position', new THREE.BufferAttribute(satPos, 3));
  satGeo.setAttribute('color', new THREE.BufferAttribute(satCol, 3));
  satGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
  globe.add(
    new THREE.Points(
      satGeo,
      additive({ vertexShader: SAT_VERT, fragmentShader: SAT_FRAG, uniforms: { uPx: shared.uPx, uAmt: orbitAmt, uTime: shared.uTime, uClear: orbitClear, uW: shared.uW } }),
    ),
  );
  function moveSatellites(t) {
    orbits.forEach((o, i) => {
      const u = (t * o.def.speed + o.def.phase) % 1;
      o.mat.uniforms.uHead.value = u;
      tmpSat.set(Math.cos(u * TAU) * o.def.r, 0, Math.sin(u * TAU) * o.def.r).applyMatrix4(o.ring.matrix);
      satPos.set([tmpSat.x, tmpSat.y, tmpSat.z], i * 3);
    });
    satGeo.attributes.position.needsUpdate = true;
  }
  const tmpSat = new THREE.Vector3();

  /* ---------- the city ---------- */

  const city = new THREE.Scene();
  const cCam = new THREE.PerspectiveCamera(38, 1, 0.5, 1600);
  const cityFade = { value: 1 };
  const data = buildCity(mobile, rand);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(900, 24, 16),
    new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, uniforms: { uFade: cityFade } }),
  );
  city.add(sky);
  const cityStars = new THREE.Points(
    makeStars(mobile ? 500 : 1100, 800, true, rand, new THREE.Vector3(0.35, 0.8, 0.48).normalize()),
    additive({ vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: { uTime: shared.uTime, uPx: shared.uPx, uFade: { value: 0.75 } } }),
  );
  city.add(cityStars);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2400, 2400),
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: GROUND_FRAG,
      uniforms: { uFade: cityFade, uCore: { value: new THREE.Vector2(data.CORE.x, data.CORE.z) } },
    }),
  );
  ground.rotation.x = -Math.PI / 2;
  city.add(ground);

  {
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(box, displayOut(new THREE.MeshBasicMaterial({ color: 0x03050b })), data.towers.length);
    const m = new THREE.Matrix4();
    data.towers.forEach((t, i) => {
      m.makeScale(t.w, t.h, t.d);
      m.setPosition(t.x, 0, t.z);
      mesh.setMatrixAt(i, m);
    });
    city.add(mesh);
  }

  {
    const g = new THREE.BufferGeometry();
    const n = data.S.length;
    const ph = new Float32Array(n);
    for (let i = 0; i < n; i++) ph[i] = rand();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data.P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(data.C, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(data.S, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);
    city.add(new THREE.Points(g, additive({ vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG, uniforms: { uTime: shared.uTime, uH: shared.uH, uBoost: shared.uBoost, uFade: cityFade } })));
  }

  {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data.cars.pos, 3));
    g.setAttribute('aDir', new THREE.Float32BufferAttribute(data.cars.dir, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(data.cars.col, 3));
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(data.cars.phase, 1));
    g.setAttribute('aSpeed', new THREE.Float32BufferAttribute(data.cars.speed, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);
    city.add(new THREE.Points(g, additive({ vertexShader: CAR_VERT, fragmentShader: LIGHT_FRAG, uniforms: { uTime: shared.uTime, uH: shared.uH, uBoost: shared.uBoost, uFade: cityFade } })));
  }

  // Pins: a ring on the ground, a beam, a light on top, and a label in the page.
  const PIN_H = 6.2;
  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const offColor = new THREE.Color(0.5, 0.57, 0.7);
  const beamGeo = new THREE.PlaneGeometry(0.9, PIN_H);
  beamGeo.translate(0, PIN_H / 2, 0);
  const ringGeo = new THREE.PlaneGeometry(1, 1);
  ringGeo.rotateX(-Math.PI / 2);

  const pins = PINS.map((def, i) => {
    const u = { uOn: { value: 0 }, uFocus: { value: 0 }, uMiss: { value: 0 }, uFade: cityFade, uSignal: { value: signalVec }, uAmber: { value: amberVec }, uTime: shared.uTime, uPhase: { value: rand() } };
    const group = new THREE.Group();
    group.position.set(def.x, 0, def.z);
    const ring = new THREE.Mesh(ringGeo, additive({ vertexShader: UV_VERT, fragmentShader: RING_FRAG, uniforms: u }));
    ring.scale.setScalar(11);
    ring.position.y = 0.06;
    const beamMat = additive({ vertexShader: UV_VERT, fragmentShader: BEAM_FRAG, uniforms: u, side: THREE.DoubleSide });
    const beamA = new THREE.Mesh(beamGeo, beamMat);
    const beamB = new THREE.Mesh(beamGeo, beamMat);
    beamB.rotation.y = Math.PI / 2;
    const head = new THREE.Sprite(displayOut(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
    head.position.y = PIN_H;
    group.add(ring, beamA, beamB, head);
    city.add(group);

    let el = null;
    if (labels) {
      el = document.createElement('div');
      el.className = 'pin';
      el.innerHTML = `<span class="pin__name">${def.name}</span><span class="pin__note"></span>`;
      labels.appendChild(el);
    }
    return {
      def, i, u, head, el,
      note: el ? el.lastChild : null,
      on: 0, focus: 0, lost: 0, rank: 0,
      state: '', labelAlpha: 0, shown: 0, nameW: 0, noteW: 0, flip: false, bare: false,
      top: new THREE.Vector3(def.x, PIN_H + 0.9, def.z),
    };
  });
  const byRank = [...pins];

  // Customers: arcs of light that travel to a pin. Until the pin is on, they give out halfway.
  const arcOn = new Array(7).fill(0);
  const arcMiss = new Array(7).fill(0);
  {
    const perArc = mobile ? 34 : 54;
    const pos = [];
    const tt = [];
    const meta = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    PINS.forEach((pin, pi) => {
      const count = mobile ? 4 : 6;
      for (let k = 0; k < count; k++) {
        const ang = rand() * Math.PI * 2;
        const dist = 9 + rand() * 17;
        a.set(pin.x + Math.cos(ang) * dist, 0.15, pin.z + Math.sin(ang) * dist);
        b.set(pin.x, 0.2, pin.z);
        c.addVectors(a, b).multiplyScalar(0.5);
        c.y = 2.5 + dist * 0.28;
        const phase = rand();
        const speed = 0.1 + rand() * 0.07;
        for (let j = 0; j < perArc; j++) {
          const t = j / (perArc - 1);
          const u = 1 - t;
          pos.push(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z);
          tt.push(t);
          meta.push(phase, speed, pi);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
    g.setAttribute('aArc', new THREE.Float32BufferAttribute(meta, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);
    city.add(new THREE.Points(g, additive({ vertexShader: ARC_VERT, fragmentShader: LIGHT_FRAG, depthTest: false, uniforms: { uTime: shared.uTime, uH: shared.uH, uBoost: shared.uBoost, uFade: cityFade, uOn: { value: arcOn }, uMiss: { value: arcMiss }, uSignal: { value: signalVec }, uAmber: { value: amberVec } } })));
  }

  /* ---------- clouds between the two ---------- */

  const veilScene = new THREE.Scene();
  const veilCam = new THREE.Camera();
  const veilMat = new THREE.ShaderMaterial({
    vertexShader: VEIL_VERT,
    fragmentShader: VEIL_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { uAmt: { value: 0 }, uRush: { value: 0 }, uAspect: { value: 1 }, uTime: shared.uTime, uWarm: { value: 0 }, uPar: { value: new THREE.Vector2() } },
  });
  const veilMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), veilMat);
  veilMesh.frustumCulled = false;
  veilScene.add(veilMesh);

  /* ---------- the line of light where two acts meet ---------- */

  const sweepScene = new THREE.Scene();
  const sweepMat = new THREE.ShaderMaterial({
    vertexShader: VEIL_VERT,
    fragmentShader: SWEEP_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uY: { value: 0.5 }, uAspect: { value: 1 }, uTime: shared.uTime, uSignal: { value: signalVec }, uSparks: { value: 1 } },
  });
  const sweepMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sweepMat);
  sweepMesh.frustumCulled = false;
  sweepScene.add(sweepMesh);

  /* ---------- a light bloom, on a desktop only ---------- */

  // The frame is drawn into a target, its brightest parts are shrunk and softened through four
  // sizes, and the two are laid together on the screen. main.js switches it off first if frames run slow.
  const bloom = (() => {
    if (mobile) return null;
    const ext = renderer.extensions;
    const type = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const frame = new THREE.WebGLRenderTarget(2, 2, { samples: 4, depthBuffer: true });
    const levels = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false }));
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    quad.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(quad);
    const pass = (fragmentShader, uniforms, blending = THREE.NoBlending) =>
      new THREE.ShaderMaterial({ vertexShader: VEIL_VERT, fragmentShader, uniforms, blending, transparent: blending !== THREE.NoBlending, depthTest: false, depthWrite: false });
    const down = pass(BLOOM_DOWN_FRAG, { uMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } });
    const up = pass(BLOOM_UP_FRAG, { uMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 0.85 } }, THREE.AdditiveBlending);
    const mix = pass(BLOOM_MIX_FRAG, { uScene: { value: frame.texture }, uBloom: { value: levels[0].texture }, uStrength: { value: 0.35 } });
    const draw = (material, target) => {
      quad.material = material;
      renderer.setRenderTarget(target);
      renderer.render(scene, veilCam);
    };
    return {
      on: true,
      frame,
      setSize(w, h) {
        frame.setSize(w, h);
        for (const rt of levels) {
          w = Math.max(2, Math.round(w / 2));
          h = Math.max(2, Math.round(h / 2));
          rt.setSize(w, h);
        }
      },
      /** Called once the frame is drawn: pull out the brights, soften them, put the result on screen. */
      finish() {
        let src = frame;
        levels.forEach((rt, i) => {
          down.uniforms.uMap.value = src.texture;
          down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
          down.uniforms.uThreshold.value = i === 0 ? 0.82 : 0;
          draw(down, rt);
          src = rt;
        });
        for (let i = levels.length - 2; i >= 0; i--) {
          const from = levels[i + 1];
          up.uniforms.uMap.value = from.texture;
          up.uniforms.uTexel.value.set(0.5 / from.width, 0.5 / from.height);
          draw(up, levels[i]);
        }
        draw(mix, null);
      },
      dispose() {
        frame.dispose();
        for (const rt of levels) rt.dispose();
      },
    };
  })();

  /* ---------- textures: a light set first, the sharp set after on a desktop ---------- */

  const base = new URL('../earth/', import.meta.url);
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const load = (file, srgb) =>
    new Promise((resolve, reject) => {
      loader.load(
        new URL(file, base).href,
        (t) => {
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.wrapS = THREE.RepeatWrapping;
          t.anisotropy = aniso;
          resolve(t);
        },
        undefined,
        reject,
      );
    });
  const put = (name, tex) => {
    const old = earthMat.uniforms[name].value;
    earthMat.uniforms[name].value = tex;
    if (old && old !== blank) old.dispose();
  };

  const ready = Promise.all([load('day-2k.webp', true), load('night-2k.webp', true), load('clouds-1k.webp', false), load('spec-1k.webp', false)]).then(
    ([day, night, clouds, spec]) => {
      put('uDay', day);
      put('uNight', night);
      put('uClouds', clouds);
      put('uSpec', spec);
    },
  );

  function sharpen() {
    if (mobile || renderer.capabilities.maxTextureSize < 4096) return Promise.resolve();
    return Promise.all([load('day-4k.webp', true), load('night-4k.webp', true), load('clouds-2k.webp', false), load('spec-2k.webp', false), load('bump-2k.webp', false)]).then(
      ([day, night, clouds, spec, bump]) => {
        put('uDay', day);
        put('uNight', night);
        put('uClouds', clouds);
        put('uSpec', spec);
        put('uBump', bump);
        earthMat.uniforms.uBumpAmt.value = 0.012;
      },
    );
  }

  /* ---------- sizing ---------- */

  function resize(w, h) {
    W = Math.max(1, w);
    H = Math.max(1, h);
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    // Keep the pixel count sane on very large screens.
    const budget = mobile ? 2.2e6 : 5.6e6;
    if (W * H * dpr * dpr > budget) dpr = Math.sqrt(budget / (W * H));
    applySize();
  }
  function applySize() {
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    shared.uH.value = H * dpr;
    shared.uW.value = W * dpr;
    shared.uPx.value = dpr;
    veilMat.uniforms.uAspect.value = W / H;
    sweepMat.uniforms.uAspect.value = W / H;
    gCam.aspect = cCam.aspect = W / H;
    if (props) props.resize(W, H);
    if (bloom && bloom.on) bloom.setSize(Math.round(W * dpr), Math.round(H * dpr));
    aimSkies();
  }
  /** Called by main.js when frames run slow: drop the bloom first, then render fewer pixels. */
  function lowerDetail() {
    if (bloom && bloom.on) {
      bloom.on = false;
      bloom.dispose();
      return true;
    }
    if (dpr <= 1) return false;
    dpr = Math.max(1, dpr - 0.25);
    applySize();
    return true;
  }

  /* ---------- per-frame ---------- */

  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const tmp3 = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const est = new THREE.Vector3();
  const cityTarget = new THREE.Vector3();

  let shiftX = 0;
  let shiftY = 0;
  function shift(cam, sx, sy) {
    shiftX = sx;
    shiftY = sy;
    if (sx === 0 && sy === 0) cam.clearViewOffset();
    else cam.setViewOffset(W, H, -sx * W, -sy * H, W, H);
  }

  /* ---------- the sky, turned to suit each act ---------- */

  const skyQ = { orbit: new THREE.Quaternion(), night: new THREE.Quaternion(), dawn: new THREE.Quaternion(), ground: new THREE.Quaternion() };
  const qA = new THREE.Quaternion();
  const basis = new THREE.Matrix4();
  const dirA = new THREE.Vector3();
  const dirB = new THREE.Vector3();
  const dirC = new THREE.Vector3();

  /** The direction out in the world that lands on a point of the screen (fractions from the top left). */
  function screenDir(fx, fy, out) {
    const focal = H / 2 / Math.tan((gCam.fov * D2R) / 2);
    return out.set(((fx - 0.5 - shiftX) * W) / focal, (-(fy - 0.5 - shiftY) * H) / focal, -1).normalize().transformDirection(gCam.matrixWorld);
  }
  /** Turn the sky so the Milky Way runs through screen points a and b, with its bright heart nearest c. */
  function aim(q, a, b, c) {
    gCam.updateMatrixWorld();
    screenDir(a[0], a[1], dirA);
    screenDir(b[0], b[1], dirB);
    screenDir(c[0], c[1], dirC);
    const pole = dirA.cross(dirB).normalize();
    const core = dirC.addScaledVector(pole, -dirC.dot(pole)).normalize();
    q.setFromRotationMatrix(basis.makeBasis(core, pole, dirB.crossVectors(core, pole)));
  }
  /** Each act has its own frame, so each gets the sky composed for it. The cuts between acts hide the change. */
  function aimSkies() {
    const tall = W / H < 0.9;
    poseOrbit(0, 0, 0, 0);
    if (tall) aim(skyQ.orbit, [-0.1, 0.5], [1.1, 0.2], [0.75, 0.3]);
    else aim(skyQ.orbit, [-0.04, 1.06], [0.62, 0.56], [0.2, 0.92]);
    poseNight(0.5, 0, 0, 0);
    if (tall) aim(skyQ.night, [-0.1, 0.5], [1.1, 0.02], [0.8, 0.15]);
    else aim(skyQ.night, [0.5, 0.8], [1.04, 0.02], [0.72, 0.5]);
    poseDawn(0.7, 0, 0, 0);
    if (tall) aim(skyQ.dawn, [-0.1, 0.06], [1.1, 0.4], [0.8, 0.3]);
    else aim(skyQ.dawn, [0.52, -0.08], [1.06, 0.62], [0.9, 0.36]);
    poseGround(0, 0.5, 0, 0, 0);
    if (tall) aim(skyQ.ground, [-0.1, 0.3], [1.1, 0.02], [0.85, 0.1]);
    else aim(skyQ.ground, [0.42, -0.06], [1.06, 0.34], [0.86, 0.2]);
  }
  function setSky(q, t, px, py, fade, clear) {
    gCam.updateMatrixWorld();
    space.quaternion.copy(q);
    space.rotateY(t * 0.0008);
    // The sky answers the pointer a touch more than the planet does, which gives the frame depth.
    space.quaternion.premultiply(qA.setFromAxisAngle(dirA.set(0, 1, 0).transformDirection(gCam.matrixWorld), px * 0.014));
    space.quaternion.premultiply(qA.setFromAxisAngle(dirA.set(1, 0, 0).transformDirection(gCam.matrixWorld), py * 0.01));
    starMat.uniforms.uFade.value = fade;
    milkyMat.uniforms.uFade.value = fade;
    milkyMat.uniforms.uClear.value = clear;
  }

  /** How far right the planet sits in the hero, so the headline clears its edge on any wide screen. */
  const heroShift = () => clamp(0.04 + (0.433 * H) / W, 0.27, 0.4);

  /* ---------- the globe, turned by hand ---------- */

  // yaw is how far the planet has been turned (radians), pitch how far the view has been tipped (degrees).
  const spin = { yaw: 0, pitch: 0, vy: 0, vp: 0, held: false, calm: false };
  /** Where the planet is on screen in the hero, in page pixels, so the page can tell a grab from a miss. */
  const disc = { x: 0, y: 0, r: 0 };

  function stepSpin(dt, p) {
    if (!dt) return;
    const top = p < 0.025;
    if (!spin.held) {
      // Let go, it coasts, then settles into a slow turn of its own.
      const cruise = top && !spin.calm ? SPIN_AUTO : 0;
      spin.vy += (cruise - spin.vy) * (1 - Math.exp(-dt * 1.3));
      spin.yaw += spin.vy * dt;
      spin.vp *= Math.exp(-dt * 4);
      spin.pitch = clamp(spin.pitch + spin.vp * dt, -34, 34) * Math.exp(-dt * 0.45);
    }
    // On the way down the globe has to be back where the story needs it, by the short way round.
    if (!top) spin.yaw = clamp(spin.yaw - TAU * Math.round(spin.yaw / TAU), -Math.PI, Math.PI);
  }
  /** A drag across the planet: dx and dy in pixels, ms since the last move. */
  function spinBy(dx, dy, ms) {
    const r = Math.max(120, disc.r);
    const dt = clamp(ms / 1000, 0.004, 0.1);
    spin.yaw += dx / r;
    spin.pitch = clamp(spin.pitch + (dy / r) * 42, -34, 34);
    spin.vy = clamp(lerp(spin.vy, dx / r / dt, 0.5), -5, 5);
    spin.vp = clamp(lerp(spin.vp, ((dy / r) * 42) / dt, 0.5), -160, 160);
  }
  function measureDisc() {
    gCam.updateMatrixWorld();
    gCam.matrixWorldInverse.copy(gCam.matrixWorld).invert();
    tmp.set(0, 0, 0).project(gCam);
    const focal = H / 2 / Math.tan((gCam.fov * D2R) / 2);
    disc.x = (tmp.x * 0.5 + 0.5) * W;
    disc.y = (-tmp.y * 0.5 + 0.5) * H;
    disc.r = focal * Math.tan(Math.asin(Math.min(1, 1 / gCam.position.length())));
  }

  /* ---------- a light that follows the pointer ---------- */

  let glintBase = 0;
  /** Aim the pointer's light so its highlight sits on the planet right under the pointer. */
  function aimGlint(state, gain) {
    let amt = glintBase * gain;
    earthMat.uniforms.uGlintAmt.value = amt;
    if (amt < 0.003) return;
    gCam.updateMatrixWorld();
    screenDir(state.mx, state.my, dirA);
    const C = gCam.position;
    const b = C.dot(dirA);
    const h = b * b - (C.lengthSq() - 1);
    // A pointer well clear of the planet lights nothing.
    if (h < 0) earthMat.uniforms.uGlintAmt.value = amt *= Math.max(0, 1 - Math.sqrt(-h) * 2.5);
    // Off the planet, the nearest point of its edge takes the light instead.
    tmp.copy(C).addScaledVector(dirA, h > 0 ? -b - Math.sqrt(h) : -b).normalize();
    atmoMat.uniforms.uGlintN.value.copy(tmp);
    tmp2.copy(C).sub(tmp).normalize();
    earthMat.uniforms.uGlint.value.copy(tmp).multiplyScalar(2 * tmp.dot(tmp2)).sub(tmp2).normalize();
  }

  function poseOrbit(p, t, px, py, dt = 0) {
    const tall = W / H < 0.9;
    const idle = 1 - range(p, 0.02, 0.3);
    // The hand-turned globe eases back to the story's own view as the descent begins.
    const free = 1 - smooth(range(p, 0.03, 0.2));
    stepSpin(dt, p);
    earthGroup.rotation.y = spin.yaw * free;
    const lat = clamp(orbitLat(p) + Math.cos(t * 0.045) * 0.7 * idle + spin.pitch * free, -70, 70);
    const lon = orbitLon(p) + Math.sin(t * 0.03) * 2.2 * idle;
    let alt = Math.exp(orbitLogAlt(p));
    // A tall screen needs the planet further away to keep it whole.
    if (tall) alt *= lerp(1.38, 1, range(p, 0.1, 0.36));
    gCam.fov = tall ? 40 : 34;
    gCam.position.copy(ll(lat, lon, 1 + alt));
    gCam.up.set(0, 1, 0);
    gCam.lookAt(0, 0, 0);
    gCam.rotateZ(lerp(-0.2, 0, smooth(range(p, 0, 0.36))));
    gCam.rotateY(-px * 0.012 * idle);
    gCam.rotateX(-py * 0.012 * idle);
    if (tall) shift(gCam, 0, shiftTall(p));
    else shift(gCam, shiftWide(p) + (heroShift() - 0.31) * (1 - smooth(range(p, 0, 0.14))), 0.07 * idle);
    gCam.near = Math.max(0.002, alt * 0.2);
    gCam.updateProjectionMatrix();

    earthMat.uniforms.uSun.value.copy(SUN_ORBIT);
    // The fine lights take over early, so the map's soft patches turn to points before they can look blurred.
    earthMat.uniforms.uDetail.value = smooth(range(alt, 1.1, 0.42));
    earthMat.uniforms.uExposure.value = 1.0;
    earthMat.uniforms.uRim.value = 1;
    atmoMat.uniforms.uStrength.value = 1;
    sunMat.uniforms.uAmt.value = 0;
    pingMat.uniforms.uAmt.value = smooth(range(p, 0.07, 0.15)) * (1 - smooth(range(p, 0.28, 0.34)));
    orbitAmt.value = 1 - smooth(range(p, 0.1, 0.24));
    orbitClear.value = tall ? 0 : 1;
    setSky(skyQ.orbit, t, px, py, 1, tall ? 0 : smooth(range(p, 0.06, 0.12)));
    if (dt) measureDisc();
  }

  /**
   * Behind the plain sections: far out again, the planet hanging low (to the right on a wide screen),
   * its night side towards us and first light along its edge. which is 0 under the services and
   * 1 under "How it works" and "Why us"; k is progress through that part of the page.
   */
  function poseGround(which, k, t, px, py) {
    const tall = W / H < 0.9;
    const d = tall ? 3.5 : 2.75;
    // The part of the planet in view is up and to the left of the point below the camera:
    // the eastern United States under the services, Europe under the rest.
    const lat = which ? lerp(22, 30, k) : lerp(9, 17, k);
    const lon = (which ? 44 : -73) + k * 13 + t * 0.1;
    earthGroup.rotation.y = 0;
    gCam.fov = tall ? 40 : 34;
    gCam.position.copy(ll(lat, lon, d));
    gCam.up.set(0, 1, 0);
    gCam.lookAt(0, 0, 0);
    gCam.rotateZ(tall ? 0.08 : 0.2);
    gCam.rotateY(-px * 0.01);
    gCam.rotateX(-py * 0.01);
    let sx;
    let sy;
    if (tall) {
      sx = 0.14;
      sy = which ? lerp(0.8, 0.68, k) : lerp(0.76, 0.66, k);
    } else if (which) {
      // Low under the four steps, then up on the right behind the cards.
      const rise = smooth(range(k, 0.42, 0.68));
      sx = lerp(0.24, 0.47, rise);
      sy = lerp(1.07, 0.5, rise);
    } else {
      sx = lerp(0.5, 0.46, k);
      sy = lerp(0.58, 0.46, k);
    }
    shift(gCam, sx, sy);
    gCam.near = 0.05;
    gCam.updateProjectionMatrix();

    // The sun sits behind the planet, a little up and to the left, so only the edge we see catches it.
    gCam.updateMatrixWorld();
    nrm.copy(gCam.position).normalize();
    est.set(1, 0, 0).transformDirection(gCam.matrixWorld);
    tmp3.set(0, 1, 0).transformDirection(gCam.matrixWorld);
    const a = (tall ? 10 : 13) * D2R;
    earthMat.uniforms.uSun.value.copy(nrm).multiplyScalar(-Math.cos(a)).addScaledVector(tmp3, Math.sin(a) * 0.8).addScaledVector(est, -Math.sin(a) * 0.6).normalize();
    earthMat.uniforms.uDetail.value = 0.3;
    earthMat.uniforms.uExposure.value = 1.0;
    earthMat.uniforms.uRim.value = 0.8;
    atmoMat.uniforms.uStrength.value = 0.85;
    sunMat.uniforms.uAmt.value = 0;
    pingMat.uniforms.uAmt.value = which ? 0 : 0.7;
    orbitAmt.value = 0.5;
    orbitClear.value = 0;
    setSky(skyQ.ground, t, px, py, 0.85, 0);
  }

  function poseDawn(f, t, px, py) {
    const tall = W / H < 0.9;
    const d = 1.42;
    const lat = 37.5;
    const lon = lerp(-101, -97.5, f);
    nrm.copy(ll(lat, lon, 1));
    est.copy(ll(lat, lon + 1, 1)).sub(nrm);
    est.addScaledVector(nrm, -est.dot(nrm)).normalize();
    const north = tmp3.crossVectors(nrm, est);
    const dip = Math.acos(1 / d);
    gCam.fov = tall ? 52 : 40;
    // The horizon stays low while the words arrive, then comes up a little once they are in place.
    const lift = smooth(range(f, 0.5, 1));
    const below = (tall ? lerp(0.32, 0.24, lift) : lerp(0.3, 0.21, lift)) * gCam.fov * D2R;
    const pitch = dip - below;
    gCam.position.copy(nrm).multiplyScalar(d);
    tmp.copy(est).multiplyScalar(Math.cos(pitch)).addScaledVector(nrm, -Math.sin(pitch));
    gCam.up.copy(nrm);
    gCam.lookAt(tmp2.copy(gCam.position).add(tmp));
    gCam.rotateY(-px * 0.008);
    gCam.rotateX(-py * 0.008);
    shift(gCam, 0, 0);
    gCam.near = 0.01;
    gCam.updateProjectionMatrix();
    earthGroup.rotation.y = 0;
    orbitAmt.value = 0;

    // The sun starts behind the limb and clears it as the section arrives.
    const az = (tall ? 0.0 : -0.2);
    const rise = lerp(-5.2, 1.2, smooth(f)) * D2R + Math.sin(t * 0.1) * 0.0015;
    const elev = -dip + rise;
    const eh = tmp.copy(est).multiplyScalar(Math.cos(az)).addScaledVector(north, Math.sin(az));
    const s = earthMat.uniforms.uSun.value.copy(eh).multiplyScalar(Math.cos(elev)).addScaledVector(nrm, Math.sin(elev)).normalize();
    sun.position.copy(s).multiplyScalar(200);
    sun.quaternion.copy(gCam.quaternion);
    sunMat.uniforms.uAmt.value = smooth(range(f, 0.3, 0.95));
    earthMat.uniforms.uDetail.value = 0.35;
    earthMat.uniforms.uExposure.value = 1.2;
    earthMat.uniforms.uRim.value = 1;
    atmoMat.uniforms.uStrength.value = lerp(0.7, 1.0, f);
    pingMat.uniforms.uAmt.value = 0;
    setSky(skyQ.dawn, t, px, py, lerp(1, 0.6, f), 0);
  }

  /** The window between sections: low over the night side, heading east, first light far ahead. */
  function poseNight(g, t, px, py) {
    const tall = W / H < 0.9;
    const d = tall ? 1.62 : 1.42;
    const lat = lerp(31, 36, g);
    const lon = lerp(-116, -96, g) + Math.sin(t * 0.03) * 0.6;
    nrm.copy(ll(lat, lon, 1));
    est.copy(ll(lat, lon + 1, 1)).sub(nrm);
    est.addScaledVector(nrm, -est.dot(nrm)).normalize();
    const north = tmp3.crossVectors(nrm, est);
    const dip = Math.acos(1 / d);
    gCam.fov = tall ? 52 : 40;
    // The horizon starts low and eases up, so the planet's edge stays under the words while they are on screen.
    const ease = smooth(range(g, 0.3, 0.85));
    const pitch = dip - (tall ? lerp(0.3, 0.22, ease) : lerp(0.25, 0.17, ease)) * gCam.fov * D2R;
    const head = 0.85;
    const fwd = tmp.copy(est).multiplyScalar(Math.cos(head)).addScaledVector(north, Math.sin(head));
    fwd.multiplyScalar(Math.cos(pitch)).addScaledVector(nrm, -Math.sin(pitch));
    gCam.position.copy(nrm).multiplyScalar(d);
    gCam.up.copy(nrm);
    gCam.lookAt(tmp2.copy(gCam.position).add(fwd));
    gCam.rotateZ(tall ? 0.1 : 0.16);
    gCam.rotateY(-px * 0.008);
    gCam.rotateX(-py * 0.008);
    shift(gCam, 0, 0);
    gCam.near = 0.01;
    gCam.updateProjectionMatrix();
    earthGroup.rotation.y = 0;
    orbitAmt.value = 0;

    earthMat.uniforms.uSun.value.copy(SUN_ORBIT);
    earthMat.uniforms.uDetail.value = 0.2;
    earthMat.uniforms.uExposure.value = 1.0;
    // Seen edge-on this low, the air would burn out to a white bar. Held back, it stays a thin line of first light.
    earthMat.uniforms.uRim.value = 0.42;
    atmoMat.uniforms.uStrength.value = 0.45;
    sunMat.uniforms.uAmt.value = 0;
    pingMat.uniforms.uAmt.value = 0.9;
    setSky(skyQ.night, t, px, py, 1, 0);
  }

  function poseCity(p, t, px, py) {
    const tall = W / H < 0.9;
    const k = tall ? 1.3 : 1;
    const ang = cityAngle(p) + Math.sin(t * 0.05) * 0.012;
    const r = cityRadius(p) * k;
    const y = cityHeight(p) * (tall ? 1.12 : 1);
    cityTarget.set(1.5, lerp(0, 2.6, range(p, 0.4, 0.56)), 1);
    cCam.fov = tall ? 54 : 38;
    shared.uBoost.value = tall ? 1.75 : 1;
    cCam.position.set(cityTarget.x + Math.sin(ang) * r, y, cityTarget.z + Math.cos(ang) * r);
    cCam.up.set(0, 1, 0);
    cCam.lookAt(cityTarget);
    cCam.rotateY(-px * 0.01);
    cCam.rotateX(-py * 0.008);
    // The city sits right of the words on a wide screen, above them on a tall one.
    const settle = smooth(range(p, 0.4, 0.5));
    if (tall) shift(cCam, 0, -0.13 * settle);
    else shift(cCam, 0.22 * settle, -0.02 * settle);
    cCam.updateProjectionMatrix();
    cityStars.position.copy(cCam.position);
    sky.position.copy(cCam.position);
  }

  /* ---------- pin labels ---------- */

  const boxes = [];
  const SIDES = [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ];
  /**
   * Put each label at its pin. The ones that matter most right now are placed first. A label may sit
   * on either side of its pin, and may drop its note, to stay off the words and off the other labels.
   * If it still has no room, it gives way.
   */
  let hot = null;
  function placeLabels(visible, dt = 0.016) {
    const wide = W / H >= 0.9;
    const edge = wide ? Math.min(W * 0.48, 720) : 8;
    const floor = wide ? H - 60 : H * 0.56;
    const ease = 1 - Math.exp(-dt * 9);
    boxes.length = 0;
    hot = null;
    if (visible) {
      byRank.sort((m, n) => n.rank - m.rank);
      // Where every pin's light is on the screen: a label never lies across another pin.
      for (const pin of pins) {
        tmp.copy(pin.top).project(cCam);
        pin.sx = tmp.z < 1 ? (tmp.x * 0.5 + 0.5) * W : -9999;
        pin.sy = (-tmp.y * 0.5 + 0.5) * H;
      }
    }
    for (const pin of byRank) {
      if (!pin.el) continue;
      let want = 0;
      if (visible && pin.labelAlpha > 0.01) {
        const x = pin.sx;
        const y = pin.sy;
        if (x > -W * 0.025 && x < W * 1.025 && y > -H * 0.025 && y < H * 1.025) {
          pin.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          // Try the way it sits now first, so a label does not hop about as the camera turns.
          for (let k = 0; k < 4 && !want; k++) {
            const flip = SIDES[k][0] !== !!pin.flip;
            const bare = SIDES[k][1];
            if (bare && (!pin.noteW || pin.state === 'miss')) continue;
            if (!bare && pin.state === 'lost') continue; // a miss that has passed keeps its name, not its note
            const w = bare ? pin.nameW : Math.max(pin.nameW, pin.noteW);
            const left = flip ? x - 14 - w : x + 14;
            const top = y - 14;
            const right = left + w;
            const bottom = top + (bare || !pin.noteW ? 24 : 58);
            if (left < edge - 20 || right > W - 8 || top < 64 || bottom > floor) continue;
            let clear = true;
            for (const o of boxes) {
              if (left < o[2] + 14 && right > o[0] - 14 && top < o[3] + 8 && bottom > o[1] - 8) clear = false;
            }
            // The business in question gets room to itself: nothing else within 60px of its words.
            if (hot && left < hot[2] + 60 && right > hot[0] - 60 && top < hot[3] + 60 && bottom > hot[1] - 60) clear = false;
            for (const o of pins) {
              if (o !== pin && o.sx > left - 12 && o.sx < right + 12 && o.sy > top - 10 && o.sy < bottom + 10) clear = false;
            }
            if (!clear) continue;
            want = pin.labelAlpha * (wide ? range(left, edge - 20, edge + 20) : 1);
            if (want > 0.05) {
              const box = [left, top, right, bottom];
              boxes.push(box);
              if (pin.state === 'miss') hot = box;
            }
            if (pin.flip !== flip) {
              pin.flip = flip;
              pin.el.classList.toggle('pin--flip', flip);
            }
            if (pin.bare !== bare) {
              pin.bare = bare;
              pin.el.classList.toggle('pin--bare', bare);
            }
          }
        }
      }
      pin.shown = visible ? pin.shown + (want - pin.shown) * ease : 0;
      const a = pin.shown.toFixed(2);
      if (pin.alphaStr !== a) {
        pin.alphaStr = a;
        pin.el.style.opacity = a;
      }
    }
  }

  /** A light on its way out: steady at first, cutting out more and more as its moment passes. */
  const sputter = (t, i, gone) => (Math.sin(t * 31 + i * 5.1) * Math.sin(t * 12.7 + i * 2.3) > 0.78 - gone * 0.9 ? 0.2 : 1);

  let act = '';
  let sharp = false;
  let props = null;

  /** Which business is being missed right now, which were missed already, and which are switched on. */
  function runCity(p, t, dt) {
    const steps = BEATS.missSteps;
    const wide = W / H >= 0.9;
    let focus = -1;
    for (let i = 0; i < 4; i++) if (p >= steps[i] && p < steps[i + 1]) focus = i;
    const ease = 1 - Math.exp(-dt * 5);
    const labelIn = smooth(range(p, BEATS.miss[0] + 0.01, BEATS.miss[1] + 0.01));
    for (const pin of pins) {
      const i = pin.i;
      const on = p > BEATS.fixPins + i * 0.007 ? 1 : 0;
      const focused = i === focus && !on;
      const lost = i < 4 && p >= steps[i + 1] && !on;
      pin.on += (on - pin.on) * ease;
      pin.focus += ((focused ? 1 : 0) - pin.focus) * ease;
      pin.lost += ((lost ? 1 : 0) - pin.lost) * ease;
      const flick = focused ? sputter(t, i, range(p, steps[i], steps[i + 1])) : 1;
      pin.u.uOn.value = pin.on;
      pin.u.uFocus.value = pin.focus * flick;
      pin.u.uMiss.value = Math.max(pin.focus, pin.lost) * (1 - pin.on);
      arcOn[i] = pin.on;
      arcMiss[i] = pin.u.uMiss.value;
      const lit = Math.max(pin.on, pin.focus * 0.6 * flick);
      pin.head.material.color
        .copy(offColor)
        .lerp(amberColor, Math.max(pin.focus, pin.lost))
        .lerp(signalColor, pin.on)
        .multiplyScalar((0.35 - 0.17 * pin.lost * (1 - pin.on)) + lit * 0.9);
      pin.head.scale.setScalar(1.5 + lit * 2.1);

      // On a tall screen the pins stand close together, so only the one in question carries words until they are won.
      pin.labelAlpha = labelIn * (on || focused ? 1 : wide ? (lost ? 0.78 : 0.62) : 0);
      pin.rank = (focused ? 16 : 0) + (on ? 8 : 0) + (lost ? 4 : 0) + (i < 4 ? 2 : 0) + (7 - i) / 8;
      const s = on ? 'won' : focused ? 'miss' : lost ? 'lost' : '';
      if (pin.el && pin.state !== s) {
        pin.state = s;
        pin.el.dataset.state = s;
        pin.note.textContent = s === 'won' ? pin.def.won : s ? pin.def.miss : '';
        pin.note.hidden = !pin.note.textContent;
        pin.noteW = pin.note.hidden ? 0 : pin.note.offsetWidth;
      }
      if (pin.el && !pin.nameW) pin.nameW = pin.el.firstChild.offsetWidth;
    }
  }

  /** Keep what is drawn next between two heights of the screen (page pixels from the top). */
  function clip(target, y0, y1) {
    const a = clamp(Math.round(y0), 0, H);
    const b = clamp(Math.round(y1), 0, H);
    const whole = a <= 0 && b >= H;
    if (target) {
      target.scissorTest = !whole;
      target.scissor.set(0, Math.round((H - b) * dpr), Math.ceil(W * dpr) + 1, Math.round((b - a) * dpr));
      renderer.setRenderTarget(target);
    } else {
      renderer.setScissorTest(!whole);
      renderer.setScissor(0, H - b, W, b - a);
    }
  }

  /**
   * state: {
   *   bands   the acts on screen, top to bottom: { mode: 'descent' | 'ground' | 'night' | 'dawn' | 'props', y0, y1 }
   *           in page pixels from the top of the screen; a ground band also carries which (0 or 1) and k
   *   lines   where two bands meet (page pixels from the top): a line of light is drawn at each
   *   p, g, f progress through the descent stage, the night window and the closing section
   *   t, dt   seconds
   *   px, py  the pointer, eased, -1 to 1
   *   mx, my  the pointer as fractions of the screen, and glint, 0 to 1, how much its light shows
   *   slots   where the page wants the small 3D scenes (see props.js)
   * }
   */
  function update(state) {
    orbitDraw.value = state.draw == null ? 1 : state.draw;
    const { p, f, g = 0, t, dt, px, py } = state;
    shared.uTime.value = t;
    earthMat.uniforms.uCloud.value = t * 0.00045;

    const bands = state.bands || (state.mode && state.mode !== 'off' ? [{ mode: state.mode, y0: 0, y1: H, which: 0, k: 0.5 }] : []);
    act = '';
    if (!bands.length) {
      placeLabels(false);
      return;
    }
    moveSatellites(t);
    glintBase += ((state.glint || 0) - glintBase) * (1 - Math.exp(-dt * 5));

    // With the bloom on, the frame is drawn into its target first; otherwise straight to the screen.
    const target = bloom && bloom.on ? bloom.frame : null;
    if (target) target.scissorTest = false;
    else renderer.setScissorTest(false);
    renderer.setRenderTarget(target);
    renderer.setClearColor(target ? clearTarget : clearScreen, 1);
    renderer.clear();

    let cityShown = false;
    for (const band of bands) {
      if (band.y1 - band.y0 < 1) continue;
      let scene = globe;
      let cam = gCam;
      let veil = 0;
      let name = band.mode;
      if (band.mode === 'descent') {
        if (p < BEATS.cut) {
          name = 'orbit';
          poseOrbit(p, t, px, py, dt);
          aimGlint(state, 1 - range(p, 0.04, 0.16));
          veil = smooth(range(p, BEATS.veil[0], BEATS.veil[1]));
          veilMat.uniforms.uRush.value = range(p, BEATS.veil[0], BEATS.veil[3]);
          veilMat.uniforms.uWarm.value = range(p, BEATS.veil[0] + 0.015, BEATS.veil[1]);
        } else {
          name = 'city';
          poseCity(p, t, px, py);
          runCity(p, t, dt);
          scene = city;
          cam = cCam;
          cityShown = true;
          veil = 1 - smooth(range(p, BEATS.veil[2], BEATS.veil[3]));
          veilMat.uniforms.uRush.value = range(p, BEATS.veil[0], BEATS.veil[3]);
          veilMat.uniforms.uWarm.value = 1;
        }
      } else if (band.mode === 'ground') {
        poseGround(band.which || 0, band.k || 0, t, px, py);
        aimGlint(state, 0.8);
      } else if (band.mode === 'night') {
        poseNight(g, t, px, py);
        aimGlint(state, 0.6);
      } else if (band.mode === 'props') {
        // Nothing but the small scenes, on black: how their stills are rendered (qa/site-r2/stills.py).
        scene = null;
      } else {
        poseDawn(f, t, px, py);
        aimGlint(state, 0.4);
      }
      if (!act) act = name;

      clip(target, band.y0, band.y1);
      if (scene) renderer.render(scene, cam);
      if (veil > 0.002) {
        veilMat.uniforms.uAmt.value = veil;
        veilMat.uniforms.uPar.value.set(px || 0, py || 0);
        renderer.render(veilScene, veilCam);
      }
      // The small 3D scenes of the services float in front of the planet, each where the page put it.
      if (((band.mode === 'ground' && !band.which) || band.mode === 'props') && props && state.slots && props.update(state.slots, state)) {
        renderer.clearDepth();
        renderer.render(props.scene, props.camera);
      }
    }

    clip(target, 0, H);
    // Between the city and the services: one sheet of cloud over the whole screen (main.js decides how much).
    if (state.cloud > 0.002) {
      veilMat.uniforms.uAmt.value = state.cloud;
      veilMat.uniforms.uRush.value = state.cloudRush == null ? 1 : state.cloudRush;
      veilMat.uniforms.uWarm.value = state.cloudWarm == null ? 0 : state.cloudWarm;
      veilMat.uniforms.uPar.value.set(px || 0, py || 0);
      renderer.render(veilScene, veilCam);
    }
    if (state.lines) {
      for (const y of state.lines) {
        if (y < -H * 0.4 || y > H * 1.4) continue;
        sweepMat.uniforms.uY.value = 1 - y / H;
        renderer.render(sweepScene, veilCam);
      }
    }
    if (target) bloom.finish();
    placeLabels(cityShown, dt);
  }

  return {
    ready,
    sharpen: () => (sharp ? Promise.resolve() : ((sharp = true), sharpen())),
    resize,
    lowerDetail,
    update,
    /** Turning the globe by hand, in the hero. */
    spinBy,
    hold(on) {
      spin.held = on;
    },
    /** No turning by itself (used for the stills). */
    calm(on) {
      spin.calm = on;
      if (on) spin.yaw = spin.vy = spin.pitch = spin.vp = 0;
    },
    disc,
    /** Hand over the small 3D scenes once their script has loaded. */
    setProps(made) {
      props = made;
      props.resize(W, H);
    },
    /** What props.js needs to build with: the same three.js, renderer and colours. */
    kit: { THREE, renderer, shared, signalVec, amberVec, additive, mobile },
    get act() {
      return act;
    },
    get bloom() {
      return !!(bloom && bloom.on);
    },
    dispose: () => renderer.dispose(),
  };
}
