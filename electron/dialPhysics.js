/* How a heavy dial moves: the detent spring, the free spin after a flick and
   the pull into each notch. Plain numbers in, plain numbers out, no DOM.
   Shared with Cache Vault (its dialPhysics.ts, types removed) so both dials
   feel like the same hardware; keep the numbers in step.

   Angles are degrees, speeds degrees per second, `step` the angle between
   detents. It runs on a fixed inner step, so it feels the same at any
   refresh rate. */
(function (root) {
  'use strict';

  const restAt = x => ({ x, target: x, v: 0, coast: 0 });

  const DIAL_FEEL = Object.freeze({
    W: 38,                          // detent spring, rad/s
    Z: 0.66,                        // damping: past the notch once, then seated
    VMAX: 1500,
    COAST_KEEP: Math.pow(0.9, 60),  // what friction leaves of a spin after a second
    COAST_STOP: 42,                 // slower than this, a detent catches it
    COAST_MAX: 2400,
    FLICK_MIN: 240                  // slower than this is letting go, not a flick
  });

  const SUB = 1 / 240;
  const COAST_SUB = Math.pow(DIAL_FEEL.COAST_KEEP, SUB);

  const seat = (x, step) => Math.round(x / step) * step;

  function turnTo(b, target) { b.coast = 0; b.target = target; }

  function flick(b, speed, step) {
    b.v = 0;
    if (Math.abs(speed) > DIAL_FEEL.FLICK_MIN) {
      b.coast = Math.max(-DIAL_FEEL.COAST_MAX, Math.min(DIAL_FEEL.COAST_MAX, speed));
      return true;
    }
    turnTo(b, seat(b.x, step));
    return false;
  }

  // Under the hand the dial follows, but sits into each notch and has to be
  // pulled out of it.
  function notched(raw, step) {
    const base = Math.round(raw / step) * step;
    const o = (raw - base) / (step / 2);
    return base + Math.sign(o) * Math.pow(Math.abs(o), 1.9) * (step / 2);
  }

  // Moves the dial on by dt seconds; onMove(x, free) runs at every inner step.
  // Returns false once it is seated.
  function advance(b, clock, dt, step, onMove) {
    const { W, Z, VMAX, COAST_STOP } = DIAL_FEEL;
    clock.left += Math.min(0.064, Math.max(0, dt));
    for (; clock.left >= SUB; clock.left -= SUB) {
      if (b.coast) {
        b.x += b.coast * SUB;
        b.coast *= COAST_SUB;
        b.target = b.x;
        if (onMove) onMove(b.x, true);
        if (b.coast && Math.abs(b.coast) < COAST_STOP) {
          b.v = b.coast;
          turnTo(b, seat(b.x, step));
          if (onMove) onMove(b.target, true);
        }
        continue;
      }
      const v = b.v + (-W * W * (b.x - b.target) - 2 * Z * W * b.v) * SUB;
      b.v = Math.max(-VMAX, Math.min(VMAX, v));
      b.x += b.v * SUB;
      if (onMove) onMove(b.x, false);
    }
    if (!b.coast && Math.abs(b.target - b.x) < 0.05 && Math.abs(b.v) < 3) {
      b.x = b.target;
      b.v = 0;
      return false;
    }
    return true;
  }

  const api = { DIAL_FEEL, restAt, seat, turnTo, flick, notched, advance };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DialPhysics = api;
})(globalThis);
