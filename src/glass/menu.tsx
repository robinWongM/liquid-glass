import {createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useFloating, useInteractions, useListNavigation, useTypeahead} from '@floating-ui/react';
import {addTicker, commit, eventTime, frameLoop, frameNow, lastFrameTime, present} from './frame';
import {MenuListUpdate} from './menuUpdate';
import {Flex} from './motion/flex.js';
import {MenuPressDisplay, MenuPressLift, menuSourceContact, menuContinuationDelay, menuUpdatePasses, menuWindowDelay, menuTrackingOrigin, pressedMenuOrigin,
  type PressScale} from './menuPress';
import {advanceFluid, fluidSpring} from './motion/spring';
import {decelerate, menuPan, rubberBand, unrubberBand} from './scrollPhysics';
import {Button, useButtonTracks, type ButtonProps} from './button';
import type {PressHighlight} from './highlight';
import {Glass, GlassContainer, GlassLayer, NamedIcon, useFrameScope, useGlassDpr, useGlassIdiom, useGlassInvalidate, useGlassPage, useGlassMenuAnchorScale, useGlassMenuSourceScale, useGlassPlatform, useGlassScheme, useGlassSizeClass, useRootResize, TouchPan, useIcon, Vibrant, type Idiom, useSafeArea} from './react';
import {layoutBox, layoutPoint, windowPoint} from './renderer';
import type {GlassContainerRecord, GlassMotion} from './renderer';
import {ContextMenuMorph, MenuMorph, menuColorRunning, menuGlowRunning, menuRowRadius, menuSelectionHidden, spring, step, to, type MenuReturnPose, type PanelMorph, type Spring} from './menuMorph';
import {contextUpdates} from './contextTiming';
import {supercircleURL} from './supercircle';
import {fallbackInk, MaterialInk} from './iconFallback';

function HighlightShape({dpr, opacity, shape}: {dpr: number; opacity: number; shape?: (el: HTMLImageElement | null) => void}) {
  const {W, ROW, PAD, HL} = useMetrics();
  return <img alt="" draggable={false} src={supercircleURL(W - 2 * PAD, ROW, HL, dpr)} data-lg-highlight="" style={{display: 'block', width: W - 2 * PAD, height: ROW, opacity}} ref={shape} />;
}
const same = (a: Section[] | null | undefined, b: Section[] | undefined): boolean => !!a === !!b && (!a || a.length === b!.length && a.every((s, i) => s.title === b![i].title && s.items.length === b![i].items.length
  && s.items.every((e, k) => e.part === b![i].items[k].part && same(e.sub, b![i].items[k].sub))));
interface Metrics { W: number; ROW: number; PAD: number; GAP: number; HEADER: number; HEADER_OVERLAP: number; HEADER_TOP: number; HEADER_FONT: number; HEADER_LINE: number;
  INSET: number; CHECK: number; CHECK_X: number; CHECK_FONT: number; ICON: number; ICON_X: number; SECTION_ICON: boolean; TITLE_TOP: number;
  SUB_TITLE: number; MAX_H: number; IND_INSET: number; RADIUS: number; HL: number; SEP: number; FONT: number; LINE: number; CHEVRON: number; SUBMENU: number }
const PHONE: Metrics = {W: 250, ROW: 42, PAD: 10, GAP: 21, HEADER: 121 / 3, HEADER_OVERLAP: 2, HEADER_TOP: 12, HEADER_FONT: 13, HEADER_LINE: 47 / 3,
  INSET: 28, CHECK: 15, CHECK_X: 21, CHECK_FONT: 17, ICON: 36, ICON_X: 40, SECTION_ICON: false, TITLE_TOP: 32 / 3,
  SUB_TITLE: 62, MAX_H: 520, IND_INSET: 33, RADIUS: 32, HL: 21, SEP: 24, FONT: 17, LINE: 61 / 3, CHEVRON: 31, SUBMENU: 0};
const PAD_METRICS: Metrics = {W: 224, ROW: 38, PAD: 8, GAP: 17, HEADER: 34.5, HEADER_OVERLAP: 0, HEADER_TOP: 14, HEADER_FONT: 12, HEADER_LINE: 14.5,
  INSET: 20, CHECK: 12, CHECK_X: 16, CHECK_FONT: 15, ICON: 35, ICON_X: 33, SECTION_ICON: true, TITLE_TOP: 9.5,
  SUB_TITLE: 54, MAX_H: 520, IND_INSET: 27, RADIUS: 26, HL: 18, SEP: 20, FONT: 15, LINE: 18, CHEVRON: 24, SUBMENU: 12};
export const MENU_METRICS: Record<Idiom, Metrics> = {phone: PHONE, pad: PAD_METRICS};
export const menuMetrics = (base: Metrics, sections: Section[] | null): Metrics =>
  base.SUBMENU && sections?.some((s) => s.items.some((e) => e.sub)) ? {...base, W: base.W + base.SUBMENU} : base;
const MetricsCtx = createContext<Metrics | null>(null);
const useMetrics = () => { const given = useContext(MetricsCtx), idiom = useGlassIdiom(); return given ?? MENU_METRICS[idiom]; };

/** Props of `MenuItem`. */
export interface MenuItemProps {
  /** The row's title. */
  children: ReactNode;
  /** Your icon, or an `iconSet` name. */
  icon?: string | ReactNode;
  /** Title and icon in red. */
  destructive?: boolean;
  /** Dimmed; it can't be chosen. */
  disabled?: boolean;
  /** A checkmark when true. Any row with `checked` set gives the menu a checkmark column. */
  checked?: boolean;
  /** Called when the row is chosen. */
  onSelect?: () => void;
}
type Part = ItemPart | {kind: 'section'; title?: string} | {kind: 'end'} | {kind: 'divider'} | {kind: 'subend'};
type ItemPart = {kind: 'item' | 'submenu'; props: MenuItemProps};
type Collection = {parts: Map<Element, Part>; changed: () => void;
  version: () => number; subscribe: (fn: () => void) => () => void; repaint: () => void};
const Collect = createContext<Collection | null>(null);
const MenuDisabled = createContext(false);
function usePart(part: Part) {
  const c = useContext(Collect), ref = useRef<HTMLSpanElement>(null);
  if (useContext(MenuDisabled) && (part.kind === 'item' || part.kind === 'submenu')) {
    part = {...part, props: {...part.props, disabled: true}};
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!c || !el) return;
    c.parts.set(el, {...part}); c.changed();
    return () => { c.parts.delete(el); c.changed(); };
  }, [c]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!c || !el) return;
    const was = c.parts.get(el);
    if (!was) return;
    if (was.kind !== part.kind || (part.kind === 'section' && was.kind === 'section' && part.title !== was.title)) {
      c.parts.set(el, {...part});
      c.changed();
    } else if ((part.kind === 'item' || part.kind === 'submenu') && (was.kind === 'item' || was.kind === 'submenu')) {
      const prev = was.props, next = part.props;
      Object.assign(was, part);
      if (prev.children !== next.children || prev.icon !== next.icon || prev.destructive !== next.destructive ||
          prev.disabled !== next.disabled || prev.checked !== next.checked) c.repaint();
    }
  });
  return c ? <span ref={ref} data-menu-part="" /> : null;
}
/** A row of a menu. */
export function MenuItem(props: MenuItemProps) { return usePart({kind: 'item', props}); }
function SectionMark({title, end}: {title?: string; end?: boolean}) { return usePart(end ? {kind: 'end'} : {kind: 'section', title}); }
/** A group of rows, with an optional title. */
export function MenuSection({title, children}: {title?: string; children: ReactNode}) { return <><SectionMark title={title} />{children}<SectionMark end /></>; }
/** A break between groups of rows. */
export function MenuDivider() { return usePart({kind: 'divider'}); }
/** Props of `MenuSubmenu`. */
export interface MenuSubmenuProps {
  /** The row's title. */
  title: ReactNode;
  /** Your icon, or an `iconSet` name. */
  icon?: string | ReactNode;
  /** Dimmed; it can't be opened. */
  disabled?: boolean;
  /** Its rows. */
  children: ReactNode;
}
function SubmenuMark({title, icon, disabled}: Omit<MenuSubmenuProps, 'children'>) { return usePart({kind: 'submenu', props: {children: title, icon, disabled}}); }
function SubmenuEnd() { return usePart({kind: 'subend'}); }
/** A row with a chevron that opens its own rows in a panel over the menu; a tap on its title row, or on the menu behind, goes back. */
export function MenuSubmenu({children, ...row}: MenuSubmenuProps) { return <><SubmenuMark {...row} />{children}<SubmenuEnd /></>; }

type Entry = {part: ItemPart; sub?: Section[]};
type Section = {title?: string; items: Entry[]};
export type Handoff = {at: [number, number]; pointerId: number; pointerType: string; taken?: boolean; gone?: boolean};
function sectionsOf(box: Element, parts: Map<Element, Part>, omitEmpty: boolean): Section[] {
  const list = [...box.querySelectorAll('[data-menu-part]')].map((el) => parts.get(el)).filter((p): p is Part => !!p);
  let i = 0;
  const parse = (): Section[] => {
    const out: Section[] = [];
    let open: Section | null = null;
    while (i < list.length) {
      const p = list[i++];
      if (p.kind === 'subend') break;
      if (p.kind === 'section') out.push(open = {title: p.title, items: []});
      else if (p.kind === 'end' || p.kind === 'divider') open = null;
      else {
        const sub = p.kind === 'submenu' ? parse() : undefined;
        if (omitEmpty && sub && !sub.length) continue;
        if (!open) out.push(open = {items: []});
        open.items.push({part: p, sub});
      }
    }
    return out.filter((s) => s.items.length);
  };
  return parse();
}

type Laid = {rows: {item: Entry; y: number; sectionIcon: boolean}[]; headers: {title: string; y: number}[]; separators: number[]; height: number; view: number};
function layout(m: Metrics, sections: Section[], reversed: boolean, titled = false): Laid {
  const {ROW, PAD, GAP, HEADER, HEADER_OVERLAP, SUB_TITLE, MAX_H} = m;
  const list = reversed ? [...sections].reverse().map((s) => ({...s, items: [...s.items].reverse()})) : sections;
  const out: Laid = {rows: [], headers: [], separators: [], height: 0, view: 0};
  let y = titled ? SUB_TITLE - PAD : 0;
  list.forEach((s, k) => {
    if (k || titled) { if (!titled || k) out.separators.push(y + PAD); y += s.title ? PAD + 1 : titled && !k ? GAP - 1 : GAP; } else if (!s.title) y = PAD;
    if (s.title) { out.headers.push({title: s.title, y}); y += HEADER - HEADER_OVERLAP; }
    const sectionIcon = s.items.some((e) => e.part.props.icon != null);
    for (const item of s.items) { out.rows.push({item, y, sectionIcon}); y += ROW; }
  });
  out.height = y + PAD; out.view = Math.min(out.height, MAX_H);
  return out;
}

/** Props of `Menu`, besides `Button`'s (its button). */
export interface MenuProps extends Omit<ButtonProps, 'children' | 'onClick'> {
  /** The button's title. */
  label: ReactNode;
  /** The rows: `<MenuItem>`, `<MenuSection>`, `<MenuDivider>`, `<MenuSubmenu>`. */
  children: ReactNode;
  /** Open, controlled; without it the menu keeps its own state. */
  open?: boolean;
  /** Called when it opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** The screen's safe area in CSS px, [top, right, bottom, left]: what it presents stays inside it. Default [62, 0, 34, 0], a phone in portrait. */
  safeArea?: [number, number, number, number];
  /** Row order: 'automatic', 'priority' (reversed when the panel opens upward, so the first row stays nearest the button) or 'fixed'. */
  order?: MenuOrder;
}

export type MenuOrder = 'automatic' | 'priority' | 'fixed';
export function reverses(order: MenuOrder, source: Element): boolean {
  return order === 'automatic' ? !hasScrollAncestor(source) : order === 'priority';
}

function hasScrollAncestor(source: Element | null) {
  for (let e = source?.parentElement; e; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (/auto|scroll/.test(s.overflowY + ' ' + s.overflowX)) return true;
  }
  return false;
}

function watchMenuPan(el: HTMLElement | null, g: {timer?: number; handoff?: Handoff},
    press: {up(x: number, y: number): void; cancel(): void}) {
  const host = el?.closest<HTMLElement>('[data-lg-scroll]');
  if (!el || !host) return;
  let panId: number | undefined;
  const move = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    if (g.handoff || host.scrollHeight <= host.clientHeight) {
      if (e.cancelable) e.preventDefault();
    } else if (g.timer === undefined && !e.defaultPrevented) {
      panId ??= e.touches[0].identifier;
    }
  };
  const finish = (e: TouchEvent) => {
    const finger = e.changedTouches[0];
    if (e.type === 'touchcancel') press.cancel();
    else if (finger?.identifier === panId && panId !== undefined) press.up(finger.clientX, finger.clientY);
  };
  el.addEventListener('touchmove', move, {passive: false});
  el.addEventListener('touchend', finish);
  el.addEventListener('touchcancel', finish);
  return {
    tracking: () => panId !== undefined,
    off() {
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', finish);
      el.removeEventListener('touchcancel', finish);
    },
  };
}

/** A glass button that opens a menu: a glass panel placed against the button, inside the safe area. Rows: `<MenuItem>`, grouped by `<MenuSection>` or split by `<MenuDivider>`; `<MenuSubmenu>` nests. */
export function Menu(props: MenuProps) {
  const {label, children, open, onOpenChange, safeArea, order, ...button} = props;
  const anchor = useRef<HTMLSpanElement>(null), glassEl = () => anchor.current?.firstElementChild as HTMLElement | null;
  const phone = useGlassIdiom() === 'phone', platform = useGlassPlatform();
  const disabled = phone && !!platform.menuRootRequery && !!button.disabled;
  const m = useMenuPresenter({children: <MenuDisabled.Provider value={disabled}>{children}</MenuDisabled.Provider>,
    open, onOpenChange, safeArea, order, sourceDisabled: disabled, source: glassEl, target: glassEl, content: false,
    copy: (motion) => <Button {...button} style={{...button.style, position: 'static', margin: 0}} motion={motion} shapeOnly tabIndex={-1} aria-hidden>{label}</Button>});
  const {press} = m, buttonTracks = useButtonTracks();
  return (
    <>
      {
}
      <span ref={anchor} data-lg-hidden={m.shown ? '' : undefined} data-lg-portal={m.shown && m.morphing ? m.portalKey : undefined}
        style={{display: 'contents', visibility: m.shown && !m.closing && !m.morphing ? 'hidden' : undefined}}>
        <Button {...button} menuTrigger data-lg-menu-disabled={disabled ? '' : undefined} aria-haspopup="menu" aria-expanded={m.open} onPointerDown={(e) => { button.onPointerDown?.(e); if (!button.disabled && e.isPrimary) press.down(e, buttonTracks); }}
          onClick={(e) => { if (e.detail === 0) { if (m.open) m.set(false); else m.openByKey('first'); } }}
          onKeyDown={(e) => { button.onKeyDown?.(e); if (!m.open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); m.openByKey(e.key === 'ArrowUp' ? 'last' : 'first'); } }}>{label}</Button>
      </span>
      {m.nodes}
    </>
  );
}

export type MenuSource = {source: () => HTMLElement | null; target: () => HTMLElement | null; copy: (motion: GlassMotion, rect: {w: number; h: number}) => ReactNode; content: boolean;
  labelHeight?: () => number;
  scheme?: () => 'light' | 'dark' | undefined};

