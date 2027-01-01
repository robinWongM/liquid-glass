import {useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {Glass, GlassLayer, useGlassDpr, useGlassIdiom, useGlassPage, useGlassPlatform, useGlassScheme, useGlassSizeClass, useRootResize, Vibrant, useSafeArea} from './react';
import {popoverShadowURL} from './popoverShadow';
import {addTicker, commit, frameNow, present, unpresent} from './frame';
import {layoutBox} from './renderer';
import {ActionText, ALERT_INK, AlertText, capsuleFill, lineCount, PressFill, useActionPress, type AlertAction} from './alert';
import {Sheet} from './sheet';

export const POPOVER = {radius: 34, arrow: 13, width: 240};
const K = [37.00876055902999, 29.52583609814208, 21.47078895625375, 2.546987186798539, 12.676010105275395, 5.748024905508571, 51.9746094808058].map((v) => v / 34);
const EXPANSION = 1.528665;

type Cmd = [string, ...number[]];
function dismissingPath(width: number, h: number, H: number, F: number, direction: 'up' | 'down' | 'left' | 'right' | 'none', offset: number): string {
  const m = H > F ? 36 + (H - h) / (H - F) : 37, k = [(width + 2 * m) / (width + 74), (h + 2 * m) / (F + 74)];
  let i = 0;
  return popoverPath(width, F, direction, offset).replace(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g, (v) => String((+v + 37) * k[i++ % 2] - m));
}

export function popoverPath(width: number, height: number, direction: 'up' | 'down' | 'left' | 'right' | 'none', offset = 0, radius = POPOVER.radius): string {
  const p: Cmd[] = [];
  if (direction === 'none' && Math.min(width, height) < 2 * radius * EXPANSION) p.push(...smallNoArrow(width, height));
  else {
    const r = Math.min(radius, Math.min(width, height) / 2 / EXPANSION), A = POPOVER.arrow, B = 26;
    const x = direction === 'left' ? A : 0, y = direction === 'up' ? A : 0, w = width - (direction === 'left' || direction === 'right' ? A : 0), h = height - (direction === 'up' || direction === 'down' ? A : 0);
    const R = x + w, D = y + h;
    const L = (a: number, b: number) => p.push(['L', a, b]), C = (...a: number[]) => p.push(['C', ...a]);
    const corner = (kind: 'tl' | 'bl' | 'br' | 'tr') => {
      const tr = ([a, b]: number[]) => (kind === 'tl' ? [x + a, y + b] : kind === 'bl' ? [x + b, D - a] : kind === 'br' ? [R - a, D - b] : [R - b, y + a]);
      const [a, b, c, e, f, g, z] = K.map((v) => v * r), c1 = [a, 0, b, 0, c, e], c2 = [f, g, g, f, e, c], c3 = [0, b, 0, a, 0, z];
      for (const v of [c1, c2, c3]) { C(...[0, 2, 4].flatMap((i) => tr(v.slice(i, i + 2)))); if (v === c1) L(...(tr([c, e]) as [number, number])); }
    };
    const axis = direction === 'up' || direction === 'down' ? width : height, threshold = Math.floor(axis / 2) - radius - 15;
    const pinned = offset === 0 ? 0 : offset < -threshold ? -1 : offset > threshold ? 1 : 0;
    let t = Math.max(13, Math.min(axis - 13, axis / 2 + offset));
    const arrow = (map: (a: number, b: number) => number[]) => {
      const a: Cmd[] = [['M', t - 18.5, 0], ['C', t - 13, 0, t - 13, 0, t - 7.5, 6], ['L', t - 2, 12], ['C', t, 13, t, 13, t + 2, 12], ['L', t + 7.5, 6], ['C', t + 13, 0, t + 13, 0, t + 18.5, 0]];
      for (const [cmd, ...v] of a) p.push([cmd, ...v.flatMap((_, i) => (i % 2 ? [] : map(v[i], v[i + 1])))]);
    };
    if (direction === 'down') {
      arrow((a, b) => [a, D + b]);
      if (pinned === 1) { L(t + 13, D); C(R, D, R, D, R, D - r); } else corner('br');
      L(R, y + r); corner('tr'); L(x + r + B + 6, y); corner('tl'); L(x, D - r);
      if (pinned === -1) C(x, D, x, D, t - 13, D); else { corner('bl'); L(t - 18.5, D); }
    } else if (direction === 'up') {
      t = width - t; arrow((a, b) => [width - a, y - b]); const at = width - t;
      if (pinned === -1) { L(at - 13, y); C(x, y, x, y, x, y + r); } else corner('tl');
      L(x, D - r); corner('bl'); L(R - r, D); corner('br'); L(R, y + r);
      if (pinned === 1) C(R, y, R, y, at + 13, y); else { corner('tr'); L(at + 18.5, y); }
    } else if (direction === 'left') {
      arrow((a, b) => [x - b, a]);
      if (pinned === 1) { L(x, t + 13); C(x, D, x, D, x + r, D); } else corner('bl');
      L(R - r, D); corner('br'); L(R, y + r); corner('tr'); L(x + r + B + 6, y);
      if (pinned === -1) C(x, y, x, y, x, t - 13); else { corner('tl'); L(x, t - 18.5); }
    } else if (direction === 'right') {
      t = height - t; arrow((a, b) => [R + b, height - a]); const at = height - t;
      if (pinned === -1) { L(R, at - 13); C(R, y, R, y, R - r, y); } else corner('tr');
      L(x + r + B + 6, y); corner('tl'); L(x, D - r); corner('bl'); L(R - r, D);
      if (pinned === 1) C(R, D, R, D, R, at + 13); else { corner('br'); L(R, at + 18.5); }
    } else {
      p.push(['M', x + K[6] * r, y]); corner('tl'); L(x, D - K[6] * r); corner('bl'); L(R - K[6] * r, D); corner('br'); L(R, y + K[6] * r); corner('tr'); L(x + K[6] * r, y);
    }
  }
  return p.map(([c, ...v]) => `${c}${v.map((n) => +n.toFixed(6)).join(' ')}`).join(' ') + ' Z';
}

function smallNoArrow(W: number, H: number): Cmd[] {
  if (W < H) return smallNoArrow(H, W).map(([c, ...v]) => [c, ...v.flatMap((_, i) => (i % 2 ? [] : [v[i + 1], v[i]]))] as Cmd);
  const v = H / 2, a = v * .95, m = .980263, off = a * (1 - m), rad = a * m, d = a * .22 * 1.0530431270599365;
  const q = d + (a / 1.0530431270599365 + a * .22 * .33 / 1.0530431270599365) * .67, qq = d + q, extent = 2 * d + qq;
  const th = 70 * Math.PI / 180, co = Math.cos(th), si = Math.sin(th), z = 4 / 3 * Math.tan(th / 4);
  const tr: Cmd[] = [['C', W - (qq - off), 0, W - (q - off), 0, W - rad + rad * co, a - rad * si], ['L', W - rad + rad * co, a - rad * si],
    ['C', W - rad + rad * co + z * rad * si, a - rad * si + z * rad * co, W, a - z * rad, W, a], ['C', W, v, W, v, W, v]];
  const br: Cmd[] = [['C', W, H - v, W, H - v, W, H - v], ['L', W, H - a], ['C', W, H - a + z * rad, W - rad + rad * co + z * rad * si, H - a + rad * si - z * rad * co, W - rad + rad * co, H - a + rad * si],
    ['C', W - (q - off), H, W - (qq - off), H, W - (extent - off), H]];
  const rotate = ([c, ...n]: Cmd): Cmd => [c, ...n.map((u, i) => (i % 2 ? H : W) - u)];
  return [['M', v, 0], ['L', W - v, 0], ...tr, ['L', W, H - v], ...br, ['L', v, H], ...tr.map(rotate), ['L', 0, v], ...br.map(rotate), ['L', v, 0]];
}

const DIRS: Record<number, 'up' | 'down' | 'left' | 'right'> = {1: 'up', 2: 'down', 4: 'left', 8: 'right'};
const marginsOf = ({popoverMargin: m}: {popoverMargin?: number}, safe: readonly number[]) =>
  m === undefined ? undefined : safe.map((v) => Math.max(0, m - v)) as [number, number, number, number];
const roundAway = (x: number) => Math.sign(x) * Math.floor(Math.abs(x) + .5);
export function placePopover(
  source: {x: number; y: number; w: number; h: number},
  content: [number, number],
  safe: [number, number, number, number],
  permitted = 15,
  options?: {canOverlap?: boolean; margins?: [number, number, number, number]; scale?: number},
) {
  const [sx, sy, sw, sh] = [source.x, source.y, source.w, source.h], [cw, ch] = content;
  const [mt, mr, mb, ml] = options?.margins ?? [10, 10, 10, 10], canOverlap = options?.canOverlap ?? true;
  const [ax, ay, aw, ah] = [safe[0] + ml, safe[1] + mt, Math.max(0, safe[2] - ml - mr), Math.max(0, safe[3] - mt - mb)], A = POPOVER.arrow;
  const mx = sx + sw / 2, my = sy + sh / 2, scale = options?.scale ?? 1, origin = (v: number) => roundAway(v * scale) / scale;
  const vx = sx + Math.floor(sw / 2) - Math.floor(cw / 2), hy = sy + Math.floor(sh / 2) - Math.floor(ch / 2);
  const candidates: Record<number, number[]> = {1: [vx, sy + sh, cw, ch + A], 2: [vx, sy - ch - A, cw, ch + A], 4: [sx + sw, hy, cw + A, ch], 8: [sx - cw - A, hy, cw + A, ch]};
  const regions: Record<number, number[]> = canOverlap
    ? {1: [ax, ay, aw, ah], 2: [ax, ay, aw, ah], 4: [ax, ay, aw, ah], 8: [ax, ay, aw, ah]}
    : {
      2: [ax, ay, aw, Math.max(0, sy - ay)],
      4: [mx, ay, Math.max(0, ax + aw - mx), ah],
      1: [ax, sy + sh, aw, Math.max(0, ay + ah - (sy + sh))],
      8: [ax, ay, Math.max(0, mx - ax), ah],
    };
  let best: {d: number; c: number[]; r: number[]} | null = null, bestArea = canOverlap ? -1 : 0;
  for (const d of [2, 4, 1, 8]) {
    if (!(permitted & d)) continue;
    const c = candidates[d], r = regions[d];
    const x = Math.max(c[0], r[0]), y = Math.max(c[1], r[1]);
    const area = Math.max(0, Math.min(c[0] + c[2], r[0] + r[2]) - x) * Math.max(0, Math.min(c[1] + c[3], r[1] + r[3]) - y);
    if (roundAway(area) > roundAway(bestArea)) { bestArea = area; best = {d, c, r}; }
  }
  if (!best) {
    if (!canOverlap) {
      const x = Math.max(ax, Math.min(ax + aw - sw, sx));
      const y = Math.max(ay, Math.min(ay + ah - sh, sy));
      return {direction: 'none' as const, x, y, w: cw, h: ch, offset: 0};
    }
    const w = Math.min(cw, aw), h = Math.min(ch, ah);
    return {direction: 'none' as 'up' | 'down' | 'left' | 'right' | 'none', x: origin(Math.max(ax, Math.min(ax + aw - w, Math.floor(mx - w / 2)))), y: origin(Math.max(ay, Math.min(ay + ah - h, Math.floor(my - h / 2)))), w, h, offset: 0};
  }
  const {c, r} = best, w = Math.min(c[2], r[2]), h = Math.min(c[3], r[3]), x = Math.max(r[0], Math.min(r[0] + r[2] - w, c[0])), y = Math.max(r[1], Math.min(r[1] + r[3] - h, c[1]));
  return {direction: DIRS[best.d], x: origin(x), y: origin(y), w, h, offset: roundAway(best.d < 4 ? mx - (x + w / 2) : my - (y + h / 2))};
}

/** Props of `ConfirmationDialog`. */
export interface ConfirmationDialogProps {
  /** Shown. */
  open: boolean;
  /** Called when it closes. */
  onOpenChange?: (open: boolean) => void;
  /** Its title, shown when `titleVisible`. */
  title?: string;
  /** Shows the title. */
  titleVisible?: boolean;
  /** Text under the title. */
  message?: string;
  /** Its buttons. A cancel action isn't shown: a tap outside or Escape chooses it. */
  actions: AlertAction[];
  /** The element it is presented from: a ref, the element, or a getter. */
  anchor: {current: HTMLElement | null} | HTMLElement | null | (() => HTMLElement | null);
  /** The screen's safe area in CSS px, [top, right, bottom, left]: what it presents stays inside it. Default [62, 0, 34, 0], a phone in portrait. */
  safeArea?: [number, number, number, number];
}

const WIDTH = {phone: POPOVER.width, pad: 288}, PAD = 30, INSET = 16, ROW = 48, GAP = 8;
const PRESENT = {k: 331.90069292204754, c: 29.149026979994403, d: .4937}, DISMISS = {k: 283.97349037964307, c: 28.647572099519508, d: .51566}, FROM_H = 100, FROM_S = .01;
const springQ = ({k, c}: {k: number; c: number}, t: number) => {
  if (t <= 0) return 0;
  const a = c / 2, w = Math.sqrt(k - a * a);
  return 1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t));
};
type Dir = 'up' | 'down' | 'left' | 'right' | 'none';
const anchorOf = (d: Dir, o: number, w: number, h: number): [number, number] =>
  d === 'up' ? [.5 + o / w, 0] : d === 'down' ? [.5 + o / w, 1] : d === 'left' ? [0, .5 + o / h] : d === 'right' ? [1, .5 + o / h] : [.5, .5];

