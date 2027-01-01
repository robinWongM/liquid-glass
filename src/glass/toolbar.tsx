import {Toolbar as BaseToolbar} from '@base-ui/react/toolbar';
import {Button as BaseButton} from '@base-ui/react/button';
import {Children, cloneElement, createContext, Fragment, isValidElement, useContext, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode} from 'react';
import {Glass, GlassContainer, GlassLayer, NamedIcon, useGlassDpr, useGlassFlexReset, useGlassIdiom, useGlassPage, useSafeArea, useGlassPlatform, useGlassScheme, useGlassInvalidate, useIcon, useIconScale, useTouchAction, Vibrant, type GlassProps, type Idiom} from './react';
import {layoutPoint, type GlassMotion} from './renderer';
import {hostsOf, Morph, TOOLBAR_MORPH, type Entry, type MorphHost, type MorphSettings, type Place} from './morph';
import {localPoint, usePressHighlight, type PressHighlight} from './highlight';
import {MenuItem, MenuSubmenu, useMenuPresenter} from './menu';
import type {GlassTint, SystemColor, Tone} from './palette';

const BAR = {inset: 28, height: 48, host: 36, cell: 5, gap: 4, spacer: 12, smoothness: 12};
const FONT = 17;
interface Metrics { height: number; cell: number; gap: number; pad: number; loneText: number; loneSymbol: number; minHost: number }
const BOTTOM: Metrics = {height: 48, cell: 5, gap: 4, pad: 8, loneText: 11, loneSymbol: 38, minHost: 38};
const TOP: Metrics = {height: 44, cell: 4, gap: 8, pad: 7, loneText: 12, loneSymbol: 36, minHost: 36};
const PLAIN: Metrics = {height: 44, cell: 0, gap: 6, pad: 14.5, loneText: 14.5, loneSymbol: 47, minHost: 36};
const PAD_BOTTOM: Metrics = {...TOP}, PAD_BAR = {left: 10, right: 10, bottom: 25, height: TOP.height};
const MetricsCtx = createContext(BOTTOM), Plain = createContext(false);
function flatChildren(children: ReactNode, prefix = ''): ReactNode[] {
  return Children.toArray(children).flatMap((c) => {
    if (!isValidElement(c)) return [c];
    if (c.type === Fragment) return flatChildren((c.props as {children?: ReactNode}).children, `${prefix}${String(c.key)}/`);
    return prefix ? [cloneElement(c, {key: `${prefix}${String(c.key)}`})] : [c];
  });
}
function mergeGroups(kids: ReactNode[]): ReactNode[] {
  const out: ReactNode[] = [];
  let open: {el: ReactElement<GroupProps>; items: ReactNode[]} | null = null;
  const close = () => { if (open) out.push(open.items.length === flatChildren(open.el.props.children).length ? open.el : cloneElement(open.el, {}, ...open.items)); open = null; };
  for (const c of kids) {
    const group = !isValidElement(c) ? null : c.type === ToolbarGroup ? c as ReactElement<GroupProps> : c.type === ToolbarItem ? <ToolbarGroup key={c.key ?? undefined}>{c}</ToolbarGroup> as ReactElement<GroupProps> : null;
    if (!group) { close(); out.push(c); continue; }
    if (open && open.el.props.sharedBackground !== false && group.props.sharedBackground !== false) {
      open.items.push(...flatChildren(group.props.children, `${String(group.key)}/`));
    } else {
      const items = flatChildren(group.props.children);
      const gap = open?.items.length && items.length;
      close();
      if (gap) out.push(<ToolbarSpacer key={`gap/${group.key}`} />);
      open = {el: group, items};
    }
  }
  close();
  return out;
}
const lineHeight = (size: number, dpr: number) => Math.ceil(size * 2444 / 2048 * dpr - 1e-9) / dpr;
const Lone = createContext(false);
const Bare = createContext(false);
type BarContext = {morph: Morph; realign: () => void; live: {current: boolean};
  next: MorphSettings | null;
  setLift: (style: CSSProperties | null) => void;
  fit?: () => void;
  commits?: number};
const isGroup = (c: ReactNode): c is ReactElement => isValidElement(c) && (c.type === ToolbarGroup || (c.type as {toolbarGroup?: boolean}).toolbarGroup === true);
export function useBar() { return useContext(BarCtx); }

