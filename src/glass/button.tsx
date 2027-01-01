import {isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {Button as BaseButton} from '@base-ui/react/button';
import {Glass, NamedIcon, useGlassDpr, useGlassFlexReset, useGlassIdiom, useGlassPage, useGlassPlatform, useIcon, useTouchAction, Vibrant, type GlassProps} from './react';
import {usePressHighlight, type PressHighlight} from './highlight';
import {layoutPoint} from './renderer';
import {capsuleHit, listenForMargin} from './buttonHit';
import type {SystemColor, Tone} from './palette';

/** A button's control size, 'mini' to 'extraLarge' (default 'regular'). */
export type ButtonSize = 'mini' | 'small' | 'regular' | 'large' | 'extraLarge';
/** A button's shape: 'automatic' (a capsule), 'capsule', 'roundedRectangle', 'circle', or a corner radius in CSS px. */
export type ButtonBorder = 'automatic' | 'capsule' | 'roundedRectangle' | 'circle' | number;

/** Props of `Button`, besides `Glass`'s. */
export interface ButtonProps extends Omit<GlassProps, 'radius' | 'corner' | 'variant' | 'interactive' | 'prominent'> {
  /** 'glass' (default), 'prominent' (filled with the tint) or 'clear' (clear glass). */
  variant?: 'glass' | 'prominent' | 'clear';
  /** Control size (default 'regular'). */
  size?: ButtonSize;
  /** Shape (default 'automatic': a capsule). */
  border?: ButtonBorder;
  /** Prominent: the fill (default blue). Otherwise the label's colour: a system colour (a `#rrggbb` tint colours only prominent buttons). */
  tint?: GlassProps['tint'];
  /** An icon alone, or before the title: your element (centred on the title's line), or a name from `<GlassRoot iconSet>`. */
  icon?: string | ReactNode;
  /** The title. */
  children?: ReactNode;
  /** Menu owns pointer admission and release on its trigger. @internal */
  menuTrigger?: boolean;
}

const SPEC: Record<ButtonSize, {font: number; leading: number; h: number; v: number}> = {
  mini: {font: 15, leading: 20, h: 10, v: 5}, small: {font: 15, leading: 20, h: 10, v: 5}, regular: {font: 17, leading: 22, h: 12, v: 7},
  large: {font: 17, leading: 22, h: 20, v: 15}, extraLarge: {font: 17, leading: 22, h: 20, v: 15},
};
const lineHeight = (size: number, dpr: number) => Math.ceil(size * 2444 / 2048 * dpr - 1e-9) / dpr;

export function useButtonTracks(): PressHighlight['tracks'] {
  const page = useGlassPage(), dpr = useGlassDpr(), outset = useGlassIdiom() === 'pad' ? 25 : 70;
  const pixel = (v: number) => Math.round(v * dpr);
  return (el, x, y) => {
    const root = page();
    if (!root) return false;
    const p = layoutPoint(el, root, x, y);
    return pixel(p.x) >= pixel(-outset) && pixel(p.x) < pixel(p.w + outset) &&
      pixel(p.y) >= pixel(-outset) && pixel(p.y) < pixel(p.h + outset);
  };
}
function wrappedWidth(el: HTMLElement, w: number, leading: number) {
  const range = document.createRange(), texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), rects: DOMRect[] = [];
  while (texts.nextNode()) { range.selectNodeContents(texts.currentNode); rects.push(...[...range.getClientRects()].filter((r) => r.width > 0)); }
  const scale = el.getBoundingClientRect().width / w || 1;
  if (rects.length < 2 || el.textContent!.includes('\n')) return w;
  const lines = new Map<number, [number, number]>(), top = Math.min(...rects.map((r) => r.top));
  for (const r of rects) { const k = Math.round((r.top - top) / scale / leading), l = lines.get(k); lines.set(k, l ? [Math.min(l[0], r.left), Math.max(l[1], r.right)] : [r.left, r.right]); }
  if (lines.size < 2) return w;
  const font = getComputedStyle(el), pen = document.createElement('canvas').getContext('2d')!;
  pen.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
  const space = pen.measureText(' ').width, last = Math.max(...lines.keys());
  return Math.min(w, Math.max(...[...lines].map(([k, [l, r]]) => (r - l) / scale + (k < last ? space : 0))));
}
const labelOf = (el: HTMLElement) => [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !('lgGlyphs' in c.dataset));

