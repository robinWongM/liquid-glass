import {createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type RefObject} from 'react';
import {GlassRenderer, htmlInCanvasSupported, layoutBox, type GlassContainerRecord, type GlassMotion, type GlassRecord} from './renderer';
import {containerMorph, Morph, type ContainerAnimation, type Entry, type MorphHost, type MorphSettings, type Place} from './morph';
import {paletteVars, toneCSS, type GlassTint, type Tone} from './palette';
import type {LensFrame} from './lensGPU';
import {hasIconFallback, IconFallback} from './iconFallback';
import {IOS26_5, type Platform} from './platform/index.ts';
import {resolvePlatform} from './platform/derive.ts';
import type {PageSwitch, PlatformInput} from './platform/types.ts';
export {IOS26_5, IOS26_5_TINTED, IOS27_2, ios27_2TintAmount, derivePlatform, type Platform} from './platform/index.ts';
import './glass.css';
import {present} from './frame';

class Registry {
  root: HTMLElement | null = null;
  records = new Set<GlassRecord>();
  renderer: GlassRenderer | null = null;
  dark = false;
  platform: Platform = IOS26_5;
  invalidate() {
    this.renderer?.invalidate();
  }
  glasses = (): GlassRecord[] => [...this.records];
  resizeListeners = new Set<() => void>();
}

/** Named bitmap icons for `<GlassRoot iconSet>`: each entry a mask image (`file`, served under `base`) with its frame in CSS px, keyed `symbol:<name>|<size>` or `symbol:<name>|<size>|<variant>`; `scale` is the device px per CSS px the images were made at. */
export interface IconSet {
  base: string;
  scale: number;
  entries: Record<string, {file: string; frame: [number, number]; layer?: [number, number]; size: [number, number]; titleOffset?: number; lone?: [number, number]; loneHost?: number; cell?: [number, number]; shapes?: {x: number; y: number; rule: string; d: string}[];
    raw?: number;
    center?: number;
    scale?: number;
    label?: number; host?: number}>;
}

const RegistryCtx = createContext<Registry | null>(null);
const EnvCtx = createContext<{dark: boolean; platform: Platform; iconSet: IconSet | null; dpr: number} | null>(null);
const MaterialCtx = createContext<Platform | null>(null);

