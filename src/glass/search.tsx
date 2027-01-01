import {Input} from '@base-ui/react/input';
import {Button as BaseButton} from '@base-ui/react/button';
import {createContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {Glass, GlassContainer, NamedIcon, useFrameScope, useGlassDpr, useGlassFlexReset, useGlassIdiom, useGlassPage, useGlassPlatform, useGlassPose, useGlassScheme, useGlassSizeClass, useIcon, Vibrant, type Idiom} from './react';
import type {Platform} from './platform/types';
import {MorphSlot, Toolbar, ToolbarGroup, ToolbarItem, ToolbarSpacer, frameLead, useBar, useBarFrame} from './toolbar';
import {bezierAt, containerMorph, type MorphSettings} from './morph';
import {commit, frameLoop, frameNow, present} from './frame';
import {criticalSpring} from './pocket';
import {pixelsURL, supercircleField} from './supercircle';

/** Props of `SearchBar`. */
export const TabSearchContext = createContext<SearchBarProps & {room?: number} | null>(null);

export interface SearchBarProps {
  /** The query. */
  text: string;
  /** Called as the query changes. */
  onTextChange: (text: string) => void;
  /** Its placeholder (default "Search"). */
  prompt?: string;
  /** Called on Return outside IME composition. On a phone a nonempty query then loses focus and stays open. */
  onSubmit?: (text: string) => void;
  /** Called when search opens or closes. Losing focus alone can leave it open. */
  onActiveChange?: (active: boolean) => void;
  /** The software keyboard's height in CSS px (0: none). While editing, the field moves above it. `useKeyboardHeight()` reads the browser's. */
  keyboard?: number;
  /** Your own magnifier. */
  icon?: ReactNode;
  style?: CSSProperties;
}

const BAR = {inset: 28, height: 48, gap: 12, close: 48}, KEY = {inset: 12}, ICON = {x: 18, y: 43 / 3}, TEXT = {x: 139 / 3, y: 14, right: 58 / 3}, CLEAR = 20;
export const SEARCH_FIELD_MORPH: MorphSettings = {...containerMorph(12),
  transition: [.26, .25], appear: [.5, .3], delay: {factor: .4, min: .1, max: .2},
  pulse: {up: [.1, .25], height: [.176, .4], heightDelay: .08, width: [.196, .4], widthDelay: .1, maxScale: 1.2, maxPoints: 10, blur: null}, maxDistance: 12,
  kick: {...containerMorph(12).kick, scale: 0}};

function useSearchInput(text: string, onTextChange: SearchBarProps['onTextChange'], onSubmit: SearchBarProps['onSubmit'], cancel: () => void) {
  const phone = useGlassIdiom() === 'phone';
  const [edit, setEdit] = useState<string | null>(null);
  useLayoutEffect(() => { if (edit !== null) setEdit(null); }, [edit]);
  return {
    value: edit ?? text,
    onChange(e: React.ChangeEvent<HTMLInputElement>) {
      setEdit(e.currentTarget.value);
      onTextChange(e.currentTarget.value);
    },
    onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
      if (e.nativeEvent.isComposing) {
        if (e.key === 'Escape') e.preventDefault();
        return;
      }
      if (e.key === 'Enter') {
        onSubmit?.(text);
        if (phone && text) e.currentTarget.blur();
      }
      if (e.key === 'Escape') cancel();
    },
  };
}

function useSearchTap(input: React.RefObject<HTMLInputElement | null>, active: boolean, phone: boolean) {
  const page = useGlassPage();
  const tap = useRef<{id: number; x: number; y: number; limit: number} | null>(null);
  const cancel = (e: React.PointerEvent) => { if (tap.current?.id === e.pointerId) tap.current = null; };
  const move = (e: React.PointerEvent) => {
    const p = tap.current;
    if (p?.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > p.limit) tap.current = null;
  };
  return {
    onPointerDown(e: React.PointerEvent) {
      if (!e.isPrimary || e.defaultPrevented) return;
      const track = phone && e.pointerType === 'touch' && input.current !== document.activeElement;
      if (!active || track) e.preventDefault();
      const root = track && page(), scale = root && root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
      tap.current = {id: e.pointerId, x: e.clientX, y: e.clientY, limit: track ? 60 * scale : Infinity};
    },
    onPointerMove: move,
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerUp(e: React.PointerEvent) {
      move(e);
      if (tap.current?.id !== e.pointerId) return;
      tap.current = null;
      input.current?.focus();
    },
  };
}


