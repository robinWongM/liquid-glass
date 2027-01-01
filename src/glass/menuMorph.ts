type Rect = {x: number; y: number; w: number; h: number};
type BarAnchor = {x: number; y: number; h: number};
export type Spring = {value: number; velocity: number; target: number; response: number; damping: number;
  smooth?: {age: number; from: [number, number]; to: [number, number]}};

export function step(s: Spring, dt: number) {
  if (dt <= 0 || (s.value === s.target && s.velocity === 0)) return;
  if (s.smooth) {
    const m = s.smooth, a = (m.age += dt), f = (1 + 2 * Math.PI * a) * Math.exp(-2 * Math.PI * a);
    s.response = m.to[0] + (m.from[0] - m.to[0]) * f; s.damping = m.to[1] + (m.from[1] - m.to[1]) * f;
  }
  const w = (2 * Math.PI) / s.response, u = s.value - s.target;
  if (s.damping >= 1) {
    const c = s.velocity + w * u, e = Math.exp(-w * dt);
    s.value = s.target + (u + c * dt) * e;
    s.velocity = (s.velocity - w * c * dt) * e;
  } else {
    const a = s.damping * w, b = w * Math.sqrt(1 - s.damping * s.damping), e = Math.exp(-a * dt), B = (s.velocity + a * u) / b, cos = Math.cos(b * dt), sin = Math.sin(b * dt);
    s.value = s.target + e * (u * cos + B * sin);
    s.velocity = e * (-a * (u * cos + B * sin) + (-u * b * sin + B * b * cos));
  }
  if (Math.abs(s.target - s.value) < 1e-4 && Math.abs(s.velocity) < 1e-3) { s.value = s.target; s.velocity = 0; }
}
export function menuColorRunning(c: Spring) {
  return !settled(c, .01);
}

export function menuSelectionHidden(fade: Spring & {since: number}, now: number, threshold: number) {
  const atRead = {...fade};
  step(atRead, now - fade.since - DISPLAY);
  return atRead.value < threshold;
}

function settled(c: Spring, epsilon = .001) {
  return Math.hypot(c.target - c.value, c.velocity * c.response * c.damping / Math.PI) <= epsilon;
}

export const spring = (value: number): Spring => ({value, velocity: 0, target: value, response: 1, damping: 1});
export const to = (s: Spring, target: number, response: number, damping: number) => Object.assign(s, {target, response, damping});

export function menuGlowRunning(age: number, peak: number, response: number) {
  const opacity = to(spring(0), peak, response, 1);
  step(opacity, Math.max(0, age));
  return menuColorRunning(opacity);
}

export const outgoingRows = (): Spring => ({
  ...to(spring(1), 0, .65, .70710678118),
  smooth: {age: 0, from: [.65, .70710678118], to: [.4, 1]},
});

const OPEN = [0.35, 0.75] as const, CLOSE = [0.49, 0.8] as const, LAUNCH = [0.14, 1] as const, SOURCE_WIDTH = [0.21, 1] as const;
const OPEN_PEAK = OPEN[0] / (2 * Math.sqrt(1 - OPEN[1] ** 2));
const HOST = [0.35, 0.85] as const;
const UNION = 20, UNION_ON = [0.07, 1] as const, UNION_OFF = [0.42, 1] as const;
const POLL = 0.016, DISPLAY = 1 / 60, SPEED = 0.7, LENS_ON = [0.21, 1] as const, BLUR_OFF = [0.315, 0.8] as const;

export type MenuTiming = Readonly<{
  setup: number;
  epoch: number;
  first: number;
}>;

const launchClock: Record<'open' | 'close', MenuTiming> = {
  open: {setup: .010, epoch: .029, first: .029 + DISPLAY},
  close: {setup: .0084, epoch: .0095, first: .0291},
};