type TriggerPose = Pick<MenuPressLift, 'anchor' | 'scale'>;
type TriggerMotion = {read(touch?: number): TriggerPose | undefined; disable(): void};
export function useMenuPresenter({children, open: given, onOpenChange, safeArea: safeAreaGiven, order = 'automatic', sourceDisabled, source, target, copy, content, labelHeight, scheme, trailingEdge, context}: MenuSource &
  {children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; safeArea?: [number, number, number, number]; order?: MenuOrder;
   sourceDisabled?: boolean;
   trailingEdge?: boolean;
   context?: {place: (source: {x: number; y: number; w: number; h: number}, h: number, w: number) => {x: number; y: number; up: boolean}}}) {
  const safeArea = useSafeArea(safeAreaGiven);
  const page = useGlassPage(), rootScheme = useGlassScheme(), sizeClass = useGlassSizeClass();
  const platform = useGlassPlatform(), menuSourceScale = useGlassMenuSourceScale(), menuAnchorScale = useGlassMenuAnchorScale();
  const idiomNow = useGlassIdiom(), omitEmpty = !!platform.menuRootRequery && idiomNow === 'phone' && !content && !context;
  const box = useRef<HTMLSpanElement>(null), [collected, setSections] = useState<Section[] | null>(null);
  const [own, setOwn] = useState(false), requested = given ?? own;
  const empty = omitEmpty && collected?.length === 0, open = requested && !empty;
  const last = useRef<Section[] | null>(null), sections = empty ? last.current : collected;
  const prune = useRef(omitEmpty), notified = useRef(false);
  const set = (v: boolean) => {
    if (v && empty) return;
    if (given === undefined) setOwn(v);
    onOpenChange?.(v);
  };
  const keyOpen = useRef<'first' | 'last' | null>(null);
  const openByKey = (row: 'first' | 'last') => { if (!empty) { keyOpen.current = row; set(true); } };
  const [place, setPlace] = useState<{x: number; y: number; up: boolean; reversed: boolean; align: number; bounds: {w: number; h: number; top: number; bottom: number}; button: {x: number; y: number; w: number; h: number}; scheme?: 'light' | 'dark'; rootScheme: 'light' | 'dark'} | null>(null);
  const morph = useRef<PanelMorph | null>(null), [closing, setClosing] = useState(false), [, poke] = useState(0);
  const portalKey = useId(), [morphing, setMorphing] = useState(false);
  const dpr = useGlassDpr();
  const M = menuMetrics(useMetrics(), sections), {W} = M;
  const [collection] = useState<Collection>(() => {
    const listeners = new Set<() => void>();
    let queued = false, revision = 0;
    const c: Collection = {parts: new Map(),
      version: () => revision,
      subscribe: fn => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      repaint: () => { revision++; for (const notify of listeners) notify(); },
      changed: () => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => { queued = false; if (!box.current) return; const next = sectionsOf(box.current, c.parts, prune.current); setSections((was) => same(was, next) ? was : next); });
      }};
    return c;
  });
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const observer = new MutationObserver(collection.changed);
    observer.observe(box.current, {childList: true, subtree: true});
    return () => observer.disconnect();
  }, [open, collection]);
  useLayoutEffect(() => {
    prune.current = omitEmpty;
    if (!box.current) return;
    const next = sectionsOf(box.current, collection.parts, omitEmpty);
    if (!same(collected, next)) setSections(next);
  });
  const anchorPress = useRef<PressScale>([1, 1]);
  const scope = useFrameScope();
  const previewPress = useRef<PressScale | undefined>(undefined);
  const release = useRef<{held: number; lift?: TriggerPose} | null>(null);
  const gesture = useRef<{at: [number, number]; validAt: (x: number, y: number, lift?: boolean) => boolean; timer?: number; handoff?: Handoff; motion?: TriggerMotion; off: () => void} | null>(null);
  useLayoutEffect(() => {
    const g = gesture.current;
    if (sourceDisabled && g?.timer !== undefined && !g.handoff) g.motion?.disable();
  }, [sourceDisabled]);
  const glassEl = source;
  const onButton = (x: number, y: number) => { const r = target()?.getBoundingClientRect(); return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  const press = {
    down({clientX: x, clientY: y, pointerId, pointerType}: React.PointerEvent, tracks: PressHighlight['tracks']) {
      clearTimeout(gesture.current?.timer); gesture.current?.off();
      release.current = null;
      if (empty) { gesture.current = null; return; }
      const began = platform.menuAnchorPress && !content && !context ? frameNow() : undefined;
      const localPoint = (cx: number, cy: number) => {
        const r = platform.menuProjectHold && pointerType === 'touch' ? target()?.getBoundingClientRect() : undefined;
        return r?.width && r.height ? [(cx - r.left) / r.width, (cy - r.top) / r.height] : undefined;
      };
      let local = localPoint(x, y);
      const peers = platform.menuContactGroups && idiomNow === 'phone' && pointerType === 'touch' && !content && !context
        ? new Map<number, boolean>() : undefined;
      let lastPeerEnd: number | undefined;
      const events = ['pointermove', 'pointerup', 'pointercancel'];
      if (peers) events.push('pointerdown');
      const on = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) {
          if (!peers || e.pointerType !== 'touch' || gesture.current?.handoff) return;
          if (e.type === 'pointerdown') {
            const trigger = target();
            peers.set(e.pointerId, !!trigger && e.composedPath().includes(trigger));
          } else if (e.type !== 'pointermove' && peers.has(e.pointerId)) {
            const inside = peers.get(e.pointerId);
            peers.delete(e.pointerId);
            lastPeerEnd = e.timeStamp;
            if (inside) press.cancel();
          }
          return;
        }
        if (e.type === 'pointerup' && !gesture.current?.handoff && lastPeerEnd === e.timeStamp) { press.cancel(); return; }
        if (e.type === 'pointermove') {
          if (gesture.current?.timer !== undefined && !gesture.current.handoff) local = localPoint(e.clientX, e.clientY);
          press.move(e.clientX, e.clientY);
        }
        else if (e.type === 'pointerup') press.up(e.clientX, e.clientY, began,
          pointerType === 'touch' ? eventTime(e) / 1000 : undefined);
        else if (e.type === 'pointercancel' && !pan?.tracking()) press.cancel();
      };
      const root = page(), element = began !== undefined && glassEl();
      let motion: TriggerMotion | undefined;
      let stop: (() => void) | undefined;
      if (element && root && began !== undefined) {
        const lift = new MenuPressLift(layoutBox(element, root), dpr, platform);
        const stamp = (fallback: number) => {
          const time = document.timeline.currentTime;
          return (typeof time === 'number' ? time : fallback) / 1000;
        };
        const last = lastFrameTime(), layout = platform.pressGate?.menuLayout;
        const activity = layout !== undefined
          ? {lastFrame: last === undefined ? undefined : last / 1000, layout} : undefined;
        const driver = new MenuPressDisplay(lift, began / 1000, stamp(began), activity);
        motion = {
          disable: () => driver.remove(),
          read: touch => driver.release(touch),
        };
        stop = addTicker(now => {
          if (g.timer === undefined || g.handoff) return false;
          driver.tick(stamp(now));
          return true;
        }, scope);
      }
      const interrupted = () => {
        if (!document.hidden || gesture.current !== g) return;
        press.cancel();
        if (!g.handoff?.taken) target()?.dispatchEvent(new PointerEvent('pointercancel', {
          bubbles: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: g.at[0], clientY: g.at[1],
        }));
      };
      document.addEventListener('visibilitychange', interrupted);
      const off = () => {
        stop?.();
        document.removeEventListener('visibilitychange', interrupted);
        for (const t of events) removeEventListener(t, on as EventListener, true);
        pan?.off();
      };
      for (const t of events) addEventListener(t, on as EventListener, true);
      const width = root?.getBoundingClientRect().width;
      const scale = root && width ? root.offsetWidth / width : 1;
      const validAt = (cx: number, cy: number, lift = false) => {
        if (peers?.size) return false;
        const distance = Math.max(Math.abs(cx - x), Math.abs(cy - y)) * scale;
        if (distance > 10) return false;
        if (pointerType !== 'touch') return !lift || onButton(cx, cy);
        const el = target();
        return !!el && tracks(el, cx, cy);
      };
      const g: NonNullable<typeof gesture.current> = {at: [x, y], validAt, motion, off};
      const pan = pointerType === 'touch' ? watchMenuPan(target(), g, press) : undefined;
      const delay = pointerType === 'touch' && hasScrollAncestor(target()) ? 300 : 150;
      g.timer = window.setTimeout(() => {
        if (gesture.current !== g) return;
        const r = local && target()?.getBoundingClientRect();
        const valid = local && r ? validAt(r.left + local[0] * r.width, r.top + local[1] * r.height) : validAt(...g.at);
        if (!valid) { if (local || peers?.size) press.cancel(); return; }
        if (began !== undefined && delay === 150 && g.at[0] === x && g.at[1] === y) {
          const lift = motion?.read();
          if (lift) release.current = {held: (frameNow() - began) / 1000, lift};
        }
        g.handoff = {at: g.at, pointerId, pointerType};
        set(true);
      }, delay);
      gesture.current = g;
    },
    move(x: number, y: number) {
      const g = gesture.current; if (!g) return;
      g.at = [x, y];
      if (g.handoff) { g.handoff.at = g.at; return; }
      if (g.timer !== undefined && !g.validAt(x, y)) { clearTimeout(g.timer); g.timer = undefined; }
    },
    up(x: number, y: number, began?: number, touch?: number) {
      const g = gesture.current; if (!g) return;
      gesture.current = null; clearTimeout(g.timer); g.off();
      if (g.handoff) { g.handoff.gone = true; return; }
      if (g.validAt(x, y, true)) {
        if (began !== undefined && g.timer !== undefined) release.current = {held: (frameNow() - began) / 1000, lift: g.motion?.read(touch)};
        set(true);
      }
    },
    cancel() { const g = gesture.current; if (!g) return; gesture.current = null; clearTimeout(g.timer); g.off(); if (g.handoff) g.handoff.gone = true; },
  };
  useLayoutEffect(() => () => { clearTimeout(gesture.current?.timer); gesture.current?.off(); }, []);
  const heldOutside = useRef<Handoff | null>(null);
  const presentHeld = (h: Handoff) => { heldOutside.current = h; set(true); };
  const px = (v: number) => Math.floor(v * dpr + .5 + dpr / 64) / dpr;
  const below = (b: {y: number; h: number}, H: number, grown: number) => {
    const p = 1 / dpr, frinta = (v: number) => Math.sign(v) * Math.round(Math.abs(v)) , round = (v: number) => frinta(v * dpr) / dpr;
    const n = Math.floor(b.y * dpr + .5 + dpr / 64), top = n * p, k = Math.round(b.h * dpr), hs = platform.heightFromEdges ? (n + k) * p - n * p : k * p, c = top + hs * .5, hp = Math.max(1, Math.floor(hs * dpr) / dpr);
    const preview = round(c + hp * -.5 - grown * hs);
    return round((preview + H * .5) + H * -.5);
  };
  const centred = (b: {x: number; w: number}, W: number, grown: number) => {
    const frinta = (v: number) => Math.sign(v) * Math.round(Math.abs(v)), x = Math.floor(b.x * dpr + .5 + dpr / 64) / dpr, w = Math.round(b.w * dpr) / dpr;
    return frinta(((x + w * .5 - grown * b.w / 2) + W * -.5) * dpr) / dpr;
  };
  useLayoutEffect(() => {
    if (!empty) last.current = collected;
    else {
      if (!morph.current) last.current = null;
      keyOpen.current = null;
      press.cancel();
    }
    if (!empty || !requested) notified.current = false;
    else if (!notified.current) { notified.current = true; set(false); }
  });
  const prevSizeClass = useRef(sizeClass), prevIdiom = useRef(idiomNow);
  useLayoutEffect(() => {
    if (prevSizeClass.current === sizeClass && prevIdiom.current === idiomNow) return;
    prevSizeClass.current = sizeClass; prevIdiom.current = idiomNow;
    clearTimeout(gesture.current?.timer); gesture.current?.off(); gesture.current = null;
    if (open || morph.current || place) {
      morph.current = null;
      setClosing(false);
      setPlace(null);
      if (open) set(false);
    }
  });
  useLayoutEffect(() => {
    const glass = glassEl(), root = page() ?? glass?.closest<HTMLElement>('canvas > [drawable]') ?? null;
    if (!open) {
      release.current = null;
      if (!morph.current) { setPlace(null); return; }
      let changed: ReturnType<typeof layoutBox> | undefined;
      if (place && root && glass && !content && morph.current instanceof MenuMorph) {
        const b = layoutBox(glass, root), old = place.button;
        if (b.w > 0 && b.h > 0 && (b.x !== old.x || b.y !== old.y || b.w !== old.w || b.h !== old.h)) {
          changed = b;
          setPlace({...place, button: b});
        }
      }
      if (morph.current.phase === 'open') {
        const item = content && target();
        const returnItem = item && root ? layoutBox(item, root) : undefined;
        morph.current.go('close', clock(), changed, undefined, returnItem);
        setClosing(true);
      } else if (changed && morph.current instanceof MenuMorph) morph.current.moveButton(changed);
      return;
    }
    if (!root || !glass || !sections) return;
    const b = layoutBox(glass, root), v = layoutBox(root, root), [top, right, bottom, left] = safeArea;
    if (!(b.w > 0 && b.h > 0)) { const f = requestAnimationFrame(() => poke((n) => n + 1)); return () => cancelAnimationFrame(f); }
    const at0 = context ? context.place(b, layout(M, sections, false).view, W) : null;
    const up = at0 ? at0.up : b.y + b.h / 2 >= v.h / 2, reversed = !at0 && up && reverses(order, glass), h = layout(M, sections, reversed).view;
    const own = !at0 && content && platform.menuAnchorPress ? target() : null;
    const of = own ? layoutBox(own, root) : b, c = of.x + of.w / 2;
    const align = at0 ? .5 : trailingEdge ? 1 : Math.abs(c - v.w / 2) <= v.w * 0.05 ? .5 : c < v.w / 2 ? 0 : 1;
    let releaseScale: PressScale | undefined;
    if (!morph.current) {
      const tap = release.current;
      release.current = null;
      const gate = platform.pressGate;
      const supportsLift = platform.menuAnchorPress && !at0 && !content && !keyOpen.current;
      if (supportsLift && tap?.lift) releaseScale = tap.lift.scale;
      else if (tap && supportsLift && gate?.menu !== undefined) {
        const flex = new Flex([b.w, b.h], dpr, undefined, platform);
        flex.down([b.w / 2, b.h / 2], 0, null);
        flex.frame(0, [0, 0]);
        const {target, response, damping} = flex.channels[1];
        const lift = fluidSpring([0], [target - 1], {response, dampingFraction: damping, blendDuration: 0});
        const {held} = tap, hz = 60;
        const age = held < gate.menu + 1 / hz
          ? gate.age + Math.min(0, Math.round(held * hz) - Math.round(gate.menu * hz)) / hz
          : held - 2 / hz;
        const value = 1 + advanceFluid(lift, age).offset[0];
        releaseScale = [value, value];
      }
      previewPress.current = releaseScale;
      if (releaseScale) anchorPress.current = tap?.lift?.anchor ?? releaseScale;
      else {
        const value = supportsLift ? menuAnchorScale(glass) : 1;
        anchorPress.current = [value, value];
      }
    }
    const grown = anchorPress.current[0] - 1;
    const pressed = !at0 && !content && platform.menuAnchorPress && (grown !== 0 || anchorPress.current[1] !== 1)
      ? pressedMenuOrigin(b, anchorPress.current, dpr, W, h, align, up, previewPress.current) : null;
    let x = pressed ? pressed.x : at0 ? at0.x : align === .5 ? (platform.menuAnchorPress ? centred(b, W, grown) : px(c - W / 2)) :
      align === 0 ? px(b.x - grown * b.w) : px(b.x + b.w) - W;
    if (trailingEdge && !at0 && !platform.menuAnchorPress) {
      if (place && place.bounds.w === v.w && place.button.x + place.button.w === b.x + b.w) x = place.x;
      else {
        const pageRect = root.getBoundingClientRect();
        if (pageRect.width > 0) x = px((glass.getBoundingClientRect().right - pageRect.left) * v.w / pageRect.width) - W;
      }
    }
    if (!at0) x = Math.max(Math.max(8, left), Math.min(x, v.w - Math.max(8, right) - W));
    let y = pressed ? pressed.y : at0 ? at0.y : up ? px(b.y + b.h) - h : below(b, h, grown);
    if (!at0) y = Math.max(Math.max(8, top), Math.min(y, v.h - Math.max(8, bottom) - h));
    const button = {x: b.x, y: b.y, w: b.w, h: b.h}, panel = {x, y, w: W, h};
    if (!morph.current || morph.current.phase === 'close') {
      if (!morph.current) {
        const r = content && target()?.getBoundingClientRect(), height = labelHeight?.() ?? 0;
        const pageRect = r && root.getBoundingClientRect();
        const item = r && pageRect && pageRect.width > 0 && pageRect.height > 0 && height > 0 ? {
          x: Math.round((r.left + r.width / 2 - pageRect.left) * v.w / pageRect.width),
          y: Math.round((r.top + r.height / 2 - pageRect.top) * v.h / pageRect.height),
          h: Math.round(height * dpr) / dpr,
        } : undefined;
        morph.current = context ? new ContextMenuMorph(button, panel, M.RADIUS, platform.contextOneMorph) : new MenuMorph(button, panel, dpr, M.RADIUS, item);
        if (platform.menuSourcePress && morph.current instanceof MenuMorph && !content) morph.current.pressFrom(releaseScale?.[0] ?? menuSourceScale(glass), releaseScale?.[1]);
        if (platform.menuOneGlass && morph.current instanceof MenuMorph) morph.current.oneGlass();
      }
      morph.current.go('open', clock(), button, panel);
      setClosing(false);
    } else morph.current.place(button, panel);
    const bounds = {w: v.w, h: v.h, top, bottom};
    setPlace((p) => p && p.x === x && p.y === y && p.up === up && p.reversed === reversed && p.align === align && p.bounds.w === v.w && p.bounds.h === v.h
      && p.button.x === button.x && p.button.y === button.y && p.button.w === button.w && p.button.h === button.h ? p : {x, y, up, reversed, align, bounds, button, scheme: p ? p.scheme : scheme?.(), rootScheme: p ? p.rootScheme : rootScheme});
  });
  const isClosing = closing || (!open && !!morph.current);
  const root = page() ?? glassEl()?.closest<HTMLElement>('canvas > [drawable]') ?? null, shown = !!place && (open || isClosing);
  useRootResize(shown, () => poke((n) => n + 1));
  const panelScheme = place && place.rootScheme === rootScheme ? place.scheme : undefined;
  const nodes = <>
    <Collect.Provider value={collection}><span ref={box} data-lg-collect="" style={{display: 'none'}}>{children}</span></Collect.Provider>
    {
}
    {shown && root && morph.current && sections && createPortal(<div style={{display: 'contents'}} onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onPointerCancel={stop} onClick={stop}><TouchPan value="none"><MetricsCtx.Provider value={M}><Panel collection={collection} sections={sections} {...place!} triggerScale={anchorPress.current} dpr={dpr} morph={morph.current} copy={copy} content={content} scheme={panelScheme}
      close={() => set(false)} gone={() => { morph.current = null; setClosing(false); setPlace(null); }} closing={isClosing}
      held={gesture.current?.handoff ?? heldOutside.current} source={source} target={target} portalKey={portalKey} onMorphing={setMorphing} keyOpen={keyOpen} /></MetricsCtx.Provider></TouchPan></div>, root)}
  </>;
  return {press, presentHeld, open, set, openByKey, shown, closing: isClosing, morphing, portalKey, nodes};
}

