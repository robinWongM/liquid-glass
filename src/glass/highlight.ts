import {useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent} from 'react';
import {useGlassInvalidate} from './react';
import {frameLoop, frameNow} from './frame';

export interface PressHighlight {
  disabled?: boolean;
  light: number;
  dark: number;
  tracks: (el: HTMLElement, x: number, y: number) => boolean;
  seconds?: number;
}

const SECONDS = .47;
const ease = (t: number) => {
  let u = t;
  for (let i = 0; i < 8; i++) { const x = .75 * (1 - u) * (1 - u) * u + .75 * (1 - u) * u * u + u * u * u - t, dx = .75 * (1 - u) * (1 - u) + 2.25 * u * u; u = Math.min(1, Math.max(0, u - x / (dx || 1))); }
  return .3 * (1 - u) * (1 - u) * u + 3 * (1 - u) * u * u + u * u * u;
};

export function localPoint(el: HTMLElement, x: number, y: number) {
  const r = el.getBoundingClientRect(), s = getComputedStyle(el), w = parseFloat(s.width) + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight), h = parseFloat(s.height) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
  return {x: (x - r.left) / (r.width / w || 1), y: (y - r.top) / (r.height / h || 1), w, h};
}

export function usePressHighlight(spec: PressHighlight, {targets, click = true, onHeld}: {targets?: (el: HTMLElement) => HTMLElement[]; click?: boolean | 'drag'; onHeld?: (held: boolean, scheme: string) => void} = {}) {
  const invalidate = useGlassInvalidate(), live = useRef<() => void>(null), suspend = useRef<() => void>(null);
  useLayoutEffect(() => { if (spec.disabled) suspend.current?.(); }, [spec.disabled]);
  useLayoutEffect(() => () => live.current?.(), []);
  return (e: Pick<ReactPointerEvent<HTMLElement>, 'currentTarget' | 'button' | 'pointerId'>, fromMargin = false, delayMs = 0) => {
    const el = e.currentTarget, shown = targets?.(el) ?? [el];
    if (e.button !== 0) return;
    live.current?.();
    const scheme = (el.closest('.lg-glass') as HTMLElement | null)?.dataset.glassScheme ?? 'light';
    const pressed = scheme === 'dark' ? spec.dark : spec.light;
    let opacity = 1, inside = true, suspended = false;
    const loop = frameLoop(el);
    const set = (v: number) => { opacity = v; for (const t of shown) t.style.opacity = v === 1 ? '' : String(v); invalidate(); };
    const seconds = spec.seconds ?? SECONDS;
    const animate = (held: boolean, pulse = false) => {
      const to = held ? pressed : 1;
      onHeld?.(held, scheme);
      if (seconds <= 0) { loop.stop(); set(to); return; }
      const from = opacity, start = frameNow();
      loop.start((now) => {
        const t = Math.min(1, (now - start) / 1000 / seconds), f = ease(t);
        set(pulse ? 1 + (pressed - 1) * f * (1 - f) : from + (to - from) * f);
        return t < 1;
      });
    };
    let timer: number | undefined;
    const begin = () => { timer = undefined; if (inside) { set(pressed); onHeld?.(true, scheme); } };
    if (delayMs) timer = window.setTimeout(begin, delayMs);
    else begin();
    suspend.current = () => { clearTimeout(timer); timer = undefined; suspended = true; loop.stop(); set(1); };
    const id = e.pointerId;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      moved = true;
      const now = spec.tracks(el, ev.clientX, ev.clientY);
      if (now !== inside) { inside = now; if (timer === undefined && !suspended) animate(inside); }
    };
    const stop = () => { clearTimeout(timer); removeEventListener('pointermove', move, true); removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      stop();
      const hit = ev.type === 'pointerup' && (!suspended || el.getAttribute('aria-disabled') !== 'true') && spec.tracks(el, ev.clientX, ev.clientY);
      if (timer !== undefined && hit) begin();
      if (timer === undefined) animate(false, suspended && hit);
      el.dataset.lgPressHit = hit ? '1' : '0';
      const send = click === true || (click === 'drag' && ev.pointerType === 'touch' && ev.isPrimary && (moved || fromMargin));
      const {ctrlKey, metaKey, shiftKey, altKey, button, screenX, screenY} = ev;
      if (hit && send && el.isConnected) el.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window, clientX: ev.clientX, clientY: ev.clientY, screenX, screenY, ctrlKey, metaKey, shiftKey, altKey, button, detail: 1}));
      if (send && ev.type === 'pointerup') {
        const type = ev.pointerType;
        let timer = 0, legacy = click === true;
        const done = () => {
          clearTimeout(timer);
          removeEventListener('pointerdown', next, true);
          removeEventListener('click', drop, true);
        };
        const next = (e: PointerEvent) => {
          if (!e.isTrusted) return;
          legacy = false;
          if (e.pointerId === id && e.pointerType === type) done();
        };
        const drop = (c: MouseEvent) => {
          if (!c.isTrusted || !c.detail) return;
          if (c instanceof PointerEvent ? c.pointerId !== id || c.pointerType !== type : !legacy) return;
          c.stopImmediatePropagation(); c.preventDefault(); done();
        };
        addEventListener('pointerdown', next, true);
        addEventListener('click', drop, true);
        timer = window.setTimeout(done, 500);
      }
    };
    live.current = () => { stop(); loop.stop(); set(1); onHeld?.(false, scheme); };
    addEventListener('pointermove', move, true); addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
  };
}