function subscribeDpr(onChange: () => void) {
  if (typeof window === 'undefined') return () => {};
  let mq: MediaQueryList | null = null;
  const watch = () => {
    mq?.removeEventListener('change', onMq);
    mq = typeof matchMedia === 'function' ? matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`) : null;
    mq?.addEventListener('change', onMq);
  };
  const onMq = () => { watch(); onChange(); };
  watch();
  addEventListener('resize', onChange);
  return () => { mq?.removeEventListener('change', onMq); removeEventListener('resize', onChange); };
}
const readDpr = () => (typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 3);
const serverDpr = () => 3;
const drawable = {drawable: ''} as Record<string, string>;

const cssVars = (scheme: 'light' | 'dark') => Object.entries(paletteVars(scheme)).map(([k, v]) => `${k}:${v}`).join(';');

let paletteInjected = false;
function injectPaletteStyle() {
  if (paletteInjected || typeof document === 'undefined') return;
  paletteInjected = true;
  const s = document.createElement('style');
  s.textContent = `.lg-glass{${cssVars('light')};color:var(--lg-label)}`;
  document.head.append(s);
}

/** Props of `GlassRoot`. */
export interface GlassRootProps {
  /** The page: ordinary DOM, drawn into the root's canvas with the glass over it. */
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
  /** Dark appearance: the glass's material and labels for a dark page. Default false. */
  dark?: boolean;
  /** Bitmap icons by name: a string `icon` on a button, bar item, menu row or tab draws its entry, and the library's own chrome (back chevron, search, checkmarks) uses it when it has the icon, Material Symbols otherwise. */
  iconSet?: IconSet;
  /** Rendered instead where the glass can't run (no HTML-in-Canvas or WebGPU, or no GPU device). Default nothing. */
  unsupported?: ReactNode;
  /** Defaults to `IOS26_5`. Use `IOS26_5_TINTED` for Tinted, or try the experimental
   *  `IOS27_2` and `ios27_2TintAmount(amount)` profiles. Customize a profile with `derivePlatform`. */
  platform?: PlatformInput;
  /** Live glass tint on iOS 27.2, clamped to 0–1. Omit to use the platform's tint (0.5 on IOS27_2).
   *  Nested roots inherit it unless they specify their own platform or amount. Ignored on iOS 26.5. */
  tintAmount?: number;
  /** Called once, when the root has drawn its first frame (its page and glass on screen): the moment to take away a loading screen. Not called where the glass can't run (`unsupported`). */
  onFirstFrame?: () => void;
  /** SwiftUI's horizontal size class: 'compact' (a phone's: a tab bar at the bottom, a sheet attached to the bottom edge) or 'regular' (an iPad's: a tab bar at the top, a sheet floating as a form). Default from the root's own width, regular from 668 CSS px (as an iPad window's); nested roots inherit their parent's. */
  horizontalSizeClass?: SizeClass;
  /** Continuous corner radius in CSS px for a nested `<GlassRoot>` (`number` for all four corners or `[tl, tr, br, bl]`): composited into its enclosing `<GlassRoot>` with continuous (superellipse) corners. */
  radius?: number | [number, number, number, number];
  /** The device's metrics, switchable as `dark` and `platform` are: 'phone' (default: an iPhone's) or 'pad' (an iPad's: bars 10 from the edges and
   *  44 high, the push card's corners 30, menus 224 wide with 38 pt rows, the confirmation popover 288 wide, a context menu's placement and dim, the
   *  presentations' default safe area, a page's search field in its navigation bar). Independent of the size class, which follows the width: a narrow iPad window is compact with the iPad's
   *  metrics. Nested roots inherit their parent's. */
  idiom?: Idiom;
}

/** The device whose metrics a root uses (`<GlassRoot idiom>`): UIKit's user interface idiom. */
export type Idiom = 'phone' | 'pad';
const IdiomCtx = createContext<Idiom>('phone');
/** The enclosing `<GlassRoot>`'s idiom ('phone' outside one). */
export function useGlassIdiom(): Idiom {
  return useContext(IdiomCtx);
}
export const SAFE_AREA: Record<Idiom, [number, number, number, number]> = {phone: [62, 0, 34, 0], pad: [0, 0, 25, 0]};
export function useSafeArea(given?: [number, number, number, number]): [number, number, number, number] {
  const idiom = useContext(IdiomCtx), padBottom = useGlassPlatform().padSafeBottom;
  return given ?? (idiom === 'pad' && padBottom !== undefined ? [0, 0, padBottom, 0] : SAFE_AREA[idiom]);
}

const TouchCtx = createContext<'none' | 'pan-y'>('none');
export const TouchPan = TouchCtx.Provider;
export const useTouchAction = () => useContext(TouchCtx);

/** A horizontal size class (`<GlassRoot horizontalSizeClass>`). */
export type SizeClass = 'compact' | 'regular';
const SizeClassCtx = createContext<SizeClass>('regular');
export const REGULAR_WIDTH = 668;
const sizeClassOf = (w: number): SizeClass => (w >= REGULAR_WIDTH ? 'regular' : 'compact');
/** The horizontal size class of the enclosing `<GlassRoot>` ('regular' outside one). */
export function useGlassSizeClass(): SizeClass {
  return useContext(SizeClassCtx);
}
export function useRootResize(active: boolean, onResize: () => void) {
  const registry = useContext(RegistryCtx), cb = useRef(onResize);
  cb.current = onResize;
  useLayoutEffect(() => {
    if (!active || !registry) return;
    const fn = () => cb.current();
    registry.resizeListeners.add(fn);
    return () => { registry.resizeListeners.delete(fn); };
  }, [active, registry]);
}
export function useSwitchPages() {
  const registry = useContext(RegistryCtx);
  return useCallback((host: HTMLElement, spec: PageSwitch, at: number) => registry?.renderer?.switchPages(host, spec, at) ?? null, [registry]);
}
export function useCrossfadeResize() {
  const registry = useContext(RegistryCtx);
  return useCallback((durationMs = 100) => { registry?.renderer?.crossfadeResize(durationMs); }, [registry]);
}

/** Whether this browser can draw the glass (HTML-in-Canvas and WebGPU). A supported browser can still fail to get a GPU device: `<GlassRoot unsupported>` covers both. False on a server. */
export const glassSupported = htmlInCanvasSupported;

const noSubscription = () => () => {};
const onClient = () => true, onServer = () => false;

/** The root of a page (or an embedded screen, when nested inside another `<GlassRoot>`) with glass: a canvas the size of its box that the browser draws the subtree into (HTML-in-Canvas), every `<Glass>` inside drawn over it by WebGPU. Nested `<GlassRoot>`s render offscreen on the shared GPUDevice and are composited directly by their parent root, isolating layout, caching, portals and appearance. Renders on the client only: on a server, and in the hydration's first pass, an empty box with its `className` and `style`. */
export function GlassRoot(props: GlassRootProps) {
  const parentRegistry = useContext(RegistryCtx), parentEnv = useContext(EnvCtx), inheritedSizeClass = useContext(SizeClassCtx), inheritedIdiom = useContext(IdiomCtx);
  const {children, style, className, unsupported = null, onFirstFrame, radius} = props;
  const dark = props.dark ?? parentEnv?.dark ?? false;
  const input = props.platform ?? parentEnv?.platform ?? IOS26_5;
  const platform = useMemo(() => resolvePlatform(input), [input]);
  const parentMaterial = useContext(MaterialCtx);
  const {tintAmount} = props;
  const inherited = props.platform === undefined && tintAmount === undefined ? parentMaterial : null;
  const material = useMemo(() => tintAmount === undefined ? inherited ?? platform
    : platform.withTintAmount?.(platform, tintAmount) ?? platform, [platform, inherited, tintAmount]);
  const iconSet = props.iconSet ?? parentEnv?.iconSet ?? null;
  const ownDpr = useSyncExternalStore(parentEnv ? noSubscription : subscribeDpr, readDpr, serverDpr);
  const dpr = parentEnv?.dpr ?? ownDpr;
  const [ownClass, setOwnClass] = useState<SizeClass>(() => sizeClassOf(typeof style?.width === 'number' ? style.width : typeof innerWidth === 'number' ? innerWidth : 1024));
  const horizontalSizeClass = props.horizontalSizeClass ?? (parentRegistry ? inheritedSizeClass : ownClass);
  const idiom = props.idiom ?? inheritedIdiom;
  const firstFrame = useRef(onFirstFrame);
  firstFrame.current = onFirstFrame;
  const [registry] = useState(() => new Registry());
  const isClient = useSyncExternalStore(noSubscription, onClient, onServer);
  const [failed, setFailed] = useState(() => !htmlInCanvasSupported());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const envValue = useMemo(() => ({dark, platform, iconSet, dpr}), [dark, platform, iconSet, dpr]);
  useLayoutEffect(() => {
    registry.dark = dark;
    registry.platform = material;
    registry.invalidate();
  }, [dark, material, dpr, registry]);

  useLayoutEffect(() => {
    if (!parentRegistry || failed || !isClient) return;
    const r: GlassRecord = {el: canvasRef.current!, kind: 'root', child: () => registry.renderer, radius: 0, variant: 'regular', interactive: false};
    parentRegistry.records.add(r);
    parentRegistry.invalidate();
    return () => {
      parentRegistry.records.delete(r);
      parentRegistry.invalidate();
    };
  }, [parentRegistry, failed, isClient, registry]);

  useLayoutEffect(() => {
    registry.root = rootRef.current;
    if (failed || !isClient) return;
    const canvas = canvasRef.current!;
    canvas.setAttribute('layoutsubtree', '');
    canvas.setAttribute('content', 'drawable');
    let cancelled = false;
    GlassRenderer.create(canvas, {
      root: () => registry.root, glasses: registry.glasses, dark: () => registry.dark, platform: () => registry.platform,
      drawn: () => firstFrame.current?.(),
      nested: parentRegistry ? {onRender: () => parentRegistry.invalidate()} : undefined,
    })
      .then((r) => {
        if (cancelled) return r.destroy();
        registry.renderer = r;
        r.invalidate();
        parentRegistry?.invalidate();
      })
      .catch((error) => {
        console.error('[glass] no renderer:', error);
        if (!cancelled) setFailed(true);
      });
    let lastW = canvas.offsetWidth, lastH = canvas.offsetHeight;
    const sized = () => setOwnClass(sizeClassOf(canvas.offsetWidth));
    sized();
    const ro = new ResizeObserver(() => {
      sized();
      const w = canvas.offsetWidth, h = canvas.offsetHeight;
      if (w !== lastW || h !== lastH) { lastW = w; lastH = h; for (const fn of registry.resizeListeners) fn(); }
      registry.invalidate();
    });
    ro.observe(canvas);
    return () => {
      cancelled = true;
      ro.disconnect();
      registry.renderer?.destroy();
      registry.renderer = null;
    };
  }, [failed, isClient, registry, parentRegistry]);

  injectPaletteStyle();
  if (failed) return <>{unsupported}</>;

  const clipRound = radius === undefined ? undefined : Array.isArray(radius) ? radius.join(' ') : `${radius} ${radius} ${radius} ${radius}`;
  const page = (
    <div ref={rootRef} {...drawable} className={className} style={{position: 'relative', width: '100%', height: '100%', overflow: 'hidden', '--lg-focus-ring': `rgb(${platform.palette.systemColors.blue[dark ? 'dark' : 'light'].join(' ')})`} as CSSProperties}>
      <MaterialCtx.Provider value={material}>
        <IdiomCtx.Provider value={idiom}><SizeClassCtx.Provider value={horizontalSizeClass}>{children}</SizeClassCtx.Provider></IdiomCtx.Provider>
      </MaterialCtx.Provider>
    </div>
  );
  return (
    <RegistryCtx.Provider value={registry}>
      <EnvCtx.Provider value={envValue}>
        <canvas ref={canvasRef} {...(parentRegistry ? drawable : undefined)} data-lg-clip-round={clipRound} className="lg-canvas" style={{display: 'block', ...style}}>
          {page}
        </canvas>
      </EnvCtx.Provider>
    </RegistryCtx.Provider>
  );
}

export function useGlassPage(): () => HTMLElement | null {
  const registry = useContext(RegistryCtx);
  return () => registry?.root ?? null;
}

/** The enclosing `<GlassRoot>`'s appearance. */
export function useGlassScheme(): 'light' | 'dark' {
  return useContext(EnvCtx)?.dark ? 'dark' : 'light';
}
/** The enclosing `<GlassRoot>`'s selected platform (`IOS26_5` outside one). A live `tintAmount` affects drawing only. */
export function useGlassPlatform(): Platform {
  return useContext(EnvCtx)?.platform ?? IOS26_5;
}
export function useGlassDpr(): number {
  return useContext(EnvCtx)?.dpr ?? readDpr();
}
export function useGlassPose(): (el: Element | null) => GlassRecord['pose'] | undefined {
  const registry = useContext(RegistryCtx);
  return (el) => { if (el) for (const r of registry?.records ?? []) if (r.el === el) return r.pose; return undefined; };
}

export function useGlassMotion(): (el: Element | null) => GlassMotion | undefined {
  const registry = useContext(RegistryCtx);
  return (el) => { if (el) for (const r of registry?.records ?? []) if (r.el === el) return r.motion; return undefined; };
}

export function useGlassFlexReset(): (el: Element | null) => GlassRecord['pose'] | undefined {
  const registry = useContext(RegistryCtx);
  return (el) => {
    if (el) for (const r of registry?.records ?? []) if (r.el === el) {
      const p = r.pose;
      r.pressGate = undefined; r.glowFlex = undefined; r.flex = undefined; r.pose = undefined;
      registry?.invalidate();
      return p;
    }
    return undefined;
  };
}

export function useGlassMenuSourceScale(): (el: Element | null) => number {
  const registry = useContext(RegistryCtx);
  return (el) => {
    const r = el && registry ? [...registry.records].find((q) => q.el === el) : undefined, root = registry?.root;
    return r && root && registry?.renderer ? registry.renderer.menuSourceScale(r, root as HTMLElement) : 1;
  };
}

export function useGlassMenuAnchorScale(): (el: Element | null) => number {
  const registry = useContext(RegistryCtx);
  return (el) => {
    const g = el && registry ? [...registry.records].find((q) => q.el === el) : undefined;
    const root = registry?.root;
    return g?.flex && !g.flex.idle && root && registry?.renderer ? registry.renderer.menuSourceScale(g, root as HTMLElement) : 1;
  };
}

/** A getter for the root element this component draws in (null before it mounts). */
export function useFrameScope(): () => Element | null {
  const registry = useContext(RegistryCtx);
  return () => registry?.root ?? null;
}

export function useGlassInvalidate(): () => void {
  const registry = useContext(RegistryCtx);
  return () => registry?.invalidate();
}

const ContainerCtx = createContext<(GlassContainerRecord & {morph?: Morph; touch?: () => void}) | null>(null);

function placeOf(el: HTMLElement, root: HTMLElement | null): Place | null {
  if (!root || !el.isConnected) return null;
  const b = layoutBox(el, root), cx = b.x + b.w / 2;
  return {cx, cy: b.y + b.h / 2, w: b.w, h: b.h, keys: '', hosts: [{node: el, orig: el, cx, w: b.w}]};
}
function containerHost(registry: Registry, morph: () => Morph): MorphHost {
  const none = () => {};
  return {
    rowItems: false, begin: none, end: none, reset: none, resize: none, leave: none, settled: none,
    items: (el) => [el],
    place: (e) => { const p = placeOf(e.el!, registry.root); return p ?? {cx: 0, cy: 0, w: 1, h: 1}; },
    size() {
      const live = [...morph().entries].filter((e) => !e.leaving && e.el?.isConnected), root = registry.root;
      let a: HTMLElement | null = live[0]?.el?.parentElement ?? null;
      while (a && !live.every((e) => a!.contains(e.el))) a = a.parentElement;
      if (!a || !root || a === root) return [0, 0];
      const b = layoutBox(a, root);
      return [b.w, b.h, b.x, b.y];
    },
    invalidate: () => registry.invalidate(),
    apart: (e, progress) => {
      if (progress === null) delete e.el!.dataset.lgOwnGlass; else e.el!.dataset.lgOwnGlass ??= `apart ${++aparts}`;
      present(e.el!, {glass: progress !== null && progress < 1 ? progress : undefined});
    },
  };
}
let aparts = 0;

/** Props of `GlassContainer`. */
export interface GlassContainerProps {
  /** How close members' edges come before they merge, in CSS px (default 8): facing edges join below about half of it. */
  spacing?: number;
  /** How a change of its members animates: 'default' (springs that morph, merge and split their shapes), a spring `[duration, bounce]` or a curve `{bezier, duration}` for everything, or null for none. */
  animation?: ContainerAnimation;
  /** The default animation's tuning, for the library's own controls. @internal */
  settings?: MorphSettings;
  /** Its `<Glass>` members, anywhere below it. */
  children: ReactNode;
  /** The element whose paint is the members' backdrop. @internal */
  backdrop?: RefObject<HTMLElement | null>;
  /** A container whose union and material are driven per frame by its caller. @internal */
  live?: Omit<GlassContainerRecord, 'backdrop'>;
}

/** Draws its `<Glass>` members as one glass: one backdrop, one adaptive material, their shapes smoothly merged where they come close. It adds no DOM: members keep their own CSS layout. Regular and clear members form separate glasses. */
export function GlassContainer(props: GlassContainerProps) {
  const {spacing = 8, animation = 'default', settings, backdrop, live, children} = props;
  const registry = useContext(RegistryCtx), {morphCloseHop, morphMaterializesApart} = useGlassPlatform(), rules = {closeHop: !!morphCloseHop, apart: !!morphMaterializesApart};
  const [record] = useState<GlassContainerRecord & {morph?: Morph; touch?: () => void}>(() => {
    const r: GlassContainerRecord & {morph?: Morph; touch?: () => void} = {spacing};
    if (animation !== null && registry) {
      const m: Morph = r.morph = new Morph(containerHost(registry, (): Morph => m), settings ?? {...containerMorph(spacing), ...rules});
      let queued = false;
      r.touch = () => { if (queued || m.dead) return; queued = true; queueMicrotask(() => { queued = false; m.change(); }); };
    }
    return r;
  });
  if (record.morph) {
    record.morph.animation = animation; record.morph.settings = settings ?? {...containerMorph(spacing), ...rules};
    for (const e of record.morph.entries) if (!e.leaving) e.snap = e.read() ?? e.snap;
  }
  const seen = useRef<{values: string; backdrop: HTMLElement | null | undefined}>({values: '', backdrop: undefined});
  useLayoutEffect(() => {
    if (live) {
      record.menuSource = live.menuSource;
      Object.defineProperty(record, 'spacing', {get: () => live.spacing, configurable: true});
      Object.defineProperty(record, 'gaussian', {get: () => live.gaussian ?? 0, configurable: true});
      Object.defineProperty(record, 'material', {get: () => live.material ?? null, configurable: true});
      Object.defineProperty(record, 'scheme', {get: () => live.scheme ?? null, configurable: true});
      Object.defineProperty(record, 'copies', {get: () => live.copies ?? null, configurable: true});
    } else {
      for (const k of ['spacing', 'gaussian', 'material', 'scheme', 'copies'] as const) if (Object.getOwnPropertyDescriptor(record, k)?.get) delete (record as Partial<typeof record>)[k];
      record.spacing = spacing;
    }
    record.backdrop = backdrop?.current ?? null;
    record.touch?.();
    const now = JSON.stringify([record.spacing, record.gaussian, record.material, record.scheme, record.copies]);
    if (now !== seen.current.values || record.backdrop !== seen.current.backdrop) { seen.current = {values: now, backdrop: record.backdrop}; registry?.invalidate(); }
  });
  useLayoutEffect(() => () => { if (record.morph) record.morph.dead = true; }, [record]);
  return <ContainerCtx.Provider value={record}>{children}</ContainerCtx.Provider>;
}

/** Props of `Glass`, besides a div's. */
export interface GlassProps extends HTMLAttributes<HTMLDivElement> {
  /** Corner radius in CSS px, or 'capsule' (half the shorter side; default), 'circle' (the circle inscribed in the box), 'ellipse' (the box's ellipse) or 'rounded' (a radius that follows the height, as a rounded button's). */
  radius?: number | 'capsule' | 'circle' | 'ellipse' | 'rounded';
  /** With a number `radius`: a radius of their own for the bottom corners. */
  bottomRadius?: number;
  /** Its own shape, SVG path data in the box's CSS px; replaces `radius`. */
  shape?: string;
  /** Whether the material adapts to how bright the content behind it is. Default: glass up to 64 px on its shorter side does, larger glass doesn't. */
  tracksLuma?: boolean;
  /** false: drawn at fractional positions with antialiased edges, not snapped to whole device pixels. */
  snap?: boolean;
  /** Corner curve: 'continuous' (default) or 'circular'. */
  corner?: 'continuous' | 'circular';
  /** 'regular' (default), 'clear' (more transparent, for glass over photos and video), 'sheet' (a sheet's glass: no refraction past its edges) or 'text' (glass in the shape of text: pass the glyphs' outline as `shape`). */
  variant?: 'regular' | 'clear' | 'sheet' | 'text';
  /** A press lifts the glass into a lens: it grows, magnifies and sharpens what is behind it, and follows the finger a little. */
  interactive?: boolean;
  /** Tints the glass: a system colour ('blue', 'red', ...) or `#rrggbb`. */
  tint?: GlassTint;
  /** Prominent glass: filled with the tint (default blue), its label white. */
  prominent?: boolean;
  /** A disabled control's look: its label dimmed; prominent glass turns grey. */
  disabled?: boolean;
  /** A bar item's platter. @internal */
  bar?: boolean;
  /** An animation's transform over the press, updated each frame. @internal */
  motion?: GlassMotion;
  /** In an animated `<GlassContainer>`: an identity that follows this glass across a change, so it morphs from where it was instead of appearing anew. */
  glassId?: string | number;
  /** The scope `glassId` is compared in. */
  namespace?: string;
  /** How it appears and leaves in an animated container: 'matchedGeometry' (default: it grows out of and merges into the glass beside it), 'materialize' (fades in and out where it is) or 'identity' (at once). */
  transition?: 'matchedGeometry' | 'materialize' | 'identity';
  /** The press's behaviour for a menu's panel. @internal */
  flex?: 'menu';
  /** In a container: part of the merged shape only, not of the material's size. @internal */
  shapeOnly?: boolean;
  /** A control's lifted lens, updated each frame. @internal */
  lens?: LensFrame | null;
  /** Members of a `<GlassContainer>` with the same `union` become one shape over their bounding box (the first member's shape, tint and corners). */
  union?: string;
  /** Its element. */
  ref?: Ref<HTMLDivElement>;
}

export function forwardCapturedClick(e: React.MouseEvent<HTMLElement>, from: Element | null) {
  const host = e.currentTarget;
  if (e.target !== host || !from || from === host || !e.isTrusted) return false;
  const control = from.closest('button, a[href], [role="button"], [role="link"], label');
  if (!control || control === host || !host.contains(control) || control.contains(host)) return false;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  if (!under || !control.contains(under)) return false;
  e.stopPropagation(); e.preventDefault();
  const {ctrlKey, metaKey, shiftKey, altKey, button, clientX, clientY, screenX, screenY, detail} = e;
  control.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, composed: true, view: window, ctrlKey, metaKey, shiftKey, altKey, button, clientX, clientY, screenX, screenY, detail}));
  return true;
}

