import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {Glass, useGlassDpr, useGlassFlexReset, useGlassPage, useGlassPlatform, useGlassScheme, useRootResize, Vibrant, useSafeArea} from './react';
import {layoutBox} from './renderer';
import {addTicker, commit, eventTime, frameNow, present, unpresent} from './frame';
import {MaterialInk} from './iconFallback';
import {MenuItem, useMenuPresenter} from './menu';
import {spring, step, to} from './menuMorph';
import {fastPan, panVelocity, rubberBand} from './scrollPhysics';

/** An action of an `EditMenu`. */
export interface EditMenuAction {
  /** Its title. */
  label: string;
  /** Called when it is chosen. */
  onSelect?: () => void;
}
/** Props of `EditMenu`. */
export interface EditMenuProps {
  /** Shown. */
  open: boolean;
  /** Called when it closes. */
  onOpenChange?: (open: boolean) => void;
  /** Its actions. When they don't fit in one row, More opens the full list. */
  actions: EditMenuAction[];
  /** What it points at: a text selection's `Range`, or a rect in the page's CSS px. */
  source: Range | {x: number; y: number; w: number; h: number};
  /** Supply your own overflow handler to always show More and handle the expansion yourself. */
  onOverflow?: () => void;
  /** The screen's safe area in CSS px, [top, right, bottom, left]: what it presents stays inside it. Default [62, 0, 34, 0], a phone in portrait. */
  safeArea?: [number, number, number, number];
}

const H = 44, PAD = 16, END = 4, GAP = 15, PAGE = 36, MARGIN = 16, MAX_W = 500;
const INK = {light: {sep: 'rgba(60, 60, 67, .12)', page: 'rgba(116, 116, 128, .08)', hi: 'rgba(118, 118, 128, .12)', chevron: '#000'},
  dark: {sep: 'rgba(84, 84, 88, .5)', page: 'rgba(118, 118, 128, .18)', hi: 'rgba(118, 118, 128, .24)', chevron: '#fff'}};
const PRESENT = {k: 522.9226998861, c: 38.8747553390}, DISMISS = {k: 372.8890758694, c: 32.8275711752}, FROM = .2;
const springQ = ({k, c}: {k: number; c: number}, t: number) => {
  if (t <= 0) return 0;
  const a = c / 2, w = Math.sqrt(k - a * a);
  return 1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t));
};

let measure: HTMLSpanElement | undefined;
function labelWidth(text: string, font: string, dpr: number) {
  const el = measure ??= Object.assign(document.createElement('span'), {});
  Object.assign(el.style, {position: 'absolute', visibility: 'hidden', left: '-9999px', whiteSpace: 'nowrap', fontSize: '15px', fontFamily: font});
  if (!el.isConnected) document.body.appendChild(el);
  el.textContent = text;
  return Math.ceil(parseFloat(getComputedStyle(el).width) * dpr - 1e-3) / dpr;
}

function paginate(widths: number[], cap: number, dpr: number) {
  const round = (v: number) => Math.round(v * dpr) / dpr;
  const pages = [{n: 0, w: 0}];
  let last = pages[0];
  for (let i = 0; i < widths.length; i++) {
    const back = pages.length > 1 || round(last.w + Math.min(widths[i], cap)) > cap;
    const available = Math.max(0, cap - (back ? PAGE : 0) - (i + 1 < widths.length ? PAGE : 0));
    const w = widths[i] = Math.min(widths[i], available);
    if (last.n && round(last.w + w) > round(available)) pages.push(last = {n: 0, w: 0});
    last.n++; last.w += w;
  }
  const prev = pages[pages.length - 2];
  if (prev?.n >= 2 && last.w < prev.w / 2) {
    const w = widths[widths.length - last.n - 1];
    if (last.w + w < cap - PAGE) {
      prev.n--; prev.w -= w;
      last.n++; last.w += w;
    }
  }
  const width = pages.reduce((max, p, i) => Math.max(max, p.w + (i ? PAGE : 0) + (p === last ? 0 : PAGE)), 0);
  return {width, count: pages[0].n};
}

function pagePan(e: React.PointerEvent, scale: number) {
  const x = e.clientX, y = e.clientY, start = eventTime(e), speed = panVelocity(0, start / 1000);
  let origin: number | undefined, distance = 0;
  return {
    cancelled: false,
    move(p: React.PointerEvent) {
      const dx = (p.clientX - x) * scale, dy = (p.clientY - y) * scale, ms = eventTime(p);
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) this.cancelled = true;
      speed.move(dx, ms / 1000);
      if (origin === undefined) {
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return 0;
        origin = fastPan(ms - start) ? dx : Math.sign(dx) * 10;
      }
      origin = Math.max(dx, origin);
      return distance = origin - dx;
    },
    expands(threshold: number) {
      return Math.abs(distance - (distance > 44 ? .25 * speed.velocity() : 0)) >= threshold;
    },
  };
}