const stop = (e: {stopPropagation: () => void}) => e.stopPropagation();

function clock() { return frameNow() / 1000; }

const SUB_GEO = [0.4, 0.85] as const, SUB_EXPAND = [0.2, 1] as const, SUB_BACK = [0.4, 1] as const, SUB_COLLAPSE = [0.5, 1] as const;
const CASC_GEO = [0.32, 0.85] as const, CASC_FADE = [0.25, 1] as const, CASC_SCALE = 0.2, CASC_H0 = 44, CASC_REST = 0.99, CASC_OFFSET = 5;
const SUB_OFFSET = 12, SUB_SCALE = 0.97, SUB_HOVER = 500;
type Rect = {x: number; y: number; w: number; h: number};
type Host = {at: [number, number]; top0: number; left: number; h0: number; a0: [number, number]; top1: number; h1: number; a1y: number; row: number};
type List = {id: number; sections: Section[]; laid: Laid; metrics?: Metrics; cascaded?: boolean; casc?: {x: number; y: number; ax: number; ay: number; h0: number; bh: Spring}; branch?: ItemPart; retainedTitle?: Pick<MenuItemProps, 'children' | 'icon'>; titleLead?: number; parent: number; row: number; frame: Rect; from: Rect;
  refreshable?: boolean; previous?: Laid; rows?: HTMLElement | null; outgoing?: HTMLElement | null; removing?: boolean;
  geo: Spring; expand: Spring; scale: Spring; dim: Spring; leaving: boolean; motion: GlassMotion; scroll?: Scroll; host?: Host; widths?: number; carried?: number; fade?: Spring;
  live?: {spacing: number; gaussian: number; material: {size: [number, number]; progress: number; rim?: number} | null; scheme?: 'light' | 'dark' | null; copies: [number, number] | null};
  el?: HTMLElement | null; content?: HTMLElement | null; parts?: {regular?: HTMLElement | null; bold?: HTMLElement | null; right?: HTMLElement | null; svg?: SVGElement | null; boldIcon?: HTMLElement | null; icon?: HTMLElement | null; hl?: HTMLImageElement | null}};
type PriorList = {obj: List; laid: Laid; frame: Rect; dim: number; parts: ItemPart[]};
function previousList(obj: List): PriorList {
  const {laid, frame} = obj;
  return {obj, frame: {...frame}, dim: obj.dim.value, parts: laid.rows.map(r => r.item.part),
    laid: {...laid, rows: laid.rows.map(r => ({...r, item: {...r.item,
      part: {...r.item.part, props: {...r.item.part.props, onSelect: undefined}}}}))}};
}
function rowsChanged(last: PriorList, obj: List) {
  return last.laid.height !== obj.laid.height || last.parts.length !== obj.laid.rows.length || obj.laid.rows.some(({item: {part}}, i) => {
    const a = last.laid.rows[i].item.part.props, b = part.props;
    return last.parts[i] !== part || !!a.disabled !== !!b.disabled || a.checked !== b.checked || !!a.destructive !== !!b.destructive ||
      (typeof a.children !== 'object' && a.children !== b.children) || (typeof a.icon !== 'object' && a.icon !== b.icon);
  });
}
type ListChange = {motion: MenuListUpdate; prior: PriorList[]; oldH: number; h: number; pivot: number};
function stackBounds(stack: Rect[]) {
  const y = Math.min(...stack.map(f => f.y));
  return {y, h: Math.max(...stack.map(f => f.y + f.h)) - y};
}

type Scroll = {offset: number; max: number; v: number; ind: [number, number][]; held: boolean; el?: HTMLElement | null; bar?: HTMLElement | null;
  reset?: {at: number; outgoing?: number; alpha: number}};
const INDICATOR_FADE = .25;
const shownOffset = (S: Scroll) => S.reset?.outgoing ?? S.offset;
type Sel = {hot: number | null; y: Spring; color: Spring; root: Spring; t: number; loop: ReturnType<typeof frameLoop>;
  el?: HTMLElement | null; fade?: Spring & {since: number}; clearing?: boolean};
const dimLayer = (el: HTMLElement, dim: number) => { if (dim < 1 - 1e-4) el.dataset.lgLayer = `${dim} 1 0`; else delete el.dataset.lgLayer; };

function MenuBackdrop({pullDown, close}: {pullDown: boolean; close: () => void}) {
  const maxTap = useGlassPlatform().menuOutsideTapMaxMs;
  const held = useRef<{id: number; x: number; y: number; limit: number; at: number} | null>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = backdrop.current;
    if (!pullDown || !el) return;
    const consume = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
    const interrupted = () => { if (document.hidden) held.current = null; };
    document.addEventListener('visibilitychange', interrupted);
    el.addEventListener('touchstart', consume, {passive: false});
    return () => {
      document.removeEventListener('visibilitychange', interrupted);
      el.removeEventListener('touchstart', consume);
    };
  }, [pullDown]);
  const finish = (e: React.PointerEvent, dismiss: boolean) => {
    if (held.current?.id !== e.pointerId) return;
    held.current = null;
    if (dismiss) close();
  };
  return <GlassLayer ref={backdrop} style={{position: 'absolute', inset: 0, touchAction: 'none'}}
    onPointerDown={e => {
      e.preventDefault();
      if (!pullDown || e.pointerType !== 'touch') { close(); return; }
      if (!e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const layer = e.currentTarget;
      const scale = layer.offsetWidth ? layer.getBoundingClientRect().width / layer.offsetWidth : 1;
      held.current = {id: e.pointerId, x: e.clientX, y: e.clientY, limit: 10 * scale,
        at: frameNow()};
    }}
    onPointerMove={e => {
      const p = held.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > p.limit) finish(e, true);
    }}
    onPointerUp={e => {
      const p = held.current;
      if (p) finish(e, maxTap === undefined || frameNow() - p.at <= maxTap ||
        Math.hypot(e.clientX - p.x, e.clientY - p.y) > p.limit);
    }}
    onPointerCancel={e => finish(e, false)}
    onLostPointerCapture={e => finish(e, false)} />;
}