/** A glass button with a title and/or an icon. Enter and Space activate it. A touch can slide out and back before release. */
export function Button({variant = 'glass', size = 'regular', border = 'automatic', tint, icon, style, children, ...rest}: ButtonProps) {
  const platform = useGlassPlatform(), base = SPEC[size], dpr = useGlassDpr();
  const spec = border === 'circle' && platform.circleButtonPadding === 'vertical' ? {...base, h: base.v} : base;
  const line = lineHeight(spec.font, dpr);
  const shape: Pick<GlassProps, 'radius' | 'corner'> = border === 'circle' ? {radius: 'circle'} : border === 'roundedRectangle' ? {radius: 'rounded'}
    : typeof border === 'number' ? {radius: border} : {radius: 'capsule'};
  const title = {display: 'block', whiteSpace: 'pre-line', lineHeight: `${spec.leading}px`, marginTop: (line - spec.leading) / 2, marginBottom: (line - spec.leading) / 2} as const;
  const symbol = typeof icon === 'string' ? icon : null, entry = useIcon(symbol ?? '', spec.font);
  const own = useRef<HTMLSpanElement>(null), [ownHeight, setOwnHeight] = useState(0);
  useLayoutEffect(() => {
    if (symbol || !own.current) return;
    const el = own.current, measure = () => setOwnHeight(parseFloat(getComputedStyle(el).height) || 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [symbol]);
  const plain = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = plain.current;
    if (!el) return;
    let watched = false;
    const fit = () => {
      el.style.minWidth = el.style.width = '';
      const w = parseFloat(getComputedStyle(el).width) || 0, hug = wrappedWidth(el, w, spec.leading);
      if (hug < w - .5 / dpr) {
        el.style.width = `${Math.ceil(hug * dpr - 1e-3) / dpr}px`;
        if (!watched) for (let a = el.closest('.lg-glass')?.parentElement; a && !(a instanceof HTMLCanvasElement); a = a.parentElement) ro.observe(a);
        watched = true;
      }
      else el.style.minWidth = `${Math.ceil(w * dpr - 1e-3) / dpr}px`;
    };
    const ro = new ResizeObserver(fit);
    fit();
    ro.observe(el);
    return () => ro.disconnect();
  }, [dpr, children, spec.leading]);
  const guide = Math.round(spec.font * 1950 / 2048 * dpr) / dpr - spec.font * 1443 / 4096;
  const offset = symbol ? entry?.titleOffset ?? 0 : ownHeight / 2 - guide;
  const iconNode = (style?: object) => symbol ? <NamedIcon name={symbol} size={spec.font} style={style} />
    : <span ref={own} style={{display: 'flex', flex: 'none', ...style}}>{isValidElement(icon) ? icon : <>{icon}</>}</span>;
  const vibrantOff = !!rest.disabled && !!platform.palette.disabled.fill;
  const colored = (node: ReactNode, box = false) => vibrantOff || (variant !== 'prominent' && !rest.disabled && (!tint || !tint.startsWith('#')))
    ? <Vibrant tone={(vibrantOff ? 'tertiary-label' : tint ?? 'label') as Tone} style={{...(box ? {display: 'flex', flex: 'none'} : null), ...(tint && !vibrantOff ? null : {color: 'rgb(from currentColor 0 0 0 / calc(alpha * 1000))'})}}>{node}</Vibrant> : node;
  const {disabled, onClick, onPointerDown, onKeyDown, tabIndex, ref, menuTrigger, ...glass} = rest;
  const page = useGlassPage(), resetLift = useGlassFlexReset(), tracks = useButtonTracks(), touchAction = useTouchAction();
  const margin = useGlassIdiom() === 'phone' && !menuTrigger && !rest.shapeOnly && (border === 'automatic' || border === 'capsule');
  const standalone = !menuTrigger && !rest.shapeOnly;
  const delay = standalone && touchAction === 'pan-y' ? 150 : 0;
  const press = usePressHighlight({light: variant === 'prominent' ? (platform.prominentLabelPress ?? .75) : 1, dark: 1, tracks, disabled: standalone && disabled}, {targets: labelOf, click: menuTrigger ? false : 'drag'});
  const control = useRef<HTMLDivElement | null>(null);
  const wasDisabled = useRef(disabled);
  useLayoutEffect(() => {
    if (standalone && disabled && !wasDisabled.current) resetLift(control.current);
    wasDisabled.current = disabled;
  }, [disabled, standalone, resetLift]);
  const setControl = useCallback((el: HTMLDivElement | null) => {
    control.current = el;
    if (typeof ref === 'function') return ref(el);
    if (ref) ref.current = el;
  }, [ref]);
  useEffect(() => {
    const root = page(), el = control.current;
    if (!margin || !root || !el) return;
    return listenForMargin(root, el, disabled ? null : e => {
      if (touchAction === 'none' && e.target instanceof Element) {
        e.target.addEventListener('touchstart', (event) => { if (event.cancelable) event.preventDefault(); }, {once: true, passive: false});
      }
      press({currentTarget: el, button: e.button, pointerId: e.pointerId}, true, delay);
    });
  });
  const label = icon && children != null ? (
    colored(<span style={{display: 'flex', alignItems: 'flex-start', gap: 8}}>
      {iconNode({marginTop: Math.max(0, -offset)})}
      { }
      <span style={{marginTop: Math.max(0, offset), textAlign: 'start'}}><span style={title}>{children}</span></span>
    </span>, true)
  ) : icon ? colored(iconNode(), true) : <span ref={plain} style={title}>{colored(children)}</span>;
  return (
    <BaseButton ref={setControl} nativeButton={false} disabled={disabled} {...(tabIndex !== undefined ? {tabIndex} : null)} onKeyDown={(e) => onKeyDown?.(e as unknown as React.KeyboardEvent<HTMLDivElement>)}
      onPointerDown={(e) => {
        const el = e.currentTarget, root = page();
        if (margin && !disabled && root && e.pointerType === 'touch') {
          const p = layoutPoint(el, root, e.clientX, e.clientY);
          const outside = platform.buttonFlexHit === 'truncated'
            ? Math.trunc(p.x) < 0 || Math.trunc(p.y) < 0 || Math.trunc(p.x) >= p.w || Math.trunc(p.y) >= p.h
            : p.x < 0 || p.y < 0 || p.x > p.w || p.y > p.h;
          if (outside) {
            resetLift(el);
            if (!capsuleHit(p)) { el.dataset.lgPressHit = '0'; return; }
          }
        }
        onPointerDown?.(e as unknown as React.PointerEvent<HTMLDivElement>);
        press(e, false, e.pointerType === 'touch' ? delay : 0);
      }}
      onClick={(e) => { if (e.detail === 0 || e.currentTarget.dataset.lgPressHit !== '0') onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>); }}
      render={(props) => (
        <Glass {...glass} {...(props as GlassProps)} data-lg-ring="inside" data-lg-button={standalone ? '' : undefined} interactive disabled={disabled} {...shape} variant={variant === 'clear' ? 'clear' : 'regular'} prominent={variant === 'prominent'}
          tint={variant === 'prominent' ? tint : undefined}
          style={{display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'content-box', padding: `${spec.v}px ${spec.h}px`,
            fontSize: spec.font, fontWeight: 400, lineHeight: `${line}px`, textAlign: 'center', userSelect: 'none', ...style}}>
          {label}
        </Glass>
      )} />
  );
}
