import {Children, Fragment, createContext, isValidElement, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode} from 'react';
import {Glass, GlassLayer, NamedIcon, Vibrant, useCrossfadeResize, useFrameScope, useGlassDpr, useGlassInvalidate, useGlassPlatform, useGlassScheme, useGlassSizeClass, GlassContainer} from './react';
import {addTicker, frameNow, present} from './frame';
import {NavigationStack, PageOpaque} from './navigation';
import {BarFrame, ToolbarGroup, ToolbarItem, useBarFrame, type BarFrameValue} from './toolbar';
import {continuousRectPath, supercircleURL} from './supercircle';
import type {Platform} from './platform/types';

/** A column's widths (CSS px): SwiftUI's `.navigationSplitViewColumnWidth(min:ideal:max:)`. */
export type ColumnWidth = {min: number; ideal: number; max?: number};
/** Which columns show: SwiftUI's NavigationSplitViewVisibility. */
export type SplitVisibility = 'automatic' | 'all' | 'doubleColumn' | 'detailOnly';

const WIDE = {min: 280, ideal: 320}, NARROW = {min: 240, ideal: 280}, COLUMN = {min: 240, ideal: 320}, DETAIL = 464;
const widths = (flush?: Platform['splitSidebarFlush']) => flush ? {narrow: {min: 280, ideal: 280}, content: {min: flush.content, ideal: flush.content}, detail: flush.detail}
  : {narrow: NARROW, content: COLUMN, detail: DETAIL};
const PANE_INSET = 10, EDGE = 10, CORNER = 22, LINE = 0.5, TOGGLE = 44;
const SPRING_W = Math.sqrt(341.02371602399535);
const DIM = {light: 0.2, dark: 0.48};
const dimAt = (el: Element | null | undefined, o: number) => present(el, {opacity: o < 1 ? o : undefined});
const SIDEBAR_TOGGLE = {w: 54.5, h: 36, right: 4, top: 4};
const SIDEBAR_BAR: BarFrameValue = {top: 0, side: SIDEBAR_TOGGLE.right + SIDEBAR_TOGGLE.w + 6, margin: 16, title: [16, SIDEBAR_TOGGLE.right], plain: true, contentTop: 54};

type Layout = {sidebar: boolean; content: boolean; overlay: boolean; float: boolean; P: number; C: number;
  pane: {x: number; y: number; w: number; h: number}; contentBox: {x: number; w: number}; detailBox: {x: number; w: number}; separator: number | null};

export function splitLayout(W: number, H: number, safe: [number, number, number, number], columns: 2 | 3, style: 'automatic' | 'balanced' | 'prominentDetail',
  visibility: Exclude<SplitVisibility, 'automatic'>, sidebar?: ColumnWidth, content?: ColumnWidth, flush?: Platform['splitSidebarFlush'], floating = false): Layout {
  const INSET = flush ? 0 : PANE_INSET, SEPARATOR = flush?.separator ?? LINE, tokens = widths(flush), DETAIL = tokens.detail;
  let overlay = style === 'prominentDetail', top = flush ? 0 : safe[0] + INSET, h = flush ? H : H - top - Math.max(INSET, safe[2] - INSET);
  if (columns === 2) {
    const s = sidebar ?? WIDE, shown = visibility !== 'detailOnly';
    let P = Math.max(s.min, Math.min(s.ideal, W - INSET - DETAIL));
    if (flush && W > 0 && s.min > W - DETAIL) { overlay = true; P = Math.min(s.ideal, W); }
    const pane = {x: shown ? INSET : -(P + INSET), y: top, w: P, h};
    const detailBox = shown && !overlay ? {x: P + INSET, w: W - P - INSET} : {x: 0, w: W};
    return {sidebar: shown, content: false, overlay, float: false, P, C: 0, pane, contentBox: {x: 0, w: 0}, detailBox, separator: null};
  }
  const s = sidebar ?? tokens.narrow, c = content ?? tokens.content, rem = W - INSET - SEPARATOR - DETAIL;
  let C = Math.max(c.min, Math.min(c.ideal, rem - s.ideal)), P = Math.max(s.min, Math.min(s.ideal, rem - C));
  let sidebarShown = visibility === 'all' && (overlay || P + C <= rem + 1e-9);
  const contentShown = visibility !== 'detailOnly';
  if (overlay) { P = s.ideal; C = c.ideal; }
  else if (!sidebarShown) { P = Math.max(s.min, s.ideal); C = Math.max(c.min, Math.min(c.ideal, W - SEPARATOR - DETAIL)); }
  const cx = sidebarShown ? P + INSET : 0;
  const float = floating && visibility === 'all' && !sidebarShown && !overlay && W > 0;
  if (float) sidebarShown = true;
  const away = contentShown ? 0 : C + (flush && overlay ? 0 : SEPARATOR);
  const pane = {x: sidebarShown ? INSET : -(P + INSET) - away, y: top, w: P, h};
  const contentBox = contentShown ? {x: cx, w: C} : {x: -away, w: C};
  const detailBox = overlay || !contentShown ? {x: 0, w: W} : {x: cx + C + SEPARATOR, w: W - cx - C - SEPARATOR};
  return {sidebar: sidebarShown, content: contentShown, overlay, float, P, C, pane, contentBox, detailBox, separator: contentShown && !overlay ? cx + C : null};
}

