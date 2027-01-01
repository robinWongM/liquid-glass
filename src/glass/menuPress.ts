import {fma64} from './math.js';
import {Flex} from './motion/flex.js';
import {advanceFluid, fluidSpring, type FluidSpring} from './motion/spring.ts';
import type {Platform} from './platform/types.ts';

type Rect = {x: number; y: number; w: number; h: number};
export type PressScale = [number, number];

export function menuSourceContact(button: Rect, dpr: number, platform: Platform,
    down: number[], began: number) {
  const gate = platform.pressGate?.menuCovered;
  if (!platform.flex.buttonFluid || gate === undefined) return;
  const unit = 1 / dpr;
  const origin = [button.x, button.y].map(x => Math.round(x * dpr) * unit);
  const size = [button.w, button.h].map((x, i) => origin[i] + Math.round(x * dpr) * unit - origin[i]);
  const local = (point: number[]) => point.map((v, i) => v - origin[i]);
  if (local(down).some((v, i) => Math.trunc(v) < 0 || Math.trunc(v) >= size[i])) return;
  const lift = new MenuPressLift(button, dpr, platform, down);
  let observed = 0, frame = 0, epoch = 0, age = 0, shift = 0;
  let firstMove = false, wasStopped = false, shiftOrigin: number | undefined;
  let motionTime: number | undefined;
  lift.sample(0, 0);
  function update(now: number) {
    const end = Math.max(observed, Math.round((now - began) * 60));
    const count = Math.min(60, end - observed);
    observed = end;
    for (let i = 0; i < count; i++) {
      if (firstMove && lift.stopped) {
        motionTime = 0;
        lift.restart();
        epoch = frame;
      }
      frame++;
      age = Math.max(0, 2 * Math.floor((frame - epoch - 2) / 2));
      if (shiftOrigin !== undefined) shift = Math.max(0, age - shiftOrigin);
      if ((frame - epoch) % 2 === 0) {
        wasStopped = lift.stopped;
        if (motionTime !== undefined && age > 0)
          for (let j = 0; j < 10; j++) motionTime += 1 / 300;
      }
      const sample = lift.sample(frame / 60, motionTime ?? age / 60, true, motionTime ?? shift / 60);
      if (firstMove) {
        if (!epoch && sample?.atRest) {
          lift.restart();
          epoch = frame - 1;
          age = 0;
        }
        shiftOrigin = epoch ? 0 : age + 4;
        firstMove = false;
      }
    }
  }
  return {
    glow: lift.glow,
    move(point: number[], now: number) {
      update(now);
      firstMove = shiftOrigin === undefined;
      lift.move(point);
    },
    release(now: number) {
      if (now - began < gate) return;
      update(now);
      const committed = lift.stopped && !lift.translating ? undefined
        : {scale: lift.scale, translation: lift.translation};
      const advance = lift.release(age / 60, shift / 60);
      const pending = Math.max(0, frame - epoch - 2 - age);
      const queued = epoch > 0 && motionTime === undefined;
      const wait = !queued && wasStopped && lift.stopped && lift.translating ? 1 / 60 : 0;
      const pose = (steps: number, fresh: number) =>
        advance(age / 60 + steps, fresh, shift / 60 + steps);
      const origin = pose(pending / 60, 0), first = pose((pending + 1) / 60, 0);
      return Object.assign((elapsed: number) => {
        if (elapsed <= 0) return {...origin, committed};
        if (Math.round(elapsed * 60) <= 2) return first;
        return pose(elapsed + (pending + 3) / 60, Math.max(0, elapsed - wait));
      }, {estimated: true});
    },
  };
}

export function menuWindowDelay(profile: Platform['menuNestedTiming'], down: number,
    display: unknown, contact: number) {
  if (!profile || typeof display !== 'number' || !Number.isFinite(display) || display > down) return;
  const {frameMs, fingerWaitMs, postOffsetMs, phaseMs} = profile;
  const began = (down + contact) / 2 + postOffsetMs;
  const elapsed = Math.ceil((began - display + fingerWaitMs) / frameMs) * frameMs;
  return display + elapsed + phaseMs - down;
}