/** A search field in a bottom bar (a `<Toolbar>` holding it, at the bottom of the screen). As a `<NavigationPage toolbar>` with `<GlassRoot idiom="pad">` it goes into the navigation bar: a trailing field at regular width, the drawer under the title at compact width. */
export function SearchBar({style, ...props}: SearchBarProps) {
  return <Toolbar style={style}><SearchField {...props} /></Toolbar>;
}

function Prompt({left, right, top, height, children}: {left: number; right: number; top: number; height: number; children: ReactNode}) {
  const p = useGlassPlatform().searchPrompt!;
  return <Vibrant aria-hidden tone={p.tone} style={{position: 'absolute', left, right, top, height, overflow: 'hidden', fontSize: 17, lineHeight: `${height}px`, fontWeight: p.weight, whiteSpace: 'pre', pointerEvents: 'none'}}>{children}</Vibrant>;
}
function useFieldPlaces() {
  const rule = useGlassPlatform().searchField, dpr = useGlassDpr(), px = (v: number) => Math.round(v * dpr) / dpr;
  const icon = useIcon('magnifyingglass', 17, 'field')?.frame ?? [62 / 3, 58 / 3], xmark = useIcon('xmark.circle.fill', 17, 'field')?.frame ?? [20, 20];
  if (!rule) return {variant: undefined, keyboard: KEY.inset,
    bar: {icon: [ICON.x, ICON.y], text: TEXT.x, clear: {right: TEXT.right, top: (BAR.height - CLEAR) / 2, width: CLEAR, height: CLEAR}},
    field: {icon: [DRAWER_ICON.x, px(DRAWER_ICON.y)], text: px(DRAWER_TEXT.x),
      clear: {right: px(DRAWER_CLEAR.right), top: px(DRAWER_CLEAR.top), width: Math.ceil(DRAWER_CLEAR.w * dpr - 1e-9) / dpr, height: DRAWER_CLEAR.h}}};
  const place = (H: number, gap: number, right: number) => { const top = (h: number) => px((H - h) / 2) - 1 / dpr;
    return {icon: [rule.lead, top(icon[1])], text: px(rule.lead + icon[0] + gap), clear: {right: px(right), top: top(xmark[1]), width: xmark[0], height: xmark[1]}}; };
  return {variant: 'field', keyboard: rule.keyboard, bar: place(BAR.height, rule.gap.bar, rule.right.bar), field: place(DRAWER.h, rule.gap.field, rule.right.field)};
}
const promptStyle = (p: {weight: number} | undefined, glass: boolean) => (p ? {'--lg-prompt-weight': p.weight, ...(glass ? {'--lg-prompt': 'transparent'} : null)} as CSSProperties : null);