function DismissingShadow({w, h, outer, inner}: {w: number; h: number; outer: string; inner: string}) {
  const id = useId();
  return <GlassLayer style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{position: 'absolute', left: 0, top: 0}}>
      <defs>
        <clipPath id={`${id}c`}><path d={`${outer} ${inner}`} clipRule="evenodd" /></clipPath>
        <filter id={`${id}f`} filterUnits="userSpaceOnUse" x={-80} y={-80} width={w + 160} height={h + 160} colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="24" /></filter>
      </defs>
      <g clipPath={`url(#${id}c)`}><path d={inner} transform="translate(0 8)" fillOpacity=".1" filter={`url(#${id}f)`} /></g>
    </svg>
  </GlassLayer>;
}

function ImageShadow({body, at, screen: [sw, sh], about, q}: {body: {x: number; y: number; w: number; h: number}; at: {x: number; y: number; w: number; h: number};
  screen: [number, number]; about: [number, number]; q: number}) {
  const s = Math.max(FROM_S, FROM_S + (1 - FROM_S) * q), A = [about[0] * at.w, about[1] * at.h], local = (v: number, a: number, o: number) => a + (v - o - a) / s;
  const S = {x: body.x - 150, y: body.y - 150, w: body.w + 300, h: body.h + 300};
  const x0 = Math.max(S.x, local(0, A[0], at.x)), y0 = Math.max(S.y, local(0, A[1], at.y)), x1 = Math.min(S.x + S.w, local(sw, A[0], at.x)), y1 = Math.min(S.y + S.h, local(sh, A[1], at.y));
  if (x1 <= x0 || y1 <= y0) return null;
  return <Vibrant tone="popover-shadow" style={{position: 'absolute', left: x0, top: y0, width: x1 - x0, height: y1 - y0, overflow: 'hidden', color: 'transparent', pointerEvents: 'none'}}>
    <span style={{position: 'absolute', left: S.x - x0, top: S.y - y0, width: S.w, height: S.h, boxSizing: 'border-box', borderStyle: 'solid', borderWidth: 184,
      borderImage: `url(${popoverShadowURL()}) 552 fill / 184px stretch`}} />
  </Vibrant>;
}

