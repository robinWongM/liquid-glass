import {useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref} from 'react';
import {createPortal} from 'react-dom';
import {forwardCapturedClick, GlassLayer, useGlassDpr, useGlassIdiom, useGlassPage, useGlassPlatform, useGlassScheme, useGlassSizeClass, useSafeArea, type Idiom} from './react';
import {addTicker, commit, frameNow} from './frame';
import {layoutBox} from './renderer';
import {MENU_METRICS, useMenuPresenter, type Handoff} from './menu';
import {kickTo, spring, step, to, type Spring} from './menuMorph';

type Rect = {x: number; y: number; w: number; h: number};
const SIDE = 16, TOP = 20, LIFT_MAX = 1.15, LIFT_UP = 26;
const IDIOM: Record<Idiom, {gap: number; align: boolean; larger: boolean; dim: {rgb: string; alpha: number}; dimDark?: {rgb: string; alpha: number}}> = {phone: {gap: 16, align: false, larger: false, dim: {rgb: '22, 21, 42', alpha: .21}}, pad: {gap: 20, align: true, larger: true, dim: {rgb: '0, 0, 0', alpha: .2}, dimDark: {rgb: '0, 0, 0', alpha: .48}}}
const FEEDBACK = 150, CLICK_DOWN = 400, TIMEOUT = 725;
const gravityProgress = (t: number) => (t <= FEEDBACK ? 0 : t <= CLICK_DOWN ? (t - FEEDBACK) / (CLICK_DOWN - FEEDBACK) : t / CLICK_DOWN);
const DIM_IN = [.32, .8] as const, DIM_OUT = [.35, .85] as const;

export function contextLayout(source: Rect, h: number, view: {w: number; h: number}, safe: [number, number, number, number], dpr = 3, idiom: Idiom = 'phone', MENU_W = MENU_METRICS[idiom].W) {
  const {gap: GAP, align, larger} = IDIOM[idiom];
  const m = Math.max(source.w, source.h), s = Math.min(LIFT_MAX, (view.w - 2 * SIDE) / source.w, (m + LIFT_UP) / m);
  const px = (v: number) => Math.sign(v) * Math.floor(Math.abs(v) * dpr + .5) / dpr;
  const top = safe[0] + TOP, bottom = view.h - safe[2] - TOP;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
  const extent = (length: number) => {
    const n = length * dpr, floor = Math.floor(n);
    return (n - floor < .0001 ? floor : Math.ceil(n)) / dpr;
  };
  const pw = extent(source.w * s), ph = extent(source.h * s);
  const x0 = px(source.x + source.w / 2 - pw / 2), y0 = px(source.y + source.h / 2 - ph / 2);
  let x = clamp(x0, SIDE, view.w - SIDE - pw), y = clamp(y0, top, bottom - ph);
  const c = x + pw / 2, side = !align || Math.abs(c - view.w / 2) <= view.w * 0.05 ? .5 : c < view.w / 2 ? 0 : 1;
  const mx = clamp(px(side === .5 ? c - MENU_W / 2 : side === 0 ? x : x + pw - MENU_W), SIDE, view.w - SIDE - MENU_W);
  let my: number, up = false;
  if (larger && y - top > bottom - (y + ph) && y - GAP - h >= top) { my = y - GAP - h; up = true; }
  else if (y + ph + GAP + h <= bottom) my = y + ph + GAP;
  else if (y - GAP - h >= top) { my = y - GAP - h; up = true; }
  else { y = Math.max(top, bottom - h - GAP - ph); my = y + ph + GAP; }
  return {preview: {x, y, w: pw, h: ph}, scale: pw / source.w, scaleY: ph / source.h, menu: {x: mx, y: my, up}};
}

const platter = (ref: Ref<HTMLDivElement>, b: Rect) => (
  <div ref={ref} style={{position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, transformOrigin: '50% 50%'}}>
    <div style={{position: 'absolute', inset: 0}} />
    <div style={{position: 'absolute', inset: 0}} />
  </div>
);