export function menuTurn(delay: number, timing: MenuTiming): number {
  const {setup, epoch, first} = timing;
  const periods = Math.max(0, Math.ceil((delay * SPEED - setup) / POLL));
  const due = setup + periods * POLL;
  const frames = Math.max(0, Math.ceil((due - first) / DISPLAY));
  return first - epoch + frames / 60;
}

export interface MenuMorphPose {
  panel: Rect & {radius: number};
  source: Rect & {radius: number};
  q: number;
  rows: number;
  label: number;
  labelBlur?: number;
  copies: [number, number];
  host: number;
  material: number;
  glass: {progress: number; host: number; height: number} | null;
  generations: [number, number];
  expanded: number;
  union: number;
  width?: number;
  scale: number;
  scaleY?: number;
  height: number;
  lens: {scale: number; blur: number; amount: number; height: number};
}

type GlassPose = {scale: number[]; translation: number[]};
export type MenuReturnPose = ((elapsed: number) => GlassPose & {committed?: GlassPose}) & {estimated?: boolean};

type Channel = 'scale' | 'scaleY' | 'height' | 'radius' | 'kick' | 'q' | 'x' | 'y' | 'width' | 'sourceHeight' | 'sourceScale' | 'sourceScaleY' | 'sourceX' | 'sourceY' | 'sourceKick' | 'union' | Effect | Owner;
type Effect = 'lens' | 'lensHeight' | 'portalScale' | 'blur' | 'expanded';
type Owner = 'copyMenu' | 'copyButton' | 'host' | 'material' | 'listIn' | 'listOut' | 'glass';
const EFFECTS: Channel[] = ['union', 'lens', 'lensHeight', 'portalScale', 'blur'];
type Due = {at: number; delay?: number; run: (at: number) => void};

export class MenuMorph {
  phase: 'open' | 'close' = 'open';
  released: {value: number; velocity: number} | null = null;
  private t: number | null = null;
  started = 0;
  private due: Due[] = [];
  private firstReturnStep = DISPLAY;
  private preparing?: {paint?: number};
  private returning?: {pose: MenuReturnPose; elapsed: number; epoch?: number; frame: number; offset: number[]; scale: number[]};
  private button: Rect;
  private panel: Rect;
  private readonly dpr: number;
  private readonly corner: number;
  private readonly item?: BarAnchor;
  private get s0() {
    const span = this.animationKitButton ? Math.max(this.panel.w, this.panel.h) : this.panel.w;
    return (this.item?.h ?? this.button.h) / 2 / span;
  }
  private readonly ch: Record<Channel, Spring>;

  constructor(button: Rect, panel: Rect, dpr = 3, corner = 32, item?: BarAnchor) {
    this.button = button; this.panel = panel; this.dpr = dpr; this.corner = corner;
    this.item = item;
    const [bx, by] = centre(button);
    this.ch = {scale: spring(this.s0), scaleY: spring(this.s0), height: spring(panel.w), radius: spring(panel.w / 2), kick: spring(0), q: spring(0), x: spring(item?.x ?? bx), y: spring(item?.y ?? by),
      width: spring(button.w), sourceHeight: spring(button.h), sourceScale: spring(1), sourceScaleY: spring(1), sourceX: spring(bx), sourceY: spring(by), sourceKick: spring(0), union: spring(0),
      lens: spring(-0.001), lensHeight: spring(20), portalScale: spring(1), blur: spring(0), expanded: spring(0),
      copyMenu: spring(0), copyButton: spring(1), host: spring(1), material: spring(0), glass: spring(1), listIn: spring(1), listOut: spring(0)};
  }