export function menuContinuationDelay(profile: Platform['menuNestedTiming'], passes: number,
    elapsedMs: number, estimateMs?: number) {
  if (!profile) return 0;
  const status = estimateMs ?? Math.ceil(profile.fingerWaitMs / profile.frameMs) * profile.frameMs;
  if (elapsedMs >= status) return undefined;
  const lists = profile.listsMs[passes - 2];
  return Math.max(status - elapsedMs, lists + profile.deliveryMs);
}

export function menuUpdatePasses<T>(before: readonly {part: T}[], after: readonly {part: T}[]) {
  if (after.length <= 1) return 1;
  const prior = new Set(before.map(row => row.part));
  const kept = after.reduce((n, row) => n + Number(prior.has(row.part)), 0);
  return 1 + Number(kept < prior.size) + Number(kept < after.length);
}

export class MenuPressClock {
  private media: number;
  private graph: number;
  private phase = 0;
  private start = 0;
  age = 0;

  constructor(media = 0, graph = 0) {
    this.media = media;
    this.graph = graph;
  }

  restart() { return new MenuPressClock(this.media, this.graph); }

  render(stamp: number) {
    const last = !this.media || this.media > stamp ? stamp - .000001 : this.media;
    this.media = stamp;
    const now = this.graph + (stamp - last);
    if (now <= this.graph) return;
    this.graph = now;
    if (this.phase < 2) {
      this.start = now;
      this.phase++;
      return;
    }
    if (this.phase === 2) {
      if (now - this.start > 2 / 60) this.start = now - 2 / 60;
      this.phase++;
    }
    this.age = now - this.start;
  }
}

export function menuScaleFinished(delta: number, velocity: number, response: number, damping: number) {
  const omega = 2 * Math.PI / response;
  const v = velocity * (damping * (omega + omega) / (omega * omega));
  return delta * delta + v * v < .001 ** 2;
}

function idle(s: FluidSpring) {
  return s.velocity[0] === 0 && s.force[0] === 0;
}

function nearTarget(s: FluidSpring) {
  const {response, dampingFraction} = s.settings;
  return menuScaleFinished(s.target[0] - s.offset[0], s.velocity[0], response, dampingFraction);
}

function sampleScalar(s: FluidSpring, age: number, target: number, deferTarget: boolean, origin = 0) {
  const changed = s.target[0] !== target;
  if (!deferTarget) s.target[0] = target;
  const advanced = age > s.time;
  const next = advanceFluid(s, age);
  const reached = (!deferTarget || advanced) && nearTarget(next);
  const slow = advanced && Math.max(next.velocity[0] ** 2, next.force[0] ** 2) <= .0036;
  const bound = (.01 * (next.target[0] - origin)) ** 2;
  if (reached || (slow && (bound === 0 || (next.target[0] - next.offset[0]) ** 2 <= bound))) {
    next.offset[0] = next.target[0];
    next.velocity[0] = next.force[0] = 0;
  }
  if (changed) {
    next.target[0] = target;
    next.time = age;
  }
  return next;
}

export class MenuPressLift {
  private readonly flex: Flex;
  private readonly origin: number[];
  private readonly size: number[];
  private readonly axes: FluidSpring[];
  private shift?: FluidSpring[];
  private view?: PressScale;

  constructor(box: Rect, dpr: number, platform: Platform, down?: number[]) {
    const p = 1 / dpr;
    this.origin = [box.x, box.y].map(v => Math.floor(v * dpr + .5 + dpr / 64) * p);
    this.size = [box.w, box.h].map((v, i) =>
      this.origin[i] + Math.max(1, Math.round(v * dpr)) * p - this.origin[i]);
    this.flex = new Flex(this.size, dpr, undefined, platform, true);
    const local = (p: number[]) => p.map((x, i) => x - this.origin[i]);
    if (down) this.flex.down(local(down), 0, local(down.map(Math.trunc)), this.origin);
    else this.flex.down(this.size.map(v => v / 2), 0, null);
    const {trackingResponse: response, trackingDamping: dampingFraction} = this.flex.spec.behavior;
    this.axes = this.size.map(() => fluidSpring([0], [0], {response, dampingFraction, blendDuration: 0}));
  }