export function SearchField({text, onTextChange, prompt = 'Search', onSubmit, onActiveChange, keyboard = 0, icon, leaving = null}: Omit<SearchBarProps, 'style'> & {leaving?: (() => void) | null}) {
  const [active, setActive] = useState(false), prompts = useGlassPlatform().searchPrompt, promptVars = promptStyle(prompts, true), {bar: at, keyboard: over, variant} = useFieldPlaces();
  const input = useRef<HTMLInputElement>(null), bar = useBar(), phone = useGlassIdiom() === 'phone';
  const tap = useSearchTap(input, active, phone);
  const lifted = active && keyboard > 0;
  const activate = (v: boolean) => {
    if (v === active) return;
    if (bar?.live.current) for (const e of bar.morph.entries) e.snap = e.read(true);
    setActive(v); onActiveChange?.(v);
  };
  const cancel = () => { onTextChange(''); input.current?.blur(); activate(false); };
  const editing = useSearchInput(text, onTextChange, onSubmit, cancel);
  const was = useRef(active);
  useLayoutEffect(() => {
    if (was.current !== active && bar) { bar.morph.settings = SEARCH_FIELD_MORPH; bar.morph.change(); }
    was.current = active;
  }, [active, bar]);
  useLayoutEffect(() => { bar?.setLift(lifted ? {left: over, right: over, bottom: keyboard + over} : null); }, [lifted, keyboard, bar, over]);
  useLayoutEffect(() => () => bar?.setLift(null), [bar]);
  const [closing, setClosing] = useState(false), shownBefore = useRef(false);
  if (shownBefore.current && !active && !closing && bar?.live.current) setClosing(true);
  shownBefore.current = active;
  const close = active || closing;
  return <>
    {
}
    <ToolbarGroup fill leaving={leaving} style={{cursor: 'text'}} {...tap}>
      {
}
      <span data-lg-fill="" style={{position: 'absolute', inset: 0}}><span {...{drawable: ''}} data-lg-item="" style={{position: 'absolute', inset: 0}}>
        <span style={{position: 'absolute', left: at.icon[0], top: at.icon[1], color: 'var(--lg-label)', lineHeight: 0}}>{icon ?? <NamedIcon name="magnifyingglass" size={17} variant={variant} />}</span>
        <Input ref={input} type="search" {...editing} placeholder={prompt} aria-label={prompt} enterKeyHint="search"
          onFocus={() => activate(true)}
          className="lg-search-input"
          style={{position: 'absolute', left: at.text, top: TEXT.y, right: at.clear.right + (text ? at.clear.width + 4 : 0), height: 20.333,
            fontSize: 17, lineHeight: '20.333px', fontWeight: prompts?.weight ?? 400, color: 'var(--lg-label-plain)', caretColor: 'rgb(20, 111, 225)', ...promptVars}} />
        {!text && prompts && <Prompt left={at.text} right={at.clear.right} top={TEXT.y} height={20.333}>{prompt}</Prompt>}
        {text && <BaseButton nativeButton={false} render={<span />} data-lg-ring="" aria-label="Clear text" onPointerDown={(e) => e.preventDefault()} onClick={() => { onTextChange(''); input.current?.focus(); }}
          style={{position: 'absolute', ...at.clear, color: 'var(--lg-label-plain)', lineHeight: 0, cursor: 'default'}}>
          <NamedIcon name="xmark.circle.fill" size={17} variant={variant} />
        </BaseButton>}
      </span></span>
    </ToolbarGroup>
    { }
    {active && <ToolbarSpacer />}
    {close && <ToolbarGroup leaving={leaving ?? (active ? null : () => setClosing(false))}>
      { }
      <ToolbarItem icon={variant ? <NamedIcon name="xmark" size={17} variant="bar" style={{top: 1 / 3}} /> : 'xmark'} labelTone={variant ? 'tab-label' : undefined} aria-label="Cancel" onPointerDown={(e) => e.preventDefault()} onClick={cancel} />
    </ToolbarGroup>}
  </>;
}
(SearchField as unknown as {toolbarGroup: boolean}).toolbarGroup = true;

export const DRAWER = {height: 60, y: 1, h: 44, close: 44, seconds: .3833, fade: .35} as const;
export const drawerMetrics = (p: Platform) => p.searchDrawer ? {...DRAWER, height: p.searchDrawer.height, y: p.searchDrawer.y} : DRAWER;
export function springStep(z: number, r: number, t: number) {
  if (t <= 0) return 0;
  const w = 2 * Math.PI / r;
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t));
}
export const drawerIdiom = (p: Platform, idiom: Idiom) => p.searchDrawer ? {...DRAWER_IDIOM[idiom], top: p.searchDrawer.top, focused: p.searchDrawer.focused} : DRAWER_IDIOM[idiom];
export const DRAWER_IDIOM: Record<Idiom, {x: number; top: number; shrink: number; circle: boolean; focused: number}> = {
  phone: {x: 16, top: 8, shrink: 55, circle: true, focused: 60}, pad: {x: 20, top: 6, shrink: 0, circle: false, focused: 58}};
const DRAWER_ICON = {x: 12, y: 37 / 3}, DRAWER_TEXT = {x: 118 / 3, y: 12, h: 61 / 3}, DRAWER_XMARK = {x: 31 / 3, y: 34 / 3};
const DRAWER_CLEAR = {right: 44 / 3, top: 38 / 3, w: 59 / 3, h: 19};
const FILL = {light: .12, dark: .24};

