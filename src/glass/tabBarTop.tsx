import {Tabs} from '@base-ui/react/tabs';
import {useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {Glass, GlassContainer, GlassLayer, NamedIcon, useFrameScope, useGlassDpr, useGlassPlatform, useGlassPose, useGlassScheme, useIcon, useTouchAction, Vibrant} from './react';
import type {LensFrame} from './lensGPU';
import {commit, frameLoop, present} from './frame';
import {lensClock, springAt, useLiquidLens, type LensSpec, type LensSpring} from './liquidLens';
import {continuousRectPath, supercircleURL} from './supercircle';
import {toneCSS} from './palette';
import type {TabProps} from './tabView';

const TITLE = 17, MEDIUM = 500, SEMIBOLD = 600, LINE = 20.5;
const PAD = 16, CELL_H = 36, INSET = 4, PLATTER_H = CELL_H + 2 * INSET, MIN_TOP = 10, PINNED = 48.5, PINNED_SELECTED = 49, TOGGLE_W = 56;
const LIFT = 8, GATE = 8, CONTENT_SCALE = 0.16;
const HIGHLIGHTED = {response: 0.2, damping: 0.85}, RELEASED = {response: 0.4, damping: 0.9};
const BOUNDS = {lift: {response: 0.3, damping: 0.85, impulse: 0}, unlift: {response: 0.6, damping: 0.85, impulse: 0}};
const SIDEBAR = {x: 10, w: 270, bottom: 10, corner: 22, rowH: 44, inset: 16, top: 63, sectionTop: 73, sectionGap: 10, iconX: 30, textX: 54, labelTop: 12,
  toggleW: 54.5, toggleH: 36, toggleRight: 8, toggleTop: 4};
const SIDEBAR_MORPH = {open: {w: {response: 0.2, damping: 1}, h: {response: 0.4, damping: 0.9}}, close: {w: {response: 0.45, damping: 1}, h: {response: 0.2, damping: 1}},
  stage: 0.1, dim: {response: 0.25, damping: 1}, blur: 4};
const DIM = {light: 0.2, dark: 0.48};
const BUTTON_INK = {light: 'rgb(24 24 24)', dark: 'rgb(243 243 243)'};
const PRIMARY = {light: '#000', dark: '#fff'}, SECONDARY = {light: 'rgba(60, 60, 67, .6)', dark: 'rgba(235, 235, 245, .6)'};

const AWAY = {response: 0.35, damping: 1, travel: 64};

type Box = {x: number; y: number; w: number; h: number};
function PaneIcon({name, variant = 'sidebar', x, y, at, centre = false}: {name: string; variant?: string; x: number; y: number; at: [number, number]; centre?: boolean}) {
  const e = useIcon(name, 17, variant);
  if (!e) return <NamedIcon name={name} size={17} variant={variant} style={{position: 'absolute', left: x, top: y, ...(centre ? {translate: '-50% -50%'} : {})}} />;
  const ox = centre ? x - e.frame[0] / 2 : x, oy = centre ? y - e.frame[1] / 2 : y, fx = at[0] + ox - Math.floor(at[0] + ox), fy = at[1] + oy - Math.floor(at[1] + oy);
  return <NamedIcon name={name} size={17} variant={variant} layer={[(e.layer?.[0] ?? 0) + fx, (e.layer?.[1] ?? 0) + fy]} style={{position: 'absolute', left: ox - fx, top: oy - fy}} />;
}
function SearchCellIcon({name, selected, at}: {name: string; selected: boolean; at: number}) {
  const heavy = useIcon(name, 17, 'toptab-selected'), light = useIcon(name, 17, 'toptab'), e = selected && heavy ? heavy : light;
  const x = (at + (e?.cell?.[0] ?? 0)) * useGlassDpr(), phase = x - Math.floor(x + 1e-6);
  if (e?.cell) return <span data-lg-unsnapped="" data-lg-phase={`${phase} 0`} style={{lineHeight: 0}}><NamedIcon name={name} size={17} variant={e === heavy ? 'toptab-selected' : 'toptab'} style={{position: 'absolute', left: e.cell[0], top: e.cell[1] - INSET}} /></span>;
  return <span style={{position: 'absolute', left: 14, top: 8, lineHeight: 0}}><NamedIcon name={name} size={17} /></span>;
}
export type TabSectionGroup<T> = {title?: string; tabs: TabProps<T>[]};

export function topTabBarLayout(text: number[], screen: {w: number; h: number}, safe: [number, number, number, number], dpr: number, pinned: false | number = false, sidebarToggle = false) {
  const ceil = (v: number) => Math.ceil(v * dpr - 1e-6) / dpr;
  const widths = [...text.map((t) => ceil(t + 2 * PAD)), ...(pinned ? [pinned] : [])];
  const toggle: Box | null = sidebarToggle ? {x: INSET, y: INSET, w: TOGGLE_W, h: CELL_H} : null;
  let x = INSET + (sidebarToggle ? TOGGLE_W : 0);
  const cells: Box[] = widths.map((w) => { const b = {x, y: INSET, w, h: CELL_H}; x += w; return b; });
  const w = x + INSET, inner = screen.w - safe[1] - safe[3];
  return {frame: {x: safe[3] + (inner - w) / 2, y: Math.max(MIN_TOP, safe[0]), w, h: PLATTER_H}, cells, toggle};
}

export type TopTabBarProps<T> = {
  tabs: TabProps<T>[]; sections?: TabSectionGroup<T>[]; searchTab: TabProps<T> | null; index: number; searching: boolean;
  choose: (i: number) => void; pickSearch: () => void; tabId: (i: number) => string; panelId: (t: TabProps<T>) => string;
  screen: {w: number; h: number}; safeArea: [number, number, number, number]; page: () => HTMLElement | null; accessory?: ReactNode; hidden: boolean;
  away?: boolean; onRoom?: (room: number) => void;
  sidebarAdaptable?: boolean; sidebarOpen?: boolean; onSidebarOpenChange?: (open: boolean) => void;
};

export function TopTabBar<T>({tabs, sections, searchTab, index, searching, choose, pickSearch, tabId, panelId, screen, safeArea, page, accessory, hidden, away = false, onRoom,
  sidebarAdaptable = false, sidebarOpen = false, onSidebarOpenChange}: TopTabBarProps<T>) {
  const touch = useTouchAction();
  const scheme = useGlassScheme() as 'light' | 'dark', dpr = useGlassDpr(), platform = useGlassPlatform(), scope = useFrameScope();
  const measurers = useRef<HTMLDivElement>(null), tablist = useRef<HTMLDivElement>(null), top = useRef<HTMLDivElement>(null), bottom = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const id = page()?.querySelector<HTMLElement>('[data-lg-pocket-id]')?.dataset.lgPocketId;
    for (const el of [top.current, bottom.current]) if (el) { if (id) el.dataset.lgBars = id; else delete el.dataset.lgBars; }
  });
  const [texts, setTexts] = useState<number[]>([]);
  useLayoutEffect(() => {
    const pr = measurers.current; if (!pr) return;
    const measure = () => {
      const k = pr.getBoundingClientRect().width / (pr.offsetWidth || 1) || 1, t = [...pr.children].map((s) => s.getBoundingClientRect().width / k);
      setTexts((s) => (s.length === t.length && s.every((v, i) => Math.abs(v - t[i]) < 1e-3) ? s : t));
    };
    measure(); document.fonts?.ready.then(measure);
  });
  const flush = platform.tabSidebarFlush, SB = flush ? {...SIDEBAR, x: 0, w: flush.w, bottom: 0, inset: flush.inset} : SIDEBAR;
  const rowW = SB.w - SB.inset - (flush ? flush.insetEnd : SB.inset), lead = flush ? Math.max(MIN_TOP, safeArea[0]) : 0;
  const L = topTabBarLayout(tabs.map((_, i) => texts[i] ?? 0), screen, safeArea, dpr, searchTab ? (searching ? PINNED_SELECTED : PINNED) : false, sidebarAdaptable);
  const openTarget = sidebarAdaptable && sidebarOpen ? 1 : 0;
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const sm = useRef<{w: LensSpring | null; h: LensSpring | null; d: LensSpring | null; e: LensSpring | null; target: number; loop: ReturnType<typeof frameLoop>}>({w: null, h: null, d: null, e: null, target: openTarget, loop: frameLoop(scope)}).current;
  const [morphTick, setMorphTick] = useState(0); void morphTick;
  const settled = (s: LensSpring, t: number) => { const p = springAt(s, t); return t >= s.t0 && Math.abs(p.value - s.target) < 1e-4 && Math.abs(p.velocity) < 1e-3; };
  const channel = (s: LensSpring | null) => (s && !settled(s, lensClock()) ? springAt(s, lensClock()).value : sm.target);
  if (sm.target !== openTarget) {
    const t = lensClock(), k = openTarget ? SIDEBAR_MORPH.open : SIDEBAR_MORPH.close, stage = sm.w || sm.h ? 0 : SIDEBAR_MORPH.stage;
    const from = (s: LensSpring | null) => { const p = s ? springAt(s, t) : {value: sm.target, velocity: 0}; return {from: p.value, v0: p.velocity, target: openTarget}; };
    sm.w = {...from(sm.w), t0: t + (openTarget ? 0 : stage), ...k.w};
    sm.h = {...from(sm.h), t0: t + (openTarget ? stage : 0), ...k.h};
    sm.d = {...from(sm.d), t0: t, ...SIDEBAR_MORPH.dim};
    sm.e = {...from(sm.e), t0: t + stage, ...(openTarget ? k.h : k.w)};
    sm.target = openTarget;
  }
  useEffect(() => {
    if (!sm.w && !sm.h && !sm.d && !sm.e) return;
    sm.loop.start(() => {
      const t = lensClock();
      for (const k of ['w', 'h', 'd', 'e'] as const) if (sm[k] && settled(sm[k]!, t)) sm[k] = null;
      commit(() => setMorphTick((v) => v + 1));
      return !!(sm.w || sm.h || sm.d || sm.e);
    });
  }, [openTarget, sm]);
  useEffect(() => () => sm.loop.stop(), [sm]);
  const pw = channel(sm.w), ph = channel(sm.h), pd = channel(sm.d), pe = channel(sm.e), morphingSidebar = !!(sm.w || sm.h || sm.d || sm.e), showSidebar = sidebarAdaptable && (morphingSidebar || openTarget === 1);
  const sbTop = Math.max(MIN_TOP, safeArea[0]), sbFrame: Box = flush ? {x: 0, y: 0, w: SB.w, h: screen.h} : {x: SB.x, y: sbTop, w: SB.w, h: Math.max(200, screen.h - sbTop - SB.bottom)};
  const curBox: Box = morphingSidebar ? {
    x: L.frame.x + (sbFrame.x - L.frame.x) * pw, y: L.frame.y + (sbFrame.y - L.frame.y) * (flush ? ph : pw),
    w: Math.max(44, L.frame.w + (sbFrame.w - L.frame.w) * pw), h: Math.max(44, L.frame.h + (sbFrame.h - L.frame.h) * ph),
  } : sbFrame;
  const corner = SB.corner * (flush ? Math.max(0, Math.min(1, 1 - ph)) : 1);
  const strip = curBox.w / L.frame.w;
  const edge = flush && showSidebar ? Math.max(0, Math.min(1, 1 - pe)) : 1;
  const unit = (v: number) => Math.max(0, Math.min(1, v)), fade = (p: number) => ({opacity: unit(p), filter: p < 0.999 ? `blur(${(SIDEBAR_MORPH.blur * (1 - unit(p))).toFixed(3)}px)` : undefined}), itemLayer = (p: number) => `${unit(p)} 1 ${(SIDEBAR_MORPH.blur * (1 - unit(p))).toFixed(3)}`;
  useLayoutEffect(() => onRoom?.(screen.w - L.frame.x - L.frame.w), [onRoom, screen.w, L.frame.x, L.frame.w]);
  const aw = useRef<{s: LensSpring | null; at: number; loop: ReturnType<typeof frameLoop>}>({s: null, at: 0, loop: frameLoop(scope)}).current;
  useEffect(() => {
    const to = away ? 1 : 0; if (aw.at === to && !aw.s) return;
    const t = lensClock(), p = aw.s ? springAt(aw.s, t) : {value: aw.at, velocity: 0};
    aw.s = {from: p.value, v0: p.velocity, target: to, t0: t, response: AWAY.response, damping: AWAY.damping};
    aw.loop.start(() => {
      const now = lensClock(), done = !aw.s || settled(aw.s, now), v = done ? to : springAt(aw.s!, now).value;
      present(top.current, {y: v ? -AWAY.travel * v : undefined, opacity: v ? unit(1 - v) : undefined});
      if (done) { aw.s = null; aw.at = to; }
      return !done;
    });
  }, [away, aw]);
  useEffect(() => () => aw.loop.stop(), [aw]);
  const sel = searching && searchTab ? tabs.length : index, sb = L.cells[sel] ?? L.cells[0];
  const centre = (i: number) => L.cells[i].x + L.cells[i].w / 2, CY = L.frame.h / 2;
  const [adapted] = useState(() => ({spacing: 0, get scheme() { const v = tablist.current?.querySelector<HTMLElement>('.lg-glass')?.dataset.glassScheme; return v === 'dark' || v === 'light' ? v : null; }}));
  const barScheme = () => adapted.scheme ?? scheme;

  const [, redraw] = useState(0);
  const g = useRef({x: null as LensSpring | null, tracking: false, id: -1, anchor: 0.5, highlighted: -1, reselect: true, startX: 0, settling: false, loop: frameLoop(scope)}).current;
  const clock = lensClock;
  const xAt = (t: number) => (g.x ? springAt(g.x, t).value : centre(sel));
  const aim = (target: number, cfg: {response: number; damping: number}, t: number) => {
    const p = g.x ? springAt(g.x, t) : {value: centre(sel), velocity: 0};
    g.x = {from: p.value, v0: p.velocity, target, t0: t, ...cfg};
  };
  const spec: LensSpec = {rest: [sb.w, sb.h], lifted: [sb.w + 2 * LIFT, sb.h + 2 * LIFT], optical: [sb.w + 2 * LIFT, sb.h + 2 * LIFT], shadow: false, warp: [0, 9],
    springs: BOUNDS, blur: 0, large: true, backdrop: {blur: 2, matrix: platform.palette.tabSelection as Record<'light' | 'dark', number[]>}};
  const poseOf = useGlassPose();
  const lens = useLiquidLens(spec, () => [xAt(clock()), CY], dpr, () => {
    const pose = poseOf(tablist.current?.querySelector('[data-lg-flex-host]') ?? null);
    return pose ? {centre: [L.frame.w / 2, L.frame.h / 2], scale: pose.scale, translation: pose.translation} : null;
  });
  const tick = (): boolean => {
    const t = clock(), moving = !!g.x && (() => { const p = springAt(g.x!, t); return Math.abs(p.value - g.x!.target) > 1e-3 || Math.abs(p.velocity) > 1e-2; })();
    if (g.settling && (!g.x || Math.abs(xAt(t) - g.x.target) < GATE)) { g.settling = false; lens.release(); }
    lens.moved();
    if (!moving && !g.tracking) g.x = null;
    commit(() => redraw((v) => v + 1));
    return moving || g.settling;
  };
  const kick = () => g.loop.start(tick);
  useLayoutEffect(() => () => g.loop.stop(), []);
  const shown = useRef(sel);
  useLayoutEffect(() => { if (shown.current !== sel) { shown.current = sel; if (!g.tracking) { aim(centre(sel), RELEASED, clock()); kick(); } } });

  const n = L.cells.length, selectable = (i: number) => (i < tabs.length ? !tabs[i].disabled : !!searchTab);
  const local = (e: React.PointerEvent) => { const el = tablist.current!, r = el.getBoundingClientRect(), k = r.width / (el.offsetWidth || 1); return (e.clientX - r.left) / k - L.frame.x; };
  const cellAt = (x: number) => { const has = (i: number) => x >= L.cells[i].x && x < L.cells[i].x + L.cells[i].w && selectable(i); return has(sel) ? sel : L.cells.findIndex((_, i) => has(i)); };
  const follow = (x: number) => { const w = L.cells[Math.max(0, g.highlighted)].w, a = g.anchor, lo = L.cells[0].x, hi = L.cells[n - 1].x + L.cells[n - 1].w; return Math.min(hi - (1 - a) * w, Math.max(lo + a * w, x)) - a * w + w / 2; };
  const select = (i: number) => (i < tabs.length ? choose(i) : pickSearch());
  const down = (e: React.PointerEvent) => {
    if (showSidebar || g.tracking || !e.isPrimary) return;
    const x = local(e), i = cellAt(x); if (i < 0) return;
    Object.assign(g, {tracking: true, id: e.pointerId, highlighted: i, anchor: (x - L.cells[i].x) / L.cells[i].w, reselect: true, startX: x, settling: false});
    lens.press(); aim(centre(i), HIGHLIGHTED, clock()); kick();
  };
  const move = (e: React.PointerEvent) => {
    if (!g.tracking || e.pointerId !== g.id) return;
    const x = local(e);
    if (Math.abs(x - g.startX) >= 4) g.reselect = false;
    const i = cellAt(x); if (i >= 0) g.highlighted = i;
    aim(follow(x), HIGHLIGHTED, clock());
    if (!lens.lifted) lens.press();
    kick();
  };
  const up = (e: React.PointerEvent) => {
    if (!g.tracking || e.pointerId !== g.id) return;
    g.tracking = false;
    const to = e.type === 'pointercancel' ? -1 : g.highlighted, next = to >= 0 && !(to === sel && !g.reselect) ? to : sel;
    g.highlighted = -1; shown.current = next;
    aim(centre(next), RELEASED, clock()); g.settling = true;
    if (to >= 0) select(to);
    kick();
  };

  const content = (i: number, selected: boolean) => {
    const b = L.cells[i];
    return (
      <Vibrant key={i} aria-hidden="true" tone={selected ? 'tab-selected' : 'tab-label'} data-lg-tone-color={selected ? 'page' : undefined}
        style={{position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, display: 'flex', justifyContent: 'center'}}>
        {i < tabs.length
          ? <span data-lg-unsnapped="" data-lg-font="tab" style={{position: 'absolute', top: 8, lineHeight: `${LINE}px`, fontSize: TITLE, fontWeight: selected ? SEMIBOLD : MEDIUM, whiteSpace: 'nowrap'}}>{tabs[i].title}</span>
          : typeof searchTab?.icon === 'string' || searchTab?.icon == null
            ? <SearchCellIcon selected={selected} at={L.frame.x + b.x} name={typeof searchTab?.icon === 'string' ? searchTab.icon : 'magnifyingglass'} />
            : <span style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0}}>{searchTab.icon}</span>}
      </Vibrant>
    );
  };
  const active = lens.active, lb = active ? lens.bounds() : {left: sb.x, top: sb.y, width: sb.w, height: sb.h};
  const q = active ? Math.max(0, (lb.width - sb.w) / (2 * LIFT)) : 0;
  const lq = active && platform.lens.unliftProgress ? Math.max(0, lens.progress()) : q, CL = platform.lens.contentLens;
  const contentLens = (H: number) => `${CL.height * H * lq} ${CL.amount * H * lq} 11.2${CL.wrapper === undefined ? '' : ` ${CL.wrapper * lq}`}`;
  const rest: LensFrame = useMemo(() => ({tint: 'default', provider: 0, recipe: sb.h, inner: [0, 0, 0], key: platform.lens.key[scheme] as number[], fill: platform.lens.fill[scheme] as number[],
    rest: {opacity: 1, image: null, backdrop: {blur: 2, inside: platform.tabSelectionInside, get matrix() { return platform.palette.tabSelection[barScheme()] as number[]; }}}, warp: 0, blur: 0, large: {H: sb.h + 2 * LIFT, q: 0, curvature: platform.lens.curvature.rest}}),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [sb.h, scheme, platform]);
  const selectedContent = (i: number) => {
    const b = L.cells[i], H = sb.h + 2 * LIFT;
    return (
      <div key={i} data-lg-layer={`1 ${1 + CONTENT_SCALE * q} 0`} data-lg-lens={contentLens(H)} style={{position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h}}>
        <div style={{position: 'absolute', left: -b.x, top: -b.y}}>{content(i, true)}</div>
      </div>
    );
  };
  const accH = 44, accIn = 34;
  const hasSections = !!(sections && sections.some((s) => s.title != null));
  const groups: TabSectionGroup<T>[] = sections && sections.length ? sections : [{tabs}];
  const renderSidebarContent = () => {
    let y = lead + (hasSections ? SIDEBAR.sectionTop : SIDEBAR.top);
    const nodes: ReactNode[] = [];
    const capsule = <img alt="" draggable={false} src={supercircleURL(rowW, SIDEBAR.rowH, SIDEBAR.corner, dpr)} style={{display: 'block', width: rowW, height: SIDEBAR.rowH}} />;
    groups.forEach((grp, gi) => {
      if (gi > 0 && hasSections) y += SIDEBAR.sectionGap;
      const isCollapsed = !!collapsed[gi];
      if (grp.title != null) {
        const hy = y; y += SIDEBAR.rowH;
        nodes.push(
          <div key={`h${gi}`} role="button" tabIndex={0} aria-expanded={!isCollapsed}
            onClick={() => setCollapsed((c) => ({...c, [gi]: !c[gi]}))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCollapsed((c) => ({...c, [gi]: !c[gi]})); } }}
            style={{position: 'absolute', left: SB.inset, top: hy, width: rowW, height: SIDEBAR.rowH, cursor: 'default'}}>
            {(() => {
              const text: CSSProperties = {position: 'absolute', left: 16, top: SIDEBAR.labelTop, fontSize: TITLE, fontWeight: MEDIUM, lineHeight: `${LINE}px`, whiteSpace: 'nowrap'};
              const chevron = <span aria-hidden style={{position: 'absolute', left: flush ? 0 : rowW - 30, top: flush ? 0 : 16, width: 15, height: 12, lineHeight: 0, transformOrigin: '7.25px 6px',
                transform: isCollapsed ? 'rotate(-90deg)' : undefined, transition: 'transform .2s ease', color: flush ? undefined : PRIMARY[scheme]}}>
                <PaneIcon name="chevron.down" x={.25} y={.75} at={[SB.inset + rowW - 30, hy + 16]} />
              </span>;
              return flush ? <><Vibrant tone="secondary-label" style={text}>{grp.title}</Vibrant>
                <Vibrant tone="secondary-label" aria-hidden="true" style={{position: 'absolute', left: rowW - 30, top: 16, width: 15, height: 12, lineHeight: 0}}>{chevron}</Vibrant></>
                : <><span style={{...text, color: SECONDARY[scheme]}}>{grp.title}</span>{chevron}</>;
            })()}
          </div>
        );
      }
      if (isCollapsed) return;
      for (const t of grp.tabs) {
        const ti = t.role === 'search' ? -1 : tabs.indexOf(t);
        const isSel = t.role === 'search' ? searching : ti === index && !searching;
        const ry = y; y += SIDEBAR.rowH;
        const ink = isSel ? toneCSS('blue', scheme, false, platform) : PRIMARY[scheme];
        const text: CSSProperties = {position: 'absolute', left: SIDEBAR.textX, top: SIDEBAR.labelTop, fontSize: TITLE, fontWeight: isSel ? MEDIUM : 400, lineHeight: `${LINE}px`, whiteSpace: 'nowrap'};
        const plainRow = <>{typeof t.icon === 'string' ? <PaneIcon name={t.icon} x={SIDEBAR.iconX} y={SIDEBAR.rowH / 2} at={[SB.inset, ry]} centre />
              : t.icon == null ? t.role === 'search' && <PaneIcon name="magnifyingglass" variant="" x={SIDEBAR.iconX} y={SIDEBAR.rowH / 2} at={[SB.inset, ry]} centre />
              : <span aria-hidden style={{position: 'absolute', left: SIDEBAR.iconX - 20, top: 0, bottom: 0, width: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0}}>{t.icon}</span>}
          <span style={text}>{t.title}</span></>;
        nodes.push(
          <div key={`r${gi}-${t.title}-${ry}`} role="tab" id={ti >= 0 ? tabId(ti) : undefined} aria-controls={panelId(t)} aria-selected={isSel} aria-disabled={t.disabled || undefined} tabIndex={t.disabled ? -1 : 0}
            onClick={() => { if (t.disabled) return; if (t.role === 'search') pickSearch(); else if (ti >= 0) choose(ti); }}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !t.disabled) { e.preventDefault(); if (t.role === 'search') pickSearch(); else if (ti >= 0) choose(ti); } }}
            style={{position: 'absolute', left: SB.inset, top: ry, width: rowW, height: SIDEBAR.rowH, color: ink, cursor: 'default', opacity: t.disabled ? 0.35 : 1}}>
            {isSel && <Vibrant aria-hidden="true" tone={flush ? 'sidebar-selection' : 'menu-highlight'} style={{position: 'absolute', inset: 0, lineHeight: 0}}>{capsule}</Vibrant>}
            { }
            {flush ? <>{(t.icon != null || t.role === 'search') && <Vibrant aria-hidden="true" tone="blue" style={{position: 'absolute', left: SIDEBAR.iconX - 20, top: 0, width: 40, height: SIDEBAR.rowH}}>
                {typeof t.icon === 'string' ? <PaneIcon name={t.icon} x={20} y={SIDEBAR.rowH / 2} at={[SB.inset + SIDEBAR.iconX - 20, ry]} centre />
                  : t.icon == null ? <PaneIcon name="magnifyingglass" variant="" x={20} y={SIDEBAR.rowH / 2} at={[SB.inset + SIDEBAR.iconX - 20, ry]} centre />
                  : <span style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0}}>{t.icon}</span>}</Vibrant>}
              <Vibrant tone="label" style={text}>{t.title}</Vibrant></>
              : isSel ? <GlassLayer data-lg-group="" ref={(el: HTMLDivElement | null) => present(el, morphingSidebar && ph < .999 ? {opacity: unit(ph), blur: SIDEBAR_MORPH.blur * (1 - unit(ph))} : {opacity: undefined, blur: undefined})}
                style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>{plainRow}</GlassLayer> : plainRow}
          </div>
        );
      }
    });
    return (
      <>
        <div style={{position: 'absolute', inset: 0, overflowX: 'hidden', overflowY: 'auto', scrollbarWidth: 'none'}}>
          <div role="tablist" aria-orientation="vertical" aria-label="Tabs" style={{position: 'relative', height: y + 16}}>{nodes}</div>
        </div>
        {!flush && <button type="button" aria-label="Hide Sidebar" onClick={() => onSidebarOpenChange?.(false)} className="lg-tab-sidebar-toggle"
          style={{position: 'absolute', left: Math.floor(SIDEBAR.w - SIDEBAR.toggleRight - SIDEBAR.toggleW), top: SIDEBAR.toggleTop, width: Math.ceil(SIDEBAR.toggleW), height: SIDEBAR.toggleH,
            padding: 0, border: 0, background: 'none', font: 'inherit', color: BUTTON_INK[scheme]}}>
          <PaneIcon name="tabbar" x={12.5} y={6} at={[Math.floor(SIDEBAR.w - SIDEBAR.toggleRight - SIDEBAR.toggleW), SIDEBAR.toggleTop]} />
        </button>}
      </>
    );
  };

  return (
    <>
      <div ref={measurers} aria-hidden="true" style={{position: 'absolute', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'nowrap', fontSize: TITLE, fontWeight: MEDIUM}}>
        {tabs.map((t, i) => <span key={i} style={{position: 'absolute'}}>{t.title}</span>)}
      </div>
      { }
      {showSidebar && !hidden && (
        <GlassLayer aria-hidden data-lg-group="" ref={(el: HTMLDivElement | null) => present(el, {opacity: pd >= 1 - 1e-4 ? undefined : unit(pd)})} onClick={() => onSidebarOpenChange?.(false)}
          style={{position: 'absolute', inset: 0, background: `rgba(0, 0, 0, ${DIM[scheme]})`, pointerEvents: openTarget ? 'auto' : 'none'}} />
      )}
      {
}
      <div ref={top} data-lg-edge="top" data-lg-group="" {...(away && !hidden ? {inert: true} : {})} {...(hidden ? {'data-lg-hidden': '', inert: true} : {})}
        style={{position: 'absolute', left: 0, right: 0, top: 0, height: L.frame.y + L.frame.h, pointerEvents: 'none', visibility: hidden ? 'hidden' : undefined}}>
        <Tabs.List ref={tablist} activateOnFocus onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
          data-lg-flex-scope="" style={{position: 'absolute', inset: 0, touchAction: touch, userSelect: 'none'}}>
          { }
          <GlassContainer spacing={0} animation={null} live={showSidebar && (flush || (morphingSidebar && openTarget === 1)) ? {spacing: 0, material: {size: [sbFrame.w, sbFrame.h], from: [L.frame.w, L.frame.h], progress: unit(pe), rim: edge, pane: {kind: 'tab', weight: 1 - edge}}} : undefined}>
            <Glass glassId="tab-bar-top" radius={showSidebar ? corner : SIDEBAR.corner} bar snap={false} interactive={!showSidebar}
              data-lg-flex-host={!showSidebar ? '' : undefined} data-lg-uikit-platter=""
              data-lg-clip={morphingSidebar ? 'always' : undefined}
              style={{position: 'absolute', left: showSidebar ? curBox.x : L.frame.x, top: showSidebar ? curBox.y : L.frame.y,
                width: showSidebar ? curBox.w : L.frame.w, height: showSidebar ? curBox.h : L.frame.h,
                overflow: morphingSidebar ? 'hidden' : undefined, pointerEvents: showSidebar ? 'none' : 'auto'}}>
              {!showSidebar && <>
                {L.toggle && <button type="button" aria-label="Show Sidebar" className="lg-tab-sidebar-toggle"
                  onPointerDown={(e) => e.stopPropagation()} onClick={() => onSidebarOpenChange?.(true)}
                  style={{position: 'absolute', left: L.toggle.x, top: L.toggle.y, width: L.toggle.w, height: L.toggle.h, padding: 0, border: 0, background: 'none',
                    cursor: 'default'}}>
                  {
}
                  <span style={{position: 'absolute', left: 16, top: 9, lineHeight: 0, color: 'var(--lg-label)'}}>
                    <NamedIcon name="sidebar.left" size={17} variant="tabbar" />
                  </span>
                </button>}
                {Array.from({length: n}, (_, i) => content(i, false))}
                {tabs.map((t, i) => (
                  <Tabs.Tab key={i} value={i} nativeButton={false} data-lg-ring="" disabled={t.disabled} id={tabId(i)} aria-controls={panelId(t)} aria-label={t.title} render={<div />}
                    style={{position: 'absolute', left: L.cells[i].x, top: L.cells[i].y, width: L.cells[i].w, height: L.cells[i].h}} />
                ))}
                {searchTab && <div role="tab" aria-selected={searching} aria-label={searchTab.title} tabIndex={-1} onClick={pickSearch}
                  style={{position: 'absolute', left: L.cells[tabs.length].x, top: 0, width: L.cells[tabs.length].w, height: PLATTER_H}} />}
                <div data-lg-dest-out="" aria-hidden="true" style={{position: 'absolute', left: lb.left, top: lb.top, width: lb.width, height: lb.height, pointerEvents: 'none'}} />
              </>}
              {
}
              {showSidebar && morphingSidebar && (
                <div aria-hidden="true" data-lg-layer={`${unit(1 - pw)} ${strip} ${(SIDEBAR_MORPH.blur * unit(pw)).toFixed(3)}`}
                  style={{position: 'absolute', left: (curBox.w - L.frame.w) / 2, top: (L.frame.h * (strip - 1)) / 2, width: L.frame.w, height: L.frame.h, pointerEvents: 'none'}}>
                  {L.toggle && <div {...{drawable: ''}} data-lg-item="" style={{position: 'absolute', inset: 0}}>
                    <span style={{position: 'absolute', left: L.toggle.x + 16, top: L.toggle.y + 9, lineHeight: 0, color: 'var(--lg-label)'}}>
                      <NamedIcon name="sidebar.left" size={17} variant="tabbar" />
                    </span>
                  </div>}
                  <Vibrant tone={flush ? 'tab-selection' : 'menu-highlight'} style={{position: 'absolute', left: sb.x, top: sb.y, width: sb.w, height: sb.h, borderRadius: sb.h / 2, background: '#fff'}} />
                  {Array.from({length: n}, (_, i) => content(i, i === sel))}
                </div>
              )}
            </Glass>
          </GlassContainer>
          {!showSidebar && <div data-lg-group="" style={{position: 'absolute', left: L.frame.x, top: L.frame.y, width: L.frame.w, height: L.frame.h, pointerEvents: 'none'}}>
            <GlassContainer spacing={0} animation={null} live={adapted}>
              {active ? lens.element(barScheme(), 'default', undefined, {children: L.cells.map((_, i) => selectedContent(i))})
                : <Glass lens={rest} radius="capsule" style={{position: 'absolute', left: sb.x, top: sb.y, width: sb.w, height: sb.h, pointerEvents: 'none'}}>
                  <div style={{position: 'absolute', left: -sb.x, top: -sb.y}}>{L.cells.map((_, i) => selectedContent(i))}</div>
                </Glass>}
            </GlassContainer>
          </div>}
        </Tabs.List>
      </div>
      { }
      {showSidebar && !hidden && (
        <div role="navigation" aria-label="Sidebar" className="lg-tab-sidebar" style={{position: 'absolute', left: curBox.x, top: curBox.y, width: curBox.w, height: curBox.h, userSelect: 'none'}}>
          <GlassLayer plain={false} data-lg-on-glass={flush ? '' : undefined} data-lg-clip-round={`${corner} ${corner} ${corner} ${corner}`}
            style={{position: 'absolute', inset: 0, overflow: 'hidden', clipPath: `path('${continuousRectPath(0, 0, curBox.w, curBox.h, [corner, corner, corner, corner])}')`}}>
            {flush && <div aria-hidden style={{position: 'absolute', inset: 0, background: `rgb(${platform.palette.systemColors.blue[scheme].join(' ')} / ${flush.tint * unit(pe)})`}} />}
            <div data-lg-layer={flush && morphingSidebar ? itemLayer(ph) : undefined} style={{position: 'absolute', inset: 0, ...(!flush && morphingSidebar ? fade(ph) : {})}}>
              {renderSidebarContent()}
            </div>
          </GlassLayer>
          {flush && <div data-lg-group="" style={{position: 'absolute', left: SB.w - (openTarget ? flush.button : flush.buttonClosing) - PLATTER_H, top: lead, width: PLATTER_H, height: PLATTER_H}}>
            <GlassContainer spacing={0} animation={null}>
              <Glass glassId="tab-sidebar-button" radius="capsule" bar interactive data-lg-uikit-platter="" ref={(el: HTMLDivElement | null) => present(el, {layer: morphingSidebar ? unit(ph) : undefined})} style={{position: 'absolute', inset: 0}}>
                <div data-lg-layer={morphingSidebar ? itemLayer(ph) : undefined} style={{position: 'absolute', inset: 0}}>
                <button type="button" aria-label="Hide Sidebar" onClick={() => onSidebarOpenChange?.(false)} className="lg-tab-sidebar-toggle"
                  style={{position: 'absolute', inset: 0, padding: 0, border: 0, background: 'none', cursor: 'default'}}>
                  <Vibrant tone="tab-label" style={{position: 'absolute', left: 6.5, top: 10, lineHeight: 0}}><NamedIcon name="tabbar" size={17} variant="sidebar" /></Vibrant>
                </button></div>
              </Glass>
            </GlassContainer>
          </div>}
        </div>
      )}
      {accessory != null && <div ref={bottom} data-lg-edge="bottom" style={{position: 'absolute', left: 0, right: 0, top: screen.h - safeArea[2] - accH, bottom: 0, pointerEvents: 'none'}}>
        <Glass glassId="tab-accessory-top" radius="capsule" bar interactive data-lg-uikit-platter=""
          style={{position: 'absolute', left: safeArea[3] + accIn, right: safeArea[1] + accIn, top: 0, height: accH, pointerEvents: 'auto', overflow: 'hidden'}}>
          <div style={{position: 'absolute', inset: 0}}>{accessory}</div>
        </Glass>
      </div>}
    </>
  );
}