  move(point: number[]) {
    const flex = this.flex;
    const scale = this.scale;
    for (let i = 0; i < 2; i++) flex.channels[i].value = scale[i];
    flex.translation = this.translation;
    flex.move(point.map((x, i) => x - this.origin[i]));
    this.shift ??= this.axes.map(s => fluidSpring([0], [0], s.settings));
  }

  get glow() {
    const {big, little} = this.flex.glowOpacity();
    return Math.max(big, little);
  }

  get translation() { return this.shift?.map(s => s.offset[0]) ?? [0, 0]; }

  sample(time: number, age: number, main = true, shiftAge = age) {
    if (this.view) {
      for (let i = 0; i < 2; i++) this.axes[i] = advanceFluid(this.axes[i], age);
      if (main) this.view = this.scale;
      return;
    }
    const center = this.size.map((size, i) => {
      const h = size / 2, scale = 1 + this.axes[i].offset[0];
      return fma64(scale, h, this.origin[i] + (h - h * scale) + (this.shift?.[i].offset[0] ?? 0));
    });
    this.flex.sampleCenter(center, time);
    const targets = this.flex.targets();
    const defer = !!this.shift && (!this.stopped || this.translating);
    this.render(age, shiftAge, targets, defer);
    return {center, targets, atRest: this.axes.every(idle)};
  }

  render(age: number, shiftAge = age, targets?: number[], defer = true) {
    for (let i = 0; i < 2; i++) {
      const axis = this.axes[i], shift = this.shift?.[i];
      this.axes[i] = sampleScalar(axis, age, targets ? targets[i] - 1 : axis.target[0], defer);
      if (this.shift && shift)
        this.shift[i] = sampleScalar(shift, shiftAge, targets ? targets[i + 2] : shift.target[0], defer);
    }
  }

  get stopped() { return this.retired.every(Boolean); }
  get translating() { return this.shift?.some(s => !idle(s)) ?? false; }
  get retired() { return this.axes.map(s => idle(s) && nearTarget(s)); }

  restart() {
    for (const s of this.axes) s.time = 0;
  }

  release(age: number, shiftAge = age) {
    const {releaseResponse: response, releaseDamping: dampingFraction} = this.flex.spec.behavior;
    const settings = {response, dampingFraction, blendDuration: 0};
    const states = [...this.axes, ...(this.shift ?? [])];
    const retired = [...this.retired, ...(this.shift?.map(idle) ?? [])];
    const clock = (i: number, scale: number, shift: number) => i < 2 ? scale : shift;
    let axes = states.map((s, i) => ({
      ...s, time: retired[i] ? 0 : clock(i, age, shiftAge), target: [0], settings,
      offset: nearTarget(s) ? [...s.target] : [...s.offset],
    }));
    const origin = axes.map((s, i) => retired[i] ? s.offset[0] : 0);
    return (next: number, restarted = next, moved = next) => {
      axes = axes.map((s, i) => sampleScalar(s, retired[i] ? restarted : clock(i, next, moved), 0, false, origin[i]));
      return {
        scale: [1 + axes[0].offset[0], 1 + axes[1].offset[0]] as PressScale,
        translation: [axes[2]?.offset[0] ?? 0, axes[3]?.offset[0] ?? 0],
      };
    };
  }

  detach() {
    this.view ??= this.residual();
  }

  get detached() { return this.view !== undefined; }
  get anchor() { return this.view ?? this.scale; }
  private residual(): PressScale {
    const value = (s: FluidSpring) => 1 + s.offset[0] - s.target[0];
    return [value(this.axes[0]), value(this.axes[1])];
  }

  get scale(): PressScale {
    return this.detached ? this.residual() : [1 + this.axes[0].offset[0], 1 + this.axes[1].offset[0]];
  }
}