function readPlace(wrap: HTMLElement | null, keys: string, copy: boolean): Place | null {
  const el = wrap?.firstElementChild as HTMLElement | null, parent = wrap?.parentElement;
  if (!wrap || !el || !parent) return null;
  const br = parent.getBoundingClientRect(), k = br.width / (parseFloat(getComputedStyle(parent).width) || 1) || 1, cs = getComputedStyle(el);
  const hosts = hostsOf(el), ws = hosts.map((h) => parseFloat(getComputedStyle(h).width) || 0), gap = parseFloat(cs.columnGap) || 0;
  const ml = hosts.map((h) => parseFloat(h.style.marginLeft) || 0);
  const w = parseFloat(cs.width), content = ws.reduce((a, b) => a + b, 0) + gap * Math.max(0, hosts.length - 1) + ml.reduce((a, b) => a + b, 0), cx = (wrap.getBoundingClientRect().left - br.left) / k + w / 2;
  let x = cs.justifyContent === 'flex-start' ? cx - w / 2 + (parseFloat(cs.paddingLeft) || 0) : cx - content / 2 + (parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / 2;
  return {cx, cy: 0, w, h: parseFloat(cs.height) || BAR.height, keys, hosts: hosts.map((h, i) => { x += ml[i]; const c = x + ws[i] / 2 + (parseFloat(h.style.translate) || 0); x += ws[i] + gap; return {node: copy ? cloneItem(h) : h, orig: h, cx: c, w: ws[i]}; })};
}
function unframe(glass: HTMLElement) {
  if (glass.dataset.lgFramed === undefined) return;
  delete glass.dataset.lgFramed;
  glass.style.width = ''; glass.style.justifyContent = '';
  hostsOf(glass).forEach((h) => { h.style.marginLeft = ''; });
}
function cloneItem(h: HTMLElement) {
  const c = h.cloneNode(true) as HTMLElement, from = h.querySelectorAll('.lg-vibrant, [data-lg-item]');
  c.querySelectorAll('.lg-vibrant, [data-lg-item]').forEach((v, i) => { (v as unknown as {__lgSource?: Element}).__lgSource = from[i]; });
  return c;
}
function barHost(bar: () => HTMLElement | null, ctx: BarContext, invalidate: () => void): MorphHost {
  const wrapOf = (e: Entry) => e.el!.parentElement as HTMLElement, fills = (e: Entry) => wrapOf(e).dataset.lgFill !== undefined;
  const unpin = (e: Entry) => { e.el!.style.width = ''; if (fills(e)) e.el!.style.flex = FILL_FLEX; };
  return {
    rowItems: true,
    items: hostsOf,
    begin(e) { unframe(e.el!); wrapOf(e).dataset.lgAnimating = ''; if (getComputedStyle(e.el!).position === 'static') e.el!.style.position = 'relative'; },
    end(e) { unpin(e); wrapOf(e).style.left = ''; delete wrapOf(e).dataset.lgAnimating; },
    reset(e) { unpin(e); wrapOf(e).style.left = '0px'; hostsOf(e.el!).forEach((n) => { n.style.translate = ''; }); },
    resize(e, f) { e.el!.style.width = `${f.w}px`; if (fills(e)) e.el!.style.flex = 'none'; },
    place(e, f, leaving) {
      const wrap = wrapOf(e), parent = wrap.parentElement!;
      if (leaving) { wrap.style.left = `${f.cx - f.w / 2}px`; return f; }
      wrap.style.left = '0px';
      const br = parent.getBoundingClientRect(), s = br.width / (parseFloat(getComputedStyle(parent).width) || 1) || 1;
      wrap.style.left = `${f.cx - ((wrap.getBoundingClientRect().left - br.left) / s + f.w / 2)}px`;
      return f;
    },
    leave(e, on) {
      const w = wrapOf(e);
      if (on) { w.dataset.lgLeft = ''; Object.assign(w.style, {position: 'absolute', top: '0px', pointerEvents: 'none'}); }
      else { Object.assign(w.style, {position: '', top: '', pointerEvents: ''}); delete w.dataset.lgLeft; }
    },
    size() { const p = bar(); return p ? [parseFloat(getComputedStyle(p).width) || 0, parseFloat(getComputedStyle(p).height) || BAR.height] : [0, BAR.height]; },
    settled: () => ctx.realign(),
    invalidate,
  };
}
const BarCtx = createContext<BarContext | null>(null);
const FILL_FLEX = '1 1 auto';
const InToolbar = createContext(false);
const Leaving = createContext<(() => void) | null>(null);

/** A bottom bar, fixed to the bottom of the nearest positioned ancestor (the screen). Its items sit on glass platters that morph when its children change. */
function itemSig(c: ReactNode): unknown[] {
  if (!isValidElement(c)) return [c];
  const p = c.props as ItemProps;
  return [c.type, c.key, p.children, p.icon, p.prominent, p.disabled, p.style];
}
const overflowUnits = (kids: ReactNode[]): boolean[] => kids.flatMap((c) => !isValidElement(c) || c.type === ToolbarSpacer ? []
  : c.type === ToolbarGroup ? flatChildren((c.props as GroupProps).children).map(isItem) : [false]);
const isItem = (c: ReactNode): c is ReactElement<ItemElementProps> => isValidElement(c) && c.type === ToolbarItem;
function chooseItem({href, target, rel, onClick}: ItemElementProps) {
  const el = document.createElement(href != null ? 'a' : 'span');
  if (el instanceof HTMLAnchorElement) { el.href = href!; if (target) el.target = target; if (rel) el.rel = rel; }
  el.addEventListener('click', (e) => onClick?.(Object.assign(e, {nativeEvent: e, persist: () => {}, isDefaultPrevented: () => e.defaultPrevented, isPropagationStopped: () => e.cancelBubble}) as unknown as MouseEvent<HTMLSpanElement>));
  el.click();
}
function withOverflow(kids: ReactNode[], n: number): ReactNode[] {
  const kept: ReactNode[] = [], dropped: ReactElement<ItemElementProps>[] = [];
  let left = n;
  const spacer = (c: ReactNode) => isValidElement(c) && c.type === ToolbarSpacer;
  for (const c of kids) {
    if (isValidElement(c) && c.type === ToolbarGroup) {
      const its = flatChildren((c.props as GroupProps).children), stay = its.filter((it) => { if (!isItem(it)) return true; if (left > 0) { left--; return true; } dropped.push(it); return false; });
      if (stay.length) kept.push(stay.length === its.length ? c : cloneElement(c, {}, ...stay));
    } else if (!spacer(c) || !dropped.length || !spacer(kept[kept.length - 1])) kept.push(c);
  }
  while (spacer(kept[kept.length - 1])) kept.pop();
  const rows = dropped.map((d, i) => {
    const {icon, disabled, menu, children, 'aria-label': label} = d.props, title = children ?? label ?? (typeof icon === 'string' ? icon : ''), key = d.key ?? i;
    return menu != null ? <MenuSubmenu key={key} title={title} icon={icon} disabled={disabled}>{menu}</MenuSubmenu>
      : <MenuItem key={key} icon={icon} disabled={disabled} onSelect={() => chooseItem(d.props)}>{title}</MenuItem>;
  });
  return [...kept, <ToolbarSpacer key="lg-overflow-gap" />,
    <ToolbarGroup key="lg-overflow"><ToolbarItem key="more" aria-label="More" icon={<OverflowGlyph />} labelTone="tab-label" menu={rows} /></ToolbarGroup>];
}
function barFramesOf(centre: number, px: number[], dpr: number, M: Metrics, own: ([number, number] | undefined)[] = []): {platter: [number, number]; hosts: number[]} {
  const m = 1 / dpr, round = (x: number, w: number): [number, number] => {
    const h = m * .5, o = Math.floor((h + x) / m) * m, e = Math.floor((h + (x + w)) / m) * m;
    return [o, Math.round((e - o) / m) * m];
  };
  const c = px.map((n) => (n - 2 * M.pad * dpr) * m + 2 * M.pad), h = c.map((v) => Math.max(M.minHost, v)), e = h.map((v) => v + 2 * M.cell), n = e.length;
  let X = centre - e[0] / 2;
  for (let i = 1; i < n; i++) X = X - M.gap / 2 - e[i] / 2;
  const xs = [X];
  for (let i = 1; i < n; i++) xs.push(xs[i - 1] + e[i - 1] + M.gap);
  const P = round(X, xs[n - 1] + e[n - 1] - X), end = P[0] + P[1];
  return {platter: P, hosts: e.map((w, i) => {
    const E = round(xs[i], w), R = round(0, Math.min(E[0] + E[1], end) - E[0])[1], H = round((R - h[i]) / 2, h[i]);
    const o = own[i];
    if (o) { const l = o[0] + 2 * M.pad; return E[0] + H[0] + round((H[1] - l) / 2, l)[0] - round((o[1] - l) / 2, l)[0]; }
    return E[0] + H[0] + round((H[1] - c[i]) / 2, c[i])[0] - round((h[i] - c[i]) / 2, c[i])[0];
  })};
}

function OverflowGlyph() {
  return <span style={{display: 'block', position: 'relative', width: 24, height: 8}}><NamedIcon name="ellipsis" size={FONT} variant="barmore" style={{position: 'absolute', left: 0, top: 0}} /></span>;
}

export function Toolbar({children, style, settings = TOOLBAR_MORPH}: {children?: ReactNode; style?: CSSProperties; settings?: MorphSettings}) {
  const bar = useRef<HTMLDivElement>(null), invalidate = useGlassInvalidate(), [, bump] = useReducer((n: number) => n + 1, 0);
  const [lift, setLift] = useState<CSSProperties | null>(null), pad = useGlassIdiom() === 'pad', platform = useGlassPlatform(), overflow = pad ? undefined : platform.barOverflow,
    gdpr = useGlassDpr();
  const safe = useSafeArea(), lead = frameLead(useContext(BarFrame)), box = pad ? {...PAD_BAR, bottom: Math.max(safe[2], 10)} : {left: BAR.inset, right: BAR.inset, bottom: BAR.inset, height: BAR.height};
  const [ctx] = useState<BarContext>(() => {
    const c = {realign: () => {}, live: {current: false}, next: null, setLift} as BarContext;
    c.morph = new Morph(barHost(() => bar.current, c, invalidate), settings);
    return c;
  });
  const live = ctx.live.current;
  if (live) for (const e of ctx.morph.entries) e.snap = e.read(true);
  const merged = mergeGroups(flatChildren(children)), keyOf = (c: ReactNode) => (isValidElement(c) ? c.key : null);
  const sig = overflow ? merged.flatMap((c): unknown[] => {
    if (!isValidElement(c) || c.type !== ToolbarGroup) return [keyOf(c)];
    const p = c.props as GroupProps;
    return [c.type, c.key, p.sharedBackground, ...flatChildren(p.children).flatMap(itemSig)];
  }) : [];
  const [cut, setCut] = useState<{sig: unknown[]; w: number; ws?: string; n: number | null} | null>(null);
  const current = overflow && cut && cut.sig.length === sig.length && sig.every((v, i) => Object.is(v, cut.sig[i])) ? cut : null;
  const n = current?.n ?? null;
  const kids = n === null ? merged : withOverflow(merged, n);
  const prev = useRef<ReactNode[]>([]), gone = useRef(new Map<string, {el: ReactElement; at: number}>()).current;
  const now = new Set(kids.map(keyOf));
  if (live) prev.current.forEach((c, i) => { const k = keyOf(c); if (k != null && isGroup(c) && !now.has(k) && !gone.has(k)) gone.set(k, {el: c, at: i}); });
  for (const k of [...gone.keys()]) if (now.has(k)) gone.delete(k);
  prev.current = kids;
  const shown = [...kids];
  for (const [k, {el, at}] of [...gone].sort((a, b) => a[1].at - b[1].at))
    shown.splice(Math.min(at, shown.length), 0, cloneElement(el as ReactElement<{leaving?: () => void}>, {leaving: () => { if (gone.delete(k)) bump(); }}));
  useLayoutEffect(() => { ctx.live.current = true; }, [ctx]);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const dpr = devicePixelRatio || 1, snap = (v: number) => Math.floor(v * dpr + .5 + dpr / 64) / dpr;
    const align = () => {
      const page = el.closest('canvas')?.firstElementChild as HTMLElement | null, o = page?.getBoundingClientRect(), k = o ? o.width / parseFloat(getComputedStyle(page!).width) || 1 : 1;
      let first: number | null = null;
      const lone = el.querySelectorAll(':scope > [data-lg-exact]').length === 1;
      for (const w of el.querySelectorAll<HTMLElement>(':scope > [data-lg-exact]:not([data-lg-animating])')) {
        const now = parseFloat(w.style.left) || 0, x = (w.getBoundingClientRect().left - (o?.left ?? 0)) / k - now;
        const trim = pad || platform.barFrames ? 0 : trailingPixelTrim(w, x, dpr);
        const value = trim ? `${trim}px` : '';
        if (w.style.getPropertyValue('--lg-toolbar-trim') !== value) {
          w.style.setProperty('--lg-toolbar-trim', value);
        }
        const glass = w.firstElementChild as HTMLElement | null, hosts = glass?.classList.contains('lg-glass') ? hostsOf(glass) : [];
        if (platform.barFrames && !pad && lone && hosts.length > 1) {
          const gw = parseFloat(getComputedStyle(glass!).width) || 0, rs = getComputedStyle(el), centre = (el.getBoundingClientRect().left - (o?.left ?? 0)) / k + parseFloat(rs.width) / 2;
          const px = hosts.map((h) => { const c = h.querySelector<HTMLElement>(':scope > [data-lg-item] > span'); return Math.ceil(((c ? parseFloat(getComputedStyle(c).width) : 0) + 2 * BOTTOM.pad) * gdpr - 1e-6); });
          const own = hosts.map((h) => h.querySelector<HTMLElement>(':scope > [data-lg-item]')?.dataset.lgLabel?.split(' ').map(Number) as [number, number] | undefined);
          if (Math.abs(x + gw / 2 - centre) < 1 / 32 && px.every((n) => n > 0)) {
            const f = barFramesOf(centre, px, gdpr, BOTTOM, own), [px0, pw] = f.platter;
            glass!.dataset.lgFramed = '';
            if (Math.abs((parseFloat(glass!.style.width) || 0) - pw) > 1e-9) { glass!.style.width = `${pw}px`; }
            if (glass!.style.justifyContent !== 'flex-start') { glass!.style.justifyContent = 'flex-start'; }
            const gs = getComputedStyle(glass!), ws = hosts.map((h) => parseFloat(getComputedStyle(h).width) || 0), gap = parseFloat(gs.columnGap) || 0;
            let at = parseFloat(gs.paddingLeft) || 0;
            hosts.forEach((h, i) => {
              const ml = +(f.hosts[i] - px0 - at).toFixed(6), was = parseFloat(h.style.marginLeft) || 0;
              at += ml + ws[i] + gap;
              if (Math.abs(ml - was) > 1e-6) { h.style.marginLeft = ml ? `${ml}px` : ''; }
            });
            const left = +(px0 - x).toFixed(6);
            if (Math.abs(left - now) >= 1 / 64) { w.style.left = `${left}px`; }
            first ??= left;
            continue;
          }
        }
        if (glass?.dataset.lgFramed !== undefined) { unframe(glass); }
        const along: number | null = platform.barFrames && first !== null && Math.abs(snap(x + first) - (x + first)) <= 1.5 / 64 ? first : null;
        const left: number = along ?? +(snap(x) - x).toFixed(4);
        first ??= left;
        if (Math.abs(left - now) >= 1 / 64) { w.style.left = `${left}px`; }
      }
    };
    ctx.realign = align;
    align();
    const ro = new ResizeObserver(overflow ? (entries) => {
      align();
      if (entries.some(e => e.target === el) && current?.w !== el.clientWidth) ctx.fit?.();
    } : align);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  });
  ctx.fit = () => {
    const el = bar.current;
    if (!overflow || !el) return;
    const same = current?.w === el.clientWidth;
    if (n !== null) { if (!same) setCut(null); return; }
    const hosts = [...el.querySelectorAll<HTMLElement>('[data-lg-item]')].map((i) => i.parentElement!).filter((h) => !h.closest('[data-lg-ghost], [data-lg-leaving]'));
    if (!hosts.length || hosts.some((h) => !h.style.width)) return;
    const M = BOTTOM, step = 2 * M.cell + M.gap, plats: number[][] = [];
    let last: Element | null = null;
    for (const h of hosts) { const p = h.closest('[data-lg-exact]'); if (p !== last) { plats.push([]); last = p; } plats[plats.length - 1].push(parseFloat(h.style.width)); }
    const width = (ps: number[][]) => ps.reduce((a, ws, i) => a + (i ? BAR.spacer : 0) + Math.max(M.height, 2 * M.cell + ws.reduce((x, y) => x + y, 0) + (ws.length - 1) * step), 0);
    const W = el.clientWidth, ws = plats.join('|');
    if (same && current?.ws === ws) return;
    if (width(plats) <= W + 2 * overflow.fitOutset + .01) { setCut({sig, w: W, ws, n: null}); return; }
    const units = overflowUnits(merged), whole = units.filter((u) => !u).length, extra = hosts.length - (units.length - whole);
    const cuts = extra === whole ? units : whole === 1 && extra >= 0 ? units.flatMap((u) => (u ? [true] : Array<boolean>(extra).fill(false))) : [];
    const items = cuts.filter(Boolean).length;
    const fits = (m: number) => {
      let at = 0, left = m;
      const ps = plats.map((ws) => ws.filter(() => !cuts[at++] || left-- > 0)).filter((ws) => ws.length);
      return width(ps) + overflow.gap + overflow.more <= W + .01;
    };
    let k = items - 1;
    while (k > 0 && !fits(k)) k--;
    if (k < 0 || (whole && !fits(k))) { setCut({sig, w: W, ws, n: null}); return; }
    setCut({sig, w: W, ws, n: k});
  };
  useLayoutEffect(() => { ctx.fit?.(); });
  const width = useRef<number | null>(null), shownCut = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!bar.current) return;
    ctx.morph.settings = ctx.next ?? settings; ctx.next = null;
    ctx.commits = (ctx.commits ?? 0) + 1;
    const w = bar.current.offsetWidth, resized = (width.current !== null && w !== width.current) || n !== shownCut.current || ctx.commits <= 2, animation = ctx.morph.animation;
    width.current = w; shownCut.current = n;
    if (resized) ctx.morph.animation = null;
    ctx.morph.change();
    ctx.morph.animation = animation;
  });
  return (
    <MetricsCtx.Provider value={pad ? PAD_BOTTOM : BOTTOM}><GlassContainer spacing={BAR.smoothness} animation={null}>
      <BarCtx.Provider value={ctx}>
        <InToolbar.Provider value>
          <BaseToolbar.Root ref={bar} className="lg-toolbar" style={{position: 'absolute', ...box, ...(lead ? {left: `calc(${lead} + ${box.left}px)`} : null), display: 'flex',
            justifyContent: 'center', alignItems: 'center', ...style, ...lift}}>{shown}</BaseToolbar.Root>
        </InToolbar.Provider>
      </BarCtx.Provider>
    </GlassContainer></MetricsCtx.Provider>
  );
}

