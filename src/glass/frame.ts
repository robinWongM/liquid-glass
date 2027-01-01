import {flushSync} from 'react-dom';


export const eventTime = (e: {timeStamp: number}) => e.timeStamp;
export const frameNow = () => running ? current : performance.now();

export type Ticker = (now: number) => boolean;
export type FrameScope = Element | null | undefined | (() => Element | null | undefined);
const tickers = new Map<Ticker, FrameScope>(), painters = new Map<() => void, Element>();
let raf = 0, running = false, current = 0;
export const lastFrameTime = () => current || undefined;
let wanted: Set<Element> | 'all' = new Set();
function want(scope: FrameScope) {
  if (wanted === 'all') return;
  const el = typeof scope === 'function' ? scope() : scope, canvas = el?.isConnected ? el.closest('canvas') : null;
  if (canvas) wanted.add(canvas); else wanted = 'all';
}
function schedule() { if (!raf) raf = requestAnimationFrame(frame); }

function frame() {
  raf = 0;
  const now = current = performance.now();
  running = true;
  try {
    for (const [t, scope] of [...tickers]) {
      if (!tickers.has(t)) continue;
      let again = false;
      try { again = t(now); } catch (e) { console.error('[glass] ticker failed', e); }
      if (!again) tickers.delete(t);
      want(scope);
    }
  } finally { running = false; }
  const w = wanted;
  wanted = new Set();
  for (const [p, canvas] of painters) if (w === 'all' || w.has(canvas)) p();
  if (tickers.size) schedule();
}

export function requestFrame(scope?: FrameScope) { want(scope); schedule(); }

export function addTicker(t: Ticker, scope?: FrameScope): () => void {
  tickers.set(t, scope); schedule();
  return () => { tickers.delete(t); };
}

export function addPainter(p: () => void, canvas: Element): () => void {
  painters.set(p, canvas);
  return () => { painters.delete(p); };
}

export function commit(fn: () => void) {
  if (!running || committing) return fn();
  committing = true;
  try { flushSync(fn); } finally { committing = false; }
}
let committing = false;

export function frameLoop(scope?: FrameScope) {
  let off = () => {};
  return {start(tick: Ticker) { off(); off = addTicker(tick, scope); }, stop() { off(); off = () => {}; }};
}

export interface Presentation { x?: number; y?: number; opacity?: number; each?: number; blur?: number; glass?: number; layer?: number; materialize?: number; dematerialize?: number; fill?: number[]; edge?: {opacity: number; left: number | null}; glow?: number; scale?: [number, number] }
const values = new WeakMap<Element, Presentation>();

export function present(el: Element | null | undefined, p: Presentation) {
  if (!el) return;
  const was = values.get(el), v = {...was, ...p};
  for (const k of Object.keys(v) as (keyof Presentation)[]) if (v[k] === undefined) delete v[k];
  if (JSON.stringify(v) === JSON.stringify(was ?? {})) return;
  if (Object.keys(v).length) values.set(el, v); else values.delete(el);
  if (running) want(el); else requestFrame(el);
}

export function unpresent(el: Element | null | undefined) {
  const v = el && values.get(el);
  if (!v) return;
  present(el, Object.fromEntries(Object.keys(v).map((k) => [k, undefined])));
  for (const w of unpresented) w(el);
}
export const unpresented = new Set<(el: Element) => void>();

export const presentationOf = (el: Element): Presentation | undefined => values.get(el);

export function presentedGlass(el: Element, root: Element): {glass: number; layer: number; materialize: number | null; dematerialize: number; fill: number[] | null} {
  let glass = 1, layer = 1, materialize: number | null = null, dematerialize = 1, fill: number[] | null = null;
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) {
    const v = values.get(e);
    if (v?.glass !== undefined) glass *= v.glass;
    if (v?.layer !== undefined) layer *= v.layer;
    if (v?.each !== undefined) layer *= v.each;
    if (v?.dematerialize !== undefined) dematerialize *= v.dematerialize;
    fill ??= v?.fill ?? null;
    if (v?.materialize !== undefined) materialize = (materialize ?? 1) * v.materialize;
  }
  return {glass, layer, materialize, dematerialize, fill};
}

export function presentedEach(el: Element, root: Element): number {
  let o = 1;
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) o *= values.get(e)?.each ?? 1;
  return Math.max(0, Math.min(1, o));
}

export function presentedOpacity(el: Element, root: Element): number {
  let o = 1;
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) { const v = values.get(e)?.opacity; if (v !== undefined && !e.hasAttribute('data-lg-group')) o *= v; }
  return Math.max(0, Math.min(1, o * presentedEach(el, root)));
}

export function presentedOffset(el: Element, root: Element): [number, number] {
  let x = 0, y = 0;
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) {
    const v = values.get(e);
    if (v) { x += v.x ?? 0; y += v.y ?? 0; }
  }
  return [x, y];
}