const capsuleMasks = new Map<number, string>();
function capsuleMask(dpr: number) {
  let url = capsuleMasks.get(dpr);
  if (!url) {
    const cap = Math.round(34 * dpr), w = 2 * cap + 2, h = Math.round(DRAWER.h * dpr), f = supercircleField(w, h, 0, 0, w, h, h / 2), px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < f.length; i++) { px[4 * i] = px[4 * i + 1] = px[4 * i + 2] = 255; px[4 * i + 3] = Math.round(f[i] * 255); }
    capsuleMasks.set(dpr, url = pixelsURL(px, w, h));
  }
  return url;
}
function easeInOut(k: number) {
  const bx = (t: number) => 3 * .42 * t * (1 - t) ** 2 + 3 * .58 * t * t * (1 - t) + t ** 3, by = (t: number) => 3 * t * t * (1 - t) + t ** 3;
  let a = 0, b = 1;
  for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (bx(m) < k) a = m; else b = m; }
  return by((a + b) / 2);
}

export interface DrawerHost { top(): number; under?(): boolean; progress?(e: number, focusing: boolean, seconds?: number): void; complete?(focused: boolean): void; place?: (animate: boolean) => void }

function closeCrescent(d: number, pose?: {scale: number[]; translation: number[]}): string {
  const R = DRAWER.close / 2, s = pose ? (pose.scale[0] + pose.scale[1]) / 2 : 1, [tx, ty] = pose?.translation ?? [0, 0];
  const r = R / s, cx = R - (d + tx) / s, cy = R - ty / s, far = 9 * R;
  return `path(evenodd, "M${-far} ${-far}H${far}V${far}H${-far}ZM${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}H${-far + 1}V${cy - r}Z")`;
}

function useEndsWithField(on: {current: boolean}, onActiveChange?: (active: boolean) => void) {
  const told = useRef(onActiveChange); told.current = onActiveChange;
  useEffect(() => () => { if (on.current) { on.current = false; told.current?.(false); } }, []);
}

