import {useEffect, useLayoutEffect, useRef, useState, type CSSProperties} from 'react';
import {Slider as BaseSlider} from '@base-ui/react/slider';
import {useGlassDpr, useGlassPlatform, useGlassScheme, useTouchAction} from './react';
import type {Platform} from './platform/types.ts';
import {commit, eventTime, frameLoop, frameNow} from './frame';
import {type GlassTint, tintRGBA} from './palette';
import {critical as stepCritical} from './motion/flex.js';
import {fastPan, panVelocity} from './scrollPhysics';
import {pixelsURL, supercircleField} from './supercircle';
import {restImage, useLiquidLens, type LensSpec} from './liquidLens';
import {usePixelSnap} from './pixelSnap';

const H = 31, TRACK_Y = 12.5, TRACK_H = 6, THUMB_W = 37, THUMB_H = 24, HIT = 48, HYSTERESIS = 10;
const REFRESH = 1 / 60, LEAD = .4 * REFRESH, COMMIT = .00485;
const TICK_PHASE = .0018;
type Coast = {
  value: number; velocity: number; target: number; response: number; t: number; firstAge: number;
  releaseDelay: number; previousRaw: number; previousPresentation: number; pendingPickup?: number; waitForDisplay?: boolean;
};

const launchDelay = (press: number, release: number, sinceMove: number) => {
  if (sinceMove < 5 * REFRESH && press <= REFRESH / 2 && release < COMMIT)
    return Math.max(COMMIT, Math.min(LEAD, press));
  return COMMIT;
};
const laterPickup = (release: number, press: number, move: number) =>
  Math.max(press, move) < REFRESH &&
    (move < REFRESH / 4 || (release < REFRESH / 4 && press < REFRESH / 2));
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const sliderFill = (v: number, W: number) => { const f = clamp01(v), a = THUMB_W * clamp01(Math.min(f, 1 - f) / 0.02); return a / 2 + (W - a) * f; };
export const sliderTintPixels = (width: number) => width < 0.5 / 255 ? 0 : width;
const at = (x: number, y: number): CSSProperties => ({left: Math.floor(x), top: Math.floor(y), translate: `${x - Math.floor(x)}px ${y - Math.floor(y)}px`});
const rubber = (r: number) => Math.sign(r) * 12 * (1 - 1 / (1 + (0.55 * Math.abs(r)) / 12));

const SNAP = 0.05;
const nearestTick = (v: number, ticks: number[]) => ticks.reduce((a, t) => (Math.abs(t - v) < Math.abs(a - v) ? t : a), ticks[0]);
function tickPosition(value: number, ticks: number[] | null, free: boolean) {
  if (!ticks?.length || value <= 0 || value >= 1) return value;
  if (free) {
    const t = nearestTick(value, ticks), delta = value - t;
    return Math.abs(delta) < SNAP ? t + delta * (delta / SNAP) ** 4 : value;
  }
  const i = ticks.findIndex(t => t >= value);
  if (i <= 0) return value;
  const lo = ticks[i - 1], hi = ticks[i], half = (hi - lo) / 2;
  if (half <= 0) return value;
  const nearest = value < lo + half ? lo : hi, delta = value - nearest;
  return nearest + delta * (delta / half) ** 4;
}

const thumbs = new WeakMap<Platform['lens']['restShadow'], Map<number, {url: string; x: number; y: number; w: number; h: number}>>();
function thumbImage(dpr: number, platform: Platform) {
  let byDpr = thumbs.get(platform.lens.restShadow);
  if (!byDpr) thumbs.set(platform.lens.restShadow, byDpr = new Map());
  const known = byDpr.get(dpr); if (known) return known;
  const r = restImage(THUMB_W, THUMB_H, dpr, true, platform), out = {url: pixelsURL(r.px, r.iw, r.ih), x: r.x / dpr, y: r.y / dpr, w: r.iw / dpr, h: r.ih / dpr};
  byDpr.set(dpr, out);
  return out;
}