const SplitCtx = createContext<{showDetail: () => void} | null>(null);
/** Inside a `<NavigationSplitView>`: `showDetail()` brings the detail forward (at compact width a push; at regular width it is already showing). */
export function useSplitView() { return useContext(SplitCtx); }
const ExtCtx = createContext(false);
const Flush = createContext<number | null>(null);

/** Props of `NavigationSplitView`. */
export type NavigationSplitViewProps = {
  /** The sidebar column's root page (a `<NavigationPage>`), on the floating glass pane. */
  sidebar: ReactNode;
  /** A middle column's root page: three columns. */
  content?: ReactNode;
  /** The detail column's root page. */
  detail: ReactNode;
  /** Which columns to request, controlled. Default 'automatic'. A three-column 'prominentDetail' starts with at most the middle column over the detail. */
  columnVisibility?: SplitVisibility;
  /** Called when the sidebar toggle (or the dimming in 'prominentDetail') changes it. */
  onColumnVisibilityChange?: (v: SplitVisibility) => void;
  /** 'balanced' / 'automatic' tile the columns; 'prominentDetail' keeps the detail full width under them. */
  splitStyle?: 'automatic' | 'balanced' | 'prominentDetail';
  /** The sidebar's widths (default 280 / 320 / 400 with two columns, 240 / 280 / 320 with three). */
  sidebarWidth?: ColumnWidth;
  /** The middle column's widths (default 240 / 320). */
  contentWidth?: ColumnWidth;
  /** The window's safe area in CSS px, [top, right, bottom, left]. Default none. */
  safeArea?: [number, number, number, number];
  style?: CSSProperties; className?: string;
};