export function MorphSlot({children, settings = TOOLBAR_MORPH, animated = true}: {children: ReactNode; settings?: MorphSettings; animated?: boolean}) {
  const slot = useRef<HTMLDivElement>(null), invalidate = useGlassInvalidate();
  const [ctx] = useState<BarContext>(() => {
    const c = {realign: () => {}, live: {current: false}, next: null, setLift: () => {}} as unknown as BarContext;
    c.morph = new Morph(barHost(() => slot.current, c, invalidate), settings);
    return c;
  });
  if (ctx.live.current) for (const e of ctx.morph.entries) e.snap = e.read(true);
  useLayoutEffect(() => { ctx.live.current = true; ctx.morph.animation = animated ? 'default' : null; ctx.morph.change(); });
  return <BarCtx.Provider value={ctx}><div ref={slot} data-lg-exact="" style={{position: 'relative', display: 'flex', flex: 'none', pointerEvents: 'auto'}}>{children}</div></BarCtx.Provider>;
}

export type BarFrameValue = {top: number; side: number; margin?: number; title?: [number, number]; plain?: boolean; contentTop?: number; leadInset?: number; leadVar?: string; trailing?: ReactNode};
export const BarFrame = createContext<BarFrameValue | null>(null);
export const frameLead = (f: BarFrameValue | null): string | null =>
  f && (f.leadInset != null || f.leadVar != null) ? (f.leadVar ? `var(${f.leadVar}, ${f.leadInset ?? 0}px)` : `${f.leadInset ?? 0}px`) : null;