function Panel({collection, sections, triggerScale, x, y, up, reversed, align, bounds, dpr, close, morph, copy, content, scheme, button, gone, closing, held, source, target, portalKey, onMorphing, keyOpen}: {collection: Collection; sections: Section[]; x: number; y: number; up: boolean; reversed: boolean;
  triggerScale: PressScale; align: number; bounds: {w: number; h: number; top: number; bottom: number};
  dpr: number; close: () => void; morph: PanelMorph; copy: MenuSource['copy']; content: boolean; scheme?: 'light' | 'dark'; button: {x: number; y: number; w: number; h: number}; gone: () => void; closing: boolean;
  held: Handoff | null; source: MenuSource['source']; target: () => HTMLElement | null; portalKey: string; onMorphing: (running: boolean) => void; keyOpen: {current: 'first' | 'last' | null}}) {
  useSyncExternalStore(collection.subscribe, collection.version);
  const M = useMetrics(), {W, ROW, PAD, INSET, CHECK, RADIUS, FONT, LINE, IND_INSET} = M, platform = useGlassPlatform();
  const idiom = useGlassIdiom(), sizeClass = useGlassSizeClass(), cascade = idiom === 'pad' && sizeClass === 'regular';
  const laid = layout(M, sections, reversed), checks = sections.some((s) => s.items.some((i) => i.part.props.checked !== undefined)), lead = INSET + (checks ? CHECK : 0);
  const invalidate = useGlassInvalidate(), scope = useFrameScope(), page = useGlassPage();
  const [panelMotion] = useState<GlassMotion>(() => ({scale: [1, 1], translation: [0, 0], shape: [1, 1]})), [sourceMotion] = useState<GlassMotion>(() => ({scale: [1, 1], translation: [0, 0], shape: [1, 1]}));
  const [live] = useState<GlassContainerRecord>(() => ({spacing: 0, gaussian: 0, material: null, scheme: null, copies: null,
    menuSource: morph instanceof MenuMorph ? source : undefined}));
  const panelRef = useRef<HTMLSpanElement>(null), contentRef = useRef<HTMLDivElement>(null), sourceRef = useRef<HTMLSpanElement>(null);
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;
  useState(() => Object.defineProperty(live, 'scheme', {get: () => schemeRef.current ?? null, configurable: true}));
  const colorRunning = useRef(false), glowRunning = useRef(false);
  useLayoutEffect(() => {
    if (platform.flex.menuPulse && morph instanceof MenuMorph && !content && idiom === 'phone') {
      panelMotion.menuTrack ??= {anchor: [align, +up], running: false};
      panelMotion.menuTrack.anchor = [align, +up];
      panelMotion.menuTrack.origin = menuTrackingOrigin(button, triggerScale, dpr, {x, y, w: W, h: laid.view});
    } else delete panelMotion.menuTrack;
  }, [panelMotion, platform, morph, content, idiom, align, up, button, triggerScale, dpr, x, y, W, laid.view]);
  const [running, setRunning] = useState(true), settledRef = useRef(false), reachedOpen = useRef(false);
  const [, rerender] = useState(0);
  const lists = useRef<List[]>([]), nextListId = useRef(1);
  if (!lists.current.length) lists.current.push({id: 0, sections, laid, parent: -1, row: -1, frame: {x, y, w: W, h: laid.view}, from: {x, y, w: W, h: laid.view}, geo: spring(1), expand: spring(1), scale: spring(1), dim: spring(1), leaving: false, motion: panelMotion});
  const root = lists.current[0];
  Object.assign(root, {sections, laid, frame: {x, y, w: W, h: laid.view}});
  const stackRoot = (m: GlassMotion) => {
    const s = root.scale.value;
    const ax = cascade ? button.x + button.w / 2 - (x + W / 2) : (align - .5) * W, ay = cascade ? button.y + button.h / 2 - (y + laid.view / 2) : (up ? .5 : -.5) * laid.view;
    m.scale = [m.scale[0] * s, m.scale[1] * s]; m.translation = [m.translation[0] + ax * (1 - s), m.translation[1] + ay * (1 - s) + rootShift()];
  };
  const hostOf = (L: List) => {
    const h = L.host!, p = L.geo.value;
    const H = h.h0 + (h.h1 - h.h0) * p, ay = h.a0[1] + (h.a1y - h.a0[1]) * p, top = h.at[1] - ay * H;
    return {top, menu: top + (h.top0 - h.top1) * p};
  };
  const rootShift = () => { const L = lists.current[lists.current.length - 1]; return L?.host && !L.cascaded ? hostOf(L).menu - L.host.top0 : 0; };
  const closingHost = useRef<{k: number; alpha: number; h: number} | null>(null);
  const fading = useRef<List[]>([]), [fadeLoop] = useState(() => frameLoop(scope));
  const fadeTick = () => {
    const now = clock(), dt = Math.min(.05, now - fadeT.current); fadeT.current = now;
    for (const L of fading.current) { step(L.fade!, dt); writeList(L); }
    const n = fading.current.length;
    fading.current = fading.current.filter((L) => Math.abs(L.fade!.value) > 1 / 512 || Math.abs(L.fade!.velocity) > .01);
    invalidate();
    if (fading.current.length !== n) commit(() => rerender((r) => r + 1));
    return fading.current.length > 0;
  };
  const fadeT = useRef(0);
  const liveButton = useRef(button);
  const returnPress = useRef<MenuReturnPose | undefined>(undefined);
  useLayoutEffect(() => { liveButton.current = button; }, [button]);
  useEffect(() => () => fadeLoop.stop(), [fadeLoop]);
  useLayoutEffect(() => { onMorphing(running); return () => onMorphing(false); }, [running, onMorphing]);
  useLayoutEffect(() => {
    const loop = frameLoop(scope);
    const previousReturn = live.material?.split?.buttonReturn;
    const fromRest = settledRef.current;
    settledRef.current = false;
    if (morph.released && root.scroll) {
      scrollLoop.stop();
      const S = root.scroll, outgoing = shownOffset(S), pose = morph.pose();
      const indicator = opacityAt(S, morph.started);
      Object.assign(S, initialScroll(root));
      if (outgoing !== S.offset && pose.copies[1] > 0) {
        S.reset = {at: morph.started, outgoing, alpha: pose.rows * pose.copies[1]};
      } else {
        S.reset = undefined;
        if (indicator && S.max > 0) {
          S.ind = [[morph.started, indicator], [morph.started + INDICATOR_FADE, 0]];
          runScroll();
        } else applyScroll(root);
      }
    }
    if (morph.phase === 'open' && morph.released && lists.current.length > 1) {
      const {value, velocity} = morph.released;
      for (const L of lists.current.slice(1)) { L.fade = {value, velocity, target: 0, response: .35, damping: .85}; fading.current.push(L); }
      for (const s of sels.current) s?.loop.stop();
      lists.current = [root]; sels.current.length = 0;
      for (const c of [root.scale, root.dim]) Object.assign(c, {value: 1, velocity: 0, target: 1});
      closingHost.current = null; stackLoop.stop();
      fadeT.current = clock(); fadeLoop.start(fadeTick);
      rerender((r) => r + 1);
    }
    const tick = (initial = false): boolean => {
      const now = clock();
      const preparing = initial && fromRest && morph instanceof MenuMorph &&
        morph.prepareDismissal(colorRunning.current || glowRunning.current || panelMotion.menuTrack?.running);
      if (preparing && morph instanceof MenuMorph) {
        const drag = panelMotion.menuTrack?.takePose?.();
        morph.closeFromPanel(drag, returnPress.current);
        returnPress.current = undefined;
      }
      if (!preparing) morph.advance(now);
      const settled = morph.settled;
      const button = liveButton.current, {x, y, h: H} = root.frame;
      const p = morph.pose(), panel = panelRef.current?.firstElementChild as HTMLElement | null, src = sourceRef.current?.querySelector<HTMLElement>('.lg-glass') ?? null;
      const rowBlur = Math.max(0, 4 * (1 - p.q));
      Object.assign(panelMotion, {scale: [p.scale, p.scaleY ?? p.scale], translation: [p.panel.x + p.panel.w / 2 - (x + W / 2), p.panel.y + p.panel.h / 2 - (y + H / 2)], shape: [(p.width ?? W) / W, p.height / H], radius: p.panel.radius});
      stackRoot(panelMotion);
      Object.assign(sourceMotion, {scale: [p.source.h / button.h, p.source.h / button.h], translation: [p.source.x + p.source.w / 2 - (button.x + button.w / 2), p.source.y + p.source.h / 2 - (button.y + button.h / 2)],
        shape: [p.source.w / p.source.h * button.h / button.w, 1], radius: p.source.radius});
      live.gaussian = p.union;
      const buttonReturn = !fromRest && now <= morph.started ? previousReturn :
        p.glass !== null && !content && morph.phase === 'close' ? (fromRest ? 'rest' : 'interrupted') : undefined;
      const opaque = buttonReturn === 'rest' && p.copies[0] === 0 && p.copies[1] === 1;
      live.copies = opaque || (settled && morph.phase === 'open') ? null : p.copies;
      const split = morph instanceof MenuMorph && (morph.phase === 'close' || morph.released !== null);
      const tail = Math.max(0, 1 - p.union);
      const returning = content && reachedOpen.current ? 1 : Math.max(0, Math.min(1, 1 - p.host));
      const weight = split ? returning * (content ? 1 : tail * tail * (3 - 2 * tail)) : 0;
      const sourceRim = content ? (p.union === 0 ? 1 : weight) : 0;
      const one = p.glass;
      live.material = settled && morph.phase === 'open' ? null : one ? {size: [W, one.height], progress: one.progress, from: [button.w, button.h], rim: 1,
        split: {kind: 'one', progress: one.host, buttonReturn}} : {size: [W, H], progress: p.q,
        from: weight ? [button.w, button.h] : content ? [W, W] : null,
        rim: p.q + (1 - p.q) * sourceRim,
        split: split ? {kind: content ? 'bar' : 'button', progress: p.material, returnWeight: weight} : null};
      if (contentRef.current) contentRef.current.style.translate = `${(W - (p.width ?? W)) / 2}px ${(H - p.height) / 2}px`;
      const L = p.lens, lens = `${L.height} ${L.amount}`;
      const blur = (own: number) => Math.hypot(own, L.blur / L.scale);
      let rows = p.rows;
      const S = root.scroll;
      if (S?.reset) {
        const {at, outgoing, alpha} = S.reset;
        const t = (now - at) * 15, u = Math.min(1, Math.abs(t - 1));
        if (t < 1) rows = Math.min(rows, alpha / Math.max(1e-6, p.copies[1]));
        else if (outgoing !== undefined) { S.reset.outgoing = undefined; applyScroll(root); }
        rows *= u * u * (3 - 2 * u);
        if (t >= 2) S.reset = undefined;
      }
      if (panel) {
        if (settled && morph.phase === 'open') { delete panel.dataset.lgLens; delete panel.dataset.lgGenerations; delete panel.dataset.lgConsumer; dimLayer(panel, root.dim.value); }
        else {
          const local = menuRowRadius(p, rowBlur, content);
          panel.dataset.lgLayer = one && !content
            ? `${rows * root.dim.value} 1 ${Math.hypot(local, L.blur / (p.scale * L.scale))} ${L.scale} ${(H - p.height) / 2}`
            : `${rows * root.dim.value} ${L.scale} ${blur(local)}`;
          panel.dataset.lgLens = lens;
          panel.dataset.lgGenerations = `${p.generations[0]} ${p.generations[1]}`; if (!(morph instanceof ContextMenuMorph)) panel.dataset.lgConsumer = '1';
        }
      }
      if (src) {
        const ss = p.source.h / button.h, clipW = p.source.w / ss;
        const rest = buttonReturn === 'rest', fit = clipW / button.w;
        const radius = rest ? Math.hypot((p.labelBlur ?? 0) * fit * L.scale, L.blur / ss) : blur(p.labelBlur ?? 0);
        src.dataset.lgPortalSpec = `${portalKey} ${p.expanded} ${fit} ${p.source.x + p.source.w / 2} ${p.source.y + p.source.h / 2} ${rest ? ss * L.scale : ss} ${clipW} ${button.h} ${p.source.radius / ss} ${button.x} ${button.y} ${button.w} ${button.h} ${content || one ? 1 : 0}`;
        src.dataset.lgLayer = `${p.label} ${rest ? 1 : L.scale} ${radius}`; src.dataset.lgLens = lens;
      }
      closingHost.current = morph.phase === 'close' ? {k: .2 + .8 * p.host, alpha: Math.max(0, Math.min(1, p.host)), h: p.host} : null;
      lists.current.forEach((S, i) => { if (i) writeList(S); });
      invalidate();
      if (!settled) return true;
      commit(() => {
      if (morph.phase === 'close') gone();
      else {
        setRunning(false); settledRef.current = reachedOpen.current = true;
        const S = scrollOf(root);
        if (S.max > 0) showIndicator(S, false);
      }
      });
      return false;
    };
    setRunning(true);
    if (tick(true)) loop.start(() => tick());
    return () => loop.stop();
  }, [morph, morph.phase, morph.started]);

  const sels = useRef<Sel[]>([]), highlightMove = platform.menuHighlightMove ?? .18;
  const reentry = morph instanceof MenuMorph && idiom === 'phone' ? platform.menuReentryOpacity : undefined;
  const highlight = (li: number, k: number | null, instant = false) => {
    const L = lists.current[li]; if (!L) return;
    const ry = k === null ? null : L.laid.rows[k]?.y ?? null;
    let s = sels.current[li];
    if (s?.clearing) return;
    const now = frameNow() / 1000;
    if (!s) {
      if (ry === null) return;
      s = sels.current[li] = {hot: null, y: spring(ry), color: to(spring(0), 1, .3, 1), root: spring(1), t: now, loop: frameLoop(scope)};
    }
    if (ry === null) to(s.root, 0, .3, 1);
    else {
      const hidden = reentry !== undefined && s.fade
        ? menuSelectionHidden(s.fade, now, reentry)
        : s.root.value === 0 && s.root.velocity === 0;
      if (instant || hidden) Object.assign(s.y, {value: ry, velocity: 0, target: ry});
      else to(s.y, ry, highlightMove, 1);
      if (instant) Object.assign(s.root, {value: 1, velocity: 0, target: 1});
      else to(s.root, 1, .3, 1);
    }
    if (reentry !== undefined) s.fade = {...s.root, since: now};
    if (k !== null && s.hot !== k) { s.hot = k; rerender((n) => n + 1); }
    s.loop.stop();
    const sel = s;
    const tick = () => {
      const now = frameNow() / 1000;
      for (const c of [sel.y, sel.color, sel.root]) step(c, now - sel.t);
      sel.t = now;
      if (sel.clearing && !menuColorRunning(sel.root)) sel.root = spring(0);
      const el = sel.el;
      if (el) { el.style.top = `${sel.y.value}px`; (el.querySelector('[data-lg-highlight]') as HTMLElement | null)?.style.setProperty('opacity', String(Math.max(0, Math.min(1, sel.color.value * sel.root.value)))); }
      invalidate();
      return [sel.y, sel.color, sel.root].some((c) => c.value !== c.target || c.velocity !== 0);
    };
    sel.t = now;
    if (tick()) sel.loop.start(tick);
  };

  const syncRows = () => {
    const hidden = new Set(lists.current.flatMap((L, i) => (i && !L.cascaded && (L.leaving || L.geo.value !== L.geo.target || L.geo.velocity !== 0) ? [`${L.parent}:${L.row}`] : [])));
    lists.current.forEach((P, i) => (i ? P.content : contentRef.current)?.querySelectorAll<HTMLElement>('[data-menu-row]').forEach((r) => { r.style.opacity = hidden.has(`${i}:${r.dataset.menuRow}`) ? '0' : ''; }));
  };
  useLayoutEffect(syncRows);
  const prior = useRef<PriorList[]>([]), change = useRef<ListChange | null>(null);
  const checksLiveItems = !!platform.menuRootRequery && morph instanceof MenuMorph && idiom === 'phone';
  const refreshable = checksLiveItems && !content;
  root.refreshable = refreshable;
  const finishChange = () => {
    const u = change.current;
    if (!u) return;
    for (const {obj} of u.prior) {
      obj.previous = undefined;
      writeRows(obj, 1, 0);
      const view = obj === root ? contentRef.current : obj.content;
      if (view) { view.style.height = ''; view.style.translate = ''; view.style.pointerEvents = ''; }
    }
    change.current = null;
  };
  const drawChange = (u: ListChange) => {
    const m = u.motion;
    const offset = m.shift(u.oldH, u.h, u.pivot);
    for (const old of u.prior) {
      const L = old.obj, F = L.frame;
      if (!lists.current.includes(L)) continue;
      const gone = L.removing;
      if (!gone && !L.previous) continue;
      const s = gone ? m.childScale : L.scale.value;
      const h = old.frame.h + (F.h - old.frame.h) * m.layout;
      const dest = gone ? lists.current[L.parent].frame.y : F.y;
      const y = old.frame.y + (dest - old.frame.y) * m.layout;
      const dy = y - F.y + offset + (h - F.h) * s / 2;
      if (gone) {
        const tx = (align - .5) * F.w * (1 - s), ty = (up ? .5 : -.5) * F.h * (1 - s);
        Object.assign(L.motion, {scale: [s, s], translation: [tx, dy + ty], shape: [1, 1], radius: RADIUS * s});
        if (L.live) { L.live.copies = [m.childOpacity, 0]; L.live.material = null; }
        present(L.el, {glass: m.childOpacity});
        if (L.content) L.content.style.translate = '';
      } else {
        L.motion.shape = [1, h / F.h];
        L.motion.translation[1] += dy;
        const view = L === root ? contentRef.current : L.content;
        if (view) {
          view.style.height = Math.max(h, old.frame.h) + 'px';
          view.style.pointerEvents = old.frame.h > F.h ? 'none' : '';
          view.style.translate = '0 ' + (F.h - h) / 2 + 'px';
        }
        const glass = L === root ? panelRef.current?.firstElementChild as HTMLElement | null : L.el;
        if (glass) dimLayer(glass, 1);
        writeRows(L, m.incoming * L.dim.target, m.outgoing * old.dim);
      }
    }
  };
  useLayoutEffect(() => {
    const update = change.current;
    if (update) for (const p of update.prior) {
      if (p.obj.previous) writeRows(p.obj, update.motion.incoming * p.obj.dim.target, update.motion.outgoing * p.dim);
    }
  });
  const [stackLoop] = useState(() => frameLoop(scope)), stackT = useRef(0);
  const animate = () => {
    stackLoop.stop();
    stackT.current = frameNow() / 1000;
    const tick = () => {
      const now = frameNow() / 1000, dt = now - stackT.current; stackT.current = now;
      let busy = false;
      const all = lists.current;
      for (const L of all) for (const c of [L.geo, L.expand, L.scale, ...(L.casc ? [L.casc.bh] : [])]) { step(c, dt); busy ||= c.value !== c.target || c.velocity !== 0; }
      const open = all.filter((L) => !L.leaving);
      open.forEach((L, i) => { if (i < open.length - 1 && !open[i + 1].cascaded) { const a = 1 - .5 * open[i + 1].geo.value; Object.assign(L.dim, {value: a, target: a, velocity: 0}); } });
      for (const L of all) { step(L.dim, dt); busy ||= L.dim.value !== L.dim.target || L.dim.velocity !== 0; }
      if (settledRef.current) {
        Object.assign(panelMotion, {scale: [1, 1], translation: [0, 0], shape: [1, 1], radius: undefined});
        stackRoot(panelMotion);
        const el = panelRef.current?.firstElementChild as HTMLElement | null;
        if (el) dimLayer(el, root.dim.value);
      }
      all.forEach((L, i) => { if (i) writeList(L); });
      const update = change.current;
      if (update) {
        update.motion.advance(dt);
        if (update.motion.finished || morph.phase !== 'open') {
          finishChange();
          commit(() => rerender(n => n + 1));
        } else { drawChange(update); busy = true; }
      }
      invalidate();
      const gone = all.filter((L, i) => i && L.leaving && (L.removing ? L.geo.value < .0015 :
        L.geo.value === L.geo.target && L.geo.velocity === 0 && (!L.cascaded || (L.expand.value === L.expand.target && L.expand.velocity === 0)) && all[L.parent].dim.value === all[L.parent].dim.target));
      syncRows();
      if (gone.length) { lists.current = all.filter((L) => !gone.includes(L)); sels.current.length = Math.min(sels.current.length, lists.current.length); commit(() => rerender((n) => n + 1)); }
      return busy;
    };
    if (tick()) stackLoop.start(tick);
  };
  const writeList = (L: List) => {
    const f = L.fade?.value, c0 = f !== undefined ? {k: .2 + .8 * f, alpha: Math.max(0, Math.min(1, f)), h: f} : closingHost.current;
    const p = L.geo.value, e = Math.max(0, Math.min(1, L.expand.value)), F = L.frame, s = L.scale.value, h = L.host!;
    if (L.cascaded) {
      const k = c0 ? c0.k : 1;
      const bh = L.casc ? L.casc.h0 + (F.h - L.casc.h0) * L.casc.bh.value : F.h;
      const s0 = CASC_SCALE + (CASC_REST - CASC_SCALE) * p, sc = s0 * k;
      const alpha = Math.max(0, Math.min(1, e)) * (c0 ? c0.alpha : 1);
      const ax = L.casc ? L.casc.ax : F.w / 2, ay = L.casc ? L.casc.ay : F.h / 2;
      const u = ax / F.w, v = ay / F.h, px = (L.casc?.x ?? F.x) + ax, py = (L.casc?.y ?? F.y) + ay;
      const cx1 = px + (.5 - u) * F.w * s0, cy1 = py + (.5 - v) * bh * s0;
      const c2 = c0 ? [h.at[0] + (cx1 - h.at[0]) * k, h.at[1] + (cy1 - h.at[1]) * k] : [cx1, cy1];
      Object.assign(L.motion, {scale: [sc, sc], translation: [c2[0] - (F.x + F.w / 2), c2[1] - (F.y + F.h / 2)], shape: [1, bh / F.h], radius: Math.min(RADIUS, bh / 2) * sc});
      if (L.content) L.content.style.translate = `0px ${(F.h - bh) / 2}px`;
      if (L.el) { delete L.el.dataset.lgPhase; dimLayer(L.el, L.dim.value); }
      if (L.live) {
        L.live.material = c0 ? {size: [F.w, F.h], progress: c0.h, rim: Math.max(0, c0.h)} : Math.abs(bh - F.h) > 1e-3 ? {size: [F.w, F.h], progress: 1, rim: 1} : null;
        L.live.copies = alpha < 1 ? [alpha, 0] : null;
      }
      return;
    }
    const {top} = hostOf(L);
    const targetH = !L.leaving && p !== 1 ? Math.min(L.laid.height, M.MAX_H) : F.h;
    const A1y = up ? 1 : 0, w0 = W - 2 * PAD, S = [w0 + (W - w0) * p, ROW + (targetH - ROW) * p], A = L.leaving ? [0, A1y] : [h.a0[0] * (1 - p), h.a0[1] + (A1y - h.a0[1]) * p];
    const P0 = L.leaving ? [PAD, h.row + ROW * A1y] : [PAD + w0 * h.a0[0], h.row + ROW * h.a0[1]], P1 = [0, F.y - h.top1 + A1y * F.h];
    const cur = {x: h.left + P0[0] + (P1[0] - P0[0]) * p - A[0] * S[0], y: top + P0[1] + (P1[1] - P0[1]) * p - A[1] * S[1], w: S[0], h: S[1]};
    const t = [cur.x + cur.w / 2 - (F.x + F.w / 2), cur.y + cur.h / 2 - (F.y + F.h / 2)];
    const ax = F.x + align * F.w, ay = up ? F.y + F.h : F.y, c = [cur.x + cur.w / 2, cur.y + cur.h / 2], c1 = [ax + (c[0] - ax) * s, ay + (c[1] - ay) * s];
    const k = c0 ? c0.k : 1, c2 = [h.at[0] + (c1[0] - h.at[0]) * k, h.at[1] + (c1[1] - h.at[1]) * k];
    Object.assign(L.motion, {scale: [s * k, s * k], translation: [c2[0] - (F.x + F.w / 2), c2[1] - (F.y + F.h / 2)], shape: [cur.w / F.w, cur.h / F.h], radius: Math.min(32, cur.h / 2) * s * k});
    if (L.content) L.content.style.translate = `${cur.x - PAD * (1 - p) - F.x - t[0]}px ${cur.y - PAD * (1 - p) - F.y - t[1]}px`;
    if (L.el) { const ph = (v: number) => { const d = v * dpr; return d - Math.floor(d + 1e-6); }; L.el.dataset.lgPhase = `${ph(cur.x)} ${ph(cur.y)}`; }
    if (L.live) {
      L.live.material = c0 ? {size: [W, F.h], progress: c0.h, rim: Math.max(0, c0.h)} : p !== 1 || L.leaving ? {size: [W, F.h], progress: p, rim: Math.max(0, p)} : null;
      L.live.copies = c0 && c0.alpha < 1 ? [c0.alpha, 0] : null;
    }
    const q = L.parts;
    if (q) {
      if (q.regular) q.regular.style.opacity = String(1 - e);
      if (q.bold) q.bold.style.opacity = String(e);
      if (q.regular && q.bold) {
        const width = (el: HTMLElement) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; };
        const r = (L.widths ??= (width(q.regular) > 0 ? width(q.bold) / width(q.regular) : 1) || 1);
        q.regular.style.transform = `scaleX(${1 + (r - 1) * e})`; q.bold.style.transform = `scaleX(${1 / r + (1 - 1 / r) * e})`;
      }
      if (q.icon && q.boldIcon) { q.icon.style.opacity = String(1 - e); q.boldIcon.style.opacity = String(e); }
      if (q.right) q.right.dataset.lgRotate = String(90 * e);
      if (q.svg) q.svg.style.rotate = `${90 * e}deg`;
      if (q.hl) q.hl.style.opacity = String((1 - e) * (L.carried ?? 1));
    }
    if (L.el) dimLayer(L.el, L.dim.value);
  };
  const retarget = (geo: readonly [number, number]) => {
    const open = lists.current.filter((L) => !L.leaving), n = open.length;
    open.forEach((L, i) => to(L.scale, open.slice(i + 1).some((Q) => !Q.cascaded) ? Math.max(.5, Math.min(1, SUB_SCALE ** (n - 1 - i))) : !i && n > 1 ? CASC_REST : 1, geo[0], geo[1]));
    to(open[n - 1].dim, 1, SUB_BACK[0], SUB_BACK[1]);
  };
  const available = (li: number, part: ItemPart) => {
    if (part.props.disabled) return false;
    if (!checksLiveItems) return true;
    const live = new Set(collection.parts.values());
    if (!live.has(part)) return false;
    for (let i = li; i >= 0; i = lists.current[i].parent) {
      const {branch, leaving} = lists.current[i];
      if (leaving || (branch && (!live.has(branch) || branch.props.disabled))) return false;
    }
    return true;
  };
  const top = () => { const open = lists.current.filter((L) => !L.leaving); return lists.current.indexOf(open[open.length - 1]); };
  const stackPlacement = (li: number, k: number, sub: Section[]) => {
    const P = lists.current[li];
    const L0 = layout(M, sub, reversed, true), n = li + 1;
    const inset = Math.min(n * SUB_OFFSET, M.MAX_H - M.SUB_TITLE - ROW - PAD);
    const h = L0.view = Math.min(L0.view, M.MAX_H - inset);
    const ps = Math.max(.5, SUB_SCALE ** n), py = up ? P.frame.y + P.frame.h : P.frame.y, rowTop = py + (P.frame.y + P.laid.rows[k].y - scrollOf(P).offset - py) * ps;
    let sy = up ? Math.min(rowTop - SUB_OFFSET, P.frame.y + P.frame.h - SUB_OFFSET - h) : Math.max(rowTop - SUB_OFFSET, P.frame.y + SUB_OFFSET);
    if (L0.height > h) sy = up ? root.frame.y + root.frame.h - inset - h : root.frame.y + inset;
    sy = Math.max(Math.max(8, bounds.top), Math.min(sy, bounds.h - Math.max(8, bounds.bottom) - h));
    const from = {x: P.frame.x + PAD, y: P.frame.y + P.laid.rows[k].y - scrollOf(P).offset, w: W - 2 * PAD, h: ROW};
    const pChecks = P.sections.some((s) => s.items.some((i) => i.part.props.checked !== undefined));
    const open = lists.current.slice(0, li + 1).filter((Q) => !Q.leaving), top0 = Math.min(...open.map((Q) => Q.frame.y)), bottom0 = Math.max(...open.map((Q) => Q.frame.y + Q.frame.h));
    const at: [number, number] = [button.x + button.w / 2, button.y + button.h / 2], top1 = Math.min(top0, sy), h1 = Math.max(bottom0, sy + h) - top1;
    const host: Host = {at, top0, left: P.frame.x, h0: bottom0 - top0, a0: [(at[0] - P.frame.x) / W, (at[1] - top0) / (bottom0 - top0)], top1, h1, a1y: (at[1] - top1) / h1, row: from.y - top0};
    return {sections: sub, laid: L0, titleLead: INSET + (pChecks ? CHECK : 0), frame: {x: P.frame.x, y: sy, w: W, h}, from, host};
  };
  const push = (li: number, k: number, interactive = true, focus = false) => {
    const P = lists.current[li], entry = P?.laid.rows[k]?.item, sub = entry?.sub;
    if (!sub || !available(li, entry.part)) return;
    if (focus) pending.current = 'first';
    finishChange();
    clearTimeout(hover.current);
    if (cascade) {
      const childM = menuMetrics(MENU_METRICS[idiom], sub), L0 = layout(childM, sub, reversed, false), h = L0.view, cw = childM.W;
      const PX = P.casc?.x ?? P.frame.x, PY = P.casc?.y ?? P.frame.y, at0 = P.casc ? [PX + P.casc.ax, PY + P.casc.ay] : [button.x + button.w / 2, button.y + button.h / 2];
      const px = (v: number) => at0[0] + (v - at0[0]) * CASC_REST, py = (v: number) => at0[1] + (v - at0[1]) * CASC_REST;
      let sx = px(PX + P.frame.w) - 2 * CASC_OFFSET, leftOf = false;
      if (sx + cw > bounds.w - 8) { sx = px(PX) - cw + 2 * CASC_OFFSET; leftOf = true; }
      sx = Math.max(8, Math.min(sx, bounds.w - 8 - cw));
      const rowY = PY + P.laid.rows[k].y - scrollOf(P).offset;
      const top = Math.max(Math.max(8, bounds.top), Math.min(py(rowY), bounds.h - Math.max(8, bounds.bottom) - h)), sy = top - PAD;
      const ax = leftOf ? cw - CASC_OFFSET : CASC_OFFSET, ay = Math.max(0, Math.min(h, py(rowY + ROW / 2) - top)), h0 = Math.min(CASC_H0, h);
      const {geo: GEO, fade: FADE} = platform.cascadeOpen ?? {geo: CASC_GEO, fade: CASC_FADE};
      const at: [number, number] = [button.x + button.w / 2, button.y + button.h / 2];
      const host: Host = {at, top0: P.frame.y, left: P.frame.x, h0: P.frame.h, a0: [0, 0], top1: P.frame.y, h1: P.frame.h, a1y: 0, row: 0};
      const frame = {x: Math.round(sx), y: Math.round(sy), w: cw, h};
      const L: List = {id: nextListId.current++, sections: sub, laid: L0, metrics: childM, cascaded: true, casc: {x: sx, y: sy, ax, ay, h0, bh: to(spring(0), 1, GEO[0], GEO[1])}, branch: entry.part, parent: li, row: k, frame, from: frame,
        geo: to(spring(0), 1, GEO[0], GEO[1]), expand: to(spring(0), 1, FADE[0], FADE[1]), scale: spring(1), dim: spring(1), leaving: false,
        motion: {scale: [CASC_SCALE, CASC_SCALE], translation: [0, 0], shape: [1, h0 / h]}, host, live: {spacing: 0, gaussian: 0, material: {size: [cw, h], progress: 1, rim: 1}, get scheme() { return schemeRef.current ?? null; }, copies: [0, 0]}};
      scrollOf(L);
      lists.current = [...lists.current.slice(0, li + 1), L]; sels.current.length = Math.min(sels.current.length, li + 1);
      if (interactive) highlight(li, k, true);
      retarget(GEO);
      writeList(L);
      rerender((r) => r + 1);
      animate();
      return;
    }
    const geometry = stackPlacement(li, k, sub), {from, frame: {h}} = geometry;
    const L: List = {id: nextListId.current++, ...geometry, refreshable, branch: entry.part, parent: li, row: k,
      geo: to(spring(0), 1, SUB_GEO[0], SUB_GEO[1]), expand: to(spring(0), 1, SUB_EXPAND[0], SUB_EXPAND[1]), scale: spring(1), dim: spring(1), leaving: false,
      motion: {scale: [1, 1], translation: [0, 0], shape: [from.w / W, from.h / h]}, live: {spacing: 0, gaussian: 0, material: {size: [W, h], progress: 0}, get scheme() { return schemeRef.current ?? null; }, copies: null}};
    scrollOf(L);
    lists.current = [...lists.current.slice(0, li + 1), L]; sels.current.length = Math.min(sels.current.length, li + 1);
    highlight(li, k, true);
    const s = sels.current[li]; if (s) to(s.root, 0, SUB_EXPAND[0], SUB_EXPAND[1]);
    L.carried = s ? Math.max(0, Math.min(1, s.color.value)) : 0;
    retarget(SUB_GEO);
    writeList(L);
    rerender((r) => r + 1);
    animate();
  };
  const pop = (li: number, removing = false) => {
    finishChange();
    clearTimeout(hover.current);
    let hadCascade = false;
    lists.current.forEach((L, i) => {
      if (i > li && !L.leaving) {
        L.leaving = true;
        if (removing) {
          L.removing = true;
          to(L.geo, 0, .32, 1);
        } else if (L.cascaded) {
          hadCascade = true;
          to(L.geo, 0, CASC_FADE[0], CASC_FADE[1]);
          to(L.expand, 0, CASC_FADE[0], CASC_FADE[1]);
          if (L.casc) Object.assign(L.casc.bh, {target: L.casc.bh.value, velocity: 0});
        } else {
          to(L.geo, 0, SUB_BACK[0], SUB_BACK[1]);
          to(L.expand, 0, SUB_COLLAPSE[0], SUB_COLLAPSE[1]);
        }
        const s = sels.current[i]; if (s) to(s.root, 0, .3, 1);
      }
    });
    if (hadCascade) highlight(li, null);
    retarget(hadCascade ? CASC_FADE : removing ? [.32, 1] : SUB_BACK);
    rerender((r) => r + 1);
    animate();
  };

  const hit = (cx: number, cy: number, trackingRoot = pressed.current?.tracking?.list === root) => {
    const all = lists.current;
    for (let i = all.length - 1; i >= 0; i--) {
      const L = all[i], el = i ? L.el : panelRef.current?.firstElementChild as HTMLElement | null;
      if (!el || L.leaving) continue;
      const host = trackingRoot && i === 0 && top() === 0 ? page() : null;
      const local = host && layoutPoint(el, host, cx, cy);
      const r = el.getBoundingClientRect(), lw = L.frame.w;
      const px = local ? local.x : (cx - r.left) * lw / r.width;
      const vy = local ? local.y : (cy - r.top) * L.laid.view / r.height, py = vy + scrollOf(L).offset;
      if (px < 0 || px > lw || vy < 0 || vy > L.laid.view) continue;
      const k = L.laid.rows.findIndex((row) => py >= row.y && py < row.y + ROW);
      return {li: i, k: k >= 0 && !L.laid.rows[k].item.part.props.disabled ? k : null, title: i > 0 && !L.cascaded && py >= 0 && py < M.SUB_TITLE};
    }
    return null;
  };
  const rowAt = (cx: number, cy: number) => { const h = hit(cx, cy); return h && h.li === top() ? h.k : null; };
  const initialScroll = (L: List): Scroll => {
    const max = L.laid.height - L.laid.view;
    return {offset: reversed ? max : 0, max, v: 0, ind: [[0, 0]], held: false};
  };
  const scrollOf = (L: List): Scroll => L.scroll ??= initialScroll(L);
  const applyScroll = (L: List) => {
    const S = scrollOf(L);
    if (S.reset?.outgoing !== undefined) return;
    if (S.el) {
      S.el.style.translate = `0 ${-S.offset}px`;
      const origin = `0 ${-S.offset}`;
      if (S.el.dataset.lgOrigin !== origin) S.el.dataset.lgOrigin = origin;
    }
    if (S.bar && S.max > 0) {
      const v = L.laid.view, T = v - 2 * IND_INSET, len = T * (v / L.laid.height) ** .65, over = S.offset < 0 ? -S.offset : S.offset > S.max ? S.offset - S.max : 0, l = Math.max(7, len - over);
      S.bar.style.height = `${l}px`;
      S.bar.style.top = `${IND_INSET + (S.offset <= 0 ? 0 : S.offset >= S.max ? T - l : (T - len) * S.offset / S.max)}px`;
      S.bar.style.opacity = String(opacityAt(S, frameNow() / 1000));
    }
    invalidate();
  };
  const opacityAt = (S: Scroll, t: number) => {
    const k = S.ind; if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) if (t < k[i][0]) { const q = (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]); return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * q * q * (3 - 2 * q); }
    return k[k.length - 1][1];
  };
  const showIndicator = (S: Scroll, held: boolean) => {
    const now = frameNow() / 1000, cur = opacityAt(S, now);
    S.held = held; S.ind = held ? [[now, 1]] : [[now, cur], [now + .5, 1], [now + 1.5, 1], [now + 2, 0]];
    runScroll();
  };
  const stopScroll = (S: Scroll) => { S.v = 0; };
  const fling = (L: List, v: number) => { const S = scrollOf(L); S.v = v; runScroll(); };
  const scrollT = useRef(0), [scrollLoop] = useState(() => frameLoop(scope));
  const runScroll = () => {
    scrollLoop.stop();
    scrollT.current = frameNow();
    const tick = () => {
      const now = frameNow(), dt = Math.min(50, now - scrollT.current); scrollT.current = now;
      let busy = false;
      for (const L of lists.current) {
        const S = L.scroll; if (!S) continue;
        const dragging = pressed.current?.pan && L === lists.current[top()];
        if (!dragging) {
          decelerate(S, S.max, dt);
          if (!S.v && S.held) { const now = frameNow() / 1000; S.held = false; S.ind = [[now, 1], [now + 1, 1], [now + 1 + INDICATOR_FADE, 0]]; }
        }
        applyScroll(L);
        busy ||= !!dragging || !!S.v || S.offset < 0 || S.offset > S.max || S.held || frameNow() / 1000 < S.ind[S.ind.length - 1][0];
      }
      return busy;
    };
    if (tick()) scrollLoop.start(tick);
  };
  const hover = useRef(0);
  const highlightTop = (k: number | null) => {
    const li = top();
    highlight(li, k);
    clearTimeout(hover.current);
    const source = k === null ? undefined : lists.current[li].laid.rows[k]?.item;
    if (!source?.sub) return;
    const {children, icon} = source.part.props;
    hover.current = window.setTimeout(() => {
      const p = pressed.current, index = lastRow.current;
      if (!p || top() !== li || index === null || sels.current[li]?.hot !== index) return;
      const current = lists.current[li].laid.rows[index]?.item;
      if (current?.part !== source.part || !current.sub?.length || current.part.props.disabled) return;
      push(li, index);
      const child = lists.current[li + 1];
      if (p.tracking && child) {
        if (p.invalidated) child.retainedTitle = {children, icon};
        if (p.renewed) p.invalidated = true;
        p.tracking = {list: child};
        if (li > 0 && !p.dragged) p.resume = true;
      }
      p.pan = undefined;
      lastRow.current = null;
      if (p.dragged) { p.transfer = {}; p.dragged = false; }
    }, SUB_HOVER);
  };
  type Transfer = {travelled?: boolean; origin?: {x: number; y: number; scale: number}};
  const snapshot = (list: List) => list.laid.rows.map(({item: {part}}, k) => {
    const {disabled, checked, children} = part.props;
    const label = typeof children === 'string' || typeof children === 'number' ? String(children) : navLabels.current[k];
    return {part, disabled: !!disabled, checked, label};
  });
  const pressed = useRef<{id: number; stamp: number; downAt: number; windowMs?: number; other?: {id: number; x: number; y: number; ax: number; ay: number};
    x: number; y: number; dragged: boolean; handed: boolean; transfer?: Transfer; timer?: number;
    glowAt?: number; underneath?: ReturnType<typeof menuSourceContact>;
    tracking?: {list: List; rows?: ReturnType<typeof snapshot>}; invalidated?: boolean; renewed?: boolean; resume?: boolean; continuedY?: number;
    pan?: ReturnType<typeof menuPan>; scrolling?: boolean; panRow?: ItemPart | null; scale: number; o0: number} | null>(null);
  const activate = (li: number, k: number, key = false, contact?: NonNullable<typeof pressed.current>) => {
    const entry = lists.current[li]?.laid.rows[k]?.item;
    if (entry?.sub) push(li, k, true, key);
    else if (entry && available(li, entry.part)) {
      const now = frameNow() / 1000;
      returnPress.current = contact?.underneath?.release(now);
      if (contact?.glowAt !== undefined) {
        if (reentry !== undefined && contact.timer !== undefined && sels.current[li]?.root.target === 0) highlight(li, k);
        const {menu, glow} = platform.flex;
        const peak = Math.max(menu.glow.big, menu.glow.little, contact.underneath?.glow ?? 0);
        glowRunning.current = menuGlowRunning(now - contact.glowAt + .4 / 60, peak, glow.response);
      }
      entry.part.props.onSelect?.();
      close();
    } else highlight(li, null);
  };
  const lastRow = useRef<number | null>(null);
  const contextTouch = idiom === 'phone' && held?.pointerType === 'touch' && morph instanceof ContextMenuMorph;
  const delayHighlight = (p: NonNullable<typeof pressed.current>, rearmMs = 0) => {
    p.timer = window.setTimeout(() => {
      if (pressed.current !== p || p.scrolling) return;
      p.timer = undefined;
      highlightTop(lastRow.current);
    }, 150 + rearmMs);
  };
  const finger = {
    down(cx: number, cy: number, time: number, id: number, stamp: number, touch: boolean) {
      if (closing) return;
      clearTimeout(pressed.current?.timer);
      const handed = taking.current; taking.current = false;
      const L = lists.current[top()], S = scrollOf(L);
      stopScroll(S);
      const pan = !handed && S.max > 0 ? menuPan(time) : undefined;
      const root = pan || (handed && contextTouch) || platform.menuRootRequery ? page() : null, width = root?.getBoundingClientRect().width;
      const downAt = frameNow();
      const windowMs = top() === 1 && platform.menuNestedTiming
        ? menuWindowDelay(platform.menuNestedTiming, downAt, document.timeline.currentTime, time)
        : undefined;
      const p: NonNullable<typeof pressed.current> = {id, stamp, downAt, windowMs, x: cx, y: cy, dragged: false, handed, transfer: handed ? {} : undefined, pan,
        scale: root && width ? root.offsetWidth / width : 1, o0: unrubberBand(S.offset, S.max, bounds.h)};
      if (contextTouch && p.transfer) p.transfer.origin = {x: cx, y: cy, scale: p.scale};
      pressed.current = p;
      if (!handed) {
        if (touch && root && top() === 0 && panelMotion.menuTrack && settledRef.current) {
          p.glowAt = frameNow() / 1000;
          p.underneath = menuSourceContact(button, dpr, platform, windowPoint(root, cx, cy), p.glowAt);
        }
        if (checksLiveItems) p.tracking = {list: L, rows: snapshot(L)};
      }
      lastRow.current = rowAt(cx, cy);
      if (!handed) delayHighlight(p);
    },
    move(cx: number, cy: number, time: number) {
      const p = pressed.current; if (!p) return;
      if (p.invalidated) { finger.cancel(); return; }
      if (p.underneath) {
        const root = page();
        if (root) p.underneath.move(windowPoint(root, cx, cy), frameNow() / 1000);
      }
      if (p.resume) {
        p.resume = false;
        if (scrollOf(lists.current[top()]).max > 0) p.continuedY = cy;
        p.x = cx; p.y = cy;
        lastRow.current = rowAt(cx, cy);
        delayHighlight(p);
        return;
      }
      if (p.continuedY !== undefined && p.timer === undefined && Math.abs(cy - p.continuedY) * p.scale > 10) {
        finger.cancel();
        return;
      }
      const delta = p.pan?.move((cx - p.x) * p.scale, (cy - p.y) * p.scale, time);
      if (delta !== undefined) {
        const L = lists.current[top()], S = scrollOf(L);
        const inside = Math.abs((cy - p.y) * p.scale) <= 10;
        const track = p.scrolling ? p.panRow !== undefined && inside : p.timer !== undefined || inside;
        if (track) {
          const k = rowAt(cx, cy);
          p.panRow = k === null ? null : L.laid.rows[k].item.part;
          highlight(top(), k);
        } else if (!p.scrolling || p.panRow !== undefined) {
          p.panRow = undefined;
          highlight(top(), null);
        }
        if (!p.scrolling) {
          p.scrolling = true; clearTimeout(p.timer); p.timer = undefined; clearTimeout(hover.current); showIndicator(S, true);
        }
        S.offset = rubberBand(p.o0 + delta, S.max, bounds.h);
        applyScroll(L);
        return;
      }
      const k = rowAt(cx, cy), el = panelRef.current?.firstElementChild as HTMLElement | null, scale = el ? W * root.scale.value / el.getBoundingClientRect().width : 1;
      if (p.transfer) {
        if (!p.transfer.origin) {
          const page = el?.offsetParent as HTMLElement | null;
          const width = page?.getBoundingClientRect().width;
          p.transfer.origin = {x: cx, y: cy, scale: page && width ? page.offsetWidth / width : 1};
          return;
        }
        const origin = p.transfer.origin;
        if (!p.transfer.travelled && Math.hypot(cx - origin.x, cy - origin.y) * origin.scale < 10) return;
        if (platform.menuScrubInside && !contextTouch && p.handed && top() === 0) {
          p.transfer.travelled = true;
          if (!hit(cx, cy, true)) return;
        }
        if (contextTouch && p.handed && top() === 0 && !hit(cx, cy)) return;
        p.transfer = undefined;
        p.dragged = true;
        lastRow.current = null;
        return;
      }
      if (!p.dragged && Math.hypot(cx - p.x, cy - p.y) * scale >= 10) p.dragged = true;
      if (p.timer === undefined) {
        if (k !== lastRow.current) highlightTop(k);
      } else if (p.dragged) {
        clearTimeout(p.timer);
        p.timer = undefined;
        highlightTop(k);
      }
      lastRow.current = k;
    },
    up(cx: number, cy: number, time: number) {
      const p = pressed.current; if (!p) return;
      if (p.invalidated) { finger.cancel(); return; }
      clearTimeout(p.timer); clearTimeout(hover.current); pressed.current = null;
      if (p.handed) giveBack('pointerup', cx, cy);
      if (p.scrolling && p.pan) {
        const L = lists.current[top()], S = scrollOf(L);
        fling(L, p.pan.velocity(S));
        if (p.panRow) {
          const k = L.laid.rows.findIndex(row => row.item.part === p.panRow);
          if (k >= 0) activate(top(), k);
        }
        return;
      }
      { const L = lists.current[top()], S = scrollOf(L); if (S.offset < 0 || S.offset > S.max) fling(L, 0); }
      const h = hit(cx, cy, p.tracking?.list === root), li = top();
      if (p.transfer || (contextTouch && p.handed && li === 0 && !p.dragged)) { highlight(li, null); return; }
      if (h && h.li === li && h.k !== null) {
        activate(li, h.k, false, p);
      } else if (h && h.li === li && h.title) { highlight(li, null); pop(li - 1); }
      else if (h && h.li < li) { highlight(li, null); pop(h.li); }
      else highlight(li, null);
    },
    cancel() { const p = pressed.current; if (p) { clearTimeout(p.timer); if (p.handed) giveBack('pointercancel', p.x, p.y); } clearTimeout(hover.current); pressed.current = null; highlight(top(), null); },
  };
  const giveBack = (type: string, cx: number, cy: number) => {
    const el = target(), id = held?.pointerId;
    if (el && id !== undefined) queueMicrotask(() => el.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: held!.pointerType, isPrimary: true, clientX: cx, clientY: cy})));
  };
  const taking = useRef(false);
  useLayoutEffect(() => {
    const el = panelRef.current?.firstElementChild as HTMLElement | null;
    if (!held || !el || held.taken || held.gone) return;
    held.taken = true; taking.current = true;
    const button = target(); if (button) button.dataset.lgHanded = '';
    el.dataset.lgTaken = '';
    el.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, composed: true, pointerId: held.pointerId, pointerType: held.pointerType, isPrimary: true,
      clientX: held.at[0], clientY: held.at[1], button: 0, buttons: 1}));
    taking.current = false; delete el.dataset.lgTaken;
  }, [held]);
  useLayoutEffect(() => {
    const p = pressed.current;
    if (!contextTouch || !p?.handed || morph.phase !== 'open') return;
    const advance = contextUpdates(morph.started), loop = frameLoop(scope);
    const refresh = () => {
      if (p.dragged && lastRow.current !== null && sels.current[0]?.hot === lastRow.current) {
        highlightTop(null);
        lastRow.current = null;
        p.transfer = {};
        p.dragged = false;
      }
    };
    loop.start(() => {
      if (pressed.current !== p || morph.phase !== 'open' || top() !== 0) return false;
      return advance(clock(), refresh);
    });
    return () => loop.stop();
  }, [held, contextTouch]);
  useLayoutEffect(() => {
    const interrupted = () => { if (document.hidden && pressed.current) finger.cancel(); };
    document.addEventListener('visibilitychange', interrupted);
    return () => document.removeEventListener('visibilitychange', interrupted);
  }, [held]);
  useLayoutEffect(() => () => { scrollLoop.stop(); for (const s of sels.current) s?.loop.stop(); stackLoop.stop(); clearTimeout(pressed.current?.timer); clearTimeout(hover.current); }, []);
  const grouped = platform.menuContactGroups && idiom === 'phone' && morph instanceof MenuMorph;
  const contact = (x: number, y: number, id: number): [number, number] => {
    const other = pressed.current?.other;
    if (!other) return [x, y];
    if (id === other.id) { other.x = x; other.y = y; }
    else { other.ax = x; other.ay = y; }
    const li = top(), list = lists.current[li];
    const r = (li ? list.el : panelRef.current?.firstElementChild)?.getBoundingClientRect();
    if (!r?.width || !r.height) return [x, y];
    const mean = (a: number, b: number, start: number, ratio: number) =>
      start + Math.trunc((Math.trunc((a - start) * ratio) + Math.trunc((b - start) * ratio)) / 2) / ratio;
    return [mean(other.ax, other.x, r.left, list.frame.w / r.width), mean(other.ay, other.y, r.top, list.laid.view / r.height)];
  };
  const admit = (e: React.PointerEvent) => {
    const p = pressed.current;
    if (!grouped || !p || p.id === e.pointerId) return;
    if (e.type === 'pointerdown' && e.pointerType === 'touch') {
      if (p.handed && p.transfer) { finger.cancel(); return; }
      if (p.stamp === e.timeStamp && !p.other && !p.handed) {
        p.other = {id: e.pointerId, x: e.clientX, y: e.clientY, ax: p.x, ay: p.y};
        [p.x, p.y] = contact(p.x, p.y, p.id);
        lastRow.current = rowAt(p.x, p.y);
      }
    } else if (p.other?.id === e.pointerId) {
      return;
    } else if ((e.type === 'pointerup' || e.type === 'pointercancel') && e.pointerType === 'touch' &&
        p.timer !== undefined && !p.handed && !p.scrolling) {
      clearTimeout(p.timer);
      p.timer = undefined;
      highlightTop(lastRow.current);
    }
    e.stopPropagation();
  };
  const handlers = {
    onPointerDownCapture: admit, onPointerMoveCapture: admit, onPointerUpCapture: admit, onPointerCancelCapture: admit,
    onLostPointerCaptureCapture: admit,
    onPointerDown: (e: React.PointerEvent) => finger.down(e.clientX, e.clientY, eventTime(e), e.pointerId, e.timeStamp, e.pointerType === 'touch'),
    onPointerMove: (e: React.PointerEvent) => finger.move(...contact(e.clientX, e.clientY, e.pointerId), eventTime(e)),
    onPointerUp: (e: React.PointerEvent) => finger.up(...contact(e.clientX, e.clientY, e.pointerId), eventTime(e)),
    onPointerCancel: () => finger.cancel(),
    onLostPointerCapture: (e: React.PointerEvent) => {
      if ((grouped && e.pointerType === 'touch') || (contextTouch && pressed.current?.handed && held?.pointerId === e.pointerId)) finger.cancel();
      else finger.up(e.clientX, e.clientY, eventTime(e));
    }};
  const navTop = top(), navList = lists.current[navTop];
  const [active, setActive] = useState<number | null>(null);
  const navRows = useRef<(HTMLElement | null)[]>([]), navLabels = useRef<(string | null)[]>([]), keyed = useRef(false), pending = useRef<number | 'first' | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (closing) return;
    let updated = false;
    const scroll = scrollOf(root), max = root.laid.height - root.laid.view;
    if (scroll.max !== max) {
      scroll.max = max;
      scroll.offset = Math.max(0, Math.min(max, scroll.offset));
      if (max === 0) stopScroll(scroll);
      applyScroll(root);
      updated = true;
    }
    const reconcile = (L: List) => {
      const p = pressed.current;
      if (!p || p.tracking?.list !== L || L !== lists.current[navTop]) return false;
      const next = snapshot(L);
      if (!p.tracking.rows) { p.tracking.rows = next; return false; }
      const previous = p.tracking.rows;
      const changed = previous.length !== next.length || next.some(({part, disabled, checked, label}, i) =>
        previous[i].part !== part || previous[i].disabled !== disabled || previous[i].checked !== checked || previous[i].label !== label);
      if (!changed) return false;
      p.tracking.rows = next;
      const passes = menuUpdatePasses(previous, next);
      if (passes === 1) {
        const held = lastRow.current === null ? undefined : previous[lastRow.current]?.part;
        if (!p.scrolling && p.timer === undefined && held?.kind === 'submenu' &&
            next.some(row => row.part === held && !row.disabled)) {
          p.invalidated = true;
          const index = next.findIndex(row => row.part === held);
          if (lastRow.current !== index) highlight(navTop, index, true);
          lastRow.current = index;
        } else finger.cancel();
      } else {
        p.renewed = true; p.invalidated = false;
        clearTimeout(p.timer);
        highlightTop(null);
        p.dragged = false; p.pan = undefined; p.scrolling = false;
        p.continuedY = undefined;
        const latency = navTop === 1
          ? menuContinuationDelay(platform.menuNestedTiming, passes, frameNow() - p.downAt, p.windowMs)
          : 0;
        p.resume = p.timer === undefined || latency === undefined;
        lastRow.current = null;
        if (p.resume) {
          p.timer = undefined;
        } else {
          delayHighlight(p, latency);
          queueMicrotask(() => {
            if (pressed.current !== p || p.tracking?.rows !== next || p.resume) return;
            lastRow.current = rowAt(p.x, p.y);
          });
        }
      }
      return true;
    };
    reconcile(root);
    for (let i = 1; i < lists.current.length; i++) {
      const L = lists.current[i];
      if (L.leaving) break;
      const parent = lists.current[L.parent];
      const k = parent.laid.rows.findIndex(row => row.item.part === L.branch);
      const entry = parent.laid.rows[k]?.item;
      if (!entry?.sub?.length || entry.part.props.disabled) {
        if (pressed.current) finger.cancel();
        L.row = -1;
        pop(L.parent, refreshable && !entry?.sub?.length && !!prior.current.length);
        return;
      }
      if (!updated && L.row === k && L.sections === entry.sub) {
        reconcile(L);
        continue;
      }
      const heldRow = i === navTop && pressed.current && lastRow.current !== null ? L.laid.rows[lastRow.current]?.item.part : null;
      L.row = k;
      if (L.cascaded) {
        L.sections = entry.sub;
        L.laid = layout(L.metrics!, entry.sub, false);
        L.frame.h = L.laid.view;
      } else Object.assign(L, stackPlacement(L.parent, k, entry.sub));
      L.retainedTitle = undefined;
      if (!reconcile(L) && heldRow) {
        const index = L.laid.rows.findIndex(r => r.item.part === heldRow);
        if (index < 0 || heldRow.props.disabled) finger.cancel();
        else {
          if (index !== lastRow.current && pressed.current && pressed.current.timer === undefined &&
              !pressed.current.scrolling && sels.current[i]?.hot === lastRow.current) highlight(i, index, true);
          lastRow.current = index;
        }
      }
      const scroll = scrollOf(L);
      scroll.max = L.laid.height - L.laid.view;
      scroll.offset = Math.max(0, Math.min(scroll.max, scroll.offset));
      updated = true;
    }
    if (updated) { rerender(n => n + 1); animate(); }
  });
  useLayoutEffect(() => {
    if (!refreshable || closing || !settledRef.current) { finishChange(); prior.current = []; return; }
    const open = lists.current.filter(L => !L.leaving), before = prior.current;
    prior.current = open.map(previousList);
    const removed = before.some(p => p.obj.removing && lists.current.includes(p.obj));
    if (!removed && !open.some((L, i) => before[i]?.obj === L && rowsChanged(before[i], L))) return;
    if (!before.length || (!removed && before.length !== open.length)) return;
    finishChange();
    const old = stackBounds(before.map(p => p.frame)), next = stackBounds(open.map(L => L.frame));
    const motion = new MenuListUpdate(removed ? 'remove' : open.length > 1 ? 'stack' : 'root');
    change.current = {motion, prior: before, oldH: old.h, h: next.h, pivot: button.y + button.h / 2 - next.y};
    for (const p of before) {
      if (p.obj.leaving || !p.laid.rows.every(({item}) => typeof item.part.props.children !== 'object' && typeof item.part.props.icon !== 'object')) continue;
      const child = before.find(({obj}) => obj.removing && lists.current[obj.parent] === p.obj);
      const source = child?.obj.branch;
      p.obj.previous = source ? {...p.laid, rows: p.laid.rows.filter((_, i) => p.parts[i] !== source)} : p.laid;
    }
    animate();
    rerender(n => n + 1);
  });
  useLayoutEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const consume = (e: TouchEvent) => {
      if (e.cancelable && e.target instanceof Element && e.target.closest('[role="menu"]')) e.preventDefault();
    };
    el.addEventListener('touchstart', consume, {passive: false});
    return () => el.removeEventListener('touchstart', consume);
  }, []);
  navRows.current.length = navLabels.current.length = navList?.laid.rows.length ?? 0;
  const enabled = (k: number) => !!navList?.laid.rows[k] && !navList.laid.rows[k].item.part.props.disabled;
  const edgeRow = (from: 'first' | 'last') => { const n = navList?.laid.rows.length ?? 0; for (let i = 0; i < n; i++) { const k = from === 'first' ? i : n - 1 - i; if (enabled(k)) return k; } return null; };
  const {context: floating} = useFloating({open: !closing});
  const listNav = useListNavigation(floating, {listRef: navRows, activeIndex: active, onNavigate: (i) => { if (i !== null && keyed.current && !pressed.current) setActive(i); }, loop: true,
    focusItemOnOpen: false, focusItemOnHover: false, openOnArrowKeyDown: false, scrollItemIntoView: false, disabledIndices: (i) => !enabled(i)});
  const typeahead = useTypeahead(floating, {listRef: navLabels, activeIndex: active, onMatch: (i) => { keyed.current = true; setActive(i); }});
  const {getFloatingProps, getItemProps} = useInteractions([listNav, typeahead]);
  const back = () => {
    const li = top(), L = lists.current[li];
    if (li === 0) { close(); return; }
    if (pressed.current) finger.cancel();
    pending.current = L.row;
    pop(L.parent);
  };
  const rowKey = (k: number) => (e: React.KeyboardEvent) => {
    if (closing) return;
    const li = top(), entry = lists.current[li]?.laid.rows[k]?.item; if (!entry) return;
    if (e.key === 'Enter' || e.key === ' ' || (e.key === 'ArrowRight' && entry.sub)) {
      e.preventDefault();
      if (pressed.current) finger.cancel();
      activate(li, k, true);
    } else if (e.key === 'ArrowLeft' && li > 0) { e.preventDefault(); back(); }
  };
  const navProps = (k: number) => ({ref: (el: HTMLElement | null) => { navRows.current[k] = el; navLabels.current[k] = el?.textContent ?? null; }, tabIndex: k === active ? 0 : -1,
    ...getItemProps({onKeyDown: rowKey(k)})});
  const shownTop = useRef(navTop);
  useLayoutEffect(() => {
    if (closing) return;
    if (keyOpen.current && navTop === 0) {
      const next = edgeRow(keyOpen.current);
      keyOpen.current = null;
      keyed.current = true;
      shownTop.current = navTop;
      if (next !== active) { setActive(next); return; }
    } else if (shownTop.current !== navTop) {
      shownTop.current = navTop;
      const p = pending.current; pending.current = null;
      const next = p === 'first' ? edgeRow('first') : p;
      if (next !== active) { setActive(next); return; }
    }
    if (active === null || !keyed.current) return;
    const L = lists.current[navTop]; if (!L?.laid.rows[active]) return;
    highlight(navTop, active);
    const S = scrollOf(L), ry = L.laid.rows[active].y;
    if (S.max > 0) {
      const o = Math.max(0, Math.min(S.max, ry < S.offset + PAD ? ry - PAD : ry + ROW > S.offset + L.laid.view - PAD ? ry + ROW + PAD - L.laid.view : S.offset));
      if (o !== S.offset) { S.offset = o; applyScroll(L); }
    }
    navRows.current[active]?.focus({preventScroll: true});
  }, [active, navTop, closing]);
  useEffect(() => {
    if (closing) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); keyed.current = true; back(); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !wrapper.current?.contains(document.activeElement)) {
        e.preventDefault(); keyed.current = true;
        const k = edgeRow(e.key === 'ArrowUp' ? 'last' : 'first'); if (k === active && k !== null) navRows.current[k]?.focus({preventScroll: true}); else setActive(k);
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  });
  useLayoutEffect(() => {
    if (!closing) {
      colorRunning.current = glowRunning.current = false;
      if (sels.current[0]?.clearing) {
        sels.current[0].loop.stop();
        sels.current.length = 0;
        rerender(n => n + 1);
      }
      return;
    }
    if (wrapper.current?.contains(document.activeElement)) target()?.focus({preventScroll: true});
    keyed.current = false;
    pending.current = null;
    setActive(null);
    if (platform.menuClearHighlightOnDismiss && morph instanceof MenuMorph && sels.current.length) {
      colorRunning.current = sels.current.some(s => s && menuColorRunning(s.color));
      const sel = sels.current[0];
      if (reentry !== undefined && lists.current.length === 1 && sel?.root.target === 1 && menuColorRunning(sel.root)) {
        sel.clearing = true;
        colorRunning.current = true;
      } else {
        for (const s of sels.current) s?.loop.stop();
        sels.current.length = 0;
        rerender(n => n + 1);
      }
    }
    finger.cancel();
  }, [closing]);
  const snapAt = (fx: number, fy: number) => (ry: number) => (v: number, axis: 0 | 1) => Math.floor((v + (axis ? fy + ry : fx)) * dpr + .5 + 1e-6) / dpr - (axis ? fy + ry : fx);
  return (
    <div ref={wrapper} style={{display: 'contents'}} {...getFloatingProps()} onKeyDownCapture={() => { keyed.current = true; }} onPointerDownCapture={() => { keyed.current = false; }}>
      {
}
      {
}
      {!closing && <MenuBackdrop pullDown={morph instanceof MenuMorph} close={close} />}
      <GlassContainer spacing={0} animation={null} live={live}>
      {running && <span ref={sourceRef} style={{display: 'contents'}}>
        { }
        <span style={{position: 'absolute', left: button.x, top: button.y, pointerEvents: 'none'}}>
          {copy(sourceMotion, button)}
        </span>
      </span>}
      <span ref={panelRef} style={{display: 'contents'}}>
      <Glass role="menu" data-lg-list-update={root.previous ? '' : undefined} data-lg-scroll-menu={laid.height > laid.view ? '' : undefined} radius={RADIUS} tracksLuma={false} interactive flex="menu" motion={panelMotion} style={{position: 'absolute', left: x, top: y, width: W, height: laid.view, fontSize: FONT, lineHeight: `${LINE}px`, userSelect: 'none', pointerEvents: closing ? 'none' : undefined}}
        {...handlers}>
        { }
        <div ref={contentRef} style={{position: 'absolute', inset: 0}}>
          <Scrolled scroll={scrollOf(root)} height={laid.height}>
            <Collections list={root} lead={lead} checks={checks} sel={sels.current[0]} dpr={dpr} snap={snapAt(x, y - shownOffset(scrollOf(root)))} nav={navTop === 0 ? navProps : undefined} />
          </Scrolled>
        </div>
        <Indicator scroll={scrollOf(root)} />
      </Glass>
      </span>
      </GlassContainer>
      {lists.current.map((L, i) => i > 0 && <SubList key={L.id} list={L} nav={navTop === i ? navProps : undefined} sel={sels.current[i]} dpr={dpr} snap={snapAt(Math.floor(L.frame.x * dpr + 1e-6) / dpr, Math.floor(L.frame.y * dpr + 1e-6) / dpr)} closing={closing} handlers={handlers} />)}
      {fading.current.map(L => <SubList key={L.id} list={L} dpr={dpr} snap={snapAt(Math.floor(L.frame.x * dpr + 1e-6) / dpr, Math.floor(L.frame.y * dpr + 1e-6) / dpr)} closing handlers={handlers} />)}
    </div>
  );
}