type Handoff = {x: number; y: number; w: number; h: number; above: boolean; actions: EditMenuAction[]};
function Overflow({from, open, close, safe}: {from: Handoff; open: boolean; close: () => void; safe: [number, number, number, number]}) {
  const anchor = useRef<HTMLDivElement>(null), page = useGlassPage(), dpr = useGlassDpr();
  const [top, right, bottom, left] = safe;
  const m = useMenuPresenter({open, safeArea: safe, source: () => anchor.current, target: () => anchor.current,
    copy: () => null, content: false, onOpenChange: () => { if (anchor.current) close(); },
    children: from.actions.map(({label, onSelect}, i) => <MenuItem key={i} onSelect={onSelect && (() => flushSync(onSelect))}>{label}</MenuItem>),
    context: {place: (b, h, w) => {
      const root = page()!, up = from.above;
      const x = Math.round((b.x + b.w) * dpr) / dpr - w, y = Math.round(up ? b.y + b.h - h : b.y);
      return {x: Math.max(left + 8, Math.min(x, root.offsetWidth - right - 8 - w)), y: Math.max(top, Math.min(y, root.offsetHeight - bottom - h)), up};
    }}});
  return <div style={{display: 'contents'}} onPointerDownCapture={e => e.preventDefault()}>
    <div ref={anchor} style={{position: 'absolute', left: from.x, top: from.y, width: from.w, height: from.h, pointerEvents: 'none'}} />
    {m.nodes}
  </div>;
}

function Chevron({progress, color}: {progress: number; color: string}) {
  const page = useGlassPage(), icon = useRef<SVGSVGElement>(null), angle = useRef(spring(0)).current;
  useLayoutEffect(() => {
    const tracking = progress > 0 && progress < 1;
    to(angle, progress >= 1 ? 90 : 72 * progress, tracking ? .1 : .35, .8);
    let at = frameNow();
    return addTicker(now => {
      step(angle, (now - at) / 1000); at = now;
      if (icon.current) icon.current.style.transform = 'rotate(' + angle.value + 'deg)';
      return angle.value !== angle.target || angle.velocity !== 0;
    }, page);
  }, [angle, page, progress]);
  return <svg ref={icon} width={PAGE} height={PAGE} viewBox="0 0 36 36" style={{position: 'absolute', inset: 0}}>
    <MaterialInk glyph="forward" to={[14.1, 10.9, 8.2, 14.2]} fill={color} />
  </svg>;
}

function rangeBox(r: Range, root: HTMLElement) {
  let el: Element | null = r.commonAncestorContainer instanceof Element ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
  while (el instanceof HTMLElement && el !== root && getComputedStyle(el).display.startsWith('inline')) el = el.parentElement;
  if (!(el instanceof HTMLElement)) return {x: 0, y: 0, w: 0, h: 0};
  const a = r.getBoundingClientRect(), e = el.getBoundingClientRect(), k = e.width / (el.offsetWidth || e.width || 1) || 1, b = layoutBox(el, root);
  return {x: b.x + (a.left - e.left) / k, y: b.y + (a.top - e.top) / k, w: a.width / k, h: a.height / k};
}