const hasPress = (r: GlassRecord) => !!(r.flex?.active || r.pressGate || r.glowFlex?.active);

function watchButtonPan(el: HTMLElement, pointerId: number, update: (type: 'move' | 'up', point: Touch, time: number) => void) {
  const abort = new AbortController(), options = {passive: true, signal: abort.signal};
  let finger: number | undefined, scrolling = false;
  el.addEventListener('touchstart', e => {
    if (e.touches.length === 1) finger = e.touches[0].identifier;
  }, {...options, once: true});
  const follow = (e: TouchEvent) => {
    const point = Array.from(e.changedTouches).find(t => t.identifier === finger);
    if (!point) return;
    const end = e.type !== 'touchmove';
    if (end) abort.abort();
    if (scrolling) update(end ? 'up' : 'move', point, e.timeStamp);
  };
  el.addEventListener('touchmove', follow, options);
  el.addEventListener('touchend', follow, options);
  el.addEventListener('touchcancel', follow, options);
  return {
    takeOver: (id: number) => scrolling = id === pointerId && finger !== undefined && !abort.signal.aborted,
    stop: () => abort.abort(),
  };
}

/** A piece of glass inside `<GlassRoot>`: lay it out with CSS like any element; it refracts, blurs and tints what is drawn behind it, and its children draw on top of it. */
export function Glass(props: GlassProps) {
  const {radius = 'capsule', bottomRadius, shape, tracksLuma, snap, corner = 'continuous', variant = 'regular', interactive = false, tint, prominent = false, disabled = false, bar = false, flex, shapeOnly, lens, union, motion: given, glassId, namespace, transition = 'matchedGeometry', style, className, children, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture, ref: outer, ...rest} = props;
  const registry = useContext(RegistryCtx);
  if (!registry) throw new Error('<Glass> must be inside <GlassRoot>');
  const container = useContext(ContainerCtx), touchAction = useTouchAction();
  if (union !== undefined && !container) console.warn('[glass] `union` needs a <GlassContainer>; ignored');
  const ref = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback((el: HTMLDivElement | null) => {
    ref.current = el;
    if (typeof outer === 'function') outer(el); else if (outer) (outer as RefObject<HTMLDivElement | null>).current = el;
  }, [outer]);
  const record = useRef<GlassRecord | null>(null);
  const pan = useRef<ReturnType<typeof watchButtonPan> | null>(null);
  const cm = container?.morph, [own] = useState<GlassMotion>(() => ({scale: [1, 1], translation: [0, 0], shape: 1})), motion = given ?? (cm ? own : undefined);
  const member = useRef<Entry | null>(null);
  if (cm && member.current) member.current.snap = member.current.read() ?? member.current.snap;

  useLayoutEffect(() => {
    const r: GlassRecord = {el: ref.current!, kind: 'glass', radius, bottomRadius, shape, tracksLuma, snap, corner, variant, interactive, tint, prominent, disabled, bar, flexVariant: flex, shapeOnly, lens, container, union, motion};
    record.current = r;
    registry.records.add(r);
    const m: Entry | null = cm ? {el: r.el, keys: '', motion: motion!, animated: true, leaving: null, id: glassId, ns: namespace, transition, snap: null, last: null,
      read: () => placeOf(r.el, registry.root)} : null;
    member.current = m;
    if (m) cm!.entries.add(m);
    return () => {
      pan.current?.stop();
      registry.records.delete(r);
      if (m) {
        cm!.entries.delete(m);
        const b = m.snap ?? m.last, root = registry.root;
        if (!cm!.dead && cm!.animation !== null && b && root) {
          const el = r.el.cloneNode(true) as HTMLElement;
          el.setAttribute('aria-hidden', 'true'); el.removeAttribute('id');
          Object.assign(el.style, {position: 'absolute', left: `${b.cx - b.w / 2}px`, top: `${b.cy - b.h / 2}px`, width: `${b.w}px`, height: `${b.h}px`, margin: '0', boxSizing: 'border-box', pointerEvents: 'none', clipPath: ''});
          root.appendChild(el);
          const gr: GlassRecord = {...r, el};
          registry.records.add(gr);
          const ghost: Entry = {...m, el, snap: b, last: b, read: () => placeOf(el, registry.root),
            leaving: () => { registry.records.delete(gr); el.remove(); cm!.entries.delete(ghost); registry.invalidate(); }};
          cm!.entries.add(ghost);
        }
        container!.touch!();
      }
      registry.invalidate();
    };
  }, [registry]);

  useLayoutEffect(() => {
    const r = record.current! as unknown as Record<string, unknown>, next: Record<string, unknown> = {radius, bottomRadius, shape, tracksLuma, snap, corner, variant, interactive, tint, prominent, disabled, bar, flexVariant: flex, shapeOnly, lens, container, union, motion};
    const changed = Object.keys(next).some((k) => r[k] !== next[k]);
    Object.assign(r, next);
    if (member.current) { Object.assign(member.current, {id: glassId, ns: namespace, transition}); container!.touch!(); }
    if (changed) registry.invalidate();
  });

  const canPress = interactive && (!disabled || bar);
  const touch = (type: 'down' | 'move' | 'up', e: ReactPointerEvent<HTMLDivElement>) => {
    const r = record.current;
    if (!r || !(type === 'down' ? canPress : hasPress(r))) return;
    registry.renderer?.touch(r, type, e.clientX, e.clientY, e.timeStamp);
  };
  const pressed = useRef<number | null>(null);
  const downOn = useRef<Element | null>(null);
  const forwardClick = (e: React.MouseEvent<HTMLDivElement>) => forwardCapturedClick(e, downOn.current);

  return (
    <div
      ref={setRef}
      {...drawable}
      {...rest}
      className={`lg-glass ${className ?? ''}`}
      style={{...(canPress ? {touchAction} : null), ...style}}
      onPointerDown={(e) => {
        if (canPress) { e.currentTarget.setPointerCapture(e.pointerId); pressed.current = e.pointerId; downOn.current = e.target as Element; }
        delete e.currentTarget.dataset.lgHanded;
        touch('down', e);
        if (canPress && e.isPrimary && e.pointerType === 'touch' && touchAction === 'pan-y' && e.currentTarget.hasAttribute('data-lg-button')) {
          const origin: [number, number] = [e.clientX, e.clientY];
          pan.current?.stop();
          pan.current = watchButtonPan(e.currentTarget, e.pointerId, (type, point, time) => {
            const r = record.current;
            if (r && hasPress(r)) registry.renderer?.touch(r, type, point.clientX, point.clientY, time, origin);
          });
        }
        onPointerDown?.(e);
      }}
      onPointerMove={(e) => {
        touch('move', e);
        onPointerMove?.(e);
      }}
      onPointerUp={(e) => {
        if (pressed.current === e.pointerId) pressed.current = null;
        delete e.currentTarget.dataset.lgHanded;
        touch('up', e);
        onPointerUp?.(e);
      }}
      onPointerCancel={(e) => {
        if (pressed.current === e.pointerId) pressed.current = null;
        delete e.currentTarget.dataset.lgHanded;
        if (!pan.current?.takeOver(e.pointerId)) touch('up', e);
        onPointerCancel?.(e);
      }}
      onClickCapture={(e) => { forwardClick(e); rest.onClickCapture?.(e); }}
      onLostPointerCapture={(e) => {
        if (pressed.current === e.pointerId && !('lgHanded' in e.currentTarget.dataset)) { pressed.current = null; touch('up', e); }
        onLostPointerCapture?.(e);
      }}
    >
      <ContainerCtx.Provider value={null}>{children}</ContainerCtx.Provider>
    </div>
  );
}