function Scrolled({scroll, height, children}: {scroll: Scroll; height: number; children: ReactNode}) {
  const {W} = useMetrics();
  return <div data-lg-viewport="" style={{position: 'absolute', inset: 0, overflow: 'hidden'}}>
    <div ref={(el) => { scroll.el = el; }} data-lg-exact="" data-lg-origin={`0 ${-shownOffset(scroll)}`} style={{position: 'absolute', left: 0, top: 0, width: W, height, translate: `0 ${-shownOffset(scroll)}px`}}>{children}</div>
  </div>;
}
function Indicator({scroll}: {scroll: Scroll}) {
  const {W, IND_INSET} = useMetrics();
  return scroll.max > 0 ? <div ref={(el) => { scroll.bar = el; }} style={{position: 'absolute', left: W - 6, top: IND_INSET, width: 3, height: 0, borderRadius: 1.5, background: 'var(--lg-menu-indicator)', opacity: 0}} /> : null;
}

type RowNav = (k: number) => Record<string, unknown>;
function writeRows(L: List, incoming: number, outgoing: number) {
  if (L.rows) L.rows.style.opacity = incoming === 1 ? '' : String(incoming);
  if (!L.outgoing) return;
  const [dx, dy] = L.motion.translation, [sx, sy] = L.motion.scale;
  const dh = ((L.previous?.height ?? 0) - L.frame.h) / 2;
  const h = L.frame.h * (typeof L.motion.shape === 'number' ? L.motion.shape : L.motion.shape[1]);
  present(L.outgoing, {x: dx, y: dy + (L.frame.h - h) * sy / 2 + (sy - 1) * dh,
    scale: [sx, sy], each: outgoing === 1 ? undefined : outgoing});
}
const inertRow = () => ({role: undefined, 'data-menu-row': undefined, 'aria-checked': undefined,
  'aria-disabled': undefined, 'aria-haspopup': undefined});