const SCREEN_BAR: Record<Idiom, BarFrameValue> = {phone: {top: 62, side: 16}, pad: {top: 10, side: 10, margin: 20}};
export const useBarFrame = (): BarFrameValue => { const own = useContext(BarFrame), idiom = useGlassIdiom(); return own ?? SCREEN_BAR[idiom]; };

export const TopEdgeMarked = createContext(false);
const BAR_TITLE = {line: 20.4, gap: 8, margin: 20};

function useTopBarLift() {
  const page = useGlassPage(), reset = useGlassFlexReset();
  return (e: React.PointerEvent<HTMLElement>) => {
    if (!e.isPrimary || e.pointerType !== 'touch' || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>('[data-lg-piece] > .lg-glass'), root = page();
    if (!el || !root || el.closest('.lg-topbar') !== e.currentTarget) return;
    const hosts = hostsOf(el);
    if (hosts.length < 2 || !hosts.every(h => h.dataset.lgItemId?.startsWith('title:') && !h.hasAttribute('aria-haspopup'))) return;
    const inside = hosts.some((host, i) => {
      const p = layoutPoint(host, root, e.clientX, e.clientY);
      return p.y > -2 && p.y < p.h + 2 && p.x >= (i === 0 ? -TOP.cell : 0) &&
        (i === hosts.length - 1 ? p.x < p.w + TOP.cell : p.x <= p.w);
    });
    if (!inside) reset(el);
  };
}

/** A top bar's item platters, `top` CSS px below the screen's top (default 62; in a `<Sheet>` its own: 16, floating 10): `<ToolbarGroup placement="leading">` from the left, `placement="principal"` centred, the others from the right. `title`: the bar's title, text without a platter (a navigation bar's inline title): with it the content scrolling under the bar blurs progressively; `titleAlignment`: centred where it fits (default), or always leading. */
export function TopBar({children, title, titleAlignment = 'center', top: given, style}: {children?: ReactNode; title?: ReactNode; titleAlignment?: 'center' | 'leading'; top?: number; style?: CSSProperties}) {
  const frame = useBarFrame(), top = given ?? frame.top, marked = useContext(TopEdgeMarked);
  const phone = frame === SCREEN_BAR.phone && !marked, checkLift = useTopBarLift();
  const sides: Record<'leading' | 'principal' | 'trailing', ReactNode[]> = {leading: [], principal: [], trailing: []};
  let last: keyof typeof sides = 'trailing';
  for (const c of flatChildren(children)) {
    const p = isValidElement(c) && c.type !== ToolbarSpacer ? (c.props as {placement?: string}).placement : undefined;
    if (isValidElement(c) && c.type === ToolbarSpacer) { sides[last].push(c); continue; }
    last = p === 'leading' || p === 'principal' ? p : 'trailing';
    sides[last].push(c);
  }
  if (frame.trailing) sides.trailing.push(...(sides.trailing.length ? [<ToolbarSpacer key="lg-frame-gap" />] : []), frame.trailing);
  const leadSide = mergeGroups(sides.leading), principal = mergeGroups(sides.principal), trail = mergeGroups(sides.trailing);
  const side = (list: ReactNode[], slot: string, lone = false) => <div data-lg-exact="" data-lg-slot={slot} style={{position: 'relative', display: 'flex', alignItems: 'center',
    ...(lone ? {minWidth: 0, justifyContent: 'flex-end'} : null)}}>{list}</div>;
  const backdrop = useRef<HTMLDivElement>(null);
  const scheme = useGlassScheme(), dpr = useGlassDpr(), bar = useRef<HTMLDivElement>(null), titleRef = useRef<HTMLSpanElement>(null), [lead, setLead] = useState<number | null>(null);
  const shown = useTopOverflow(phone && title == null && !principal.length && !style, bar, leadSide, trail, dpr);
  const th = Math.ceil(BAR_TITLE.line * dpr - 1e-9) / dpr, tt = (TOP.height - th) / 2, tat = Math.floor(tt);
  useLayoutEffect(() => {
    const el = titleRef.current, root = bar.current;
    if (!el || !root) { if (lead !== null) setLead(null); return; }
    const slot = (name: string) => root.querySelector<HTMLElement>(`[data-lg-slot="${name}"]`);
    const leading = slot('leading'), trailing = slot('trailing'), trail = trailing && trailing.offsetWidth ? trailing.offsetLeft : Infinity;
    const next = titleAlignment === 'leading' || (root.offsetWidth + el.offsetWidth) / 2 > trail - BAR_TITLE.gap ? (leading && leading.offsetWidth ? leading.offsetWidth + BAR_TITLE.gap : Math.max(0, (frame.margin ?? BAR_TITLE.margin) - frame.side)) : null;
    if (next !== lead) setLead(next);
  });
  return (
    <MetricsCtx.Provider value={frame.plain ? PLAIN : TOP}><Plain.Provider value={!!frame.plain}>
      <div ref={backdrop} aria-hidden style={{position: 'absolute', left: 0, right: 0, top, height: 54, pointerEvents: 'none'}} />
      <GlassContainer spacing={BAR.smoothness} animation={null} backdrop={backdrop}>
        <InToolbar.Provider value>
        <BaseToolbar.Root ref={bar} className="lg-topbar" data-lg-uikit-luma={phone ? '' : undefined} onPointerDown={phone ? checkLift : undefined}
          {...(marked ? {} : {'data-lg-edge': 'top'})} style={{position: 'absolute', left: frame.leadVar ? `calc(var(${frame.leadVar}, ${frame.leadInset ?? 0}px) + ${frame.side}px)` : (frame.leadInset ?? 0) + frame.side, right: frame.side, top, height: TOP.height, display: 'flex', justifyContent: 'space-between', alignItems: 'center', ...style}}>
          {title != null && title !== false && <GlassLayer data-lg-bar-title="" data-lg-floating="" data-lg-pocket-region={`0 ${TOP.height}`}
            style={{position: 'absolute', left: lead ?? 0, right: 0, top: tat, height: Math.ceil(tt + th) - tat, display: 'flex', justifyContent: lead === null ? 'center' : 'flex-start', alignItems: 'flex-start',
              pointerEvents: 'none', color: `var(--lg-floating, ${scheme === 'dark' ? '#fff' : '#000'})`, fontSize: 17, fontWeight: 600, lineHeight: `${th}px`, whiteSpace: 'nowrap'}}>
            <span ref={titleRef} className="lg-nav-title" style={{position: 'relative', top: tt - tat, pointerEvents: 'auto'}}>{title}</span>
          </GlassLayer>}
          {side(shown.leading, 'leading')}{side(shown.trailing, 'trailing', shown.lone)}
          {
}
          {principal.length > 0 && <div style={{position: 'absolute', left: 0, right: 0, top: 0, height: TOP.height, display: 'flex', justifyContent: 'center', alignItems: 'center', pointerEvents: 'none'}}>
            <div data-lg-exact="" data-lg-slot="principal" style={{position: 'relative', display: 'flex', alignItems: 'center', pointerEvents: 'auto'}}>{principal}</div>
          </div>}
        </BaseToolbar.Root>
        </InToolbar.Provider>
      </GlassContainer>
    </Plain.Provider></MetricsCtx.Provider>
  );
}

type GroupProps = Omit<GlassProps, 'radius'> & {sharedBackground?: boolean; placement?: 'leading' | 'trailing' | 'principal'; animated?: boolean; leaving?: (() => void) | null;
  fill?: boolean};
/** Items on one platter, shared with the groups beside it unless a `<ToolbarSpacer>` separates them. `sharedBackground={false}` gives each item its own space without glass. A prominent item gets a platter of its own when backgrounds are shown. */
export function ToolbarGroup({children, sharedBackground = true, placement: _placement, animated = true, leaving = null, fill = false, style, ...rest}: GroupProps) {
  const M = useContext(MetricsCtx), plain = useContext(Plain), platform = useGlassPlatform();
  const box: CSSProperties = {display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', boxSizing: 'border-box', height: M.height,
    minWidth: M.height, padding: `0 ${M.cell}px`, gap: M.cell * 2 + M.gap,
    ...(M === BOTTOM && !fill && !platform.barFrames ? {padding: `0 calc(${M.cell}px - var(--lg-toolbar-trim, 0px)) 0 ${M.cell}px`, marginRight: 'var(--lg-toolbar-trim, 0px)'} : null),
    ...(fill ? {flex: FILL_FLEX} : null), ...style};
  const segments: {items: ReactNode[]; prominent?: ItemProps}[] = [];
  for (const c of flatChildren(children)) {
    const p = isValidElement(c) && c.type === ToolbarItem ? (c.props as ItemProps) : null;
    if (!sharedBackground) segments.push({items: [c]});
    else if (p?.prominent && !(p.disabled && platform.barDisabledPlain)) segments.push({items: [c], prominent: p});
    else if (segments.length && !segments[segments.length - 1].prominent) segments[segments.length - 1].items.push(c);
    else segments.push({items: [c]});
  }
  const bar = useContext(BarCtx), last = useRef(segments), [, bump] = useReducer((n: number) => n + 1, 0);
  const emptied = !segments.length && last.current.length > 0 && !!bar?.live.current;
  if (segments.length || !emptied) last.current = segments;
  const shown = emptied ? last.current : segments, gone = leaving ?? (emptied ? () => { last.current = []; bump(); } : null);
  return <Leaving.Provider value={gone}>{shown.map((g, i) => (
    <Fragment key={i}>
      {i > 0 && !gone ? <ToolbarSpacer /> : null}
      <Bare.Provider value={(!sharedBackground || plain) && !g.prominent}><Lone.Provider value={g.items.length === 1}>
        <Platter items={g.items} box={box} animated={animated} fill={fill} glass={g.prominent ? {prominent: true, bar: true, tint: g.prominent.tint, disabled: g.prominent.disabled} : sharedBackground && !plain ? rest : null} />
      </Lone.Provider></Bare.Provider>
    </Fragment>
  ))}</Leaving.Provider>;
}

function Platter({items, box, glass, animated, fill = false}: {items: ReactNode[]; box: CSSProperties; glass: Omit<GlassProps, 'radius'> | null; animated: boolean; fill?: boolean}) {
  const bar = useContext(BarCtx), leaving = useContext(Leaving), ref = useRef<HTMLSpanElement>(null);
  const keys = items.map((c, i) => (isValidElement(c) && c.key != null ? String(c.key) : `#${i}`)).join('|');
  const [motion] = useState<GlassMotion>(() => ({scale: [1, 1], translation: [0, 0], shape: 1}));
  const [entry] = useState<Entry>(() => { const e: Entry = {el: null, keys, motion: null, animated, leaving: null, snap: null, read: (copy = false) => readPlace(ref.current, e.keys, copy)}; return e; });
  Object.assign(entry, {keys, animated, leaving, motion: glass ? motion : null});
  useLayoutEffect(() => { entry.el = ref.current?.firstElementChild as HTMLElement | null; });
  useLayoutEffect(() => {
    if (!bar) return;
    bar.morph.entries.add(entry);
    return () => { bar.morph.entries.delete(entry); };
  }, [bar, entry]);
  return (
    <span ref={ref} data-lg-exact="" data-lg-piece="" {...(leaving ? {'data-lg-leaving': ''} : null)} {...(fill ? {'data-lg-fill': ''} : null)} style={{position: 'relative', display: 'flex', flex: fill ? '1 1 0' : 'none', minWidth: fill ? 0 : undefined}}>
      {glass ? <Glass interactive {...glass} motion={motion} style={box}>{items}</Glass> : <div style={box}>{items}</div>}
    </span>
  );
}

function trailingPixelTrim(wrap: HTMLElement, x: number, dpr: number) {
  const first = Math.round(2 * x * dpr) / 2, glass = wrap.firstElementChild;
  if (Number.isInteger(first) || !glass || glass.childElementCount < 2 || wrap.hasAttribute('data-lg-fill')) return 0;
  const pixel = 1 / dpr;
  let end = first / dpr, width = 0;
  for (const host of hostsOf(glass as HTMLElement)) {
    if (host.dataset.lgItemWidth === undefined || !host.style.width.endsWith('px')) return 0;
    const cell = Math.round(parseFloat(host.style.width) * dpr) * pixel + BOTTOM.cell * 2;
    if (width) { end += BOTTOM.gap; width += BOTTOM.gap; }
    end += cell;
    width += cell;
  }
  const pixels = Math.round(first) + Math.round(width * dpr) - Math.round(end * dpr);
  return Math.round(pixels * pixel * 64) / 64;
}

/** Space between groups: a fixed gap (default) or `flexible`, taking the free width. */
export function ToolbarSpacer({flexible = false}: {flexible?: boolean}) {
  return <span aria-hidden style={{flex: flexible ? '1 1 auto' : 'none', minWidth: BAR.spacer}} />;
}

function useItemPress(): PressHighlight & {starts: PressHighlight['tracks']} {
  const M = useContext(MetricsCtx), bare = useContext(Bare), page = useGlassPage(), dpr = useGlassDpr();
  const phone = useGlassIdiom() === 'phone' && (M === BOTTOM || M === TOP);
  function contains(el: HTMLElement, x: number, y: number, outset: number) {
    const root = M === TOP && phone ? page() : null;
    const p = root ? layoutPoint(el, root, x, y) : localPoint(el, x, y);
    if (!phone) {
      const cell = el.closest('.lg-glass') ? TOP.cell : 0;
      return p.x >= -(outset + cell + (cell && el.previousElementSibling ? TOP.gap / 2 : 0)) &&
        p.x < p.w + outset + cell + (cell && el.nextElementSibling ? TOP.gap / 2 : 0) &&
        p.y >= -outset - cell && p.y < p.h + outset + cell;
    }
    const width = Number(el.dataset.lgItemWidth) || p.w;
    const left = Math.round((p.w - width) * dpr / 2) / dpr;
    const above = outset === 0 && bare && M === BOTTOM ? p.y <= 0 : p.y < -outset;
    return !above && p.x >= left - outset && p.x < left + width + outset && p.y < p.h + outset;
  }
  return {light: .2, dark: .4, starts: (el, x, y) => !phone || contains(el, x, y, 0), tracks: (el, x, y) => contains(el, x, y, 15)};
}

type ItemProps = {icon?: string | ReactNode; children?: ReactNode; style?: CSSProperties; prominent?: boolean; tint?: GlassTint; disabled?: boolean;
  identifier?: string;
  menu?: ReactNode; menuOpen?: boolean; onMenuOpenChange?: (open: boolean) => void; safeArea?: [number, number, number, number];
  /** A link: the item is an `<a href>` (SwiftUI's `Link` in a toolbar), so a modified click, a middle click and the context menu act as on any link. */
  href?: string;
  /** The link's target and rel (`href` only). */
  target?: string; rel?: string;
  labelTone?: Tone};
type ItemElementProps = ItemProps & Omit<React.HTMLAttributes<HTMLSpanElement>, 'children' | 'style'> & {
  ref?: React.Ref<HTMLSpanElement>};

/** A bar item: a title, your icon, or an `iconSet` name. `onClick` fires on a release over it. `prominent` gives it a platter of its own filled with `tint` (default blue); otherwise `tint` colours its label. `disabled` dims it. */
export function ToolbarItem(props: ItemElementProps) {
  return props.menu != null ? <MenuBarItem {...props} /> : <BarItem {...props} />;
}

function MenuBarItem({menu, menuOpen, onMenuOpenChange, safeArea, topOverflow, ...item}: ItemElementProps & {topOverflow?: boolean}) {
  const host = useRef<HTMLSpanElement>(null), platter = () => host.current?.closest<HTMLElement>('.lg-glass') ?? null;
  const {tracks} = useItemPress();
  const symbol = useIcon(typeof item.icon === 'string' ? item.icon : '', FONT, 'bar');
  const m = useMenuPresenter({children: menu, open: menuOpen, onOpenChange: onMenuOpenChange, safeArea, source: platter, target: () => host.current, content: true, trailingEdge: topOverflow,
    labelHeight: () => {
      if (item.children == null && symbol) return symbol.frame[1];
      const label = host.current?.querySelector<HTMLElement>('[data-lg-item] > span');
      return label ? parseFloat(getComputedStyle(label).height) : 0;
    },
    scheme: () => { const v = platter()?.dataset.glassScheme; return v === 'dark' || v === 'light' ? v : undefined; },
    copy: (motion, r) => <Glass shapeOnly motion={motion} tabIndex={-1} aria-hidden style={{display: 'block', width: r.w, height: r.h}} />});
  const invalidate = useGlassInvalidate(), hidden = m.shown ? (m.morphing ? m.portalKey : '') : null;
  useLayoutEffect(() => {
    const el = platter();
    if (!el) return;
    if (hidden !== null) el.dataset.lgHidden = ''; else delete el.dataset.lgHidden;
    if (hidden) el.dataset.lgPortal = hidden; else delete el.dataset.lgPortal;
    invalidate();
  }, [hidden]);
  const {press} = m;
  return <>
    <BarItem {...item} hostRef={host} onPointerDown={(e) => { item.onPointerDown?.(e); if (!item.disabled && e.isPrimary) press.down(e, tracks); }}
      onClick={(e) => { item.onClick?.(e); if (e.detail === 0) { if (m.open) m.set(false); else m.openByKey('first'); } }}
      aria-haspopup="menu" aria-expanded={m.open}
      onKeyDown={(e) => { item.onKeyDown?.(e); if (!m.open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); m.openByKey(e.key === 'ArrowUp' ? 'last' : 'first'); } }} />
    {m.nodes}
  </>;
}

