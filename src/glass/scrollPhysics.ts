
export type PanVelocity = {move: (y: number, t: number) => void; velocity: () => number};
export function panVelocity(y0: number, t0: number): PanVelocity {
  let y = y0, t = t0, cur: {dy: number; dt: number} | null = null, prev: {dy: number; dt: number} | null = null;
  const seg = (s: {dy: number; dt: number} | null) => (!s || s.dt < .001 ? 0 : s.dy / s.dt);
  return {
    move(ny, nt) { const dt = nt - t; if (dt > 0) { prev = cur; cur = {dy: ny - y, dt}; } y = ny; t = nt; },
    velocity() { const v = seg(cur); return prev && prev.dt > 2 ** -23 ? .2 * v + .8 * seg(prev) : v; },
  };
}

export function fastPan(elapsedMs: number, presentedMs = elapsedMs) {
  const hold = 1000 / 12;
  return elapsedMs < hold || (presentedMs < hold && elapsedMs < hold + 1000 / 60);
}

export function scrollReleaseVelocity(current: number, previous: number, outside: boolean) {
  if (!outside && Math.abs(current) < 250) return 0;
  return (previous === 0 ? current : .75 * previous + .25 * current) / 1000;
}

export function menuPan(start: number) {
  const pan = panVelocity(0, start / 1000);
  let origin: number | undefined, previous = 0, latest = 0;
  return {
    move(dx: number, dy: number, ms: number) {
      pan.move(-dy, ms / 1000);
      if (origin === undefined) {
        if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(dx)) return;
        origin = fastPan(ms - start) ? dy : Math.sign(dy) * 10;
      }
      previous = latest;
      latest = pan.velocity();
      return origin - dy;
    },
    velocity(list?: {offset: number; max: number}) {
      const v = scrollReleaseVelocity(latest, previous, !!list && (list.offset < 0 || list.offset > list.max));
      if (list && ((list.offset === 0 && v < 0) || (list.offset === list.max && v > 0))) return 0;
      return v;
    },
  };
}

export const rubberBand = (raw: number, max: number, D: number) =>
  raw < 0 ? -(1 - 1 / (-raw * .55 / D + 1)) * D : raw > max ? max + (1 - 1 / ((raw - max) * .55 / D + 1)) * D : raw;

export const unrubberBand = (shown: number, max: number, D: number) => {
  const raw = (o: number) => (o >= D ? Infinity : D / .55 * (1 / (1 - o / D) - 1));
  return shown < 0 ? -raw(-shown) : shown > max ? max + raw(shown - max) : shown;
};

export function decelerate(S: {offset: number; v: number}, max: number, dt: number, snap = .5) {
  if (dt < 1) return;
  const edgeAt = (x: number) => x < 0 ? 0 : x > max ? max : null;
  let edge = edgeAt(S.offset);
  const E = (z: number) => z < -.5 ? Math.exp(z) : 1 + z * (1 + .5 * z);
  const r = .998, logRate = Math.log(r);
  if (edge === null) {
    if (!S.v) return;
    const a = E(logRate * dt), next = S.offset + S.v * (r * ((1 - a) / (1 - r)));
    edge = edgeAt(next);
    if (edge === null) {
      S.offset = next;
      S.v *= a;
      if (Math.abs(S.v) < .01) S.v = 0;
      return;
    }
    const inside = dt * (edge - S.offset) / (next - S.offset);
    const decay = E(logRate * inside);
    S.offset += S.v * (r * ((1 - decay) / (1 - r)));
    S.v *= decay;
    dt -= inside;
  }
  const a = E(logRate * dt), b = E(-.01005 * dt);
  S.offset = edge + (S.offset - edge) * b + r * b * S.v * (1 - a) / (1 - r);
  S.v *= a * b;
  if (Math.abs(S.offset - edge) < snap && Math.abs(S.v) < .005) { S.offset = edge; S.v = 0; }
}