  place(button: Rect, panel: Rect) {
    this.button = button; this.panel = panel;
    const [x, y] = this.phase === 'open' ? centre(panel) : this.returnCentre(), [sx, sy] = this.phase === 'open' ? this.pivot() : centre(button);
    Object.assign(this.ch.x, {target: x}); Object.assign(this.ch.sourceX, {target: sx}); Object.assign(this.ch.sourceY, {target: sy});
    Object.assign(this.ch.y, {target: y});
    this.ch.sourceHeight.target = button.h;
    this.ch.width.target = this.phase === 'open' ? button.h : button.w;
    if (this.phase === 'open') this.ch.height.target = panel.h;
    else this.ch.scale.target = this.ch.scaleY.target = this.s0;
  }

  pressFrom(sx: number, sy = sx) {
    this.ch.sourceScale.value = sx;
    this.ch.sourceScaleY.value = sy;
    this.previewScale = [sx, sy];
    this.returning = undefined;
  }

  oneGlass() {
    this.glassHeight = this.panel.h;
    this.ch.material.value = 1;
    if (this.t === null && !this.item) {
      for (const c of [this.ch.scale, this.ch.scaleY]) c.value = c.target = this.s0;
    }
  }

  closeFromPanel(drag?: GlassPose, source?: MenuReturnPose) {
    if (!drag && !source) return;
    if (!this.animationKitButton || this.phase !== 'close' || this.ch.q.value !== 1) return;
    const {panel: p, ch, dpr} = this;
    const centre = (origin: number, size: number, delta: number) =>
      Math.round((origin + delta) * dpr) / dpr + size / 2;
    if (drag) {
      ch.x.value = centre(p.x, p.w, drag.translation[0]);
      ch.y.value = centre(p.y, p.h, drag.translation[1]);
      ch.scale.value = drag.scale[0];
      ch.scaleY.value = drag.scale[1];
    }
    const first = source?.(0), origin = first?.committed ?? first;
    [ch.sourceX.value, ch.sourceY.value] = this.returnPivot(origin?.translation, ch.x.value, ch.y.value);
    if (source && origin) {
      const target = this.returnCentre(origin.translation);
      const button = this.button;
      const offset = [button.x + button.w / 2, button.y + button.h / 2].map((v, i) =>
        (target[i] - v - origin.translation[i]) / origin.scale[i]);
      this.returning = {pose: source, elapsed: 0, frame: 0, offset, scale: origin.scale};
      ch.sourceX.target += origin.translation[0];
      ch.sourceY.target += origin.translation[1];
      [ch.x.target, ch.y.target] = target;
      [ch.sourceScale.target, ch.sourceScaleY.target] = origin.scale;
      if (first?.committed) this.followSource(first);
    }
  }

  private followSource({scale, translation, committed}: ReturnType<MenuReturnPose>) {
    const {ch, button} = this, tracking = this.returning!, [dx, dy] = tracking.offset;
    const move = (s: Spring, target: number) => {
      s.value += target - s.target;
      s.target = target;
    };
    move(ch.sourceX, button.x + button.w / 2 + translation[0]);
    move(ch.sourceY, button.y + button.h / 2 + translation[1]);
    move(ch.x, ch.sourceX.target + dx * scale[0]);
    move(ch.y, ch.sourceY.target + dy * scale[1]);
    const prior = committed?.scale ?? tracking.scale;
    for (const [i, s] of [ch.sourceScale, ch.sourceScaleY].entries()) {
      if (settled(s)) {
        s.value = prior[i];
        s.velocity = 0;
      }
      s.target = prior[i];
    }
    tracking.scale = scale;
  }
  private glassHeight: number | null = null;
  private previewScale: [number, number] = [1, 1];
  private sourceCornerRetired = false;
  private get animationKitButton() { return this.glassHeight !== null && !this.item; }

