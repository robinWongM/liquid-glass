import {useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {Glass, GlassLayer, useGlassDpr, useGlassPage, useGlassPlatform, useGlassScheme, useRootResize, Vibrant, useSafeArea} from './react';
import type {Tone} from './palette';
import {addTicker, commit, frameNow, present} from './frame';
import {layoutPoint} from './renderer';
import {bezierAt} from './morph';
import {supercircleURL} from './supercircle';

/** A button of an `Alert` or a `ConfirmationDialog`. */
export interface AlertAction {
  /** Its title. */
  label: string;
  /** 'cancel' (Escape chooses it) or 'destructive' (red). */
  role?: 'cancel' | 'destructive';
  /** The default action in an Alert. Return chooses it from the last field or the popup. A focused button handles its own Return. */
  preferred?: boolean;
  /** Dimmed; it can't be chosen. */
  disabled?: boolean;
  /** Called for the chosen action. An Alert waits until dismissal finishes. */
  onSelect?: () => void;
}
/** A text field of an `Alert`. */
export interface AlertField {
  /** Its placeholder. */
  placeholder?: string;
  /** Its text. */
  value: string;
  /** Called as its text changes. */
  onChange?: (value: string) => void;
  /** A password field. */
  secure?: boolean;
}
/** Props of `Alert`. */
export interface AlertProps {
  /** Shown. */
  open: boolean;
  /** Called when it closes (an action chosen, or Escape with a cancel action). */
  onOpenChange?: (open: boolean) => void;
  /** Its title. */
  title: string;
  /** Text under the title. */
  message?: string;
  /** Its buttons. An empty list gets OK. A destructive action gets a Cancel button if none is supplied. */
  actions?: AlertAction[];
  /** Text fields above the buttons. */
  fields?: AlertField[];
  /** The screen's safe area in CSS px, [top, right, bottom, left]: what it presents stays inside it. Default [62, 0, 34, 0], a phone in portrait. */
  safeArea?: [number, number, number, number];
}

const W = 320, CORNER = 34, PAD = 30, INSET = 16, GAP = 8, ROW = 48, FIT = 124;
const FIELD = {top: 12, in: 15, row: 48, bottom: 4, radius: 24, text: 15, line: 1};
const RESPONSE = 2 * Math.PI / Math.sqrt(522.3503149568596), FROM = 1.2, PRESS = .4;
const DURATION = .404;
const DIM = {light: .2, dark: .48};
export const ALERT_INK = {light: {title: 'rgba(0, 0, 0, 1)', message: 'rgba(0, 0, 0, .55)', fill: 'rgba(0, 0, 0, .12)', label: '#000', red: 'rgb(255, 56, 60)', off: 'rgba(60, 60, 67, .3)', line: 'rgba(0, 0, 0, .25)', caret: 'rgb(0, 136, 255)'},
  dark: {title: 'rgba(255, 255, 255, .95)', message: 'rgba(255, 255, 255, .6)', fill: 'rgba(255, 255, 255, .11)', label: '#fff', red: 'rgb(255, 66, 69)', off: 'rgba(235, 235, 245, .3)', line: 'rgba(255, 255, 255, .15)', caret: 'rgb(0, 145, 255)'}};
export function AlertText({tone, color, children}: {tone: Tone; color: string; children: ReactNode}) {
  return useGlassPlatform().palette.labelOffsets ? <Vibrant tone={tone}>{children}</Vibrant> : <span style={{color}}>{children}</span>;
}
export const ActionText = ({action: a, ink}: {action: AlertAction; ink: {off: string; red: string; label: string}}) => (
  <AlertText tone={a.disabled ? 'tertiary-label' : a.role === 'destructive' ? 'red' : 'label'} color={a.disabled ? ink.off : a.role === 'destructive' ? ink.red : ink.label}>{a.label}</AlertText>
);
const critical = (t: number) => { const w = 2 * Math.PI / RESPONSE; return t <= 0 ? 0 : 1 - (1 + w * t) * Math.exp(-w * t); };

/** A modal alert of glass at the screen's centre: a title, a message, optional text fields and buttons. Focus stays in it while open. */
export function Alert({open, onOpenChange, title, message, actions: given, fields = [], safeArea: safeAreaGiven}: AlertProps) {
  const safeArea = useSafeArea(safeAreaGiven);
  const page = useGlassPage(), scheme = useGlassScheme(), dpr = useGlassDpr(), ink = ALERT_INK[scheme];
  const platform = useGlassPlatform();
  const [shown, setShown] = useState(false), [, poke] = useState(0);
  const [stacked, setStacked] = useState(false);
  const box = useRef<HTMLDivElement | null>(null), dim = useRef<HTMLDivElement | null>(null);
  const st = useRef({from: 0, to: 0, at: 0, tabbed: false, closing: false, off: () => {}, chosen: null as AlertAction | null}).current;
  useEffect(() => { poke((n) => n + 1); }, []);
  useRootResize(shown, () => poke((n) => n + 1));
  useEffect(() => () => st.off(), [st]);

  const actions: AlertAction[] = !given?.length ? [{label: 'OK'}]
    : given.some(a => a.role === 'destructive') && !given.some(a => a.role === 'cancel') ? [...given, {label: 'Cancel', role: 'cancel'}] : given;
  const order = actions.map((a, i) => ({a, i}));
  const cancel = order.filter((x) => x.a.role === 'cancel'), rest = order.filter((x) => x.a.role !== 'cancel');
  const side = actions.length === 2 && !stacked;
  const rows = side ? [...cancel, ...rest] : [...rest, ...cancel];
  const primary = rest.find(x => x.a.preferred);

  const run = () => {
    st.off();
    st.off = addTicker((now) => {
      const t = (now - st.at) / 1000, p = critical(t), o = st.from + (st.to - st.from) * p, done = t > DURATION;
      const s = st.closing ? 1 : FROM + (1 - FROM) * p;
      present(box.current, {opacity: done && st.to === 1 ? undefined : o, scale: done || s === 1 ? undefined : [s, s]});
      present(dim.current, {opacity: done && st.to === 1 ? undefined : o});
      if (done && st.closing) { st.closing = false; commit(() => setShown(false)); const c = st.chosen; st.chosen = null; c?.onSelect?.(); }
      return !done;
    }, page);
  };
  useLayoutEffect(() => {
    if (open && (!shown || st.closing)) {
      if (!shown) { setShown(true); setStacked(false); }
      st.tabbed = false;
      st.chosen = null;
      st.closing = false; st.from = 0; st.to = 1; st.at = frameNow(); run();
    } else if (!open && shown && !st.closing) {
      const now = frameNow(), t = (now - st.at) / 1000, o = st.from + (st.to - st.from) * critical(t);
      st.closing = true; st.from = o; st.to = 0; st.at = now; run();
    }
  });
  useLayoutEffect(() => {
    const font = page() ? getComputedStyle(page()!).fontFamily : '';
    if (shown && actions.length === 2 && !stacked && actions.some((a) => textWidth(a.label, font) > FIT)) setStacked(true);
  });

  const choose = (i: number) => {
    const a = actions[i];
    if (!open || st.closing || !a || a.disabled) return;
    st.chosen = a;
    onOpenChange?.(false);
  };
  const {pressed, handlers} = useActionPress(box, actions, choose, open, page);
  const escape = () => { if (cancel.length) choose(cancel[0].i); };
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !open) return;
    if (e.key === 'Tab' && !st.tabbed && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      st.tabbed = true;
      if (e.target === e.currentTarget && !fields.length && primary && !primary.a.disabled) {
        const row = box.current?.querySelector<HTMLElement>(`[data-lg-alert-action="${primary.i}"]`);
        if (row) { e.preventDefault(); row.focus(); }
      }
      return;
    }
    if (e.key !== 'Enter') return;
    const f = (e.target as HTMLElement).closest<HTMLElement>('[data-lg-alert-field]');
    if (!f) {
      if (primary && !fields.length) { e.preventDefault(); choose(primary.i); }
      return;
    }
    e.preventDefault();
    const next = Number(f.dataset.lgAlertField) + 1;
    if (next < fields.length) {
      box.current?.querySelector<HTMLInputElement>(`[data-lg-alert-field="${next}"] input`)?.focus();
      return;
    }
    const enabled = order.filter(x => !x.a.disabled);
    const action = primary ?? (enabled.length === 1 ? enabled[0]
      : enabled.length === 2 && cancel.length ? enabled.find(x => x.a.role !== 'cancel') : undefined);
    if (action) choose(action.i);
  };

  const root = page();
  return (
    <Dialog.Root open={shown && !!root} modal="trap-focus" disablePointerDismissal
      onOpenChange={(o, d) => { if (!o && d.reason === 'escape-key') escape(); }}>
      {shown && root && <Dialog.Portal container={root}>{content(root)}</Dialog.Portal>}
    </Dialog.Root>
  );

  function content(root: HTMLElement) {
    const screenH = root.offsetHeight || 874, screenW = root.offsetWidth || 402;
    const lone = !message, font = getComputedStyle(root).fontFamily;
    const lines = message ? lineCount(message, font) : 0, headerH = message ? 49.67 + (lines === 1 ? 18 : lines * 19) + 4.33 : 21.67 + 20.33 + 4;
    const preferred = primary && !primary.a.disabled && primary.a.role !== 'destructive' ? primary.i : -1;
    const actionsH = INSET * 2 + (side ? ROW : rows.length * ROW + (rows.length - 1) * GAP);
    const fieldsTop = headerH + FIELD.top, bodyH = fields.length ? FIELD.top + fields.length * FIELD.row + FIELD.bottom : 0;
    const H = headerH + bodyH + actionsH, top = Math.round(((safeArea[0] + screenH - safeArea[2]) / 2 - H / 2) * 3) / 3;
    const bw = side ? (W - 2 * INSET - GAP) / 2 : W - 2 * INSET;
    const fill = (w: number) => capsuleFill(w, dpr);
    return (
      <div data-lg-alert-root="" style={{position: 'absolute', inset: 0}}>
        <GlassLayer ref={dim} data-lg-group="" style={{position: 'absolute', inset: 0, background: `rgba(0, 0, 0, ${DIM[scheme]})`}} />
        <Dialog.Popup ref={box} role="alertdialog" data-lg-group="" data-lg-popup="" onKeyDown={key}
          initialFocus={() => box.current?.querySelector<HTMLElement>('[data-lg-alert-input]') ?? box.current}
          style={{position: 'absolute', left: (screenW - W) / 2, top, width: W, height: H, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none'}}>
          { }
          { }
          <Glass radius={CORNER} interactive data-lg-uikit-platter="" {...handlers} style={{position: 'absolute', inset: 0, touchAction: 'none'}}>
            { }
            <div style={{position: 'absolute', left: PAD, top: lone ? 21.67 : 22, width: W - 2 * PAD, display: 'flex', justifyContent: lone ? 'center' : 'flex-start'}}>
              <Dialog.Title render={<span />} style={{fontSize: 17, lineHeight: '20.333px', fontWeight: lone ? 400 : 600, textAlign: lone ? 'center' : 'start'}}><AlertText tone="label" color={ink.title}>{title}</AlertText></Dialog.Title>
            </div>
            {message && <Dialog.Description render={<div />} style={{position: 'absolute', left: PAD, top: 49.67, width: W - 2 * PAD, fontSize: 15, lineHeight: lines === 1 ? '18px' : '19px', color: ink.message}}>
              { }
              <AlertText tone="secondary-label" color={ink.message}>{message}</AlertText></Dialog.Description>}
            {
}
            {fields.length > 0 && (platform.palette.vibrancy['alert-fill']
              ? <Vibrant tone="alert-fill" style={{pointerEvents: 'none', position: 'absolute', left: FIELD.in, top: fieldsTop, width: W - 2 * FIELD.in, height: fields.length * FIELD.row,
                background: 'currentColor', ...fieldGroup(W - 2 * FIELD.in, fields.length * FIELD.row, dpr)}} />
              : <div style={{position: 'absolute', left: FIELD.in, top: fieldsTop, width: W - 2 * FIELD.in, height: fields.length * FIELD.row,
                background: ink.fill, ...fieldGroup(W - 2 * FIELD.in, fields.length * FIELD.row, dpr)}} />)}
            {fields.map((f, k) => (
              <div key={k} data-lg-alert-field={k} style={{position: 'absolute', left: FIELD.in, top: fieldsTop + k * FIELD.row, width: W - 2 * FIELD.in, height: FIELD.row}}>
                {k < fields.length - 1 && (platform.palette.labelOffsets
                  ? <Vibrant tone="quaternary-label" style={{pointerEvents: 'none', position: 'absolute', left: FIELD.text, right: FIELD.text, bottom: 0, height: FIELD.line, background: 'currentColor'}} />
                  : <div style={{position: 'absolute', left: FIELD.text, right: FIELD.text, bottom: 0, height: FIELD.line, background: ink.line}} />)}
                <input type={f.secure ? 'password' : 'text'} value={f.value} placeholder={f.placeholder} aria-label={f.placeholder} spellCheck={false} autoComplete="off"
                  onPointerDown={e => { if (e.pointerType === 'mouse') e.stopPropagation(); }}
                  onChange={(e) => f.onChange?.(e.target.value)} data-lg-alert-input=""
                  style={{position: 'absolute', left: FIELD.text, top: 7, width: W - 2 * FIELD.in - 2 * FIELD.text, height: 35, boxSizing: 'border-box', padding: '7.333px 0',
                    fontSize: 17, lineHeight: '20.333px', color: ink.label, caretColor: ink.caret,
                    ['--lg-alert-placeholder' as string]: ink.off, userSelect: 'text', WebkitUserSelect: 'text'}} />
              </div>
            ))}
            {rows.map(({a, i}, k) => (
              <div key={i} data-lg-alert-action={i} data-lg-ring="" role="button" aria-disabled={a.disabled || undefined} tabIndex={a.disabled ? -1 : 0}
                onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); choose(i); } }}
                style={{position: 'absolute', left: INSET + (side ? k * (bw + GAP) : 0), top: headerH + bodyH + INSET + (side ? 0 : k * (ROW + GAP)), width: bw, height: ROW, '--lg-corner': '8.5px'} as CSSProperties}>
                <PressFill pressed={pressed === i}>
                  {preferred === i ? <Vibrant tone="alert-preferred" style={{position: 'absolute', inset: 0, background: 'currentColor', ...fill(bw)}} />
                    : platform.palette.vibrancy['alert-fill'] ? <Vibrant tone="alert-fill" style={{position: 'absolute', inset: 0, background: 'currentColor', ...fill(bw)}} />
                    : <div style={{position: 'absolute', inset: 0, background: ink.fill, ...fill(bw)}} />}
                </PressFill>
                {
}
                <div data-lg-layer={preferred === i ? '1 1 0' : undefined} style={{position: 'absolute', left: 8, right: 8, top: 14, height: 20.333}}>
                  <span {...(preferred === i ? {drawable: '', 'data-lg-item': ''} : {})} style={{position: 'absolute', inset: 0, display: 'flex', justifyContent: 'center'}}>
                    <span style={{fontSize: 17, lineHeight: '20.333px', textAlign: 'center', fontWeight: preferred === i ? 600 : 500, whiteSpace: 'nowrap', color: '#fff'}}>
                      {preferred === i ? a.label : <ActionText action={a} ink={ink} />}</span>
                  </span>
                </div>
              </div>
            ))}
          </Glass>
        </Dialog.Popup>
      </div>
    );
  }
}