function Collections({list, ...props}: Omit<React.ComponentProps<typeof ListContent>, 'laid'> & {list: List}) {
  const prior = list.previous;
  if (!list.refreshable) return <ListContent {...props} laid={list.laid} />;
  return <>
    <div ref={el => { list.rows = el; }} style={{position: 'absolute', inset: 0}}>
      <ListContent {...props} laid={list.laid} />
    </div>
    {prior && <GlassLayer ref={el => { list.outgoing = el; }} aria-hidden inert style={{position: 'absolute', left: 0, top: 0, width: '100%', height: prior.height, pointerEvents: 'none'}}>
      <ListContent {...props} laid={prior} nav={inertRow} sel={undefined} />
    </GlassLayer>}
  </>;
}

function ListContent({laid, lead, checks, sel, snap, dpr, nav}: {laid: Laid; lead: number; checks: boolean; sel?: Sel; dpr: number; snap: (ry: number) => (v: number, axis: 0 | 1) => number; nav?: RowNav}) {
  const {W, ROW, PAD, INSET, HEADER_TOP, HEADER_FONT, HEADER_LINE} = useMetrics(), headerTone = useGlassPlatform().palette.menu.headerTone;
  return <>
    {sel && sel.hot !== null && (
      <span ref={(el) => { sel.el = el; if (el) { el.style.top = `${sel.y.value}px`; (el.querySelector('[data-lg-highlight]') as HTMLElement | null)?.style.setProperty('opacity', String(Math.max(0, Math.min(1, sel.color.value * sel.root.value)))); } }} style={{position: 'absolute', left: PAD}}>
        <Vibrant tone="menu-highlight" style={{display: 'block', width: W - 2 * PAD, height: ROW}}>
          <HighlightShape dpr={dpr} opacity={0} />
        </Vibrant>
      </span>
    )}
    {laid.headers.map(({title, y: hy}) => (
      headerTone
        ? <Vibrant key={`h${hy}`} tone={headerTone} style={{position: 'absolute', left: lead, top: hy + HEADER_TOP, width: W - lead - INSET, fontSize: HEADER_FONT, fontWeight: 500, lineHeight: `${HEADER_LINE}px`, whiteSpace: 'nowrap', color: 'rgb(from var(--lg-menu-header) 0 0 0 / calc(alpha * 1000))'}}>{title}</Vibrant>
        : <span key={`h${hy}`} style={{position: 'absolute', left: lead, top: hy + HEADER_TOP, width: W - lead - INSET, fontSize: HEADER_FONT, fontWeight: 500, lineHeight: `${HEADER_LINE}px`, whiteSpace: 'nowrap', color: 'var(--lg-menu-header)'}}>{title}</span>
    ))}
    { }
    {laid.separators.map((sy) => <Separator key={`s${sy}`} y={sy} />)}
    {laid.rows.map(({item, y: ry, sectionIcon}, k) => <Row key={k} index={k} item={item.part.props} submenu={!!item.sub} sectionIcon={sectionIcon} y={ry} lead={lead} checks={checks} snap={snap(ry)} nav={nav?.(k)} />)}
  </>;
}
function Separator({y}: {y: number}) {
  const {W, SEP} = useMetrics();
  return <div style={{position: 'absolute', left: SEP, top: Math.floor(y), translate: `0 ${y - Math.floor(y)}px`, width: W - 2 * SEP, height: 1, background: 'var(--lg-menu-separator)'}} />;
}