/** Two or three columns: a sidebar on a floating glass pane beside (or over) a detail, collapsing into one navigation stack at compact width. */
export function NavigationSplitView({sidebar, content, detail, columnVisibility, onColumnVisibilityChange, splitStyle = 'automatic', sidebarWidth, contentWidth,
  safeArea = [0, 0, 0, 0], style, className}: NavigationSplitViewProps) {
  const compact = useGlassSizeClass() === 'compact', scheme = useGlassScheme() as 'light' | 'dark', scope = useFrameScope(), crossfade = useCrossfadeResize(), invalidate = useGlassInvalidate();
  const root = useRef<HTMLDivElement>(null), [size, setSize] = useState({w: 0, h: 0});
  useLayoutEffect(() => {
    const el = root.current!, measure = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : {w: el.offsetWidth, h: el.offsetHeight}));
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [compact]);
  const platform = useGlassPlatform(), flush = platform.splitSidebarFlush, INSET = flush ? 0 : PANE_INSET, SEPARATOR = flush?.separator ?? LINE, corner = flush ? 0 : CORNER;
  const columns: 2 | 3 = content != null ? 3 : 2;
  const [own, setOwn] = useState<SplitVisibility>('automatic'), asked = columnVisibility ?? own;
  const hist = useRef({prevW: 0, prevH: 0, prevProp: columnVisibility, narrowedFromAll: false, committedDouble: false});
  if (hist.current.prevProp !== columnVisibility) {
    hist.current.prevProp = columnVisibility;
    if (columnVisibility !== 'doubleColumn') hist.current.committedDouble = false;
  }
  const overlay3 = columns === 3 && splitStyle === 'prominentDetail';
  const [initialOverlay, setInitialOverlay] = useState(overlay3 && asked === 'all' && !compact);
  const wide = size.w >= (size.w > size.h ? 1024 : 1194);
  const insetOverlay = overlay3 && !flush;
  const autoDouble = overlay3 || (columns === 3 && !!flush);
  const rawVis = asked === 'automatic' ? (!wide ? 'detailOnly' : autoDouble ? 'doubleColumn' : 'all')
    : initialOverlay && overlay3 && asked === 'all' ? 'doubleColumn' : asked;
  const visibility: Exclude<SplitVisibility, 'automatic'> = columns === 3 && hist.current.committedDouble && rawVis === 'all' ? 'doubleColumn' : rawVis;
  const change = (v: SplitVisibility) => { if (columnVisibility === undefined) setOwn(v); onColumnVisibilityChange?.(v); };
  const [floating, setFloating] = useState(false);
  const L = splitLayout(size.w, size.h, safeArea, columns, splitStyle, visibility, sidebarWidth, contentWidth, flush, floating);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    root.current?.querySelector<HTMLElement>(`[aria-label="${L.sidebar ? 'Hide' : 'Show'} Sidebar"]:not([tabindex="-1"])`)?.focus({preventScroll: true});
  }, [L.sidebar, L.content]);
  const toggle = () => {
    refocus.current = !!root.current?.querySelector('[aria-label$=" Sidebar"]:focus-visible');
    hist.current.narrowedFromAll = false; hist.current.committedDouble = false;
    setInitialOverlay(false);
    setFloating(columns === 3 && L.content && !L.sidebar);
    const showContent = columns === 3 && !L.content && !insetOverlay;
    change(L.sidebar ? (columns === 3 ? 'doubleColumn' : 'detailOnly') : showContent ? 'doubleColumn' : 'all');
  };

  const prev = useRef<Layout | null>(null), prevCompact = useRef(compact), anim = useRef<{from: Layout; t0: number; first: boolean} | null>(null), shown = useRef(false), [, redraw] = useState(0);
  const els = useRef<{pane: HTMLElement | null; contentCol: HTMLElement | null; detailCol: HTMLElement | null; dim: HTMLElement | null; sep: HTMLElement | null; toggle: HTMLElement | null; under: HTMLElement | null; glass: HTMLElement | null}>({glass: null, pane: null, contentCol: null, detailCol: null, dim: null, sep: null, toggle: null, under: null}).current;
  const resized = hist.current.prevW > 0 && (hist.current.prevW !== size.w || hist.current.prevH !== size.h);
  const compactFlip = prevCompact.current !== compact;
  const structuralResize = compactFlip || (!compact && resized && !!prev.current && (prev.current.sidebar !== L.sidebar || prev.current.content !== L.content));
  if (compactFlip) { prevCompact.current = compact; prev.current = null; anim.current = null; }
  if (!compact && !resized && prev.current && (prev.current.sidebar !== L.sidebar || prev.current.content !== L.content)) anim.current = {from: prev.current, t0: frameNow(), first: !shown.current};
  if (!compact && size.w > 0) { prev.current = L; if (L.sidebar) shown.current = true; }
  useLayoutEffect(() => {
    const h = hist.current;
    if (initialOverlay && (!overlay3 || asked !== 'all' || compact)) setInitialOverlay(false);
    if (structuralResize) crossfade(100);
    if (compact) {
      if (h.narrowedFromAll) { h.committedDouble = true; h.narrowedFromAll = false; }
    } else if (columns === 3 && !(flush && L.overlay) && size.w > 0 && h.prevW > 0 && h.prevW !== size.w) {
      const tokens = widths(flush), s = sidebarWidth ?? tokens.narrow, c = contentWidth ?? tokens.content, fits3 = s.min + c.min <= size.w - INSET - SEPARATOR - tokens.detail + 1e-9;
      if (!fits3 && rawVis === 'all') {
        h.narrowedFromAll = true; setFloating(false);
        change('doubleColumn');
      } else if (fits3 && h.narrowedFromAll && visibility === 'doubleColumn') {
        h.narrowedFromAll = false;
        change('all');
      }
    }
    if (size.w > 0) { h.prevW = size.w; h.prevH = size.h; }
  });
  const tiled2 = columns === 2 && !L.overlay, tiled3 = columns === 3 && !insetOverlay;
  const floats = L.float || !!anim.current?.from.float, over = columns === 2 ? L.overlay : floats;
  const shade = (lay: Layout) => (lay.float || (lay.overlay && (lay.sidebar || lay.content)) ? 1 : 0);
  const leadOf = (lay: Layout) => (lay.sidebar && !lay.float && ((lay.content && !!flush) || !lay.overlay) ? lay.pane.w + INSET : 0);
  const contentOuterW = (lay: Layout) => (lay.content ? leadOf(lay) : 0) + lay.contentBox.w;
  const contentOuterX = (lay: Layout) => (lay.content && !insetOverlay ? 0 : lay.contentBox.x);
  useLayoutEffect(() => {
    const a = anim.current; if (!a) return;
    const f = a.from, fromLead = leadOf(f), toLead = leadOf(L);
    const write = (r: number, later = r) => {
      const paneDx = r ? (f.pane.x - L.pane.x) * r : 0;
      present(els.pane, {x: paneDx || undefined});
      if (flush) present(els.glass, {layer: a.first && r && L.sidebar && !f.sidebar ? 1 - r : undefined});
      if (tiled2 && els.detailCol) {
        const dpr = devicePixelRatio || 1, curLead = Math.round((toLead + (fromLead - toLead) * r) * dpr) / dpr;
        els.detailCol.style.setProperty('--lg-split-lead', r ? `${curLead}px` : '');
      } else if (tiled3) {
        const dpr = devicePixelRatio || 1, curLead = Math.round((toLead + (fromLead - toLead) * r) * dpr) / dpr;
        const curContentW = contentOuterW(L) + (contentOuterW(f) - contentOuterW(L)) * r;
        const curDetailX = L.detailBox.x + (f.detailBox.x - L.detailBox.x) * r;
        if (els.contentCol) {
          els.contentCol.style.setProperty('--lg-split-lead', r ? `${curLead}px` : '');
          els.contentCol.style.width = `${r ? curContentW : contentOuterW(L)}px`;
          present(els.contentCol, {x: r ? (contentOuterX(f) - contentOuterX(L)) * r : undefined});
        }
        if (els.detailCol) {
          els.detailCol.style.left = `${r ? curDetailX : L.detailBox.x}px`;
          els.detailCol.style.width = `${r ? Math.max(0, size.w - curDetailX) : L.detailBox.w}px`;
        }
        if (els.sep) els.sep.style.left = `${r ? curDetailX - SEPARATOR : (L.separator ?? 0)}px`;
      } else {
        present(els.contentCol, {x: r ? (f.contentBox.x - L.contentBox.x) * r : undefined});
        present(els.detailCol, {x: r ? (f.detailBox.x - L.detailBox.x) * r : undefined});
      }
      dimAt(els.dim, shade(L) + (shade(f) - shade(L)) * r);
      const moves = columns === 3 && f.content !== L.content, slides = f.sidebar !== L.sidebar;
      const covered = (el: HTMLElement, c: number, icons: boolean) => {
        const k = 1 + (flush!.covered / TOGGLE - 1) * c, icon = el.querySelector<HTMLElement>('[data-lg-split-icon]');
        present(el, {scale: c ? [k, k] : undefined});
        if (icon && icons) { if (c && r) icon.dataset.lgLayer = `${(1 - c).toFixed(4)} 1 ${(flush!.blur * c).toFixed(3)}`; else delete icon.dataset.lgLayer; }
      };
      if (els.under && moves) {
        const c = L.content ? 1 - later : later;
        if (!L.overlay) present(els.under, {x: r ? L.detailBox.x + (f.detailBox.x - L.detailBox.x) * r : undefined});
        if (!L.overlay) { if (flush) covered(els.under, c, true); else present(els.under, {opacity: c ? 1 - c : undefined, glass: c ? 1 - c : undefined}); }
      }
      if (els.toggle && moves) present(els.toggle, {x: (L.content ? f.contentBox.x * r : L.contentBox.x * (1 - r)) || undefined, opacity: slides ? 0 : undefined});
      else if (els.toggle) {
        if (flush) {
          covered(els.toggle, L.sidebar ? 1 - later : later, !over);
        } else {
          const paneRight = L.pane.x + paneDx + L.pane.w;
          const q = r ? Math.max(0, Math.min(1, (TOGGLE + INSET + 36 - paneRight) / (TOGGLE + 36))) : (L.sidebar ? 0 : 1);
          present(els.toggle, {opacity: q < 1 ? q : undefined, glass: q < 1 ? q : undefined});
        }
      }
      invalidate();
    };
    const spring = (t: number) => (1 + SPRING_W * t) * Math.exp(-SPRING_W * t), wait = flush?.wait[L.sidebar ? 0 : 1] ?? 0;
    for (const el of [els.toggle, els.under]) if (el) {
      present(el, {x: undefined, opacity: undefined, glass: undefined, scale: undefined});
      const icon = el.querySelector<HTMLElement>('[data-lg-split-icon]');
      if (icon) delete icon.dataset.lgLayer;
    }
    write(1);
    return addTicker((now) => {
      const t = Math.max(0, (now - a.t0) / 1000), r = spring(t);
      if (r < 1e-3 || t > 0.5) { write(0); anim.current = null; redraw((v) => v + 1); return false; }
      write(r, wait ? spring(Math.max(0, t - wait)) : r); return true;
    }, scope);
  });

  const [path, setPath] = useState<string[]>(() => (columns === 3 ? ['content', 'detail'] : ['detail']));
  const rootPage = (n: ReactNode) => (isValidElement(n) && n.type === NavigationStack ? (n as ReactElement<{children: ReactNode}>).props.children : n);
  const ctx = {showDetail: () => { if (compact) setPath(columns === 3 ? ['content', 'detail'] : ['detail']); }};
  if (compact) return (
    <SplitCtx.Provider value={ctx}>
      <div ref={root} className={className} style={{position: 'absolute', inset: 0, ...style}}>
        <NavigationStack path={path} onPathChange={setPath} destination={(v) => rootPage(v === 'content' ? content : detail)}>{rootPage(sidebar)}</NavigationStack>
      </div>
    </SplitCtx.Provider>
  );

  const column = (n: ReactNode) => (isValidElement(n) && n.type === NavigationStack ? n : <NavigationStack>{n}</NavigationStack>);
  const barFrame: BarFrameValue = {top: safeArea[0] + EDGE, side: EDGE, margin: 20, title: [20, EDGE]};
  const bg = scheme === 'dark' ? '#000' : '#fff';
  const sep = flush ? flush.line[scheme] : scheme === 'dark' ? 'rgba(84, 84, 88, .6)' : 'rgba(60, 60, 67, .29)';
  const toggleIcon = <NamedIcon name="sidebar.left" size={17} variant="bar" />;
  const leadInset = leadOf(L);
  const detailBarFrame: BarFrameValue = tiled2 ? {...barFrame, leadInset, leadVar: '--lg-split-lead'} : barFrame;
  const contentBarFrame: BarFrameValue = tiled3 ? {...barFrame, margin: 16, title: [16, EDGE], leadInset, leadVar: '--lg-split-lead'} : {...barFrame, margin: 16, title: [16, EDGE]};
  const sidebarBar: BarFrameValue = flush ? {top: safeArea[0] + EDGE, side: over ? flush.over : flush.button, margin: 16, title: [16, over ? 16 + flush.over - flush.button : 16], contentTop: safeArea[0] + EDGE + 54,
    trailing: <ToolbarGroup key="lg-split-hide"><ToolbarItem key="hide" aria-label="Hide Sidebar" onClick={toggle} labelTone={platform.navBackTone} icon={toggleIcon} /></ToolbarGroup>} : SIDEBAR_BAR;
  const moving = !!anim.current && anim.current.from.content !== L.content;
  const showTogglePlatter = columns === 2 || L.content || moving ? !L.sidebar || !!anim.current || (!!flush && over) : false;
  const showUnder = columns === 3 && (!L.content || moving);
  const live = (under: boolean) => !L.sidebar && under === (columns === 3 && !L.content);
  const platter = (under: boolean) => <span ref={(e) => { els[under ? 'under' : 'toggle'] = e; if (e && !under && flush && L.sidebar && !anim.current) present(e, {scale: [flush.covered / TOGGLE, flush.covered / TOGGLE]}); }} data-lg-group="" data-lg-edge="top" data-lg-bars-in={!under && columns === 3 ? 'content' : 'detail'} style={{position: 'absolute', left: EDGE, top: safeArea[0] + EDGE, width: TOGGLE, height: TOGGLE, pointerEvents: live(under) ? 'auto' : 'none'}}>
    <Glass radius="capsule" bar interactive glassId={under ? 'split-toggle-under' : 'split-toggle'} role="button" aria-label="Show Sidebar" aria-hidden={!live(under) || undefined} tabIndex={live(under) ? 0 : -1} onClick={toggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
      style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--lg-label)'}}>{flush ? <span data-lg-split-icon="" style={{position: 'absolute', inset: 0}}><Vibrant tone={platform.navBackTone ?? 'label'} style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0}}>{toggleIcon}</Vibrant></span> : toggleIcon}</Glass>
  </span>;
  const dismiss = () => {
    if (insetOverlay && L.sidebar) { toggle(); return; }
    setFloating(false);
    change(L.float ? 'doubleColumn' : 'detailOnly');
  };
  const dim = <GlassLayer data-lg-group="" ref={(e) => { els.dim = e; if (e && !anim.current) dimAt(e, shade(L)); }} aria-hidden onClick={dismiss}
    style={{position: 'absolute', inset: 0, background: `rgba(0, 0, 0, ${DIM[scheme]})`, opacity: insetOverlay && !anim.current ? shade(L) : undefined, pointerEvents: shade(L) ? 'auto' : 'none'}} />;
  return (
    <SplitCtx.Provider value={ctx}>
      <div ref={root} className={className} style={{position: 'absolute', inset: 0, overflow: 'hidden', ...style}}>
        {
}
        <GlassLayer aria-hidden style={{position: 'absolute', inset: 0, background: bg, pointerEvents: 'none'}} />
        <BarFrame.Provider value={detailBarFrame}>
          <ExtCtx.Provider value={tiled2}>
            <div data-lg-split-column="detail" ref={(e) => { els.detailCol = e; }} style={{position: 'absolute', top: 0, bottom: 0, left: tiled2 ? 0 : L.detailBox.x, width: tiled2 ? size.w : L.detailBox.w}}>{column(detail)}</div>
          </ExtCtx.Provider>
        </BarFrame.Provider>
        {showUnder && platter(true)}
        {L.overlay && dim}
        { }
        {columns === 3 && <ExtCtx.Provider value={tiled3}><div data-lg-split-column="content" ref={(e) => { els.contentCol = e; }} style={{position: 'absolute', top: 0, bottom: 0, left: contentOuterX(L), width: contentOuterW(L)}}>
          <PageOpaque.Provider value={L.overlay ? 'elevated' : true}><BarFrame.Provider value={contentBarFrame}>{column(content)}</BarFrame.Provider></PageOpaque.Provider></div></ExtCtx.Provider>}
        {L.separator !== null && <GlassLayer ref={(e) => { els.sep = e; }} aria-hidden style={{position: 'absolute', top: 0, bottom: 0, left: L.separator, width: SEPARATOR, background: sep, pointerEvents: 'none'}} />}
        { }
        {showTogglePlatter && platter(false)}
        {floats && dim}
        {
}
        { }
        <div ref={(e) => { els.pane = e; }} inert={!L.sidebar} className="lg-split-sidebar" style={{position: 'absolute', left: L.pane.x, top: L.pane.y, width: L.pane.w, height: L.pane.h}}>
          {flush ? <div ref={(e) => { els.glass = e; }} style={{position: 'absolute', inset: 0}}><GlassContainer spacing={0} animation={null} live={{spacing: 0, material: {size: [L.pane.w, L.pane.h], progress: 1, rim: 0, pane: {kind: over ? 'tab' : 'split', weight: 1}}}}>
            <Glass radius={0} tracksLuma={false} glassId="split-sidebar" style={{position: 'absolute', inset: 0}} />
          </GlassContainer></div> : <Glass radius={CORNER} tracksLuma={false} glassId="split-sidebar" style={{position: 'absolute', inset: 0}} />}
          <GlassLayer plain={false} data-lg-on-glass={flush ? '' : undefined} data-lg-clip-round={flush ? undefined : `${corner} ${corner} ${corner} ${corner}`}
            style={{position: 'absolute', inset: 0, overflow: 'hidden', clipPath: flush ? undefined : `path('${continuousRectPath(0, 0, L.pane.w, L.pane.h, [corner, corner, corner, corner])}')`}}>
            {flush && <div aria-hidden style={{position: 'absolute', inset: 0, background: `rgb(${platform.palette.systemColors.blue[scheme].join(' ')} / ${flush.tint})`}} />}
            <PageOpaque.Provider value={false}>
              <Flush.Provider value={flush ? L.pane.w : null}><BarFrame.Provider value={sidebarBar}>{column(sidebar)}</BarFrame.Provider></Flush.Provider>
            </PageOpaque.Provider>
            {!flush && <button type="button" aria-label="Hide Sidebar" onClick={toggle} className="lg-split-toggle" style={{position: 'absolute', right: SIDEBAR_TOGGLE.right, top: SIDEBAR_TOGGLE.top, width: SIDEBAR_TOGGLE.w, height: SIDEBAR_TOGGLE.h,
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: 0, background: 'none', font: 'inherit', color: 'var(--lg-label)'}}><Vibrant tone="label">{toggleIcon}</Vibrant></button>}
          </GlassLayer>
        </div>
      </div>
    </SplitCtx.Provider>
  );
}