  private previewCentre(): [number, number] {
    const {button: b, previewScale: [sx, sy]} = this;
    return [b.x + b.w * (1 - sx / 2), b.y + b.h * (1 - sy / 2)];
  }
  private returnPivot(delta = [0, 0], cx = this.panel.x + this.panel.w / 2, cy = this.panel.y + this.panel.h / 2): [number, number] {
    const {button: b, panel: p, dpr} = this, unit = 1 / dpr;
    const top = Math.floor(b.y * dpr + .5 + dpr / 64) * unit;
    const r = (top + Math.round(b.h * dpr) * unit - top) * .5;
    const axis = (start: number, size: number, edge: number, extent: number, shift: number) => {
      const button = Math.floor(start * dpr + .5 + dpr / 64) * unit + Math.round(size * dpr) * unit * .5;
      const point = (button + shift) * .75 + (edge + extent * .5) * .25;
      const left = Math.min(edge + extent - r * .25, Math.max(edge + r * .25, point)) - r;
      return Math.sign(left) * Math.round(Math.abs(left)) + r;
    };
    return [axis(b.x, b.w, cx - p.w / 2, p.w, delta[0]), axis(b.y, b.h, cy - p.h / 2, p.h, delta[1])];
  }

  private returnCentre(delta = [0, 0]): [number, number] {
    if (!this.animationKitButton) return centre(this.button);
    const {button: b, dpr} = this, unit = 1 / dpr, half = this.panel.w / 2;
    const axis = (origin: number, size: number, shift: number) => {
      const edge = Math.floor(origin * dpr + .5 + dpr / 64);
      const offset = edge * unit + Math.round(size * dpr) * unit / 2 + shift - half;
      return Math.sign(offset) * Math.round(Math.abs(offset)) + half;
    };
    return [axis(b.x, b.w, delta[0]), axis(b.y, b.h, delta[1])];
  }
  private sourceLayout() {
    const {sourceX, sourceScale, width, sourceHeight} = this.ch;
    const age = (this.t ?? this.started) - this.started;
    if (!this.animationKitButton || this.phase !== 'open' || this.released || age + 1e-9 < .2)
      return {x: sourceX.value, w: width.value};
    const delta = (width.value - sourceHeight.value) * sourceScale.value / 2;
    return {x: sourceX.value - (this.sourceCornerRetired ? 0 : delta),
      w: age + 1e-9 < .2 + DISPLAY || this.sourceCornerRetired ? sourceHeight.value : width.value};
  }

  moveButton(button: Rect) { this.place(button, this.panel); }