function SubList({list: L, sel, dpr, snap, closing, handlers, nav}: {list: List; sel?: Sel; dpr: number; snap: (ry: number) => (v: number, axis: 0 | 1) => number; closing: boolean;
  handlers: Record<string, (e: React.PointerEvent) => void>; nav?: RowNav}) {
  const parentM = useMetrics(), M = L.metrics ?? parentM;
  const {W, ROW, PAD, INSET, CHECK, ICON, ICON_X, TITLE_TOP, SUB_TITLE, RADIUS, FONT, LINE, CHEVRON} = M;
  const t = L.retainedTitle ?? L.branch!.props, checks = L.sections.some((s) => s.items.some((i) => i.part.props.checked !== undefined)), lead = INSET + (checks ? CHECK : 0);
  const tLead = L.titleLead ?? lead, titleX = tLead + (t.icon ? ICON : 0), symbol = typeof t.icon === 'string' ? t.icon : null, entry = useIcon(symbol ?? '', FONT, 'menu'), bold = useIcon(symbol ?? '', FONT, 'menutitle');
  const chevronInk = useChevronInk(), right = useIcon('chevron.right', 17, 'menuchevron'), parts = (L.parts ??= {});
  const ts = snap(PAD), cx = ICON_X + (tLead > INSET ? CHECK : 0), phase = (v: number) => { const d = v * dpr; return d - Math.floor(d + 1e-6); };
  const iconAt = (e: {frame: [number, number]; center?: number}) => ({position: 'absolute' as const, left: ts(cx - e.frame[0] / 2, 0), top: ts(ROW / 2 - (e.center ?? 0), 1)});
  return (
    <MetricsCtx.Provider value={M}>
    <GlassContainer spacing={0} animation={null} live={L.live}>
    <span ref={(el) => { L.el = el?.firstElementChild as HTMLElement | null; }} style={{display: 'contents'}}>
    <Glass role={L.removing ? undefined : 'menu'} aria-hidden={L.removing} inert={L.removing} data-lg-list-update={L.previous ? '' : undefined} snap={false} data-lg-origin={`${L.frame.x} ${L.frame.y}`} data-lg-scroll-menu={L.laid.height > L.laid.view ? '' : undefined} aria-label={typeof t.children === 'string' ? t.children : undefined} radius={RADIUS} tracksLuma={false} interactive flex="menu" motion={L.motion} data-lg-clip="" data-lg-phase={`${phase(L.frame.x)} ${phase(L.frame.y)}`}
      style={{position: 'absolute', left: L.frame.x, top: L.frame.y, width: W, height: L.laid.view, fontSize: FONT, lineHeight: `${LINE}px`, userSelect: 'none', pointerEvents: closing || L.leaving ? 'none' : undefined}} {...handlers}>
      <div ref={(el) => { L.content = el; }} style={{position: 'absolute', inset: 0}}>
        <Scrolled scroll={L.scroll!} height={L.laid.height}>
        {!L.cascaded && <>
        { }
        <span style={{position: 'absolute', left: PAD, top: PAD}}>
          <Vibrant tone="menu-highlight" style={{display: 'block', width: W - 2 * PAD, height: ROW}}>
            <HighlightShape dpr={dpr} opacity={1} shape={(el) => { parts.hl = el; }} />
          </Vibrant>
        </span>
        <div style={{position: 'absolute', left: 0, top: PAD, width: W, height: ROW, color: 'var(--lg-menu-label)'}}>
          {symbol && entry ? <>
            <span ref={(el) => { parts.icon = el; }} style={{opacity: 0}}><NamedIcon name={symbol} size={FONT} variant="menu" style={iconAt(entry)} /></span>
            <span ref={(el) => { parts.boldIcon = el; }}><NamedIcon name={symbol} size={FONT} variant={bold ? 'menutitle' : 'menu'} style={iconAt(bold ?? entry)} /></span>
          </> : t.icon && !symbol ? <span style={{position: 'absolute', left: cx, top: ROW / 2, translate: '-50% -50%', display: 'flex'}}>{t.icon}</span> : null}
          <span ref={(el) => { parts.regular = el; }} style={{position: 'absolute', left: titleX, top: TITLE_TOP, width: W - titleX - INSET - 20, whiteSpace: 'nowrap', opacity: 0, transformOrigin: 'left'}}>{t.children}</span>
          <span ref={(el) => { parts.bold = el; }} style={{position: 'absolute', left: titleX, top: TITLE_TOP, width: W - titleX - INSET - 20, whiteSpace: 'nowrap', fontWeight: 600, transformOrigin: 'left'}}>{t.children}</span>
          { }
          {right ? <span ref={(el) => { parts.right = el; }} data-lg-rotate="90"><NamedIcon name="chevron.right" size={17} variant="menuchevron" style={{position: 'absolute', left: ts(W - CHEVRON - right.frame[0] / 2, 0), top: ts(ROW / 2 - (right.center ?? 0), 1), color: chevronInk}} /></span>
            : <Chevron svgRef={(el) => { parts.svg = el; }} />}
        </div>
        <Separator y={SUB_TITLE} />
        </>}
        <Collections list={L} lead={lead} checks={checks} sel={sel} dpr={dpr} snap={snap} nav={nav} />
        </Scrolled>
      </div>
      <Indicator scroll={L.scroll!} />
    </Glass>
    </span>
    </GlassContainer>
    </MetricsCtx.Provider>
  );
}