/** Plain DOM drawn on its own, in paint order, with no glass: content that must sit above a glass that would otherwise cover it, or take the pointer over glass. */
export function GlassLayer({style, className, children, ref: outer, plain = true, ...rest}: HTMLAttributes<HTMLDivElement> & {ref?: Ref<HTMLDivElement>; plain?: boolean}) {
  const registry = useContext(RegistryCtx);
  if (!registry) throw new Error('<GlassLayer> must be inside <GlassRoot>');
  const ref = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback((el: HTMLDivElement | null) => {
    ref.current = el;
    if (typeof outer === 'function') outer(el); else if (outer) (outer as RefObject<HTMLDivElement | null>).current = el;
  }, [outer]);
  useLayoutEffect(() => {
    const r: GlassRecord = {el: ref.current!, kind: 'layer', radius: 0, variant: 'regular', interactive: false};
    registry.records.add(r);
    registry.invalidate();
    return () => {
      registry.records.delete(r);
      registry.invalidate();
    };
  }, [registry]);
  return (
    <div ref={setRef} {...drawable} {...(plain ? {'data-lg-plain': ''} : {})} {...rest} className={className} style={style}>
      {children}
    </div>
  );
}

/** The glass edge of a sheet: iOS's cover sheet while it slides (the lock screen over the Home Screen). An element in paint order: what is drawn before it
 *  is bent inward along its box's border, 30 pt deep, and dispersed at the very edge; what follows is drawn over it, unbent. `radius`: its corners (pt,
 *  continuous; one number or top left, top right, bottom right, bottom left), by default the cover sheet's 62. `amount`: 0 (none: nothing drawn) to 1,
 *  to bring it in as the sheet starts to move. It fills its positioned parent unless `style` places it; put it in a nested `<GlassRoot radius>` of
 *  the same corners to slide the sheet. */