const ROW = {h: 52.5, inset: 16, label: 16, text: 50, line: 20.5, icon: 28.25}, HEADER = {h: 44, top: 12, gap: 10};
const TINT = {light: 'rgb(0 136 255)', dark: 'rgb(0 145 255)'}, SELECTED = {light: 'rgb(0 0 0 / .12)', dark: 'rgb(255 255 255 / .11)'};
const SECONDARY = {light: 'rgba(60, 60, 67, .6)', dark: 'rgba(235, 235, 245, .6)'}, PRIMARY = {light: '#000', dark: '#fff'};

/** A sidebar's list (`List { }.listStyle(.sidebar)`): its sections from under the bar (measured: the first header at the pane's 54). */
export function SidebarList({children}: {children?: ReactNode}) {
  const frame = useBarFrame();
  return <div role="list" style={{paddingTop: frame.top + 54}}>{children}</div>;
}

/** A section of a sidebar's list, with its header. */
export function SidebarSection({title, children}: {title?: string; children?: ReactNode}) {
  const scheme = useGlassScheme() as 'light' | 'dark';
  return (
    <div role="group" aria-label={title} className="lg-sidebar-section" style={{marginTop: 0}}>
      {title && <div role="presentation" style={{position: 'relative', height: HEADER.h, margin: `0 ${ROW.inset}px`}}>
        <span style={{position: 'absolute', left: ROW.label, top: HEADER.top, fontSize: 17, fontWeight: 500, lineHeight: `${ROW.line}px`, color: SECONDARY[scheme], whiteSpace: 'nowrap'}}>{title}</span>
      </div>}
      {Children.toArray(children)}
      <div style={{height: HEADER.gap}} />
    </div>
  );
}