export function DrawerSearchField({text, onTextChange, prompt = 'Search', onSubmit, onActiveChange, icon, host, large = true}: Omit<SearchBarProps, 'style' | 'keyboard'> & {host: DrawerHost; large?: boolean}) {
  const [active, setActive] = useState(false), [moving, setMoving] = useState<boolean | null>(null);
  const {field: at, variant} = useFieldPlaces();
  const scheme = useGlassScheme(), scope = useFrameScope(), resetFlex = useGlassFlexReset(), poseOf = useGlassPose(), dpr = useGlassDpr(), px = (v: number) => Math.round(v * dpr) / dpr;
  const drawerPlatform = useGlassPlatform(), drawerY = drawerMetrics(drawerPlatform).y, motion = drawerPlatform.searchDrawer?.motion;
  const idiom = useGlassIdiom(), pad = idiom === 'pad', D = drawerIdiom(useGlassPlatform(), idiom), frame = useBarFrame(), focusedTop = frame.top + D.top, compact = useGlassSizeClass() === 'compact';
  const union = D.circle ? drawerPlatform.searchDrawer?.union : undefined;
  const always = (pad || !!drawerPlatform.searchDrawer?.glassAtRest) && !large;
  const input = useRef<HTMLInputElement>(null), field = useRef<HTMLDivElement>(null), fill = useRef<HTMLSpanElement>(null), close = useRef<HTMLDivElement>(null), xmark = useRef<HTMLSpanElement>(null), closeFill = useRef<HTMLSpanElement>(null);
  const tap = useSearchTap(input, active, !pad);
  const initUnder = !!host.under?.();
  const loop = useRef(frameLoop(scope)), e = useRef(0), focusing = useRef(false), running = useRef(false), queued = useRef<boolean | null>(null), under = useRef(initUnder);
  const [isUnder, setUnder] = useState(initUnder);
  const fades = drawerPlatform.searchDrawer?.glassUnder, veil = useRef(criticalSpring(fades ?? 1, initUnder ? 1 : 0)), veilLoop = useRef(frameLoop(scope)), [leaving, setLeaving] = useState(false);
  const response = useRef(fades);
  const idleFill = [118 / 255, 118 / 255, 128 / 255, FILL[scheme]];
  const lead = frameLead(frame);
  const frameAt = (v: number) => {
    const top = host.top() + drawerY;
    return {top: top + (focusedTop - top) * v, width: `calc(100% - ${lead ? `${lead} - ` : ''}${2 * D.x + D.shrink * v}px)`, left: `calc(100% - ${D.x + DRAWER.close * (union ? 1 : v)}px)`,
      fill: under.current || always || (e.current === 0 && !veil.current.sample(frameNow()).settled) ? 0 : focusing.current ? (v > 0 ? 0 : 1) : Math.min(1, Math.max(0, 1 - v))};
  };
  const place = (v: number, seconds?: number) => {
    const f = frameAt(v);
    if (field.current) { field.current.style.top = `${f.top}px`; field.current.style.width = f.width; }
    if (fill.current) fill.current.style.opacity = String(f.fill);
    if (closeFill.current) { closeFill.current.style.opacity = String(f.fill); closeFill.current.style.clipPath = closeCrescent(D.shrink * v, poseOf(close.current)); }
    if (close.current) { close.current.style.top = `${f.top}px`; close.current.style.left = f.left; }
    const c = Math.min(1, Math.max(0, v));
    if (xmark.current) xmark.current.style.opacity = String(c);
    if (union) {
      const fading = !focusing.current && running.current && c < 1 && !under.current && !always;
      for (const el of [field.current, close.current]) present(el, {layer: fading ? c : undefined});
      present(close.current, {glow: !focusing.current && running.current && c < 1 ? c : undefined});
      present(field.current, {edge: c > 0 ? {opacity: 1 - c, left: focusing.current ? f.top - focusedTop : null} : undefined});
    }
    else present(close.current, focusing.current ? {materialize: c < 1 ? c : undefined, glass: undefined} : {glass: c < 1 ? c : undefined, materialize: undefined});
    host.progress?.(v, focusing.current, seconds);
  };
  const transition = useRef({place, motion});
  useLayoutEffect(() => { transition.current = {place, motion}; });
  useLayoutEffect(() => {
    if (response.current === fades) return;
    response.current = fades;
    veilLoop.current.stop();
    veil.current = criticalSpring(fades ?? 1, under.current ? 1 : 0);
    setLeaving(false);
    if (fill.current) fill.current.style.opacity = String(frameAt(e.current).fill);
    present(field.current, {dematerialize: undefined, fill: undefined});
  }, [fades]);
  useLayoutEffect(() => {
    present(field.current, {layer: undefined, edge: union && e.current === 1 ? {opacity: 0, left: 0} : undefined});
  }, [union]);
  host.place = (animate) => {
    const u = !!host.under?.();
    if (u !== under.current) {
      under.current = u; setUnder(u);
      if (animate && fades && e.current === 0 && moving === null) {
        veil.current.retarget(u ? 1 : 0, frameNow()); setLeaving(!u);
        veilLoop.current.start((now) => {
          const q = veil.current.sample(now);
          if (q.settled || e.current !== 0) { if (!u) setLeaving(false); present(field.current, {glass: u || e.current !== 0 ? undefined : 0, dematerialize: undefined, fill: undefined}); if (e.current === 0) place(0); return false; }
          present(field.current, {glass: undefined, dematerialize: q.value, fill: idleFill}); return true;
        });
      } else veil.current.set(u ? 1 : 0, frameNow());
    }
    if (e.current === 0 && moving === null) place(0);
  };
  const run = (to: boolean) => {
    const from = e.current, target = to ? 1 : 0, t0 = frameNow();
    focusing.current = to; running.current = true;
    setMoving(to);
    let endedAt: number | null = null;
    loop.current.start((now) => {
      if (endedAt !== null && now > endedAt) {
        host.complete?.(to); running.current = false;
        const next = queued.current; queued.current = null;
        if (next !== null && next !== to) { run(next); return true; }
        commit(() => setMoving(null)); return false;
      }
      const {place, motion} = transition.current;
      const sec = (now - t0) / 1000, k = Math.min(1, sec / (motion ? motion.end : DRAWER.seconds));
      const v = motion && k >= 1 ? target : from + (target - from) * (motion ? springStep(motion.damping, motion.response, sec) : easeInOut(k));
      e.current = v; place(v, sec);
      if (k >= 1) endedAt ??= now;
      return true;
    });
  };
  const on = useRef(false);
  const activate = (v: boolean) => {
    if (v === on.current) return;
    on.current = v; setActive(v); onActiveChange?.(v);
    if (running.current) queued.current = v; else run(v);
  };
  useEffect(() => () => { loop.current.stop(); veilLoop.current.stop(); }, []);
  useEndsWithField(on, onActiveChange);
  const cancel = () => { if (!union) resetFlex(close.current); onTextChange(''); input.current?.blur(); activate(false); };
  const editing = useSearchInput(text, onTextChange, onSubmit, cancel);
  const glassOn = active || moving !== null || isUnder || leaving || always;
  const prompts = glassOn ? drawerPlatform.searchPrompt : undefined, promptVars = promptStyle(drawerPlatform.searchPrompt, glassOn);
  const showClose = (active || moving !== null) && D.circle;
  useLayoutEffect(() => { const q = veil.current.sample(frameNow()); if (glassOn && !active && moving === null && !q.settled) present(field.current, {glass: undefined, dematerialize: q.value, fill: idleFill}); else present(field.current, {glass: glassOn ? undefined : 0}); }, [glassOn]);
  useLayoutEffect(() => { if (showClose && e.current === 0 && !union) present(close.current, {materialize: 0, glass: undefined}); }, [showClose]);
  const f = frameAt(e.current);
  const label = glassOn ? 'var(--lg-label)' : scheme === 'dark' ? '#fff' : '#000';
  const typed = glassOn ? 'var(--lg-label-plain)' : label;
  const promptColour = glassOn ? undefined : scheme === 'dark' ? 'rgba(235, 235, 245, .6)' : 'rgba(60, 60, 67, .6)';
  const mask = capsuleMask(dpr), cap = Math.round(34 * dpr);
  const clear = !!text || (active && pad && compact), right = at.clear.right + (clear ? at.clear.width + 4 : 0);
  const fieldGlass = <>
    { }
    {
}
    {
}
    {
}
    <Glass ref={field} bar interactive={glassOn} tracksLuma={glassOn ? undefined : false} radius="capsule" data-lg-search-drawer="" data-lg-uikit-platter=""
      {...(moving === false && !union ? {'data-lg-pocket-leave': ''} : {})}
      {...tap}
      style={{position: 'absolute', left: lead ? `calc(${lead} + ${D.x}px)` : D.x, top: f.top, width: f.width, height: DRAWER.h, cursor: 'text'}}>
      {
}
      <span style={{position: 'absolute', inset: 0}}><span {...{drawable: ''}} data-lg-item="" style={{position: 'absolute', inset: 0, ...(promptColour ? {'--lg-secondary-label': promptColour} : {})} as CSSProperties}>
        {
}
        <span ref={fill} aria-hidden style={{position: 'absolute', inset: 0, pointerEvents: 'none', opacity: f.fill,
          backgroundColor: `rgba(118, 118, 128, ${FILL[scheme]})`, WebkitMaskBoxImage: `url(${mask}) 0 ${cap} 0 ${cap} / 0 34px 0 34px stretch`} as CSSProperties} />
        { }
        <span style={{position: 'absolute', left: at.icon[0], top: at.icon[1], color: label, lineHeight: 0}}>{icon ?? <NamedIcon name="magnifyingglass" size={17} variant={variant} />}</span>
        <Input ref={input} type="search" {...editing} placeholder={prompt} aria-label={prompt} enterKeyHint="search"
          onFocus={() => activate(true)} onBlur={() => { if (pad && !text) activate(false); }}
          className="lg-search-input"
          style={{position: 'absolute', left: at.text, top: DRAWER_TEXT.y, right, height: px(DRAWER_TEXT.h),
            fontSize: 17, lineHeight: `${px(DRAWER_TEXT.h)}px`, fontWeight: drawerPlatform.searchPrompt?.weight ?? 400, color: typed, caretColor: 'rgb(0, 136, 255)', ...promptVars}} />
        {!text && prompts && <Prompt left={at.text} right={right} top={DRAWER_TEXT.y} height={px(DRAWER_TEXT.h)}>{prompt}</Prompt>}
        {clear && <BaseButton nativeButton={false} render={<span />} data-lg-ring="" aria-label={text ? 'Clear text' : 'Cancel'} onPointerDown={(ev) => ev.preventDefault()} onClick={() => { if (text) { onTextChange(''); input.current?.focus(); } else cancel(); }}
          style={{position: 'absolute', ...at.clear, color: typed, lineHeight: 0, cursor: 'default'}}>
          <NamedIcon name="xmark.circle.fill" size={17} variant={variant} />
        </BaseButton>}
      </span></span>
    </Glass>
  </>;
  const circle = showClose && <Glass ref={close} bar interactive radius="capsule" role="button" aria-label="Cancel" tabIndex={0} data-lg-search-close="" data-lg-uikit-platter=""
      {...(moving === false && !union ? {'data-lg-pocket-leave': ''} : {})}
      onPointerDown={(ev) => ev.preventDefault()} onClick={cancel} onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); cancel(); } }}
      style={{position: 'absolute', left: f.left, top: f.top, width: DRAWER.close, height: DRAWER.close, color: 'var(--lg-label)', pointerEvents: active ? undefined : 'none'}}>
      {
}
      {union && <span ref={closeFill} aria-hidden style={{position: 'absolute', inset: 0, pointerEvents: 'none', opacity: f.fill, borderRadius: DRAWER.close / 2, clipPath: closeCrescent(D.shrink * e.current),
        backgroundColor: `rgba(118, 118, 128, ${FILL[scheme]})`}} />}
      { }
      <span ref={xmark} style={{opacity: e.current}}>
        <Vibrant tone="tab-label" style={{position: 'absolute', left: DRAWER_XMARK.x, top: DRAWER_XMARK.y, lineHeight: 0}}><NamedIcon name="xmark" size={17} variant="bar" /></Vibrant>
      </span>
    </Glass>;
  return <>
    <GlassContainer spacing={union} animation={null}>{fieldGlass}{union ? circle : null}</GlassContainer>
    {!union && circle}
  </>;
}