export function GlassEdge({radius = 62, amount = 1, style, className}: {radius?: number | [number, number, number, number]; amount?: number; style?: CSSProperties; className?: string}) {
  const r = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
  return <GlassLayer aria-hidden="true" data-lg-sheet-edge={[...r, Math.max(0, Math.min(1, amount))].join(' ')} className={className} style={{position: 'absolute', inset: 0, pointerEvents: 'none', ...style}} />;
}

/** Text or icons in a palette tone over glass: the element's alpha is its coverage, its colour the tone applied to the glass under it, so it stays legible over anything. */
export function Vibrant({tone, style, className, children, ...rest}: HTMLAttributes<HTMLSpanElement> & {tone: Tone}) {
  const registry = useContext(RegistryCtx);
  if (!registry) throw new Error('<Vibrant> must be inside <GlassRoot>');
  const ref = useRef<HTMLSpanElement>(null);
  const record = useRef<GlassRecord | null>(null);
  useLayoutEffect(() => {
    const r: GlassRecord = {el: ref.current!, kind: 'vibrant', tone, radius: 0, variant: 'regular', interactive: false};
    record.current = r;
    registry.records.add(r);
    registry.invalidate();
    return () => {
      registry.records.delete(r);
      registry.invalidate();
    };
  }, [registry]);
  useLayoutEffect(() => {
    if (!record.current || record.current.tone === tone) return;
    record.current.tone = tone;
    registry.invalidate();
  });
  const color = toneCSS(tone, 'light', true, useGlassPlatform());
  return (
    <span ref={ref} {...drawable} data-lg-tone={tone} {...rest} className={className ? `lg-vibrant ${className}` : 'lg-vibrant'} style={{display: 'inline-block', color, ...style}}>
      {children}
    </span>
  );
}

