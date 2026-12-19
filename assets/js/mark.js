/*
 * Earthworks: the mark, turning.
 *
 * The logo is one tilted orbit left open, and a single craft that has
 * landed in the opening. Here it is drawn on a 2D canvas so it can turn into place (a flat turn about its
 * vertical axis), draw its orbit in, and let the craft land, in the intro and at the foot of the page.
 * No WebGL, so it is on screen in the first frame.
 *
 *   const mark = createMark(canvas, { signal: '#7df0b0' });
 *   mark.draw({ yaw, pitch, carve, glow, time, alpha });   // draw one frame
 *   mark.dispose();
 *
 * yaw: radians, 0 faces you. pitch: a small lean. carve: 0 to 1, how much of the orbit is drawn.
 * glow: 0 to 1, the dot landing. time: seconds, the craft sets off round the ring every 9 s once settled.
 */

const INK = '#edf1f8';
const RX = 112, RY = 46, ROT = (-24 * Math.PI) / 180, SW = 18, CR = 19;
const T0 = (-22 * Math.PI) / 180, T1 = (282 * Math.PI) / 180, TC = (-50 * Math.PI) / 180;
const at = (t) => [128 + RX * Math.cos(t) * Math.cos(ROT) - RY * Math.sin(t) * Math.sin(ROT), 128 + RX * Math.cos(t) * Math.sin(ROT) + RY * Math.sin(t) * Math.cos(ROT)];
const [X0, Y0] = at(T0), [X1, Y1] = at(T1), [CX, CY] = at(TC);
const RING = new Path2D(`M${X0.toFixed(2)} ${Y0.toFixed(2)}A${RX} ${RY} -24 1 1 ${X1.toFixed(2)} ${Y1.toFixed(2)}`);
// the craft's round trip: out to the ring's start, round the open ring, and home to the opening
const LOOP = [[CX, CY], [X0, Y0], ...Array.from({ length: 121 }, (_, i) => at(T0 + ((T1 - T0) * i) / 120)), [X1, Y1], [CX, CY]];
const CUM = LOOP.reduce((a, p, i) => (a.push(i ? a[i - 1] + Math.hypot(p[0] - LOOP[i - 1][0], p[1] - LOOP[i - 1][1]) : 0), a), []);
const LEN = CUM[CUM.length - 1] - Math.hypot(CX - X0, CY - Y0) - Math.hypot(CX - X1, CY - Y1);   // the ring itself, for the draw-in
const along = (u) => {
  const target = u * CUM[CUM.length - 1];
  let i = 1;
  while (i < CUM.length - 1 && CUM[i] < target) i++;
  const k = (target - CUM[i - 1]) / Math.max(1e-6, CUM[i] - CUM[i - 1]);
  return [LOOP[i - 1][0] + (LOOP[i][0] - LOOP[i - 1][0]) * k, LOOP[i - 1][1] + (LOOP[i][1] - LOOP[i - 1][1]) * k];
};

export function createMark(canvas, { signal = '#7df0b0', maxDpr = 2 } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let size = 0;
  return {
    draw({ yaw = 0, pitch = 0.2, carve = 1, glow = 1, time = 0, alpha = 1 } = {}) {
      const css = Math.min(canvas.clientWidth, canvas.clientHeight) || 1;
      const px = Math.max(2, Math.round(css * Math.min(window.devicePixelRatio || 1, maxDpr)));
      if (px !== size) { size = px; canvas.width = canvas.height = px; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, px, px);
      ctx.globalAlpha = alpha;
      const k = px / 256;
      const sx = Math.max(0.04, Math.abs(Math.cos(yaw)));
      const sy = Math.cos((pitch - 0.2) * 0.6);
      ctx.setTransform(k * sx, 0, 0, k * sy, px / 2 - 128 * k * sx, px / 2 - 128 * k * sy);
      if (carve > 0.005) {
        ctx.lineWidth = SW; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = INK;
        ctx.setLineDash([LEN * Math.min(1, carve), LEN * 2]);
        ctx.stroke(RING);
        ctx.setLineDash([]);
      }
      const lap = time > 3.2 && carve >= 1 && glow >= 1 ? ((time - 3.2) % 9) / 9 : 1;   // every 9 s the craft sets off round the ring
      const away = lap < 0.44;
      if (glow > 0.005 && !away) {
        const g = Math.min(1, glow);
        const e = 1 - (1 - g) ** 3;
        ctx.fillStyle = signal;
        ctx.globalAlpha = alpha * Math.min(1, g * 3);
        ctx.beginPath(); ctx.arc(CX, CY, CR * e, 0, Math.PI * 2); ctx.fill();
      }
      if (away) {
        const [x, y] = along(lap / 0.44);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = signal;
        ctx.beginPath(); ctx.arc(x, y, CR, 0, Math.PI * 2); ctx.fill();
      }
    },
    dispose() {},
  };
}