/** Props of `ContextMenu`. */
export interface ContextMenuProps {
  /** The rows: `<MenuItem>`, `<MenuSection>`, `<MenuDivider>`, `<MenuSubmenu>`. */
  menu: ReactNode;
  /** What is long-pressed and lifted. */
  children: ReactNode;
  /** Open, controlled; otherwise a long press opens it. */
  open?: boolean;
  /** Called when it opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** The screen's safe area in CSS px, [top, right, bottom, left]: what it presents stays inside it. Default [62, 0, 34, 0], a phone in portrait. */
  safeArea?: [number, number, number, number];
  style?: CSSProperties;
  className?: string;
}

/** A long press lifts `children` and opens a menu of `menu` rows beside it. */
export function ContextMenu({menu, children, open, onOpenChange, safeArea: safeAreaGiven, style, className}: ContextMenuProps) {
  const safeArea = useSafeArea(safeAreaGiven);
  const page = useGlassPage(), wrap = useRef<HTMLDivElement>(null), previewRef = useRef<HTMLDivElement>(null), underRef = useRef<HTMLDivElement>(null), dimRef = useRef<HTMLDivElement>(null);
  const platform = useGlassPlatform(), dpr = useGlassDpr(), idiom = useGlassIdiom(), sizeClass = useGlassSizeClass(), dark = useGlassScheme() === 'dark', look = IDIOM[platform.contextDimNeutral ? 'pad' : idiom], DIM = (dark && look.dimDark) || look.dim;
  const [, poke] = useState(0);
  const lay = useRef<ReturnType<typeof contextLayout> | null>(null), srcBox = useRef<Rect | null>(null);
  const m = useMenuPresenter({children: menu, open, onOpenChange, safeArea, source: () => wrap.current, target: () => wrap.current, copy: () => null, content: false,
    context: {place: (b, h, w) => {
      const root = page(); if (!root) return {x: b.x, y: b.y, up: false};
      const L = contextLayout(b, h, {w: root.offsetWidth || 402, h: root.offsetHeight || 874}, safeArea, dpr, idiom, w);
      lay.current = L; srcBox.current = b;
      return L.menu;
    }}});
  const mRef = useRef(m); mRef.current = m;
  type Press = {id: number; x: number; y: number; scale: number; at: number; handoff: Handoff; valid: boolean; clicked: boolean};
  const st = useRef({press: null as Press | null, well: spring(1), shadow: 0, fromShadow: 0, lift: spring(0), from: 1, over: spring(0), dim: spring(0), dimmed: false, suppress: false, t: 0, off: () => {}, downOn: null as Element | null}).current;
  useEffect(() => () => st.off(), [st]);
  const poseBoth = (b: Rect, L: NonNullable<typeof lay.current>) => {
    const c = Math.max(0, Math.min(1, st.over.value));
    for (const [el, a] of [[previewRef.current, c], [underRef.current, 1 - c]] as const) if (el) { pose(el, b, L); el.style.opacity = String(a); }
  };
  const pose = (el: HTMLElement, b: Rect, L: NonNullable<typeof lay.current>) => {
    const k = st.lift.value, s = st.from + (L.scale - st.from) * k, dx = (L.preview.x + L.preview.w / 2 - (b.x + b.w / 2)) * k, dy = (L.preview.y + L.preview.h / 2 - (b.y + b.h / 2)) * k;
    el.style.transform = `translate(${dx}px, ${dy}px) scale(${s}, ${st.from + (L.scaleY - st.from) * k})`;
    const [lifted, source] = el.children as unknown as HTMLElement[], a = (v: number) => String(Math.max(0, Math.min(1, v / .65)));
    lifted.style.filter = `drop-shadow(0 0 ${platform.contextShadowScales ? 20 : 20 / s}px rgba(0, 0, 0, .3))`;
    lifted.style.opacity = a(k); lifted.style.zIndex = st.lift.target ? '1' : '0';
    source.style.filter = st.fromShadow > 0 ? `drop-shadow(0 0 20px rgba(0, 0, 0, ${(.3 * st.fromShadow).toFixed(4)}))` : '';
    source.style.opacity = a(1 - k);
  };
  const tick = () => {
    st.off();
    st.t = frameNow() / 1000;
    st.off = addTicker((now) => {
      const t = now / 1000, dt = t - st.t; st.t = t;
      const P = st.press, el = wrap.current, root = page();
      if (P && P.valid && !mRef.current.open) {
        const e = now - P.at, p = gravityProgress(e);
        if (el && root) { const box = layoutBox(el, root), L0 = Math.max(box.w, box.h); to(st.well, 1 + p * (Math.max(.9, (L0 + 8) / L0) - 1), .4, .6); }
        st.shadow = Math.max(0, Math.min(1, p));
        if (e >= CLICK_DOWN) { P.clicked = true; st.suppress = true; }
        if (P.clicked && e > TIMEOUT) openFrom(P);
      }
      step(st.well, Math.min(.05, dt));
      for (const c of [st.lift, st.over, st.dim]) step(c, dt);
      const b = srcBox.current, L = lay.current;
      if (el) {
        const lifted = mRef.current.shown || st.lift.value > .001;
        el.style.transform = lifted || st.well.value === 1 ? '' : `scale(${st.well.value})`;
        el.style.filter = lifted || !st.shadow ? '' : `drop-shadow(0 0 20px rgba(0, 0, 0, ${(.3 * st.shadow).toFixed(4)}))`;
      }
      if (b && L) poseBoth(b, L);
      if (dimRef.current) dimRef.current.style.background = `rgba(${DIM.rgb}, ${DIM.alpha * Math.max(0, Math.min(1, st.dim.value))})`;
      const M = mRef.current, closing = M.shown && !M.open;
      const busy = !!(P && P.valid && !M.open) || closing || [st.well, st.lift, st.over, st.dim].some((c: Spring) => c.value !== c.target || c.velocity !== 0);
      if (!busy && !M.shown) { st.dimmed = false; commit(() => poke((n) => n + 1)); }
      return busy;
    }, page);
  };
  const openFrom = (P: Press | null) => {
    const root = page(); if (root && wrap.current) srcBox.current = layoutBox(wrap.current, root);
    st.from = st.well.value; Object.assign(st.well, {value: 1, velocity: 0, target: 1}); st.fromShadow = st.shadow; st.shadow = 0;
    if (P) { P.valid = false; m.presentHeld(P.handoff); } else m.set(true);
  };
  const lift = (at: 0 | 1) => { if (platform.contextOneMorph) kickTo(st.lift, at); else to(st.lift, at, .3, .8); };
  const wasShown = useRef(false), prevSizeClass = useRef(sizeClass);
  useLayoutEffect(() => {
    if (prevSizeClass.current !== sizeClass) {
      prevSizeClass.current = sizeClass;
      if (wasShown.current || st.lift.value > .001 || st.dimmed) {
        wasShown.current = false; st.press = null; st.from = 1;
        Object.assign(st.well, {value: 1, velocity: 0, target: 1});
        for (const s of [st.lift, st.over]) Object.assign(s, {value: 0, velocity: 0, target: 0});
        st.shadow = 0; Object.assign(st.dim, {value: 0, velocity: 0, target: 0}); st.dimmed = false; st.off();
        if (wrap.current) { wrap.current.style.transform = ''; wrap.current.style.filter = ''; }
        poke((n) => n + 1);
      }
      return;
    }
    if (m.open && !wasShown.current) { wasShown.current = true; lift(1); to(st.over, 1, .2, 1); to(st.dim, 1, ...DIM_IN); st.dimmed = true; tick(); }
    else if (!m.open && wasShown.current) { wasShown.current = false; st.from = 1; st.fromShadow = 0; lift(0); to(st.over, 0, .2, 1); to(st.dim, 0, ...DIM_OUT); tick(); }
    else if (m.open && previewRef.current && srcBox.current && lay.current) {
      poseBoth(srcBox.current, lay.current);
    }
  });
  useEffect(() => {
    if (!m.open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') m.set(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const invalidatePress = (p: Press) => {
    p.valid = false; to(st.well, 1, .4, .6); st.shadow = 0; tick();
  };
  useEffect(() => {
    const interrupt = () => {
      const p = st.press;
      if (document.hidden && p && !mRef.current.open) {
        st.press = null;
        st.suppress = true;
        invalidatePress(p);
      }
    };
    document.addEventListener('visibilitychange', interrupt);
    return () => document.removeEventListener('visibilitychange', interrupt);
  }, [st]);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || m.open) return;
    const p = st.press;
    if (p) {
      if (p.valid && p.id !== e.pointerId && p.handoff.pointerType === 'touch' && e.pointerType === 'touch') {
        st.suppress = true;
        invalidatePress(p);
      }
      return;
    }
    st.downOn = e.target as Element;
    e.currentTarget.setPointerCapture(e.pointerId);
    st.suppress = false;
    const root = page(), width = root?.getBoundingClientRect().width;
    st.press = {id: e.pointerId, x: e.clientX, y: e.clientY, scale: root && width ? root.offsetWidth / width : 1, at: frameNow(),
      handoff: {at: [e.clientX, e.clientY], pointerId: e.pointerId, pointerType: e.pointerType}, valid: true, clicked: false};
    tick();
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = st.press; if (!p || p.id !== e.pointerId) return;
    p.handoff.at = [e.clientX, e.clientY];
    const distance = Math.max(Math.abs(e.clientX - p.x), Math.abs(e.clientY - p.y)) * p.scale;
    if (!m.open && p.valid && distance > (p.clicked ? 20 : 10)) invalidatePress(p);
  };
  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = st.press; if (!p || p.id !== e.pointerId) return;
    st.press = null;
    if (!p.handoff.taken) p.handoff.gone = true;
    if (e.type === 'pointerup' && p.valid && !m.open && (p.clicked || frameNow() - p.at >= CLICK_DOWN)) {
      st.suppress = true; openFrom(null); return;
    }
    if (!m.open) { to(st.well, 1, .4, .6); st.shadow = 0; tick(); }
  };

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const move = (e: TouchEvent) => { if (e.cancelable && (st.press?.clicked || mRef.current.open)) e.preventDefault(); };
    el.addEventListener('touchmove', move, {passive: false});
    return () => el.removeEventListener('touchmove', move);
  }, [st]);

  const root = page(), L = lay.current, b = srcBox.current, visible = m.shown || st.lift.value > .001 || st.dimmed;
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!previewRef.current || !el) return;
    for (const host of [previewRef.current, underRef.current]) for (const layer of host?.children ?? []) layer.replaceChildren(...[...el.childNodes].map((n) => n.cloneNode(true)));
    if (srcBox.current && lay.current) poseBoth(srcBox.current, lay.current);
  }, [visible && !!b]);
  return (
    <>
      <div ref={wrap} className={className} onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onClickCapture={(e) => { if (st.suppress && e.detail !== 0) { st.suppress = false; e.stopPropagation(); e.preventDefault(); } else forwardCapturedClick(e, st.downOn); }}
        onContextMenu={(e) => e.preventDefault()} style={{touchAction: 'pan-x pan-y', userSelect: 'none', WebkitUserSelect: 'none', ...style, opacity: visible ? 0 : style?.opacity}}>
        {children}
      </div>
      {visible && root && b && L && createPortal(
        <div data-lg-context-root="" style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
          {
}
          <GlassLayer style={{position: 'absolute', inset: 0}}>{platter(underRef, b)}</GlassLayer>
          <GlassLayer ref={dimRef} style={{position: 'absolute', inset: 0, background: `rgba(${DIM.rgb}, 0)`}} />
          <GlassLayer style={{position: 'absolute', inset: 0}}>{platter(previewRef, b)}</GlassLayer>
        </div>, root)}
      {m.nodes}
    </>
  );
}