export const INLINE = {w: 240, activeW: 280, inset: 4, gap: 12, response: .416, damping: .75, seconds: .4, back: .6, button: 44, buttonOut: .375, buttonBack: .53} as const;
function inlineSpring(t: number) {
  const w = 2 * Math.PI / INLINE.response, z = INLINE.damping, wd = w * Math.sqrt(1 - z * z);
  return Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t));
}

function CollapsedGlyph() {
  return <span style={{display: 'block', lineHeight: 0, position: 'relative', top: -2 / useGlassDpr()}}><NamedIcon name="magnifyingglass" size={17} variant="bar" /></span>;
}
export function InlineSearchField({text, onTextChange, prompt = 'Search', onSubmit, onActiveChange, icon, room}: Omit<SearchBarProps, 'style' | 'keyboard'> & {room?: number}) {
  const [active, setActive] = useState(false), platform = useGlassPlatform(), inset = platform.searchInlineInset ?? INLINE.inset, prompts = platform.searchPrompt, promptVars = promptStyle(prompts, true), side = useBarFrame().side;
  const collapsed = !active && room !== undefined && room - side - INLINE.w - 2 * inset < INLINE.gap;
  const {field: at, variant} = useFieldPlaces();
  const scope = useFrameScope(), dpr = useGlassDpr(), px = (v: number) => Math.round(v * dpr) / dpr;
  const input = useRef<HTMLInputElement>(null), content = useRef<HTMLSpanElement>(null), loop = useRef(frameLoop(scope)), e = useRef(0);
  const width = (v: number) => INLINE.w + 2 * inset + (INLINE.activeW - INLINE.w) * v;
  const run = (to: boolean) => {
    const from = e.current, target = to ? 1 : 0, t0 = frameNow() + (to && room !== undefined ? (platform.searchInlineWait ?? 0) * 1000 : 0);
    loop.current.start((now) => {
      const t = Math.max(0, (now - t0) / 1000), done = t >= INLINE.seconds, left = inlineSpring(t), shown = to || t >= INLINE.back ? 1 : Math.min(1, Math.max(0, left));
      e.current = done ? target : target + (from - target) * left;
      if (content.current) content.current.style.width = `${width(e.current)}px`;
      if (content.current) content.current.style.opacity = shown < 1 ? String(shown) : '';
      return to ? !done : t < INLINE.back;
    });
  };
  const collapse = () => {
    const t0 = frameNow(), from = width(e.current);
    e.current = 0;
    loop.current.start((now) => {
      const t = (now - t0) / 1000, done = t >= INLINE.buttonBack, c = content.current;
      if (c) {
        c.style.width = `${done ? width(0) : INLINE.button + (from - INLINE.button) * inlineSpring(t)}px`;
        const shown = t >= INLINE.seconds ? 1 : 1 - bezierAt([.42, 0, .58, 1], Math.min(1, t / INLINE.buttonOut));
        c.style.opacity = shown < 1 ? String(shown) : '';
        c.toggleAttribute('data-lg-collapsing', !done);
      }
      return !done;
    });
  };
  const reset = useRef(false);
  const on = useRef(false);
  const activate = (v: boolean) => {
    if (v === on.current) return;
    on.current = v; setActive(v); onActiveChange?.(v);
    if (v) { content.current?.removeAttribute('data-lg-collapsing'); run(true); }
    else if (platform.searchInlineCancelByBar) { loop.current.stop(); e.current = 0; reset.current = true; }
    else if (room !== undefined) collapse();
    else run(false);
  };
  useEffect(() => () => loop.current.stop(), []);
  useEndsWithField(on, onActiveChange);
  const cancel = () => { onTextChange(''); input.current?.blur(); activate(false); };
  const editing = useSearchInput(text, onTextChange, onSubmit, cancel);
  const x = inset;
  const host = (el: HTMLSpanElement | null) => { content.current = el; if (el && reset.current && !active) { reset.current = false; el.style.width = `${width(0)}px`; } };
  const opened = useRef(false);
  useLayoutEffect(() => { if (active && opened.current) { opened.current = false; input.current?.focus(); } }, [active]);
  const open = () => { opened.current = true; on.current = true; reset.current = false; loop.current.stop(); e.current = 1; setActive(true); onActiveChange?.(true); };
  return <MorphSlot animated={room !== undefined}>{collapsed
    ? <ToolbarGroup data-lg-search-inline="collapsed" onPointerDown={(ev) => ev.preventDefault()}><ToolbarItem key="search-button" labelTone="tab-label" icon={icon ?? <CollapsedGlyph />} aria-label={prompt} onClick={open} /></ToolbarGroup>
    : <ToolbarGroup data-lg-search-inline="" style={{padding: 0, minWidth: 0, cursor: 'text'}}
      onPointerDown={(ev) => { if (!active) ev.preventDefault(); }} onPointerUp={() => input.current?.focus()}>
      {
}
      <span key="search-field" ref={host} data-lg-fill="leading" style={{position: 'relative', flex: '1 1 auto', minWidth: 0, width: width(e.current), height: DRAWER.h}}><span {...{drawable: ''}} data-lg-item="" style={{position: 'absolute', inset: 0}}>
        <span style={{position: 'absolute', left: x + at.icon[0], top: at.icon[1], color: 'var(--lg-label)', lineHeight: 0}}>{icon ?? <NamedIcon name="magnifyingglass" size={17} variant={variant} />}</span>
        <Input ref={input} type="search" {...editing} placeholder={prompt} aria-label={prompt} enterKeyHint="search"
          onFocus={() => activate(true)} onBlur={() => { if (!text) activate(false); }}
          className="lg-search-input"
          style={{position: 'absolute', left: x + at.text, top: DRAWER_TEXT.y, right: x + at.clear.right + (text ? at.clear.width + 4 : 0), height: px(DRAWER_TEXT.h),
            fontSize: 17, lineHeight: `${px(DRAWER_TEXT.h)}px`, fontWeight: prompts?.weight ?? 400, color: 'var(--lg-label-plain)', caretColor: 'rgb(0, 136, 255)', ...promptVars}} />
        {!text && prompts && <Prompt left={x + at.text} right={x + at.clear.right} top={DRAWER_TEXT.y} height={px(DRAWER_TEXT.h)}>{prompt}</Prompt>}
        {text && <BaseButton nativeButton={false} render={<span />} data-lg-ring="" aria-label="Clear text" onPointerDown={(ev) => ev.preventDefault()} onClick={() => { onTextChange(''); input.current?.focus(); }}
          style={{position: 'absolute', ...at.clear, right: x + at.clear.right, color: 'var(--lg-label-plain)', lineHeight: 0, cursor: 'default'}}>
          <NamedIcon name="xmark.circle.fill" size={17} variant={variant} />
        </BaseButton>}
      </span></span>
    </ToolbarGroup>}</MorphSlot>;
}

/** The software keyboard's height over the page's bottom in CSS px (from the visual viewport; 0 without one). */
export function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const vk = (navigator as unknown as {virtualKeyboard?: EventTarget & {boundingRect: DOMRect; overlaysContent: boolean}}).virtualKeyboard, vv = window.visualViewport;
    const read = () => setH(vk?.overlaysContent ? vk.boundingRect.height : vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0);
    vk?.addEventListener('geometrychange', read); vv?.addEventListener('resize', read); read();
    return () => { vk?.removeEventListener('geometrychange', read); vv?.removeEventListener('resize', read); };
  }, []);
  return h;
}