const tracks = new Map<string, {url: string; x: number; y: number; w: number; h: number}>();
const masks = new Map<string, Float32Array>();
function trackImage(x: number, y: number, w: number, h: number, [from, fill]: [number, number], rgb: number[], scheme: 'light' | 'dark', dpr: number, quad: [number, number]) {
  const key = [x, y, w, h, from, fill, ...rgb, scheme, dpr, ...quad].join(' ');
  const known = tracks.get(key); if (known) return known;
  const whole = (n: number) => (Number.isInteger(dpr) ? Math.ceil(n / dpr) * dpr : n);
  const X = x * dpr, Y = y * dpr, IX = Math.floor(X) - 1, IY = Math.floor(Y) - 1, iw = whole(Math.ceil(X + w * dpr) + 1 - IX), ih = whole(Math.ceil(Y + h * dpr) + 1 - IY);
  const qx = (quad[0] + IX) & 1, qy = (quad[1] + IY) & 1;
  const mk = [iw, ih, X - IX, Y - IY, w, h, dpr, qx, qy].join(' ');
  const m = masks.get(mk) ?? supercircleField(iw, ih, X - IX, Y - IY, w * dpr, h * dpr, (h / 2) * dpr, qx, qy);
  const f = supercircleField(iw, ih, X - IX + from * dpr, Y - IY, sliderTintPixels((fill - from) * dpr), h * dpr, (h / 2) * dpr);
  masks.set(mk, m); if (masks.size > 8) masks.delete(masks.keys().next().value!);
  const base = scheme === 'dark' ? 255 : 0, px = new Uint8ClampedArray(iw * ih * 4);
  const over = (p: number, lo: number, hi: number) => Math.max(0, Math.min(p + 1, hi) - Math.max(p, lo));
  for (let i = 0; i < m.length; i++) {
    const bx = over(i % iw, X - IX, X - IX + w * dpr) * over(Math.floor(i / iw), Y - IY, Y - IY + h * dpr), b = 0.1 * bx;
    const a = m[i] * (f[i] + (1 - f[i]) * b); if (a <= 0) continue;
    for (let c = 0; c < 3; c++) px[4 * i + c] = Math.round((m[i] * (f[i] * rgb[c] + (1 - f[i]) * b * base)) / a);
    px[4 * i + 3] = Math.round(a * 255);
  }
  const out = {url: pixelsURL(px, iw, ih), x: IX / dpr, y: IY / dpr, w: iw / dpr, h: ih / dpr};
  tracks.set(key, out); if (tracks.size > 32) tracks.delete(tracks.keys().next().value!);
  return out;
}

const dots = new Map<string, {url: string; x: number; y: number; w: number; h: number}>();
function tickImage(xs: number[], y: number, rgb: number[], dpr: number, quad: [number, number]) {
  const key = [...xs, y, ...rgb, dpr, ...quad].join(' ');
  const known = dots.get(key); if (known) return known;
  const whole = (n: number) => (Number.isInteger(dpr) ? Math.ceil(n / dpr) * dpr : n), S = 3 * dpr;
  const Y = y * dpr, IX = Math.floor(Math.min(...xs) * dpr) - 1, IY = Math.floor(Y) - 1;
  const iw = whole(Math.ceil(Math.max(...xs) * dpr + S) + 1 - IX), ih = whole(Math.ceil(Y + S) + 1 - IY), cover = new Float32Array(iw * ih);
  for (const x of xs) {
    const X = x * dpr, edge = (e: number) => Math.ceil(e - .5);
    const x0 = edge(X), y0 = edge(Y), w = edge(X + S) - x0, h = edge(Y + S) - y0;
    const f = supercircleField(w, h, X - x0, Y - y0, S, S, S / 2, x0 + quad[0], y0 + quad[1]);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = (j + y0 - IY) * iw + i + x0 - IX;
      cover[k] = Math.max(cover[k], f[j * w + i]);
    }
  }
  const px = new Uint8ClampedArray(iw * ih * 4);
  for (let i = 0; i < cover.length; i++) if (cover[i] > 0) { px.set(rgb, 4 * i); px[4 * i + 3] = Math.round(cover[i] * 255); }
  const out = {url: pixelsURL(px, iw, ih), x: IX / dpr, y: IY / dpr, w: iw / dpr, h: ih / dpr};
  dots.set(key, out); if (dots.size > 32) dots.delete(dots.keys().next().value!);
  return out;
}

