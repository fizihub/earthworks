/*
 * Earthworks: the two brand moments.
 *
 * playIntro()  The opening, about a second and a half. The mark (mark.js: the e and its orbit, turning into place) draws itself
 *              in the middle of a dark screen and the name rises beside it; then the dark
 *              lifts off the hero, the seam's light runs out to the right as a line of orbit (the
 *              accent orbit in the hero draws itself at the same moment, scene.js), and the lockup
 *              travels up into the nav pill, landing exactly on the logo that lives there.
 *              The page never waits on it: nothing here blocks a click, and the tag in <head> that
 *              switches it on also switches it off after five seconds whatever happens.
 *
 * mountSign()  The foot of the page: the same turning mark beside a very large name, lit from above by
 *              the sunrise. It turns into place as it scrolls in and leans a little to the pointer.
 */
import { createMark } from './mark.js';

const doc = document.documentElement;
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const range = (v, a, b) => clamp((v - a) / (b - a));
const lerp = (a, b, k) => a + (b - a) * k;
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - 2 ** (-9 * t));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const signalColour = () => getComputedStyle(doc).getPropertyValue('--signal').trim() || '#7df0b0';

/* When each part happens, in milliseconds from the first frame. */
const CUE = { carve: [60, 860], glow: [240, 900], letters: 360, lift: [1020, 1640], fly: [1040, 1740], seam: [980, 1560], seamOut: [1560, 2050] };

export function playIntro() {
  const root = document.querySelector('.intro');
  const logo = document.querySelector('.brand .ew-logo');
  const on = doc.classList.contains('intro-on');
  const stop = () => {
    doc.classList.remove('intro-on', 'intro-hold');
    if (root) root.remove();
  };
  if (!root || !logo || !on) {
    stop();
    return null;
  }
  const lock = root.querySelector('.intro__lock');
  const bg = root.querySelector('.intro__bg');
  const mark = createMark(root.querySelector('.intro__mark'), { signal: signalColour() });
  if (!mark) {
    stop();
    return null;
  }

  // The name is the nav logo's own outlines, so the lockup that lands is the lockup that stays.
  const word = document.createElementNS(NS, 'svg');
  word.setAttribute('viewBox', logo.getAttribute('viewBox'));
  word.setAttribute('class', 'intro__word');
  word.append(logo.querySelector('.ew-word').cloneNode(true));
  lock.append(word);
  [...word.querySelectorAll('.ew-letter')].forEach((el, i) =>
    el.animate(
      [
        { opacity: 0, transform: 'translateY(620px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 640, delay: CUE.letters + i * 34, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'backwards' },
    ),
  );

  // The seam's light, left behind when the lockup leaves: a line of orbit heading for the planet.
  const seam = document.createElementNS(NS, 'svg');
  seam.setAttribute('class', 'intro__seam');
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('pathLength', '1');
  seam.append(line);
  root.append(seam);
  const home = lock.getBoundingClientRect();
  const sx = home.left + home.width * (179.4 / 1027);
  const sy = home.top + home.height * (66.5 / 256);
  const W = window.innerWidth;
  const H = window.innerHeight;
  line.setAttribute('d', `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${(W * 0.84).toFixed(1)} ${(sy + H * 0.02).toFixed(1)} ${(W * 1.04).toFixed(1)} ${(sy - H * 0.3).toFixed(1)}`);

  const t0 = performance.now();
  const state = { t0, done: false };
  let held = true;

  function frame(now) {
    const t = now - t0;
    if (!root.isConnected) return;
    mark.draw({
      yaw: lerp(-1.35, 0, easeOutExpo(range(t, 0, 1050))),
      pitch: lerp(0.46, 0.2, easeOut(range(t, 0, 900))),
      carve: easeOut(range(t, ...CUE.carve)),
      glow: range(t, ...CUE.glow),
      time: 1.2 + t / 1000,
    });
    if (held && t >= CUE.lift[0] + 420) {
      held = false;
      doc.classList.remove('intro-hold'); // the hero's own entrance starts as the dark lifts
    }
    bg.style.opacity = 1 - easeInOut(range(t, ...CUE.lift));

    // Fly to the nav: from where the lockup sits to where the logo sits, measured every frame.
    const k = easeInOut(range(t, ...CUE.fly));
    const to = logo.getBoundingClientRect();
    if (to.width > 0) {
      const s = lerp(1, to.width / home.width, k);
      lock.style.transform = `translate(${((to.left - home.left) * k).toFixed(2)}px, ${((to.top - home.top) * k).toFixed(2)}px) scale(${s.toFixed(4)})`;
    }
    line.style.strokeDashoffset = 1 - easeInOut(range(t, ...CUE.seam));
    seam.style.opacity = 1 - range(t, ...CUE.seamOut);

    if (t >= CUE.fly[1] && !state.done) {
      state.done = true;
      doc.classList.remove('intro-on'); // the real logo shows from this frame on
      lock.style.display = 'none';
      root.classList.add('intro--after'); // only the line of light is left, on its way out
    }
    if (t >= CUE.seamOut[1]) {
      mark.dispose();
      root.remove();
      return;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return state;
}

export function mountSign() {
  const el = document.querySelector('.sign');
  if (!el) return null;
  const mark = createMark(el.querySelector('canvas'), { signal: signalColour() });
  if (!mark) return null; // the flat mark underneath stays
  el.classList.add('sign--3d');
  let lit = -1;
  return {
    /** One frame while the page is live: turn into place with the scroll, lean to the pointer. */
    frame(now, px, py, vh) {
      const r = el.getBoundingClientRect();
      if (r.bottom < -40 || r.top > vh + 40) return;
      const k = range(vh - r.top, 0, r.height + vh * 0.16);
      const e = easeOut(k);
      mark.draw({ yaw: lerp(-1.7, 0, e) + px * 0.32, pitch: 0.2 - py * 0.16, carve: easeOut(range(k, 0.12, 0.92)), glow: range(k, 0.3, 1), time: now / 1000 });
      const v = Math.round(e * 50) / 50;
      if (v !== lit) el.style.setProperty('--lit', (lit = v));
    },
    /** The still page: the mark in the logo's own pose, drawn once (and again if the size changes). */
    still() {
      const draw = () => mark.draw({ yaw: 0, pitch: 0.2, carve: 1, glow: 1, time: 0 });
      draw();
      window.addEventListener('resize', draw);
    },
  };
}