export function useIconScale() {
  return useContext(EnvCtx)?.iconSet?.scale ?? 3;
}
export function useIcon(name: string, size: number, variant?: string) {
  const env = useContext(EnvCtx);
  return env?.iconSet?.entries[`symbol:${name}|${size}${variant ? `|${variant}` : ''}`] ?? null;
}

export function NamedIcon({name, size = 17, variant, layer, style, className}: {name: string; size?: number; variant?: string; layer?: [number, number]; style?: CSSProperties; className?: string}) {
  const iconSet = useContext(EnvCtx)?.iconSet ?? null, entry = useIcon(name, size, variant), ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const mask = ref.current?.firstElementChild as HTMLElement | null;
    if (!mask || !entry || !iconSet) return;
    const host = ref.current!.closest('.lg-glass, .lg-vibrant, [data-lg-scroll]');
    if (host && !host.matches('[data-lg-scroll]')) {
      mask.dataset.lgGlyphsGpu = `${iconSet.base}${encodeURIComponent(entry.file)}`; mask.dataset.lgEdge = ''; mask.style.visibility = 'hidden';
      if (entry.shapes) mask.dataset.lgShapes = JSON.stringify(entry.shapes);
    }
    else { delete mask.dataset.lgGlyphsGpu; mask.style.visibility = ''; }
  });
  if (!entry || !iconSet) {
    if (hasIconFallback(name, size, variant)) return <IconFallback name={name} size={size} variant={variant} style={style} className={className} />;
    console.warn(`[glass] no icon "${name}" at ${size} pt${variant ? ` (${variant})` : ''} in <GlassRoot iconSet>`);
    return <span className={className} style={{display: 'inline-block', ...style}} />;
  }
  const [w, h] = entry.frame, scale = entry.scale ?? iconSet.scale, url = `${iconSet.base}${encodeURIComponent(entry.file)}`;
  return (
    <span ref={ref} aria-hidden="true" className={className} style={{display: 'inline-block', position: 'relative', flex: 'none', width: w, height: h, ...style}}>
      { }
      <span style={{position: 'absolute', left: 0, top: 0, translate: `${layer?.[0] ?? entry.layer?.[0] ?? 0}px ${layer?.[1] ?? entry.layer?.[1] ?? 0}px`, width: entry.size[0] / scale, height: entry.size[1] / scale, backgroundColor: 'currentColor', pointerEvents: 'none',
        maskImage: `url("${url}")`, maskSize: `${entry.size[0] / scale}px ${entry.size[1] / scale}px`, maskRepeat: 'no-repeat'}} />
    </span>
  );
}