const LENS: LensSpec = {rest: [THUMB_W, THUMB_H], lifted: [57.35, 37.2], optical: [57 + 1 / 3, 37], shadow: true, warp: [50, 0], returnWarp: 0};
const liftUpdates = [5, 12, 15, 16, 23, 28, 29, 35, 36, 37, 38, 43, 47].map(frame => (frame - .5) / 60);

/** Props of `Slider`. */
export type SliderProps = {
  /** The value, 0 to 1, controlled. */
  value?: number;
  /** The starting value when uncontrolled (default 0). */
  defaultValue?: number;
  /** Called as the value changes. */
  onChange?: (value: number) => void;
  /** The fill's colour (default blue). */
  tint?: GlassTint;
  /** Dimmed; it can't be moved. */
  disabled?: boolean;
  /** A tick at every `step`; the value rounds to it. */
  step?: number;
  /** Ticks at these values; the value keeps to them. */
  ticks?: number[];
  /** false: `ticks` are marks on a continuous slider; a drag snaps to one only close to it (.05). */
  ticksOnly?: boolean;
  /** Where the fill starts from (default 0). */
  neutral?: number;
  style?: CSSProperties; className?: string; 'aria-label'?: string;
  /** Submits the value with its form. */
  name?: string;
};

/** A slider from 0 to 1. Dragged, its thumb lifts into a glass lens. Keys: arrows, Page Up / Page Down, Home / End. */
export function Slider({value: given, defaultValue = 0, onChange, tint = 'blue', disabled = false, step: by, ticks: marks, ticksOnly = true, neutral, style, className, 'aria-label': label, name}: SliderProps) {
  const touch = useTouchAction();
  const step = !marks && by && by > 0 ? by : 0;
  const intervals = step ? Math.floor(1 / step + 1e-5) : 0;
  const span = ticksOnly && intervals && intervals * step < 1 - Number.EPSILON ? intervals * step : 1;
  const ticks = marks ?? (step ? Array.from({length: intervals + 1}, (_, i) => Math.min(1, i * step)) : null);
  const free = !ticksOnly;
  const snapTo = (v: number) => {
    if (!ticks?.length) return v;
    const t = nearestTick(v, ticks);
    return !free || Math.abs(t - v) < SNAP ? t : v;
  };
  const kept = (v: number) => (free ? v : snapTo(v));
  const scheme = useGlassScheme(), dpr = useGlassDpr(), platform = useGlassPlatform();
  const [own, setOwn] = useState(defaultValue), value = clamp01(given ?? own), position = clamp01(value / span);
  const root = useRef<HTMLDivElement>(null), [W, setW] = useState(0);
  const drive = useRef({raw: position, control: kept(position), bound: value, step, feedback: null as number | null,
    onChange, touching: false, picked: false, fromRest: true, start: [0, 0], startMs: 0, startValue: position, pickup: 0, id: -1,
    pressDelay: 0, lastMoveMs: 0, settle: null as Coast | null, loop: frameLoop(() => root.current), vel: panVelocity(0, 0)});
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    const el = root.current!, ro = new ResizeObserver(() => setW(el.offsetWidth));
    ro.observe(el); setW(el.offsetWidth); return () => ro.disconnect();
  }, []);
  const d = drive.current;
  if (!d.touching && !d.picked && !d.settle && (span === 1 || d.bound !== value || d.step !== step)) {
    d.raw = platform.sliderRestsOnStep ? kept(position) : position; d.control = kept(position); d.bound = value; d.step = step; d.feedback = null;
  }
  useLayoutEffect(() => { d.onChange = onChange; });
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (input.current && input.current.step !== 'any') {
      input.current.step = 'any';
      input.current.value = String(kept(value));
    }
  });
  const displayed = () => d.feedback ?? (d.picked || d.settle ? tickPosition(d.raw, ticks, free) : d.raw);
  const thumbLeft = () => {
    const v = d.touching && !d.picked && !d.settle ? kept(clamp01(d.raw)) : clamp01(displayed());
    return (W - THUMB_W) * v + (0.77 + 0.73 / 2) * rubber((d.raw - clamp01(d.raw)) * W);
  };
  const centre = () => {
    const x = thumbLeft();
    return d.touching ? [x + THUMB_W / 2, TRACK_Y + TRACK_H / 2] : [Math.round(x) + THUMB_W / 2, Math.round(TRACK_Y + TRACK_H / 2 - THUMB_H / 2) + THUMB_H / 2];
  };
  const lens = useLiquidLens(LENS, centre, dpr, undefined, {coasting: () => !!d.settle, liftUpdates});
  const send = (v: number) => { setOwn(v); d.onChange?.(v); };
  const L = W, publish = (v: number) => {
    d.feedback = null;
    const c = ticks ? snapTo(clamp01(v)) : Math.fround(clamp01(v));
    if (c === (ticks ? d.control : Math.fround(d.control))) return;
    const bound = span === 1 ? c : Math.round(c * intervals) * step;
    d.control = c;
    if (span !== 1 && Math.fround(c) !== Math.fround(bound / span)) {
      d.control = snapTo(clamp01(bound / span));
      if (d.picked || d.control !== c) d.feedback = d.control;
    }
    if (bound !== d.bound) { d.bound = bound; send(bound); }
  };

  const over = (d.raw - clamp01(d.raw)) * L, O = rubber(over);
  const thumbX = d.touching ? thumbLeft() : Math.round(thumbLeft()), thumbY = Math.round(TRACK_Y + TRACK_H / 2 - THUMB_H / 2);
  const tl = L + 0.73 * Math.abs(O), th = TRACK_H - Math.abs(O) / 3, tx = -0.365 * Math.abs(O) + 0.77 * O;
  const [quad, setQuad] = useState<[number, number]>([0, 0]);
  const snap = usePixelSnap(root, dpr, (b) => {
    const x = disabled ? 0 : Math.round(b.left * dpr) & 1, y = disabled ? 1 : Math.round(b.top * dpr) & 1;
    setQuad((q) => (x !== q[0] || y !== q[1] ? [x, y] : q));
  });
  const [r, g, b] = tintRGBA(tint, scheme, platform).map((c, i) => (i < 3 ? Math.round(c * 255) : c));

  const shown = displayed();
  const end = (v: number) => {
    const width = sliderFill(v, tl);
    return platform.sliderFillOnPixels && v < 1 ? Math.floor(width * dpr + 1e-6) / dpr : width;
  };
  const fill: [number, number] = neutral === undefined ? [0, end(shown)] : [end(Math.min(shown, neutral)), end(Math.max(shown, neutral))];
  const track = W > 0 ? trackImage(tx, TRACK_Y + (TRACK_H - th) / 2, tl, th, fill, [r, g, b], scheme, dpr, quad) : null;

  const settleTick = (): boolean => {
    const s = d.settle; if (!s) return false;
    const now = frameNow() / 1000, dt = Math.min(0.05, now - s.t);
    if (dt <= 0 || dt < s.firstAge) return true;
    if (s.waitForDisplay) {
      s.waitForDisplay = false;
      s.t = now + (platform.sliderCoastLateMs ?? 0) / 1000;
      return true;
    }
    s.firstAge = 0;
    s.t = now;
    let again = true;
    commit(() => {
      s.previousPresentation = displayed();
      s.previousRaw = s.value;
      stepCritical(s, dt);
      d.raw = s.value; publish(d.raw);
      if (s.value === s.target && s.velocity === 0) {
        d.settle = null; d.raw = d.feedback ?? clamp01(s.value); d.feedback = null; again = false;
        if (s.pendingPickup !== undefined) d.startValue = d.raw;
      } else if (s.pendingPickup !== undefined && --s.pendingPickup === 0) {
        d.startValue = s.previousPresentation;
        s.pendingPickup = undefined;
        s.velocity = 0;
      }
      redraw((n) => n + 1);
    });
    return again;
  };
  useEffect(() => () => d.loop.stop(), [d]);

  const springTo = (target: number, velocity: number, releaseDelay = d.settle?.releaseDelay ?? 0) => {
    const now = frameNow();
    const delay = d.fromRest ? launchDelay(d.pressDelay, releaseDelay, (now - d.lastMoveMs) / 1000) : COMMIT;
    const onDisplay = platform.sliderCoastLateMs !== undefined;
    const t = d.settle?.t ?? now / 1000 + (onDisplay ? 0 : span !== 1 ? TICK_PHASE : REFRESH + delay - LEAD);
    const firstAge = d.settle || onDisplay ? 0 : span !== 1 ? REFRESH / 2 - TICK_PHASE : LEAD;
    d.settle = {value: d.raw, velocity, target, response: 0.4, t, firstAge, releaseDelay,
      waitForDisplay: d.settle?.waitForDisplay ?? onDisplay,
      previousRaw: d.settle?.previousRaw ?? d.raw, previousPresentation: d.settle?.previousPresentation ?? displayed()};
    d.loop.start(settleTick);
  };

  const hitsThumb = (x: number, y: number) => {
    const [w, h] = lens.lifted ? LENS.lifted : LENS.rest;
    const cx = thumbX + THUMB_W / 2, cy = TRACK_Y + TRACK_H / 2, hw = Math.max(HIT, w) / 2, hh = Math.max(HIT, h) / 2;
    return x >= cx - hw && x < cx + hw && y >= cy - hh && y < cy + hh;
  };
  const down = (e: React.PointerEvent) => {
    if (disabled || d.id !== -1) return;
    const startMs = eventTime(e);
    d.pressDelay = Math.max(0, frameNow() - startMs) / 1000;
    const box = root.current!.getBoundingClientRect(), k = box.width / (W || 1), x = (e.clientX - box.left) / k, y = (e.clientY - box.top) / k;
    const touching = hitsThumb(x, y);
    d.fromRest = touching && !d.settle && !lens.lifted;
    if (touching) lens.press();
    Object.assign(d, {touching, picked: false, start: [x, y], startMs, id: e.pointerId});
    d.vel = panVelocity(x, startMs / 1000);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (touching) redraw((n) => n + 1);
  };
  const move = (e: React.PointerEvent) => {
    if (e.pointerId !== d.id) return;
    d.lastMoveMs = frameNow();
    const box = root.current!.getBoundingClientRect(), k = box.width / (W || 1), x = (e.clientX - box.left) / k, y = (e.clientY - box.top) / k;
    const dx = x - d.start[0], dy = y - d.start[1];
    const ms = eventTime(e);
    d.vel.move(x, ms / 1000);
    if (!d.picked) {
      if (d.touching) lens.moved();
      if (Math.max(Math.abs(dx), Math.abs(dy)) < HYSTERESIS) return;
      if (!d.touching && !hitsThumb(x, y)) {
        d.id = -1;
        e.currentTarget.releasePointerCapture(e.pointerId);
        return;
      }
      if (d.touching && !lens.lifted) lens.press();
      d.picked = true;
      const quick = fastPan(ms - d.startMs, d.fromRest ? lens.presentedMs : undefined);
      d.startValue = !d.settle ? (ticks ? d.raw : Math.fround(d.raw)) : quick ? displayed() : d.settle.previousPresentation;
      d.pickup = quick ? dx : Math.sign(dx) * Math.min(HYSTERESIS, Math.abs(dx));
      if (d.settle && quick) {
        const moveDelay = Math.max(0, d.lastMoveMs - ms) / 1000;
        const extra = platform.sliderCoastLateMs === undefined && laterPickup(d.settle.releaseDelay, d.pressDelay, moveDelay);
        d.settle.pendingPickup = 1 + Number(extra);
      } else if (d.settle) springTo(d.settle.target, 0);
      redraw((n) => n + 1);
      return;
    }
    const next = d.startValue + (dx - d.pickup) / L;
    const last = d.control;
    if (d.settle) springTo(next, d.vel.velocity() / L);
    else { d.raw = next; publish(d.raw); }
    if (d.touching) lens.moved(last !== d.control);
    redraw((n) => n + 1);
  };
  const up = (e: React.PointerEvent) => {
    if (e.pointerId !== d.id) return;
    const releaseDelay = Math.max(0, frameNow() - eventTime(e)) / 1000;
    d.id = -1;
    if (!d.touching && !d.picked) return;
    if (d.touching) lens.release();
    d.touching = false;
    if (d.feedback !== null && d.feedback === snapTo(clamp01(d.raw))) d.feedback = null;
    if (span !== 1 && !d.picked && !d.settle) d.raw = d.control;
    if (!d.picked) { redraw((n) => n + 1); return; }
    d.picked = false;
    const from = d.settle?.previousRaw ?? d.raw;
    const v = d.vel.velocity() / L, projected = from + 0.099 * v;
    const target = Math.abs(projected - from) < 10 / L ? d.settle?.target ?? d.raw : projected;
    springTo(snapTo(clamp01(target)), v, releaseDelay);
  };

  const key = (v: number) => {
    if (d.id !== -1 || d.settle) return;
    const cur = kept(value);
    const next = ticks?.length && !free && v !== 0 && v !== 1
      ? v > cur ? ticks.find(t => t > cur + 1e-9) : [...ticks].reverse().find(t => t < cur - 1e-9)
      : kept(clamp01(v));
    if (next !== undefined && next !== cur) send(next);
  };
  return (
    <BaseSlider.Root ref={root} className={className} value={kept(value)} onValueChange={(v) => key(v as number)} min={0} max={1} step={ticks?.length && !free ? 1e-6 : 0.01} largeStep={0.1} disabled={disabled} name={name}
      data-lg-ring="" style={{position: 'relative', height: H, touchAction: touch, userSelect: 'none', WebkitUserSelect: 'none', opacity: disabled ? 0.5 : undefined, ...style} as CSSProperties}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      <BaseSlider.Thumb inputRef={input} aria-label={label} style={{position: 'absolute', left: thumbX, top: thumbY, width: THUMB_W, height: THUMB_H, pointerEvents: 'none', translate: 'none'}} />
      <div data-lg-exact="" style={{position: 'absolute', inset: 0, translate: `${snap[0]}px ${snap[1]}px`, pointerEvents: 'none'}}>
      {W > 0 && ticks?.length ? (() => { const t = tickImage(ticks.map((v) => (W - THUMB_W) * clamp01(v) + 16.5), TRACK_Y + TRACK_H + 4, scheme === 'dark' ? [56, 56, 58] : [198, 198, 200], dpr, quad);
        return <img alt="" draggable={false} src={t.url} style={{position: 'absolute', ...at(t.x, t.y), width: t.w, height: t.h, pointerEvents: 'none'}} />; })() : null}
      {track && <img alt="" draggable={false} src={track.url} style={{position: 'absolute', ...at(track.x, track.y), width: track.w, height: track.h, pointerEvents: 'none'}} />}
      {!lens.active && (() => { const t = thumbImage(dpr, platform); return <img alt="" draggable={false} src={t.url} style={{position: 'absolute', ...at(thumbX + t.x, thumbY + t.y), width: t.w, height: t.h, pointerEvents: 'none'}} />; })()}
      {W > 0 && lens.element(scheme as 'light' | 'dark', tint)}
      </div>
    </BaseSlider.Root>
  );
}