export function capsuleFill(w: number, dpr = window.devicePixelRatio || 1): CSSProperties {
  const u = supercircleURL(w, ROW, ROW / 2, dpr);
  return {WebkitMask: `url(${u}) 0 0 / 100% 100%`, mask: `url(${u}) 0 0 / 100% 100%`};
}

export function PressFill({pressed, children}: {pressed: boolean; children: ReactNode}) {
  const page = useGlassPage(), box = useRef<HTMLDivElement | null>(null), was = useRef(pressed), off = useRef(() => {});
  useEffect(() => () => off.current(), []);
  useLayoutEffect(() => {
    if (was.current === pressed) return;
    was.current = pressed;
    const at = frameNow(), from = pressed ? 1 : PRESS, to = pressed ? PRESS : 1;
    off.current();
    off.current = addTicker((now) => {
      const u = Math.min(1, Math.max(0, (now - at) / 100));
      if (box.current) box.current.style.opacity = u === 1 && to === 1 ? '' : String(from + (to - from) * bezierAt([.42, 0, .58, 1], u));
      return u < 1;
    }, page);
  });
  return <div ref={box} data-lg-press-target={pressed ? PRESS : 1} style={{position: 'absolute', inset: 0}}>{children}</div>;
}

export function useActionPress(box: {current: HTMLElement | null}, actions: AlertAction[], choose: (i: number) => void, active = true,
  layoutPage?: () => HTMLElement | null) {
  const [pressed, setPressed] = useState<number | null>(null);
  const drag = useRef<{id: number; capture: HTMLElement; highlighted: number | null} | null>(null);
  useLayoutEffect(() => {
    if (!active) { drag.current = null; setPressed(null); }
  }, [active]);
  const at = (x: number, y: number) => {
    const els = box.current?.querySelectorAll<HTMLElement>('[data-lg-alert-action]') ?? [];
    const root = layoutPage?.();
    for (const el of els) {
      if (root) {
        const p = layoutPoint(el, root, x, y);
        if (p.x >= 0 && p.x < p.w && p.y >= 0 && p.y < p.h) return Number(el.dataset.lgAlertAction);
      } else {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return Number(el.dataset.lgAlertAction);
      }
    }
    return null;
  };
  const down = (e: React.PointerEvent<HTMLElement>) => {
    if (!active || drag.current || e.button !== 0) return;
    const input = (e.target as HTMLElement).closest('input');
    if (input && e.pointerType === 'mouse') return;
    const capture = input ?? e.currentTarget;
    capture.setPointerCapture(e.pointerId);
    const i = at(e.clientX, e.clientY);
    const highlighted = i !== null && !actions[i]?.disabled ? i : null;
    drag.current = {id: e.pointerId, capture, highlighted};
    setPressed(highlighted);
  };
  const up = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    if (e.type === 'lostpointercapture' && e.target !== d.capture) return;
    drag.current = null;
    const i = e.type === 'pointerup' ? at(e.clientX, e.clientY) : null;
    setPressed(null);
    if (i !== null && i === d.highlighted) choose(i);
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { up(e); return; }
    const i = at(e.clientX, e.clientY);
    d.highlighted = i !== null && !actions[i]?.disabled ? i : null;
    setPressed(d.highlighted);
  };
  return {pressed, handlers: {onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up}};
}

function fieldGroup(w: number, h: number, dpr = window.devicePixelRatio || 1): CSSProperties {
  const u = supercircleURL(w, h, FIELD.radius, dpr);
  return {WebkitMask: `url(${u}) 0 0 / 100% 100%`, mask: `url(${u}) 0 0 / 100% 100%`};
}

let measure: HTMLDivElement | undefined;
const measurer = (style: Partial<CSSStyleDeclaration>) => {
  const el = measure ??= document.createElement('div');
  el.removeAttribute('style');
  Object.assign(el.style, {position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0'}, style);
  if (!el.isConnected) document.body.appendChild(el);
  return el;
};
export function lineCount(text: string, fontFamily: string, width = W - 2 * PAD, size = 15, line = 19) {
  const el = measurer({width: `${width}px`, fontSize: `${size}px`, lineHeight: `${line}px`, fontFamily});
  el.textContent = text;
  return Math.max(1, Math.round(el.offsetHeight / line));
}
function textWidth(text: string, fontFamily: string) {
  const el = measurer({display: 'inline-block', whiteSpace: 'nowrap', fontSize: '17px', fontWeight: '500', fontFamily});
  el.textContent = text;
  return el.getBoundingClientRect().width;
}