/** A list of actions in a glass popover, presented from an element. */
export function ConfirmationDialog({open, onOpenChange, title, titleVisible = false, message, actions: given, anchor, safeArea: safeAreaGiven}: ConfirmationDialogProps) {
  const actions: AlertAction[] = given.length ? given : [{label: 'OK'}];
  const safeArea = useSafeArea(safeAreaGiven), W = WIDTH[useGlassIdiom()];
  const page = useGlassPage(), scheme = useGlassScheme(), dpr = useGlassDpr(), ink = ALERT_INK[scheme];
  const platformNow = useGlassPlatform(), imageShadow = !platformNow.noPopoverShadow, fillTone = !!platformNow.palette.vibrancy['alert-fill'];
  const [shown, setShown] = useState(false), [, poke] = useState(0), [q, setQ] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const st = useRef({at: 0, closing: false, off: () => {}, chosen: null as AlertAction | null, geo: null as null | {w: number; h: number; startH: number; open: [number, number]; close: [number, number]}}).current;
  useEffect(() => { poke((n) => n + 1); }, []);
  useRootResize(shown, () => poke((n) => n + 1));
  useEffect(() => () => st.off(), [st]);

  const run = () => {
    st.off();
    st.off = addTicker((now) => {
      const t = (now - st.at) / 1000, spec = st.closing ? DISMISS : PRESENT, p = springQ(spec, t), v = st.closing ? 1 - p : p;
      const done = st.closing ? t >= spec.d : t > spec.d + .1;
      const g = st.geo;
      if (g) {
        const s = FROM_S + (1 - FROM_S) * v, [ax, ay] = st.closing ? g.close : g.open;
        const A = [ax * g.w, ay * g.h], C = [g.w / 2, g.h / 2];
        if (!done) present(box.current, {each: Math.max(0, Math.min(1, v)), scale: [s, s], x: (A[0] - C[0]) * (1 - s), y: (A[1] - C[1]) * (1 - s)});
        else if (!st.closing) unpresent(box.current);
      }
      commit(() => setQ(done ? (st.closing ? 0 : 1) : v));
      if (done && st.closing) { st.closing = false; commit(() => setShown(false)); const c = st.chosen; st.chosen = null; c?.onSelect?.(); }
      return !done;
    }, page);
  };
  useLayoutEffect(() => {
    if (open && (!shown || st.closing)) {
      if (!shown) setShown(true);
      st.chosen = null;
      st.closing = false; st.at = frameNow(); run();
    } else if (!open && shown && !st.closing) {
      st.closing = true; st.at = frameNow(); run();
    }
  });
  const choose = (i: number) => { const a = actions[i]; if (!open || st.closing || !a || a.disabled) return; st.chosen = a; onOpenChange?.(false); };
  const cancel = () => {
    if (!open || st.closing) return;
    st.chosen = null;
    let last: AlertAction | undefined;
    for (const a of actions) if (a.role === 'cancel') last = a;
    last?.onSelect?.();
    onOpenChange?.(false);
  };
  const {pressed, handlers} = useActionPress(box, actions, choose, open);

  const root = page(), source = typeof anchor === 'function' ? anchor() : anchor instanceof HTMLElement ? anchor : anchor?.current ?? null;
  return (
    <Dialog.Root open={shown && !!root && !!source} modal="trap-focus" disablePointerDismissal onOpenChange={(o, d) => { if (!o && d.reason === 'escape-key') cancel(); }}>
      {shown && root && source && <Dialog.Portal container={root}>{content(root, source)}</Dialog.Portal>}
    </Dialog.Root>
  );

  function content(root: HTMLElement, source: HTMLElement) {
    const font = getComputedStyle(root).fontFamily;
    const shownTitle = titleVisible && title ? title : undefined, lone = !shownTitle !== !message ? (shownTitle ?? message)! : null, two = !!(shownTitle && message);
    const lines = two ? lineCount(message!, font, W - 2 * PAD) : 0, msgH = lines === 1 ? 18 : lines * 19;
    const loneLines = lone !== null ? lineCount(lone, font, W - 2 * PAD, 17, 22) : 1, loneExtra = (loneLines - 1) * 22;
    const rows = actions.map((a, i) => ({a, i})).filter((x) => x.a.role !== 'cancel');
    const headerOnly = !rows.length && (two || lone !== null);
    const extra = headerOnly ? (two ? 18 : 20) : 0;
    const fine = dpr === 2 ? platformNow.confirmationHeader2x : undefined;
    const headerFull = (lone !== null ? (fine?.singleHeight ?? 44.33) + loneExtra
      : two ? (fine?.messageTop ?? 50) + msgH + (fine?.bottom ?? 4.33) : 0) + extra;
    const headerMin = lone !== null ? headerFull - 17.33 : two ? headerFull - 17.33 - 7.33 : 0;
    const A = headerOnly ? 0 : 2 * INSET + rows.length * ROW + Math.max(0, rows.length - 1) * GAP, aMin = ROW * Math.min(rows.length, 1.5);
    const [top0, right, bottom, left0] = safeArea, sw = root.offsetWidth || 402, sh = root.offsetHeight || 874, safe: [number, number, number, number] = [left0, top0, sw - left0 - right, sh - top0 - bottom];
    const srcBox = layoutBox(source, root), placing = {scale: platformNow.popoverPixelOrigin ? devicePixelRatio : 1, margins: marginsOf(platformNow, safeArea)};
    const at = placePopover(srcBox, [W, headerFull + A], safe, 15, placing), prov = placePopover(srcBox, [320, 480], safe, 15, placing);
    const dir = at.direction, vertical = dir === 'up' || dir === 'down', AR = POPOVER.arrow, B = at.h - (vertical ? AR : 0);
    let headerView = headerFull, headerContent = headerFull, titleTop = fine?.titleTop ?? 22;
    let gap = fine ? fine.messageTop - fine.titleTop - 20.33 : 7.67;
    if (headerFull + A > B) {
      const room = B - A - headerMin;
      if (room >= 0) { const t = Math.min(17.33, room); titleTop = 4.67 + t; gap = .33 + Math.min(7.33, room - t); headerContent = headerView = headerMin + room; }
      else { titleTop = 4.67; gap = .33; headerContent = headerMin; headerView = Math.max(0, Math.min(B - aMin, headerMin, Math.max(.6 * B, B - A))); }
    }
    const actionsView = B - headerView;
    const startH = platformNow.popoverFullHeight ? at.h : FROM_H;
    st.geo = {w: at.w, h: at.h, startH, open: anchorOf(prov.direction, prov.offset, at.w, at.h), close: anchorOf(dir, at.offset, at.w, at.h)};
    const h = startH + (at.h - startH) * q, p = at.h === startH ? 1 : (h - startH) / (at.h - startH);
    const body0 = FROM_H - (vertical ? AR : 0), lerp = (a: number, b: number) => a + (b - a) * p;
    const hv = lerp(Math.max(0, body0 - aMin), headerView), av = lerp(Math.min(aMin, body0), actionsView), tTop = lerp(4.67, titleTop), mTop = tTop + 20.33 + lerp(.33, gap);
    const ay = (st.closing ? st.geo.close : st.geo.open)[1], oy = ay * (at.h - h);
    const stretched = st.closing && !platformNow.popoverFullHeight;
    const shape = stretched ? dismissingPath(at.w, h, at.h, startH, dir, at.offset) : popoverPath(at.w, h, dir, at.offset);
    const body = {x: dir === 'left' ? AR : 0, y: dir === 'up' ? AR : 0, h: h - (vertical ? AR : 0)};
    const bw = W - 2 * INSET, scrolls = (q === 1 && !st.closing);
    const loneText = <AlertText tone="label" color={ink.title}>{lone}</AlertText>;
    return (
      <div data-lg-popover-root="" style={{position: 'absolute', inset: 0}}>
        { }
        <PopoverBackdrop disabled={!open} onDismiss={cancel} />
        <Dialog.Popup ref={box} aria-label={shownTitle ? undefined : title ?? message ?? 'Confirm'} data-lg-group="" data-lg-popup="" {...handlers} initialFocus={box}
          style={{position: 'absolute', left: at.x, top: at.y, width: at.w, height: at.h, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none'}}>
          {imageShadow && <ImageShadow body={{x: body.x, y: oy + body.y, w: W, h: body.h}} at={at} screen={[sw, sh]} about={st.closing ? st.geo.close : st.geo.open} q={q} />}
          {stretched && h > startH + .5 && <div style={{position: 'absolute', left: 0, top: oy, width: at.w, height: h, pointerEvents: 'none'}}>
            <DismissingShadow w={at.w} h={h} outer={popoverPath(at.w, h, dir, at.offset)} inner={shape} /></div>}
          { }
          <Glass shape={shape} data-lg-masked={imageShadow ? '' : undefined} style={{position: 'absolute', left: 0, top: oy, width: at.w, height: h}}>
            <div style={{position: 'absolute', left: body.x, top: body.y, width: W, height: Math.max(0, body.h), overflow: 'hidden'}}>
              { }
              <div style={{position: 'absolute', left: 0, top: 0, width: W, height: Math.max(0, hv), overflowX: 'hidden', overflowY: scrolls && headerContent > headerView + .5 ? 'auto' : 'hidden'}}>
                <div style={{position: 'relative', height: headerContent}}>
                  {lone !== null && <div style={{position: 'absolute', left: PAD, top: tTop, width: W - 2 * PAD, display: 'flex', justifyContent: 'center'}}>
                    {shownTitle ? <Dialog.Title render={<span />} style={{fontSize: 17, lineHeight: loneLines > 1 ? '22px' : '20.333px', textAlign: 'center'}}>{loneText}</Dialog.Title>
                      : <Dialog.Description render={<span />} style={{fontSize: 17, lineHeight: loneLines > 1 ? '22px' : '20.333px', textAlign: 'center'}}>{loneText}</Dialog.Description>}
                  </div>}
                  {two && <div style={{position: 'absolute', left: PAD, top: tTop, width: W - 2 * PAD}}>
                    <Dialog.Title render={<span />} style={{fontSize: 17, lineHeight: '20.333px', fontWeight: 600}}><AlertText tone="label" color={ink.title}>{shownTitle}</AlertText></Dialog.Title>
                  </div>}
                  {two && <Dialog.Description render={<div />} style={{position: 'absolute', left: PAD, top: mTop, width: W - 2 * PAD, fontSize: 15, lineHeight: lines === 1 ? '18px' : '19px', color: ink.message}}><AlertText tone="secondary-label" color={ink.message}>{message}</AlertText></Dialog.Description>}
                </div>
              </div>
              { }
              <div style={{position: 'absolute', left: 0, top: hv, width: W, height: Math.max(0, av), overflowX: 'hidden', overflowY: scrolls && A > actionsView + .5 ? 'auto' : 'hidden'}}>
                <div style={{position: 'relative', height: A}}>
                  {rows.map(({a, i}, k) => (
                    <div key={i} data-lg-alert-action={i} data-lg-ring="" role="button" aria-disabled={a.disabled || undefined} tabIndex={a.disabled ? -1 : 0}
                      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); choose(i); } }}
                      style={{position: 'absolute', left: INSET, top: INSET + k * (ROW + GAP), width: bw, height: ROW, '--lg-corner': '8.5px'} as React.CSSProperties}>
                      <PressFill pressed={pressed === i}>
                        {fillTone ? <Vibrant tone="alert-fill" style={{position: 'absolute', inset: 0, background: 'currentColor', ...capsuleFill(bw, dpr)}} />
                          : <div style={{position: 'absolute', inset: 0, background: ink.fill, ...capsuleFill(bw, dpr)}} />}
                      </PressFill>
                      <div style={{position: 'absolute', left: 8, right: 8, top: 14, height: 20.333, display: 'flex', justifyContent: 'center'}}>
                        <span style={{fontSize: 17, lineHeight: '20.333px', fontWeight: 500, whiteSpace: 'nowrap'}}><ActionText action={a} ink={ink} /></span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Glass>
        </Dialog.Popup>
      </div>
    );
  }
}

/** Which edge of the popover carries the arrow (`'top'` places the popover below its anchor). */
export type PopoverArrowEdge = 'top' | 'bottom' | 'leading' | 'trailing';
/** What it becomes at compact width: `'automatic'` and `'sheet'` a large sheet (`'sheet'` at any width), `'popover'` stays a popover. */
export type PopoverCompactAdaptation = 'automatic' | 'popover' | 'sheet';

/** Props of `Popover`. */
export interface PopoverProps {
  /** Shown. */
  open: boolean;
  /** Called when it opens or closes (tap outside or Escape). */
  onOpenChange?: (open: boolean) => void;
  /** The element it is presented from: a ref, an element, or a getter. */
  anchor: {current: HTMLElement | null} | HTMLElement | null | (() => HTMLElement | null);
  /** Where on `anchor` the arrow attaches: `'bounds'` (full rect, default) or a unit point `[x, y]` in `0..1` of it. */
  attachmentAnchor?: 'bounds' | [number, number];
  /** Preferred edge of the popover for the arrow (default automatic: tries bottom, leading, top, trailing). */
  arrowEdge?: PopoverArrowEdge;
  /** What it becomes at compact width (default `'automatic'`: a large sheet; `'popover'` stays a popover; `'sheet'` a sheet at any width). */
  compactAdaptation?: PopoverCompactAdaptation;
  /** Preferred body width in CSS px (otherwise the content's own, minimum 68; where the screen leaves less, the content is clipped). */
  width?: number;
  /** Preferred body height in CSS px (otherwise the content's own, minimum 68). */
  height?: number;
  /** The screen's safe area in CSS px, [top, right, bottom, left]. */
  safeArea?: [number, number, number, number];
  /** Accessible label for the popover dialog. */
  'aria-label'?: string;
  /** Additional styles applied to the content body container. */
  style?: CSSProperties;
  /** Popover content. */
  children?: ReactNode;
}

const EDGE_BIT: Record<PopoverArrowEdge, number> = {top: 1, bottom: 2, leading: 4, trailing: 8};
const PAD_MARGINS: [number, number, number, number] = [30, 19, 10, 19];
const PHONE_MARGINS: [number, number, number, number] = [10, 10, 10, 10];
const MIN_BODY = 68;

/** Any content in a glass popover with an arrow, presented from an element. At compact width it becomes a large `<Sheet>` unless
 *  `compactAdaptation="popover"`. */
export function Popover({open, onOpenChange, anchor, attachmentAnchor = 'bounds', arrowEdge, compactAdaptation = 'automatic', width, height, safeArea: safeAreaGiven, 'aria-label': ariaLabel = 'Popover', style, children}: PopoverProps) {
  const safeArea = useSafeArea(safeAreaGiven), idiom = useGlassIdiom(), sizeClass = useGlassSizeClass(), platformNow = useGlassPlatform(), imageShadow = !platformNow.noPopoverShadow;
  const adaptsToSheet = compactAdaptation === 'sheet' || (compactAdaptation === 'automatic' && sizeClass === 'compact');
  const page = useGlassPage();
  const [shown, setShown] = useState(false), [, poke] = useState(0), [q, setQ] = useState(0);
  const [measured, setMeasured] = useState<[number, number] | null>(null);
  const box = useRef<HTMLDivElement | null>(null), [probeEl, setProbeEl] = useState<HTMLDivElement | null>(null);
  const st = useRef({at: 0, closing: false, off: () => {}, geo: null as null | {w: number; h: number; arrowless: boolean; open: [number, number]; close: [number, number]}}).current;

  useEffect(() => { poke((n) => n + 1); }, []);
  useRootResize(shown && !adaptsToSheet, () => poke((n) => n + 1));
  useEffect(() => () => st.off(), [st]);

  useLayoutEffect(() => {
    if (adaptsToSheet || !shown || !probeEl || (width != null && height != null)) return;
    const read = () => {
      const w = Math.ceil(probeEl.offsetWidth * 2) / 2, h = Math.ceil(probeEl.offsetHeight * 2) / 2;
      if (w > 0 && h > 0) setMeasured((p) => (p && p[0] === w && p[1] === h ? p : [w, h]));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(probeEl);
    return () => ro.disconnect();
  }, [adaptsToSheet, shown, probeEl, width, height, children]);

  const run = () => {
    st.off();
    st.off = addTicker((now) => {
      const g = st.geo;
      const t = (now - st.at) / 1000, spec = st.closing ? DISMISS : PRESENT, p = springQ(spec, t), v = st.closing ? 1 - p : p;
      const done = st.closing ? t >= spec.d : g?.arrowless || t > spec.d + .1;
      if (g) {
        const s = FROM_S + (1 - FROM_S) * v, [ax, ay] = st.closing ? g.close : g.open;
        const A = [ax * g.w, ay * g.h], C = [g.w / 2, g.h / 2];
        if (!done) present(box.current, {each: Math.max(0, Math.min(1, v)), scale: [s, s], x: (A[0] - C[0]) * (1 - s), y: (A[1] - C[1]) * (1 - s)});
        else if (!st.closing) unpresent(box.current);
      }
      commit(() => setQ(done ? (st.closing ? 0 : 1) : v));
      if (done && st.closing) { st.closing = false; commit(() => setShown(false)); }
      return !done;
    }, page);
  };

  useLayoutEffect(() => {
    if (adaptsToSheet) {
      st.off(); st.closing = false;
      if (shown) setShown(false);
      return;
    }
    if (open && (!shown || st.closing)) {
      if (!shown) setShown(true);
      st.closing = false; st.at = frameNow(); run();
    } else if (!open && shown && !st.closing) {
      st.closing = true; st.at = frameNow(); run();
    }
  });

  if (adaptsToSheet) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange} detents={['large']} safeArea={safeAreaGiven}>
        <div style={{position: 'relative', width: '100%', height: '100%', ...style}}>{children}</div>
      </Sheet>
    );
  }

  const root = page(), source = typeof anchor === 'function' ? anchor() : anchor instanceof HTMLElement ? anchor : anchor?.current ?? null;
  const dismiss = () => { if (open && !st.closing) onOpenChange?.(false); };

  return (
    <Dialog.Root open={shown && !!root && !!source} modal="trap-focus" disablePointerDismissal onOpenChange={(o, d) => { if (!o && d.reason === 'escape-key') dismiss(); }}>
      {shown && root && source && <Dialog.Portal container={root}>{renderPopover(root, source)}</Dialog.Portal>}
    </Dialog.Root>
  );

  function renderPopover(root: HTMLElement, source: HTMLElement) {
    const [top0, right0, bottom0, left0] = safeArea;
    const sw = root.offsetWidth || 834, sh = root.offsetHeight || 1210;
    const safe: [number, number, number, number] = [left0, top0, sw - left0 - right0, sh - top0 - bottom0];
    const raw = layoutBox(source, root);
    const srcBox = attachmentAnchor === 'bounds' ? raw : {x: raw.x + attachmentAnchor[0] * raw.w, y: raw.y + attachmentAnchor[1] * raw.h, w: 0, h: 0};
    const prefW = Math.max(MIN_BODY, width ?? measured?.[0] ?? 260), prefH = Math.max(MIN_BODY, height ?? measured?.[1] ?? 180);
    const permitted = arrowEdge ? EDGE_BIT[arrowEdge] : 15;
    const margins = marginsOf(platformNow, safeArea) ?? (idiom === 'pad' ? PAD_MARGINS : PHONE_MARGINS);
    const opts = {canOverlap: false, margins, scale: platformNow.popoverPixelOrigin ? devicePixelRatio : 1};
    const at = placePopover(srcBox, [prefW, prefH], safe, permitted, opts);
    const provSize: [number, number] = sw < 1024 ? [320, 480] : [375, 667];
    const prov = arrowEdge ? at : placePopover(srcBox, provSize, safe, permitted, opts);
    const dir = at.direction, vertical = dir === 'up' || dir === 'down', horiz = dir === 'left' || dir === 'right', AR = POPOVER.arrow;
    const bodyW = at.w - (horiz ? AR : 0), bodyFullH = at.h - (vertical ? AR : 0);
    const startH = platformNow.popoverFullHeight || dir === 'none' ? at.h : FROM_H;
    st.geo = {w: at.w, h: at.h, arrowless: dir === 'none', open: anchorOf(prov.direction, prov.offset, at.w, at.h), close: anchorOf(dir, at.offset, at.w, at.h)};
    const h = startH + (at.h - startH) * q;
    const ay = (st.closing ? st.geo.close : st.geo.open)[1], oy = ay * (at.h - h);
    const stretched = st.closing && !platformNow.popoverFullHeight && dir !== 'none';
    const shape = stretched ? dismissingPath(at.w, h, at.h, startH, dir, at.offset) : popoverPath(at.w, h, dir, at.offset);
    const contentH = stretched ? startH - (vertical ? AR : 0) : bodyFullH;
    const body = {x: dir === 'left' ? AR : 0, y: dir === 'up' ? AR : 0, h: h - (vertical ? AR : 0)};
    const ready = (width != null && height != null) || measured !== null;
    return (
      <div data-lg-popover-root="" style={{position: 'absolute', inset: 0}}>
        { }
        <PopoverBackdrop disabled={!open} onDismiss={dismiss} />
        <Dialog.Popup ref={box} aria-label={ariaLabel} data-lg-group="" data-lg-popup="" data-lg-popover-dir={dir} initialFocus={box}
          style={{position: 'absolute', left: at.x, top: at.y, width: at.w, height: at.h, opacity: ready ? undefined : 0}}>
          {imageShadow && <ImageShadow body={{x: body.x, y: oy + body.y, w: bodyW, h: body.h}} at={at} screen={[sw, sh]} about={st.closing ? st.geo.close : st.geo.open} q={q} />}
          {stretched && h > startH + .5 && <div style={{position: 'absolute', left: 0, top: oy, width: at.w, height: h, pointerEvents: 'none'}}>
            <DismissingShadow w={at.w} h={h} outer={popoverPath(at.w, h, dir, at.offset)} inner={shape} /></div>}
          { }
          <Glass shape={shape} data-lg-masked={imageShadow ? '' : undefined} style={{position: 'absolute', left: 0, top: oy, width: at.w, height: h}}>
            <div data-lg-popover-body="" style={{position: 'absolute', left: body.x, top: body.y, width: bodyW, height: Math.max(0, body.h), overflow: 'hidden'}}>
              <div style={{position: 'absolute', left: 0, top: 0, width: bodyW, height: contentH, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', ...style}}>
                { }
                {width != null && height != null ? children
                  : <div ref={setProbeEl} style={{flex: 'none', width: width ?? 'max-content', height: height ?? 'max-content'}}>{children}</div>}
              </div>
            </div>
          </Glass>
        </Dialog.Popup>
      </div>
    );
  }
}

function PopoverBackdrop({disabled, onDismiss}: {disabled: boolean; onDismiss: () => void}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const held = useRef<{id: number; x: number; y: number; at: number; limit: number} | null>(null);
  useLayoutEffect(() => { if (disabled) held.current = null; }, [disabled]);
  useLayoutEffect(() => {
    const el = backdrop.current!;
    const consume = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
    el.addEventListener('touchstart', consume, {passive: false});
    return () => el.removeEventListener('touchstart', consume);
  }, []);
  const update = (e: React.PointerEvent, up: boolean) => {
    const p = held.current;
    if (!p || p.id !== e.pointerId) return;
    const drag = Math.hypot(e.clientX - p.x, e.clientY - p.y) > p.limit;
    if (!drag && !up) return;
    held.current = null;
    if (drag || frameNow() - p.at <= 1500) onDismiss();
  };
  const cancel = (e: React.PointerEvent) => {
    if (held.current?.id === e.pointerId) held.current = null;
  };
  return <GlassLayer ref={backdrop} style={{position: 'absolute', inset: 0, touchAction: 'none'}}
    onPointerDown={e => {
      if (disabled || e.button !== 0) return;
      if (e.pointerType !== 'touch') { onDismiss(); return; }
      if (!e.isPrimary) return;
      const layer = e.currentTarget;
      layer.setPointerCapture(e.pointerId);
      const scale = layer.offsetWidth ? layer.getBoundingClientRect().width / layer.offsetWidth : 1;
      held.current = {id: e.pointerId, x: e.clientX, y: e.clientY, at: frameNow(), limit: 10 * scale};
    }}
    onPointerMove={e => update(e, false)} onPointerUp={e => update(e, true)}
    onPointerCancel={cancel} onLostPointerCapture={cancel} />;
}