function useChevronInk() {
  const scheme = useGlassScheme();
  return useGlassPlatform().palette.menu.chevron?.[scheme] ?? 'var(--lg-label)';
}

function Chevron({svgRef}: {svgRef?: (el: SVGSVGElement | null) => void}) {
  const {W, ROW, CHEVRON} = useMetrics(), chevronInk = useChevronInk();
  return (
    <svg ref={svgRef} width={28 / 3} height={38 / 3} viewBox={`0 0 ${28 / 3} ${38 / 3}`} style={{position: 'absolute', left: W - CHEVRON - 14 / 3, top: ROW / 2 - 19 / 3, color: chevronInk, overflow: 'visible'}}>
      <MaterialInk glyph="forward" to={fallbackInk('chevron.right', 17, 'menuchevron')} />
    </svg>
  );
}

function Row({index, item, submenu, sectionIcon, y, lead, checks, snap, nav}: {index: number; item: MenuItemProps; submenu: boolean; sectionIcon: boolean; y: number; lead: number; checks: boolean; snap: (v: number, axis: 0 | 1) => number; nav?: Record<string, unknown>}) {
  const {W, ROW, INSET, CHECK, CHECK_FONT, ICON, ICON_X, SECTION_ICON, TITLE_TOP, FONT, CHECK_X, CHEVRON} = useMetrics();
  const {icon, children, destructive, disabled, checked} = item;
  const dark = useGlassScheme() === 'dark', platform = useGlassPlatform();
  const alternate = useIcon('circle.righthalf.filled', FONT, 'menu');
  const symbol = dark && alternate && icon === 'circle.lefthalf.filled' ? 'circle.righthalf.filled' : typeof icon === 'string' ? icon : null;
  const entry = useIcon(symbol ?? '', FONT, 'menu');
  const check = useIcon('checkmark', CHECK_FONT, 'menucheck'), chevron = useIcon('chevron.right', 17, 'menuchevron'), chevronInk = useChevronInk(), cx = ICON_X + (checks ? CHECK : 0);
  const titleX = lead + (icon || (SECTION_ICON && sectionIcon) ? ICON : 0);
  const content = (
    <>
      {checked && (check ? <NamedIcon name="checkmark" size={CHECK_FONT} variant="menucheck" style={{position: 'absolute', left: snap(CHECK_X, 0), top: snap(ROW / 2 - (check.center ?? 0), 1)}} />
        : <NamedIcon name="checkmark" size={CHECK_FONT} variant="menucheck" style={{position: 'absolute', left: CHECK_X, top: ROW / 2 - (CHECK_FONT === 15 ? 5.5 : 6.167)}} />)}
      {symbol && entry ? <span data-lg-rotate={dark && symbol === 'circle.lefthalf.filled' ? 180 : undefined}><NamedIcon name={symbol} size={FONT} variant="menu" style={{position: 'absolute', left: snap(cx - entry.frame[0] / 2, 0), top: snap(ROW / 2 - (entry.center ?? 0), 1)}} /></span>
        : icon && !symbol ? <span style={{position: 'absolute', left: cx, top: ROW / 2, translate: '-50% -50%', display: 'flex'}}>{icon}</span> : null}
      <span style={{position: 'absolute', left: titleX, top: TITLE_TOP, width: W - titleX - INSET - (submenu ? 20 : 0), whiteSpace: 'nowrap'}}>{children}</span>
    </>
  );
  const tone = disabled ? platform.palette.disabled.menuTone ?? 'secondary-label' : destructive ? 'red' : null;
  const chev = submenu && (chevron ? <NamedIcon name="chevron.right" size={17} variant="menuchevron" style={{position: 'absolute', left: snap(W - CHEVRON - chevron.frame[0] / 2, 0), top: snap(ROW / 2 - (chevron.center ?? 0), 1), color: chevronInk}} /> : <Chevron />);
  return (
    <div role={checked !== undefined ? 'menuitemcheckbox' : 'menuitem'} aria-checked={checked} data-menu-row={index} aria-haspopup={submenu ? 'menu' : undefined} aria-disabled={disabled || undefined} {...nav}
      style={{position: 'absolute', left: 0, top: y, width: W, height: ROW, color: 'var(--lg-menu-label)'}}>
      { }
      {tone ? <Vibrant tone={tone} style={{display: 'block', position: 'relative', width: '100%', height: '100%'}}>{content}</Vibrant> : content}
      {chev}
    </div>
  );
}
