import {layoutPoint, paintOrder} from './renderer';

const points: [number, number, number][] = [[0, 0, 24]];
for (let r = 4; r < 20; r += 4) {
  for (let i = 0; i < r; i++) {
    const a = i * 2 * Math.PI / r;
    points.push([r * Math.cos(a), r * Math.sin(a), 24 / r]);
  }
}

type Point = [number, number];
function corner(w: number, h: number) {
  const r = Math.min(w, h) / 2;
  const side = (size: number) => {
    const t = Math.min(1, Math.max(0, (size - 2 * r) / (2 * r * .528665)));
    return [(1 + .528665 * t) * r, (.96 + .12849 * t) * r, (.82 + .048407 * t) * r];
  };
  const [x, a, b] = side(w), [y, c, d] = side(h);
  const curve: Point[] = [[x, 0]];
  const bend = (p: number, q: number, s: number, t: number) => Math.max(Math.abs(s - 2 * q + p), Math.abs(t - 2 * s + q));
  function cubic(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
    const [x0, y0] = curve[curve.length - 1];
    const n = Math.ceil(Math.sqrt(Math.hypot(bend(x0, x1, x2, x3), bend(y0, y1, y2, y3))));
    for (let i = 1; i <= n; i++) {
      const t = i / n, s = 1 - t;
      const at = (a: number, b: number, c: number, d: number) =>
        s ** 3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t ** 3 * d;
      curve.push([at(x0, x1, x2, x3), at(y0, y1, y2, y3)]);
    }
  }
  const u = .631494 * r, v = .0749114 * r, p = .372824 * r, q = .16906 * r;
  cubic(a, 0, b, 0, u, v);
  cubic(p, q, q, p, v, u);
  cubic(0, d, 0, c, 0, y);
  return curve;
}

function contains(curve: Point[], x: number, y: number) {
  if (x < 0 || y < 0) return false;
  for (let i = 1; i < curve.length; i++) {
    const [a, b] = curve[i - 1], [c, d] = curve[i];
    if ((x - a) * (d - b) < (y - b) * (c - a)) return false;
  }
  return true;
}

export function capsuleHit({x, y, w, h}: ReturnType<typeof layoutPoint>) {
  if (!(w > 0 && h > 0)) return 0;
  const curve = corner(w, h);
  let score = 0;
  for (const [dx, dy, weight] of points) {
    const a = x + dx, b = y + dy;
    if (contains(curve, Math.min(a, w - a), Math.min(b, h - b))) score += weight;
  }
  return score * 16 > 120 - score ? score : 0;
}

type Start = ((e: PointerEvent) => void) | null;
const margins = new WeakMap<HTMLElement, Map<HTMLElement, Start>>();

function nearby(this: HTMLElement, e: PointerEvent) {
  if (e.pointerType !== 'touch' || !e.isPrimary || e.button !== 0 || e.defaultPrevented) return;
  if (!(e.target instanceof Element) || e.target.closest('button,a,input,select,textarea,label,[role],[contenteditable],.lg-glass')) return;
  const pad = 16 * this.getBoundingClientRect().width / this.offsetWidth;
  let winner: {el: HTMLElement; start: Start} | undefined, best = 0;
  for (const [el, start] of margins.get(this)!) {
    const r = el.getBoundingClientRect(), x = e.clientX, y = e.clientY;
    if (!r.width || x < r.left - pad || x > r.right + pad || y < r.top - pad || y > r.bottom + pad) continue;
    const score = capsuleHit(layoutPoint(el, this, x, y));
    if (!score || score < best || !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) continue;
    const candidate = {el, start};
    winner = winner && score === best ? paintOrder([winner, candidate], this)[1] : candidate;
    best = score;
  }
  winner?.start?.(e);
}

export function listenForMargin(root: HTMLElement, el: HTMLElement, start: Start) {
  let controls = margins.get(root);
  if (!controls) {
    margins.set(root, controls = new Map());
    root.addEventListener('pointerdown', nearby);
  }
  controls.set(el, start);
  return () => {
    controls.delete(el);
    if (!controls.size) {
      root.removeEventListener('pointerdown', nearby);
      margins.delete(root);
    }
  };
}