export class MenuPressDisplay {
  private readonly host = new MenuPressClock();
  private returning = false;
  private asyncOnly = false;
  private removing = false;
  private previous: number;
  private readonly origin: number;
  private slot = 0;
  private readonly ready: number;
  private readonly began: number;
  private prior?: PressScale;
  private readonly lift: MenuPressLift;

  constructor(lift: MenuPressLift, began: number, display: number,
      activity?: {lastFrame?: number; layout: number}) {
    this.lift = lift;
    this.began = began;
    this.ready = activity && (activity.lastFrame === undefined || began - activity.lastFrame >= 1.5 / 60)
      ? began + activity.layout : -Infinity;
    this.previous = this.origin = display;
    this.host.render(Math.max(began, display + .000001));
    lift.sample(began, this.host.age);
  }

  remove() { this.removing = true; }

  release(touch?: number) {
    if (this.prior && !this.lift.detached && touch !== undefined && touch >= this.began && touch < this.previous)
      return {scale: this.prior, anchor: this.prior};
    return this.lift;
  }

  tick(display: number) {
    if (display <= this.previous) return;
    const slot = Math.floor((display - this.origin + .001) * 60);
    if (slot <= this.slot) return;
    this.slot = slot;
    const stamp = this.origin + slot / 60;
    if (display > stamp + .001) display = stamp;
    this.prior = this.lift.scale;
    const main = !this.asyncOnly;
    if (!main) {
      this.host.render(display);
    } else if (this.returning && display - this.previous < 1.5 / 60) {
      this.returning = false;
    } else if (this.previous >= this.ready) {
      this.host.render(this.previous);
      this.returning = true;
      this.asyncOnly = this.lift.detached;
    }
    this.lift.sample(display, this.host.age, main);
    if (this.removing) {
      this.lift.detach();
      this.removing = false;
    }
    this.previous = display;
  }
}

function menuPreview(b: Rect, [sx, sy]: PressScale, dpr: number, [wScale, hScale]: PressScale) {
  const p = 1 / dpr;
  const edge = (v: number) => Math.floor(v * dpr + .5 + dpr / 64);
  const round = (v: number) => Math.sign(v) * Math.round(Math.abs(v * dpr)) / dpr;
  const x = edge(b.x), y = edge(b.y);
  const w = (x + Math.round(b.w * dpr)) * p - x * p;
  const h = (y + Math.round(b.h * dpr)) * p - y * p;
  const width = round(w * wScale), height = Math.max(1, Math.floor(h * hScale * dpr) / dpr);
  const cx = x * p + w * .5 - (w * sx - w) * .5;
  const cy = y * p + h * .5 - (h * sy - h) * .5;
  return {x: round(cx - width * .5), y: round(cy - height * .5), w: width, h: height};
}

export function menuTrackingOrigin(b: Rect, [sx, sy]: PressScale, dpr: number, panel: Rect): [number, number] {
  function axis(start: number, length: number, scale: number, edge: number, size: number) {
    if (!(size > 0)) return edge;
    const unit = 1 / dpr;
    const origin = Math.floor(start * dpr + .5 + dpr / 64) * unit;
    const w = origin + Math.round(length * dpr) * unit - origin;
    const local = w * .5 - (w * scale - w) * .5;
    const anchor = Math.max(0, Math.min(1, (origin + local - edge) / size));
    const position = edge + size * .5 + size * (anchor - .5);
    return position - size * anchor;
  }
  return [axis(b.x, b.w, sx, panel.x, panel.w), axis(b.y, b.h, sy, panel.y, panel.h)];
}

export function pressedMenuOrigin(b: Rect, scale: number | PressScale, dpr: number, width: number, height: number, align: number, up: boolean, preview?: PressScale) {
  const view: PressScale = typeof scale === 'number' ? [scale, scale] : scale;
  const p = menuPreview(b, view, dpr, preview ?? view);
  const round = (v: number) => Math.sign(v) * Math.round(Math.abs(v * dpr)) / dpr;
  return {
    x: round(p.x + p.w * align - width * align),
    y: round(up ? p.y + p.h - height : p.y),
  };
}