  private get down() { return this.panel.y + this.panel.h / 2 > this.button.y + this.button.h / 2; }
  private kick(amount: number) { return amount * Math.min(1, Math.max(0.5, (this.panel.h - 60) / 140)) * (this.down ? 1 : -1); }
  private pivot(itemCentre?: [number, number]): [number, number] {
    const {button: B, panel: P, dpr, item} = this;
    const [bx, by] = itemCentre ?? (item ? [item.x, item.y] : this.previewCentre()), [px, py] = centre(P), r = (item?.h ?? B.h) / 2;
    const frinta = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * dpr) / dpr;
    const c = [Math.min(P.x + P.w, Math.max(P.x, bx + (px - bx) / 4)), Math.min(P.y + P.h, Math.max(P.y, by + (py - by) / 4))];
    if (!item) return [Math.round(c[0] - r) + r, Math.round(c[1] - r) + r];
    return [Math.round(frinta(c[0] - r) + r), Math.round(frinta(c[1] - r) + r)];
  }

  go(phase: 'open' | 'close', now: number, button = this.button, panel = this.panel, returnItem?: Rect) {
    const launch = this.t === null && phase === 'open' && this.animationKitButton;
    if (this.preparing) {
      this.preparing = undefined;
      this.t = now;
    } else this.advance(now);
    this.returning = undefined;
    if (this.animationKitButton && phase === 'close' && this.phase === 'open') {
      const source = this.sourceLayout();
      this.ch.sourceX.value = source.x;
      this.ch.width.value = source.w;
    }
    this.button = button;
    this.panel = panel;
    this.released = phase === 'open' && this.phase === 'close' ? {value: this.ch.host.value, velocity: this.ch.host.velocity} : null;
    this.phase = phase;
    this.firstReturnStep = DISPLAY;
    this.started = now;
    const {ch} = this, open = phase === 'open', [r, d] = open ? OPEN : CLOSE;
    if (launch) {
      const [bx, by] = this.previewCentre();
      ch.x.value = Math.round(bx); ch.y.value = Math.round(by);
      ch.sourceX.value = bx; ch.sourceY.value = by;
    } else this.previewScale = [1, 1];
    const [x, y] = open ? centre(panel) : this.returnCentre(), [sx, sy] = open ? this.pivot() : centre(button);
    to(ch.scale, open ? 1 : this.s0, r, d);
    to(ch.scaleY, open ? 1 : this.s0, r, d);
    to(ch.height, open ? panel.h : panel.w, r, d);
    to(ch.radius, open ? panel.w : panel.w / 2, r, d);
    to(ch.q, open ? 1 : 0, r, d);
    to(ch.x, x, r, d); to(ch.y, y, r, d);
    const regular = !this.item && panel.w === 250 && this.dpr === 3 && Math.round(button.h * 3) === 103;
    const widthSpring = !launch && regular && Math.round((button.x + button.w / 2) * this.dpr) > 110 * this.dpr ? OPEN : SOURCE_WIDTH;
    to(ch.width, open ? button.h : button.w, ...(open ? widthSpring : CLOSE) as [number, number]);
    to(ch.sourceHeight, button.h, r, d);
    to(ch.sourceScale, open ? 0.25 : 1, r, d);
    to(ch.sourceScaleY, open ? 0.25 : 1, r, d);
    to(ch.sourceX, sx, r, d); to(ch.sourceY, sy, r, d);
    to(ch.kick, this.kick(80), ...LAUNCH);
    to(ch.sourceKick, open ? 0 : -this.kick(40), r, d);
    if (!open) {
      const fullyOpen = ch.q.value === 1 && ch.q.velocity === 0;
      if (!this.item) {
        if (fullyOpen) {
          Object.assign(ch.expanded, {value: 0, velocity: 0});
          if (this.animationKitButton) {
            [ch.sourceX.value, ch.sourceY.value] = this.returnPivot();
            this.sourceCornerRetired = false;
          }
        }
        to(ch.expanded, 0, ...LAUNCH);
      } else if (fullyOpen && returnItem && returnItem.w > 0 && returnItem.h > 0) {
        [ch.sourceX.value, ch.sourceY.value] = this.pivot(centre(returnItem));
      }
    }
    to(ch.union, UNION, ...UNION_ON);
    to(ch.copyMenu, open ? 1 : 0, 0.2, 1); to(ch.copyButton, open ? 0 : 1, 0.2, 1);
    to(ch.host, open ? 1 : 0, ...HOST);
    to(ch.material, open ? 1 : 0, ...(open ? OPEN : HOST) as [number, number]);
    to(ch.glass, open ? 1 : 0, r, d);
    if (this.glassHeight !== null && !open) this.glassHeight = ch.height.value;
    if (open && !this.released) {
      Object.assign(ch.listIn, {value: 0, velocity: 0}); to(ch.listIn, 1, 0.4, 1);
      Object.assign(ch.listOut, outgoingRows());
    }
    const depth = 75 * Math.min(1, (open ? Math.min(panel.w, panel.h) : Math.min(button.w, button.h)) / 250);
    if (open && this.settled) ch.lensHeight.value = 20;
    to(ch.lens, -depth, r, d); to(ch.lensHeight, depth, r, d);
    to(ch.portalScale, 1.65 - 0.45 * Math.min(1, Math.max(0, (panel.h - 215) / 305)), ...LENS_ON); to(ch.blur, 4, ...LENS_ON);
    const scheduled = launch || (!open && this.animationKitButton && ch.q.value === 1 && ch.q.velocity === 0);
    const step = (delay: number, run: Due['run'], name: string): Due => {
      if (scheduled) return {at: now + menuTurn(delay, launchClock[phase]), delay, run};
      const poll = Math.ceil(delay * SPEED / POLL - 1e-9) * POLL;
      const display = name === 'sourceUnkick' ? Math.ceil(poll / DISPLAY) : Math.floor(poll / DISPLAY);
      return {at: now + display * DISPLAY, run};
    };
    const unkick = () => to(ch.kick, 0, r, d), smoothOff = () => to(ch.union, 0, ...UNION_OFF);
    const lensOff = () => { const off = open ? 0.42 : 0.28; to(ch.lens, -0.001, off, 1); to(ch.lensHeight, 0, off, 1); to(ch.portalScale, 1, ...BLUR_OFF); to(ch.blur, 0, ...BLUR_OFF); };
    this.due = open ? [
      step(0.1, (at) => {
        if (!this.released) ch.expanded.value = 1;
        to(ch.expanded, 1, ...LAUNCH);
        to(ch.radius, this.corner, r, d);
      }, 'unkick'),
      step(0.1, unkick, 'unkick'),
      step(0.12, lensOff, 'lensOff'),
      step(0.3, smoothOff, 'smoothOff'),
    ] : [step(0.1, unkick, 'unkick'), step(0.1, lensOff, 'lensOff'), step(0.1, smoothOff, 'smoothOff'), step(0.1 + 0.05, () => to(ch.sourceKick, 0, r, d), 'sourceUnkick')];
    this.due.sort((a, b) => a.at - b.at);
  }

  prepareDismissal(running = false) {
    if (!this.animationKitButton || this.phase !== 'close') return false;
    const warm = running;
    const seed = launchClock.close;
    const step = warm ? DISPLAY : seed.first - seed.epoch;
    if (warm) {
      const clock = {...seed, first: seed.epoch + step};
      for (const d of this.due) {
        if (d.delay !== undefined) d.at = this.started + menuTurn(d.delay, clock);
      }
    }
    this.firstReturnStep = step;
    this.preparing = {};
    return true;
  }

  private advanceChannels(elapsed: number) {
    for (const s of Object.values(this.ch)) step(s, elapsed);
    const radius = this.ch.union;
    if (this.animationKitButton && elapsed > 0 && settled(radius, 1 / this.dpr)) {
      radius.value = radius.target;
      radius.velocity = 0;
    }
  }

  private advanceTo(now: number) {
    while (this.due.length && this.due[0].at <= now) {
      const d = this.due.shift()!, at = d.at;
      this.advanceChannels(at - this.t!);
      this.t = Math.max(this.t!, at);
      d.run(this.t);
    }
    if (now > this.t!) this.advanceChannels(now - this.t!);
    this.t = now;
  }

  advance(now: number) {
    if (this.t === null) { this.t = now; return; }
    if (this.preparing) {
      const {paint} = this.preparing;
      if (paint === undefined) {
        this.preparing.paint = now;
        const origin = now + DISPLAY - this.firstReturnStep;
        for (const d of this.due) d.at += origin - this.t;
        this.t = origin;
        return;
      }
      const elapsed = now - paint;
      if (elapsed <= 0) return;
      if (elapsed < DISPLAY - 1e-9) now += (DISPLAY - this.firstReturnStep) * (1 - elapsed / DISPLAY);
      else this.preparing = undefined;
    }
    const prior = this.t, source = this.returning;
    if (source?.pose.estimated) {
      const epoch = source.epoch ??= prior;
      for (;;) {
        const age = this.firstReturnStep + source.frame / 60;
        if (epoch + age > now + 1e-9) break;
        this.advanceTo(Math.min(epoch + age, now));
        source.frame++;
        const pose = source.pose(age);
        this.followSource(pose);
        if (pose.scale.every(x => x === 1) && pose.translation.every(x => x === 0) &&
            [this.ch.sourceScale, this.ch.sourceScaleY].every(s => s.value === 1 && s.target === 1 && !s.velocity)) {
          this.returning = undefined;
          break;
        }
      }
    }
    this.advanceTo(now);
    if (source && !source.pose.estimated && now > prior) {
      source.elapsed += now - prior;
      this.followSource(source.pose(source.elapsed));
    }
    if (this.animationKitButton) {
      if (this.phase === 'close' || this.released) {
        if (this.ch.copyButton.value > 0) this.sourceCornerRetired = false;
      } else if (now - this.started > OPEN_PEAK) {
        if (settled(this.ch.width)) this.sourceCornerRetired = true;
      }
    }
  }

  get settled() {
    const tol = (k: Channel) => k === 'scale' || k === 'scaleY' || k === 'sourceScale' || k === 'sourceScaleY' ? 0.05 / this.panel.w : k === 'q' || k === 'copyMenu' || k === 'copyButton' || k === 'host' || k === 'material' || k === 'glass' || k === 'listIn' || k === 'listOut' ? 1 / 512 : 0.05;
    const done = !this.due.length && (Object.entries(this.ch) as [Channel, Spring][]).every(([k, s]) => EFFECTS.includes(k) || (Math.abs(s.target - s.value) < tol(k) && Math.abs(s.velocity) < 10 * tol(k)));
    if (done) for (const s of Object.values(this.ch)) Object.assign(s, {value: s.target, velocity: 0});
    return done;
  }

  pose(): MenuMorphPose {
    const {ch, panel: P} = this, sig = ch.scale.value, vertical = ch.scaleY.value, h = ch.height.value, ss = ch.sourceScale.value, vs = ch.sourceScaleY.value, hs = ch.sourceHeight.value;
    const {x: sx, w: ws} = this.sourceLayout();
    const cx = ch.x.value, cy = ch.y.value + ch.kick.value * vertical, sy = ch.sourceY.value + ch.sourceKick.value * vs;
    return {
      panel: {x: cx - (P.w * sig) / 2, y: cy - (h * vertical) / 2, w: P.w * sig, h: h * vertical, radius: Math.min(ch.radius.value, h / 2) * sig},
      source: {x: sx - (ws * ss) / 2, y: sy - (hs * vs) / 2, w: ws * ss, h: hs * vs,
        radius: this.sourceCornerRetired ? 0 : (hs / 2) * ss},
      q: ch.q.value, union: Math.max(0, ch.union.value), scale: sig, ...(vertical !== sig && {scaleY: vertical}), height: h, expanded: clamp01(ch.expanded.value),
      rows: clamp01(ch.q.value), label: clamp01((1 - ch.q.value) / (this.item || this.animationKitButton ? 1 : 0.65)),
      ...(this.animationKitButton && {labelBlur: Math.max(0, 4 * ch.q.value)}),
      copies: [clamp01(ch.copyButton.value), clamp01(ch.copyMenu.value) * clamp01(ch.host.value)], generations: [clamp01(ch.listIn.value), clamp01(ch.listOut.value)], host: ch.host.value, material: ch.material.value,
      glass: this.glassHeight === null ? null : {progress: ch.glass.value, host: ch.material.value, height: this.phase === 'open' ? h : this.glassHeight},
      lens: {scale: ch.portalScale.value, blur: Math.max(0, ch.blur.value), amount: Math.min(-0.001, ch.lens.value), height: Math.max(0, ch.lensHeight.value)},
    };
  }
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const centre = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];