function BarItem({icon, children, style, prominent: asked = false, tint, disabled = false, identifier, labelTone, href, target, rel, hostRef, ref: given, menu: _menu, menuOpen: _o, onMenuOpenChange: _c, safeArea: _s, ...rest}: ItemElementProps & {hostRef?: React.Ref<HTMLSpanElement>}) {
  const touch = useTouchAction();
  const setRef = (el: HTMLSpanElement | null) => { for (const r of [hostRef, given]) { if (typeof r === 'function') r(el); else if (r) (r as {current: HTMLSpanElement | null}).current = el; } };
  const lone = useContext(Lone), bare = useContext(Bare), M = useContext(MetricsCtx), dpr = useGlassDpr(), platform = useGlassPlatform(),
    prominent = asked && !(disabled && platform.barDisabledPlain), weight = (prominent ? platform.barProminentTextWeight : undefined) ?? platform.barTextWeight ?? 400;
  const symbolic = icon != null && children == null;
  const entry = useIcon(typeof icon === 'string' ? icon : '', FONT, 'bar');
  const pad = lone ? (symbolic ? 0 : bare && M === TOP ? 16 : M.loneText) : M.pad, content = useRef<HTMLSpanElement>(null), [natural, setNatural] = useState<number>();
  const labelWidth = entry?.raw ?? entry?.label;
  const symbolWidth = symbolic && entry && (M === BOTTOM || M === TOP)
    ? (labelWidth ?? entry.frame[0]) + (lone ? M === BOTTOM ? 2 : bare ? 12 : 4 : M.pad * 2) : undefined;
  const loneWidth = bare && M === TOP && symbolWidth !== undefined
    ? Math.max(M.loneSymbol, Math.ceil(symbolWidth / (1 / dpr)) / dpr) : M.loneSymbol;
  const width = lone && symbolic ? loneWidth : natural === undefined ? undefined : Math.max(M.minHost, natural);
  const itemWidth = symbolWidth !== undefined ? Math.round(symbolWidth * dpr) / dpr : lone && symbolic ? width : natural;
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    const measure = () => { const w = parseFloat(getComputedStyle(el).width) || 0; setNatural(Math.ceil((w + 2 * pad) * dpr - 1e-6) / dpr); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lone, symbolic, pad, dpr, M, weight]);
  const bar = useContext(BarCtx);
  useLayoutEffect(() => { if (width !== undefined) { bar?.morph.replan(); bar?.fit?.(); } }, [width, bar]);
  const capture = useIconScale();
  const loneLayer: [number, number] | undefined = lone && symbolic && entry?.lone ? [(entry.lone[0] - 1) / capture + (M.loneSymbol - (entry.loneHost ?? 38)) / 2, (entry.lone[1] - 1) / capture] : undefined;
  const label = <>
    {typeof icon === 'string' ? <NamedIcon name={icon} size={FONT} variant="bar" layer={loneLayer} style={loneLayer ? {width: M.loneSymbol, height: BAR.host} : undefined} /> : icon}
    {children != null ? <span style={{display: 'block'}}>{children}</span> : null}
  </>;
  const tone = labelTone ?? (prominent || style?.color !== undefined ? null : disabled ? 'tertiary-label' : tint && !tint.startsWith('#') ? tint as SystemColor
    : bare ? (platform.palette.labelOffsets ? 'label-plain' : 'label') : platform.palette.labelOffsets ? 'label' : null);
  const menuIcon = rest['aria-haspopup'] === 'menu' && icon != null && !bare;
  const itemPress = useItemPress();
  const press = usePressHighlight(itemPress, menuIcon ? {targets: () => []} : undefined);
  const inBar = useContext(InToolbar), link = href !== undefined;
  const Part = (link ? (inBar ? BaseToolbar.Link : 'a') : inBar ? BaseToolbar.Button : BaseButton) as React.ElementType;
  const kind = link ? {href, target, rel, ...(disabled ? {'aria-disabled': true, onClickCapture: (e: React.MouseEvent) => e.preventDefault()} : null)}
    : {nativeButton: false, disabled, render: <span />};
  const itemId = identifier !== undefined ? `id:${identifier}` : typeof icon === 'string' ? `image:${icon}` : typeof children === 'string' && children ? `title:${children}` : undefined;
  const {onPointerDown: given_down, onClick, tabIndex, ...attrs} = rest;
  return (
    <Part ref={setRef} {...kind} data-lg-ring={M !== BOTTOM ? 'clipped' : ''} data-lg-item-id={itemId} data-lg-item-width={itemWidth} {...attrs} {...(tabIndex !== undefined ? {tabIndex} : null)}
      onPointerDown={(e: React.PointerEvent<HTMLSpanElement>) => {
        if (e.pointerType === 'touch' && !itemPress.starts(e.currentTarget, e.clientX, e.clientY)) {
          e.currentTarget.dataset.lgPressHit = '0';
          return;
        }
        delete e.currentTarget.dataset.lgPressHit;
        given_down?.(e);
        if (e.pointerType === 'touch' && e.isPrimary && e.button === 0 && !disabled && !link && rest['aria-haspopup'] !== 'menu') e.preventDefault();
        press(e);
      }}
      onClick={(e: React.MouseEvent<HTMLSpanElement>) => {
        if (e.detail && e.currentTarget.dataset.lgPressHit === '0') { e.preventDefault(); return; }
        onClick?.(e);
      }}
      style={{position: 'relative', display: 'flex', color: 'inherit', textDecoration: 'none', alignItems: 'center', justifyContent: 'center', flex: 'none', height: BAR.host, width, touchAction: touch,
      fontSize: FONT, fontWeight: weight, lineHeight: `${lineHeight(FONT, dpr)}px`, whiteSpace: 'nowrap', userSelect: 'none',
      ...(M !== BOTTOM ? {'--lg-ring-top': '4px', '--lg-ring-bottom': '4px'} : null), ...style} as React.CSSProperties}>
      {
}
      <span {...{drawable: ""}} data-lg-item="" {...(symbolic && !lone && labelWidth !== undefined && entry?.host !== undefined ? {'data-lg-label': `${labelWidth} ${entry.host}`} : null)} style={{display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%'}}>
        { }
        <span ref={content} style={{display: 'flex', alignItems: 'center', flex: 'none', textAlign: platform.barTextWeight ? 'center' : undefined}}>
          {tone ? <Vibrant tone={tone} style={{display: 'flex', alignItems: 'center'}}>{label}</Vibrant> : label}
        </span>
      </span>
    </Part>
  );
}

type TopCommand = ReactElement<ItemElementProps>;
function topCommands(side: ReactNode[]) {
  const commands: TopCommand[] = [], labels: (string | null)[] = [];
  for (const child of side) {
    if (isValidElement<{flexible?: boolean}>(child) && child.type === ToolbarSpacer && !child.props.flexible) {
      labels.push(null);
      continue;
    }
    if (!isValidElement<GroupProps>(child) || child.type !== ToolbarGroup) return null;
    const group = child.props;
    if (group.sharedBackground === false || group.fill || group.style || group.className || group.ref) return null;
    for (const item of flatChildren(child.props.children)) {
      if (!isValidElement<ItemElementProps>(item) || item.type !== ToolbarItem) return null;
      const p = item.props;
      if (typeof p.children !== 'string' || p.icon != null || p.prominent || p.menu != null || p.href != null || p.ref || p.style || p.className) return null;
      commands.push(item);
      labels.push(p.children);
    }
  }
  return {commands, labels};
}

function TopMenuRow({command}: {command: TopCommand}) {
  const action = useRef<HTMLSpanElement>(null);
  const {children, disabled, onClick} = command.props;
  return <>
    <span ref={action} onClick={onClick} />
    <MenuItem disabled={disabled} onSelect={() => action.current?.click()}>{children}</MenuItem>
  </>;
}

const MORE_WIDTH = 38;
function useTopOverflow(enabled: boolean, bar: React.RefObject<HTMLDivElement | null>, leading: ReactNode[], trailing: ReactNode[], dpr: number) {
  const first = enabled ? topCommands(leading) : null, last = enabled ? topCommands(trailing) : null;
  const left = first?.commands, right = last?.commands;
  const symbol = useIcon('ellipsis', FONT, 'bar');
  const [cut, setCut] = useState<{key: string; width: number; keep: number; spillLeft: boolean} | null>(null);
  const key = first && last && first.commands.length + last.commands.length > 1 ? JSON.stringify([dpr, first.labels, last.labels]) : null;
  const active = cut?.key === key ? cut : null;
  const lone = !!left && !left.length && !!right && right.length === 1;
  useLayoutEffect(() => {
    const root = bar.current;
    if (!root || !key || !left || !right) return;
    const start = root.querySelector<HTMLElement>('[data-lg-slot="leading"]')!;
    const end = root.querySelector<HTMLElement>('[data-lg-slot="trailing"]')!;
    const measure = () => {
      const width = parseFloat(getComputedStyle(root).width);
      if (!(width > 0)) return;
      if (active) { if (active.width !== width) setCut(null); return; }
      const w = (el: HTMLElement) => parseFloat(getComputedStyle(el).width);
      const lw = w(start), rw = w(end);
      const available = width - lw - (lw && rw ? BAR.spacer : 0);
      if (rw <= available + .0001) return;
      const hosts = [...end.querySelectorAll<HTMLElement>('[data-lg-item-width]')];
      if (hosts.length !== right.length) return;
      const gap = TOP.cell * 2 + TOP.gap;
      let keep = hosts.length, need = rw + MORE_WIDTH + gap;
      while (keep > 0 && need > available + .0001) {
        keep--;
        need -= w(hosts[keep]) + gap;
        if (keep && hosts[keep].parentElement !== hosts[keep - 1].parentElement) need -= BAR.spacer - TOP.gap;
      }
      const spillLeft = left.length > 0 && (!right.length || available < MORE_WIDTH + 2 * TOP.cell);
      setCut({key, width, keep, spillLeft});
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (!active) { observer.observe(start); observer.observe(end); }
    return () => observer.disconnect();
  }, [key, active, bar]);

  if (!active || !left || !right) return {leading, trailing, lone};
  const rows = [...(active.spillLeft ? left : []), ...right.slice(active.keep)];
  const more = <MenuBarItem topOverflow key="toolbar-more" aria-label="More" identifier="toolbar-more"
    style={{width: right.length ? MORE_WIDTH : TOP.loneSymbol}}
    icon={symbol ? 'ellipsis' : <svg aria-hidden width="24" height="8" fill="currentColor"><circle cx="4" cy="4" r="2" /><circle cx="12" cy="4" r="2" /><circle cx="20" cy="4" r="2" /></svg>}
    menu={rows.map((command, i) => <TopMenuRow command={command} key={i} />)} />;
  let remaining = active.keep;
  const shown: ReactNode[] = [];
  for (const group of trailing) {
    if (!isValidElement<GroupProps>(group) || group.type !== ToolbarGroup) { shown.push(group); continue; }
    const items = flatChildren(group.props.children);
    if (items.length < remaining) { shown.push(group); remaining -= items.length; continue; }
    shown.push(cloneElement(group, {}, ...items.slice(0, remaining), more));
    break;
  }
  if (!shown.length) shown.push(<ToolbarGroup key="toolbar-more">{more}</ToolbarGroup>);
  return {leading: active.spillLeft ? [] : leading, trailing: shown, lone: false};
}