/** A row of a sidebar's list: `selected` draws it selected; `onSelect` (and at compact width the detail pushed). */
export function SidebarItem({icon, selected = false, onSelect, children}: {icon?: ReactNode | string; selected?: boolean; onSelect?: () => void; children?: ReactNode}) {
  const scheme = useGlassScheme() as 'light' | 'dark', split = useSplitView(), pane = useContext(Flush), dpr = useGlassDpr(), flush = pane !== null;
  const ink = selected && !flush ? TINT[scheme] : PRIMARY[scheme], w = (pane ?? 0) - 2 * ROW.inset;
  const Row = flush && selected ? GlassLayer : Fragment, row = flush && selected ? {style: {position: 'absolute', inset: 0}} as const : {};
  return (
    <div role="button" tabIndex={0} aria-current={selected || undefined} onClick={() => { onSelect?.(); split?.showDetail(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(); split?.showDetail(); } }}
      style={{position: 'relative', height: ROW.h, margin: `0 ${ROW.inset}px`, color: ink, cursor: 'default'}}>
      {selected && flush && <Vibrant aria-hidden="true" tone="sidebar-selection" style={{position: 'absolute', left: 0, top: 0, width: Math.ceil(w), height: Math.ceil(ROW.h), lineHeight: 0}}>
        <img alt="" draggable={false} src={supercircleURL(w, ROW.h, ROW.h / 2, dpr, 'continuous', true)} style={{display: 'block', width: Math.ceil(w), height: Math.ceil(ROW.h)}} /></Vibrant>}
      <Row {...row}>
      {selected && !flush && <div aria-hidden style={{position: 'absolute', inset: 0, borderRadius: ROW.h / 2, background: SELECTED[scheme]}} />}
      {icon != null && <span aria-hidden style={{position: 'absolute', left: ROW.icon - 20, width: 40, top: 0, bottom: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0, color: flush ? TINT[scheme] : undefined}}>
        {typeof icon === 'string' ? <NamedIcon name={icon} size={17} variant={flush ? 'list' : 'bar'} /> : icon}</span>}
      <span style={{position: 'absolute', left: icon != null ? ROW.text : ROW.label, top: (ROW.h - ROW.line) / 2, fontSize: 17, fontWeight: flush && selected ? 500 : undefined, lineHeight: `${ROW.line}px`, whiteSpace: 'nowrap'}}>{children}</span>
      </Row>
    </div>
  );
}

/** SwiftUI's `.backgroundExtensionEffect()`: in the column beside a `<NavigationSplitView>`'s floating sidebar, continues `children` under the sidebar
 *  as a mirrored, variable-blurred copy on the GPU without duplicating `children`. Elsewhere it only renders `children`. */
export function BackgroundExtension({children, style, className}: {children?: ReactNode; style?: CSSProperties; className?: string}) {
  const ext = useContext(ExtCtx);
  return <div data-lg-bg-ext={ext ? '' : undefined} className={className} style={style}>{children}</div>;
}