export function menuRowRadius(p: MenuMorphPose, local: number, toolbar: boolean) {
  const animationKitButton = p.glass !== null && !toolbar;
  return animationKitButton ? local : local * p.scale;
}

export interface PanelMorph {
  phase: 'open' | 'close';
  released: {value: number; velocity: number} | null;
  started: number;
  go(phase: 'open' | 'close', now: number, button?: Rect, panel?: Rect, returnItem?: Rect): void;
  advance(now: number): void;
  readonly settled: boolean;
  pose(): MenuMorphPose;
  place(button: Rect, panel: Rect): void;
}

const CONTEXT = [0.3, 0.8] as const, IMPULSE = 0.016;
export function kickTo(s: Spring, target: number) {
  const w = 2 * Math.PI / CONTEXT[0];
  s.velocity += IMPULSE * w * w * (target - s.value);
  to(s, target, ...CONTEXT);
}
export class ContextMenuMorph implements PanelMorph {
  phase: 'open' | 'close' = 'open';
  released: {value: number; velocity: number} | null = null;
  started = 0;
  private t: number | null = null;
  private readonly ch: Record<'x' | 'y' | 'w' | 'h' | 'k' | 'q' | 'copy', Spring>;
  private source: Rect;
  private panel: Rect;
  private readonly corner: number;
  private readonly whole: boolean;
  constructor(source: Rect, panel: Rect, corner = 32, whole = false) {
    this.source = source; this.panel = panel; this.corner = corner; this.whole = whole;
    const s = source;
    this.ch = {x: spring(s.x + s.w / 2), y: spring(s.y + s.h / 2), w: spring(s.w), h: spring(s.h), k: spring(0), q: spring(0), copy: spring(0)};
  }
  place(source: Rect, panel: Rect) { this.source = source; this.panel = panel; this.retarget(false); }
  private retarget(kick: boolean) {
    const {ch} = this, open = this.phase === 'open', r = open ? this.panel : this.source, at = open ? 1 : 0;
    const go = (s: Spring, target: number, impulse: boolean) => { if (impulse) kickTo(s, target); else to(s, target, ...CONTEXT); };
    const all = kick && this.whole;
    go(ch.x, r.x + r.w / 2, all); go(ch.y, r.y + r.h / 2, all); go(ch.w, r.w, all); go(ch.h, r.h, all); go(ch.k, at, all);
    go(ch.q, at, kick);
    to(ch.copy, at, .2, 1);
  }
  go(phase: 'open' | 'close', now: number, source = this.source, panel = this.panel) {
    this.advance(now);
    this.source = source;
    this.panel = panel;
    this.released = null;
    this.phase = phase; this.started = now;
    this.retarget(true);
  }
  advance(now: number) {
    if (this.t === null) { this.t = now; return; }
    for (const s of Object.values(this.ch)) step(s, now - this.t);
    this.t = now;
  }
  get settled() {
    const done = Object.entries(this.ch).every(([k, s]) => { const tol = k === 'q' || k === 'k' || k === 'copy' ? 1 / 512 : .05; return Math.abs(s.target - s.value) < tol && Math.abs(s.velocity) < 10 * tol; });
    if (done) for (const s of Object.values(this.ch)) Object.assign(s, {value: s.target, velocity: 0});
    return done;
  }
  pose(): MenuMorphPose {
    const {ch, panel: P} = this, whole = .4 + .6 * ch.k.value, w = ch.w.value * whole, h = ch.h.value * whole, s = h / P.h, cx = ch.x.value, cy = ch.y.value, q = ch.q.value;
    const root = this.whole ? 1 : .02 + .98 * clamp01(q), copy = clamp01(ch.copy.value);
    return {
      panel: {x: cx - w / 2, y: cy - h / 2, w, h, radius: Math.min(this.corner * whole, h / 2)},
      source: {x: cx, y: cy, w: 0, h: 0, radius: 0},
      q, union: 0, scale: s, height: h / s, width: w / s, expanded: 1, rows: clamp01(q), label: 0,
      copies: [root * (1 - copy), root * copy], generations: [1, 0], host: 1, material: 1, glass: null,
      lens: {scale: 1, blur: 0, amount: -0.001, height: 0},
    };
  }
}