/** The row of edit actions (Copy, Paste, ...) shown above or below a selection. */
export function EditMenu({open, onOpenChange, actions, source: given, onOverflow, safeArea: safeAreaGiven}: EditMenuProps) {
  const safeArea = useSafeArea(safeAreaGiven);
  const page = useGlassPage(), scheme = useGlassScheme(), dpr = useGlassDpr(), ink = INK[scheme], box = useRef<HTMLDivElement | null>(null);
  const glass = useRef<HTMLDivElement | null>(null), resetFlex = useGlassFlexReset();
  const backdropFades = useGlassPlatform().editMenuBackdropFades;
  const [shown, setShown] = useState(false), [, poke] = useState(0), [pressed, setPressed] = useState<number | null>(null);
  const [distance, setDistance] = useState(0), [handoff, setHandoff] = useState<Handoff | null>(null);
  const root = page();
  const st = useRef({at: 0, closing: false, backdropFades, off: () => {}, anchor: [.5, 0] as [number, number], w: 0, ready: false,
    pointer: null as number | null, pan: null as ReturnType<typeof pagePan> | null, outside: null as number | null,
    row: null as {source: {x: number; y: number; w: number; h: number}; actions: EditMenuAction[]; manual: boolean} | null}).current;
  useEffect(() => { poke((n) => n + 1); }, []);
  useRootResize(shown, () => poke((n) => n + 1));
  useEffect(() => () => st.off(), [st]);
  const run = () => {
    st.off();
    st.ready = false;
    if (st.pointer !== null && glass.current?.hasPointerCapture(st.pointer)) glass.current.releasePointerCapture(st.pointer);
    if (!st.closing) { resetFlex(glass.current); setHandoff(null); }
    st.pointer = st.outside = null;
    st.pan = null;
    setPressed(null); setDistance(0);
    st.off = addTicker((now) => {
      const t = (now - st.at) / 1000, p = springQ(st.closing ? DISMISS : PRESENT, t), v = st.closing ? 1 - p : p, done = t > .9;
      const s = FROM + (1 - FROM) * v, [ax, ay] = st.anchor;
      st.ready = !st.closing && v >= .9;
      const o = Math.max(0, Math.min(1, v));
      if (done) unpresent(box.current);
      else present(box.current, {opacity: o, scale: [s, s], x: (ax - .5) * st.w * (1 - s), y: (ay - .5) * H * (1 - s),
        glass: st.backdropFades ? o : undefined,
        materialize: !st.backdropFades && !st.closing && t < .38 ? o : undefined,
        dematerialize: !st.backdropFades && st.closing ? o : undefined});
      if (done && st.closing) {
        st.closing = false; st.row = null;
        commit(() => { setShown(false); setHandoff(null); });
      }
      return !done;
    }, page);
  };
  useLayoutEffect(() => {
    st.backdropFades = backdropFades;
    if (open && (!shown || st.closing)) { if (!shown) setShown(true); st.closing = false; st.at = frameNow(); run(); }
    else if (!open && shown && !st.closing) { st.closing = true; st.at = frameNow(); run(); }
  });

  useEffect(() => {
    if (!open || !shown || !root || handoff) return;
    const down = (e: PointerEvent) => {
      if (e.button === 0 && e.isPrimary && !box.current?.contains(e.target as Node)) st.outside = e.pointerId;
    };
    const finish = (e: PointerEvent) => {
      if (st.outside !== e.pointerId) return;
      st.outside = null;
      if (e.type !== 'pointercancel') onOpenChange?.(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !st.closing) onOpenChange?.(false); };
    const opts = new AbortController(), capture = {capture: true, signal: opts.signal};
    root.addEventListener('pointerdown', down, capture);
    window.addEventListener('pointermove', finish, capture);
    window.addEventListener('pointerup', finish, capture);
    window.addEventListener('pointercancel', finish, capture);
    window.addEventListener('keydown', key, {signal: opts.signal});
    return () => opts.abort();
  }, [open, shown, root, handoff, onOpenChange, st]);

  if (root && shown && !handoff && (open || !st.row)) {
    st.row = {source: given instanceof Range ? rangeBox(given, root) : given, actions, manual: !!onOverflow};
  }
  const row = st.row;
  const font = shown && root && !handoff ? getComputedStyle(root).fontFamily : null;
  const natural = useMemo(() => font === null ? [] : row?.actions.map(a => labelWidth(a.label, font, dpr) + 2 * PAD) ?? [], [font, dpr, row?.actions]);
  if (!shown || !root) return null;
  if (handoff) return createPortal(<Overflow from={handoff} open={open} safe={safeArea}
    close={() => { if (!st.closing) onOpenChange?.(false); }} />, root);
  if (!row) return null;
  const {source, manual} = row, vw = root.offsetWidth || 402, vh = root.offsetHeight || 874;
  const [top, right, bottom, left] = safeArea, cap = Math.max(PAGE, Math.min(MAX_W, vw - left - right - 2 * MARGIN));
  const widths = natural.slice();
  const first = manual ? {count: widths.length, width: widths.reduce((sum, w) => sum + w, PAGE)} : paginate(widths, cap, dpr);
  const more = manual || first.count < widths.length, listW = first.width;
  const W = listW + 2 * END - (more ? 2 : 0), threshold = Math.min(W, 120);
  const stretch = Math.round(rubberBand(.15 * distance, 30, 20) * dpr) / dpr;
  let x = END;
  const cells = row.actions.slice(0, first.count).map((a, i) => {
    const cell = {a, x, w: widths[i], clipped: widths[i] < natural[i]};
    x += cell.w;
    return cell;
  });
  const buttonX = W - END - PAGE;
  const above = source.y - top >= vh - bottom - (source.y + source.h);
  const y = Math.max(top, Math.min(above ? source.y - GAP - H : source.y + source.h + GAP, vh - bottom - H));
  const mx = Math.max(left + MARGIN, Math.min(source.x + source.w / 2 - listW / 2, vw - right - MARGIN - listW));
  st.w = W; st.anchor = [Math.max(0, Math.min(1, (source.x + source.w / 2 - mx) / W)), above ? 1 : 0];
  const expand = (tap: boolean) => {
    if (onOverflow) { onOverflow(); return; }
    const lift = tap ? 8 : 0, dy = lift * H / W;
    setHandoff({x: mx - lift, y: y - dy, w: W + 2 * lift, h: H + 2 * dy, above, actions});
  };
  const hit = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = glass.current!.getBoundingClientRect(), px = (e.clientX - r.left) * (W + stretch) / r.width, py = (e.clientY - r.top) * H / r.height;
    if (more && px >= buttonX + stretch && px < buttonX + stretch + PAGE && py >= END && py < END + PAGE) return cells.length;
    if (py < 0 || py >= H) return null;
    const i = cells.findIndex(c => px >= c.x && px < c.x + c.w);
    return i < 0 ? null : i;
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) { e.stopPropagation(); return; }
    e.preventDefault();
    const i = st.ready && st.pointer === null ? hit(e) : null;
    if (i === null) { e.stopPropagation(); return; }
    st.pointer = e.pointerId;
    st.pan = more ? pagePan(e, vw / root.getBoundingClientRect().width) : null;
    setPressed(i);
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== st.pointer || (e.type === 'lostpointercapture' && e.target !== glass.current)) return;
    const pan = st.pan;
    st.pointer = st.pan = null;
    setPressed(null); setDistance(0);
    if (e.type !== 'pointerup') return;
    if (pan?.expands(threshold)) { expand(false); return; }
    if (pan?.cancelled) return;
    const i = hit(e);
    if (i === null) return;
    if (i === cells.length) { expand(true); return; }
    const select = cells[i].a.onSelect;
    if (select) flushSync(select);
    if (box.current === e.currentTarget && st.ready) onOpenChange?.(false);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (st.pointer !== e.pointerId) return;
    if (e.pointerType === 'mouse' && !e.buttons) { up(e); return; }
    if (st.pan) setDistance(st.pan.move(e));
    setPressed(st.pan?.cancelled ? null : hit(e));
  };
  return createPortal(
    <div data-lg-edit-root="" style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
      <div ref={box} role="menu" data-lg-group="" data-lg-popup="" style={{position: 'absolute', left: mx, top: y, width: W, height: H, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: open ? 'auto' : 'none'}}
        onPointerDownCapture={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
        { }
        <Glass ref={glass} interactive radius="capsule" tracksLuma={false} snap={false}
          style={{position: 'absolute', left: -1.05 * stretch, top: 0, width: W + stretch, height: H}}>
          {pressed !== null && cells[pressed] && <div style={{position: 'absolute', left: cells[pressed].x, top: 4, width: cells[pressed].w, height: PAGE, borderRadius: PAGE / 2, background: ink.hi}} />}
          {cells.map((c, i) => (
            <div key={i} role="menuitem" style={{position: 'absolute', left: c.x, top: 0, width: c.w, height: H}}>
              {i > 0 && pressed !== i && pressed !== i - 1 && <div style={{position: 'absolute', left: 0, top: 13, width: 1, height: 18, background: ink.sep}} />}
              <Vibrant tone="tab-label" style={{position: 'absolute', left: PAD, top: 13, height: 18, fontSize: 15, lineHeight: '18px', whiteSpace: 'nowrap',
                ...(c.clipped && {maxWidth: Math.max(0, c.w - 2 * PAD), overflow: 'hidden', textOverflow: 'ellipsis'})}}>{c.a.label}</Vibrant>
            </div>
          ))}
          {more && <div role="button" aria-label="More"
            style={{position: 'absolute', left: buttonX + stretch, top: 4, width: PAGE, height: PAGE, borderRadius: PAGE / 2, background: ink.page}}>
            <Chevron progress={distance / threshold} color={ink.chevron} />
          </div>}
        </Glass>
      </div>
    </div>, root);
}
