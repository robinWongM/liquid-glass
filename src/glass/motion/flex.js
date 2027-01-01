
import {IOS26_5} from '../platform/ios26_5.ts';
import {fma64} from '../math.js';
import {advanceFluid, fluidSpring} from './spring.ts';
const lerp = (p, a, b) => (1 - p) * a + p * b;
const deformed = (x, y) => Math.max(Math.abs(x - 1), Math.abs(y - 1)) > .001;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const by = (v, t) => typeof v === 'number' ? v : lerp(t, v[0], v[1]);
const behavior = (b, t) => ({trackingResponse: by(b.trackingResponse, t), trackingDamping: by(b.trackingDamping, t), releaseResponse: by(b.releaseResponse, t), releaseDamping: by(b.releaseDamping, t)});

function specification([w, h], variant, F, button = false) {
  const R = F.regular, long = Math.max(w, h), small = long < R.ultraSmall, edge = (v, [a, b]) => clamp01((v - a) / (b - a)), p = edge(Math.min(w, h), R.edges);
  if (variant === 'lens') {
    const L = F.lens, t = edge(Math.min(w, h), L.edges);
    return {long, lift: 0, scaleDistance: 0, movement: by(L.movement, t), movementMin: by(L.movementMin, t), movementMax: by(L.movementMax, t), normalization: by(L.normalization, t), glow: {big: 0, little: 0}, alongVelocity: !!L.alongVelocity, drift: L.drift ?? 0.2,
      behavior: behavior(L.behavior, t)};
  }
  const movement = {movementMin: R.movement.min, movementMax: R.movement.max, normalization: R.movement.normalization};
  if (variant === 'menu') { const M = F.menu; return {long, lift: M.lift, scaleDistance: M.scaleDistance, movement: M.movement, ...movement, glow: M.glow, behavior: behavior(M.behavior, 0)}; }
  if (button) Object.assign(movement, F.buttonFluid);
  return {
    long, lift: small ? R.lift.small : lerp(p, ...R.lift.range), scaleDistance: small ? R.scaleDistance.small : lerp(p, ...R.scaleDistance.range), movement: R.movement.points, ...movement,
    behavior: behavior(R.behavior, small ? 0 : edge(long, R.edges)),
  };
}

const ema = (was, v, k) => (was ? v.map((x, i) => x * k + was[i] * (1 - k)) : v);

function softLimit(v, lower, upper) {
  const extension = (upper - lower) / 3;
  if (v < lower) { const edge = lower - extension, width = lower - edge; return edge + width * (Math.tanh(((v - edge) / width) * 0.55 - 0.55) + 1); }
  if (v > upper) { const width = upper + extension - upper; return upper + width * Math.tanh(((v - upper) / width) * 0.55); }
  return v;
}
const movementRange = (d, points, min, max) => [Math.max(min, (d - points) / d), Math.min((d + points) / d, max)];

const menuDisplay = 1 / 60;
const menuDispatch = .00075;

function step(s, dt) {
  if (dt <= 0 || (s.value === s.target && s.velocity === 0)) return;
  const omega = (2 * Math.PI) / s.response, a = omega * s.damping, u = s.value - s.target, e = Math.exp(-a * dt);
  if (s.damping >= 1) {
    const r = Math.sqrt(Math.max(0, a * a - omega * omega));
    if (r < 1e-9) { const c = s.velocity + a * u; s.value = s.target + (u + c * dt) * e; s.velocity = (s.velocity - a * c * dt) * e; }
    else { const r1 = -a + r, r2 = -a - r, c2 = (s.velocity - r1 * u) / (r2 - r1), c1 = u - c2; s.value = s.target + c1 * Math.exp(r1 * dt) + c2 * Math.exp(r2 * dt); s.velocity = c1 * r1 * Math.exp(r1 * dt) + c2 * r2 * Math.exp(r2 * dt); }
  } else {
    const b = Math.sqrt(omega * omega - a * a), sin = Math.sin(dt * b), cos = Math.cos(dt * b), v = (s.velocity + a * u) / b, f = cos * u + sin * v;
    s.value = s.target + e * f;
    s.velocity = e * (b * (cos * v) - b * (u * sin)) - e * (f * a);
  }
  const d = s.target - s.value, w = s.velocity * ((2 * s.damping) / omega);
  if (d * d + w * w <= 1e-6) { s.value = s.target; s.velocity = 0; }
}

export function critical(s, dt, gone = 0) {
  if (dt <= 0 || (s.value === s.target && s.velocity === 0)) return;
  const a = (2 * Math.PI) / s.response, u = s.value - s.target, c = s.velocity + a * u, e = Math.exp(-a * dt);
  s.value = s.target + (u + c * dt) * e;
  s.velocity = (s.velocity - a * c * dt) * e;
  const d = s.target - s.value, w = s.velocity * (2 / a);
  if (d * d + w * w <= 1e-6 || (gone > 0 && s.target === 0 && s.value < gone)) { s.value = s.target; s.velocity = 0; }
}
const scalar = (value, response = 0.1) => ({value, velocity: 0, target: value, response});

function glowPointStep(g, dt, T) {
  const d = g.driver;
  if (!d || dt <= 0) return;
  const r = {value: d.response, velocity: d.responseVelocity, target: T.response, response: T.smoothing};
  critical(r, dt);
  d.response = r.value;
  d.responseVelocity = r.velocity;
  const a = (2 * Math.PI) / Math.max(d.response, T.response), e = Math.exp(-a * dt);
  g.point = g.point.map((v, i) => {
    const u = v - g.target[i], b = d.velocity[i] + a * u;
    d.velocity[i] = (b - a * (u + b * dt)) * e;
    return g.target[i] + (u + b * dt) * e;
  });
  const weight = (2 * T.response) / (2 * Math.PI), pixel = (1 / g.deviceScale) ** 2;
  if (g.point.every((v, i) => (g.target[i] - v) ** 2 + (d.velocity[i] * weight) ** 2 <= pixel)) { g.point = [...g.target]; g.driver = null; }
}
const retarget = (s, target, response) => Object.assign(s, {target, response});

function glowOpacity([w, h], R) {
  if (Math.max(w, h) < R.ultraSmall) return {...R.glow.small};
  const t = clamp01((Math.min(w, h) - R.edges[0]) / (R.edges[1] - R.edges[0]));
  return {big: lerp(t, ...R.glow.big), little: lerp(t, ...R.glow.little)};
}

export class Flex {
  /** @param {number[]} size @param {number} [deviceScale] @param {'menu' | 'lens'} [variant] @param {import('../platform/types.ts').Platform} [platform] @param {boolean} [useFluid] */
  constructor(size, deviceScale = 3, variant = undefined, platform = IOS26_5, useFluid = false) {
    this.size = size;
    this.deviceScale = deviceScale;
    this.variant = variant;
    this.F = platform.flex;
    this.spec = specification(size, variant, this.F, useFluid);
    this.glow = null;
    this.active = false;
    this.channels = [1, 1, 0, 0].map((value) => ({value, velocity: 0, target: value, response: 1, damping: 1}));
    this.time = null;
    this.translation = [0, 0];
    if (useFluid) this.fluid = {elapsed: 0, spring: null};
  }

  resize(size) {
    if (size[0] === this.size[0] && size[1] === this.size[1]) return;
    this.size = size;
    this.spec = specification(size, this.variant, this.F, !!this.fluid);
  }

  get idle() { return !this.active && this.channels.every((c) => c.value === c.target && c.velocity === 0); }
  get settled() {
    const glow = this.glow;
    return (!this.pulse || (this.pulse.value === this.pulse.target && !this.pulse.velocity))
      && this.channels.every((c) => c.value === c.target && c.velocity === 0)
      && (!glow || (!glow.driver && [glow.big, glow.little, glow.scale].every((c) => c.value === c.target && c.velocity === 0)));
  }

  /** @param {number[]} point @param {number} seconds @param {number[] | null} [gestureStart] @param {number[]} [layout] @param {import('../renderer').GlassMotion['menuTrack']} [track] */
  down(point, seconds, gestureStart = this.variant ? null : point.map(Math.trunc), layout, track) {
    if (this.active) return;
    if (this.fluid) this.fluid.catchUp = this.fluid.delay = 0;
    this.glowTime = seconds - 0.4 / 60.06;
    if (this.idle) this.resume = true;
    this.gesture = gestureStart !== null;
    this.layout = layout;
    this.menuWake = this.menuEpoch = undefined;
    this.pendingDrag = undefined;
    this.track = this.variant === 'menu' && this.F.menuPulse ? track : undefined;
    if (this.track) {
      this.menuDown = seconds;
      this.track.takePose = undefined;
      this.track.running = false;
      const {response, damping} = this.F.menuPulse;
      this.pulse = {...scalar(0, response), damping};
    }
    const local = this.location(point);
    this.active = true;
    this.initial = gestureStart ?? point;
    this.initialLocal = local;
    this.raw = [0, 0];
    this.internal = [0, 0];
    this.integrator = {};
    const clamped = local.map((v, i) => Math.max(0, Math.min(this.size[i], Math.floor(v)))), {big} = this.glowOpacity();
    const G = this.F.glow;
    this.glow = {big: retarget(this.glow?.big ?? scalar(0), big, G.response), little: scalar(0), scale: scalar(1, G.scaleResponse), point: clamped, target: clamped, driver: null, tracking: false, dissipated: false, deviceScale: this.deviceScale};
    retarget(this.glow.little, this.glowOpacity().little, G.response);
  }

  hush() { retarget(this.glow.little, 0, this.F.glow.response); this.glow.hushed = true; }

  glowOpacity() { return this.spec.glow ?? glowOpacity(this.size, this.F.regular); }

  local(point, layout = this.layout) {
    if (this.pulse) return point;
    if (layout && this.gesture) {
      const sx = this.channels[0].value, sy = this.channels[1].value;
      const inv = 1 / (sx * sy);
      return point.map((v, i) => {
        const k = (i ? sx : sy) * inv;
        const offset = this.translation[i] + this.size[i] * .5 * (1 - (i ? sy : sx));
        return fma64(v + layout[i], k, -(layout[i] + offset) * k);
      });
    }
    return point.map((v, i) => (v - this.size[i] / 2 - this.translation[i]) / this.channels[i].value + this.size[i] / 2);
  }

  location(point, layout = this.layout) {
    const local = this.local(point, layout);
    return this.gesture ? local.map(Math.trunc) : local;
  }

  menuDragTime(seconds) {
    if (this.menuEpoch === undefined) {
      const moveLag = .0008, downLag = .0012;
      const held = seconds - this.menuDown;
      const late = held - Math.round(held / menuDisplay) * menuDisplay;
      const adjust = held >= menuDisplay && late > 0 && late < menuDisplay / 4
        ? late + Math.min(1, late / moveLag) * (downLag - moveLag) : 0;
      this.menuEpoch = seconds - adjust;
      return this.menuEpoch - moveLag;
    }
    const tick = this.menuEpoch + Math.round((seconds - this.menuEpoch) / menuDisplay) * menuDisplay;
    return Math.min(seconds, tick) - menuDispatch;
  }

  applyMenuDrag() {
    const drag = this.pendingDrag;
    if (!drag) return;
    this.pendingDrag = undefined;
    this.raw = drag.raw;
    this.internal = drag.internal;
    this.pulse.target = this.raw[1];
    this.retarget();
  }

  move(point, origin = this.initial, seconds = this.glowTime, layout = this.layout) {
    if (!this.active) return;
    const at = this.pulse && this.menuDragTime(seconds);
    if (this.gesture && seconds > this.glowTime && this.settled) {
      this.glowTime = seconds;
      if (this.pulse) this.menuWake = at;
    }
    const p = this.location(point, layout), start = this.local(origin, layout);
    const inside = p.map((v, i) => Math.max(0, Math.min(this.size[i], v)));
    const clamped = this.gesture ? inside : inside.map(Math.floor);
    if (this.pulse && this.glow.hushed) {
      this.glow.missed ??= p.some((v, i) => v < 0 || v >= this.size[i]);
      if (this.glow.missed) return;
      this.initial = point.map((v, i) => Math.trunc(v + layout[i]) - layout[i]);
      this.initialLocal = inside;
      this.glow.point = this.glow.target = clamped;
      this.glow.hushed = false;
      retarget(this.glow.little, this.glowOpacity().little, this.F.glow.response);
      return;
    }
    const raw = p.map((v, i) => v - start[i]);
    const internal = inside.map((v, i) => v - this.initialLocal[i]);
    if (this.pulse) {
      this.pendingDrag = {raw, internal, at};
      if (this.menuWake !== undefined || this.time === null || at - this.time < menuDisplay / 2) this.applyMenuDrag();
    } else {
      this.raw = raw;
      this.internal = internal;
    }
    const glow = this.glow, G = this.F.glow;
    if (glow.hushed && (this.raw[0] || this.raw[1])) { glow.hushed = false; retarget(glow.little, this.glowOpacity().little, G.response); }
    if (clamped.every((v, i) => Math.abs(v - glow.target[i]) <= 1 / this.deviceScale) && !glow.driver) { glow.point = clamped; glow.target = clamped; }
    else {
      glow.target = clamped;
      glow.driver ??= {response: glow.tracking ? G.tracking.response : G.tracking.first, responseVelocity: 0, velocity: [0, 0]};
      glow.tracking = true;
    }
    if (!glow.dissipated && Math.hypot(p[0] - this.initialLocal[0], p[1] - this.initialLocal[1]) > G.dissipation.distance) {
      glow.dissipated = true;
      retarget(glow.little, this.glowOpacity().little * G.dissipation.little, G.dissipation.response);
      retarget(glow.scale, G.dissipation.scale, G.dissipation.response);
    }
  }

  up(seconds) {
    if (!this.active) return;
    if (this.fluid) {
      const [sx, sy, dx, dy] = this.channels;
      const moving = (this.raw[0] || this.raw[1]) && (dx.velocity || dy.velocity);
      const interval = moving ? 2 / 60 : 0;
      this.fluid.catchUp = sx.velocity || sy.velocity ? interval : 0;
      this.fluid.delay = interval - this.fluid.catchUp;
    }
    const rest = !this.track && this.channels.every((c) => c.value === c.target && c.velocity === 0);
    let lift = seconds;
    if (this.pulse) {
      this.applyMenuDrag();
      this.time = this.menuWake ?? this.time;
      this.menuWake = undefined;
      if (this.time !== null) {
        const age = (this.menuEpoch === undefined ? seconds : this.menuDragTime(seconds)) - this.time;
        if (Math.abs(age) < 1.5 * menuDisplay) lift = this.time + (age < menuDisplay / 2 ? 0 : menuDisplay);
        if (lift > this.time) {
          this.retarget();
          step(this.pulse, lift - this.time);
        }
      }
    }
    if (this.time !== null) {
      if (this.fluid) this.advanceShape(lift - this.time);
      else for (const c of this.channels) step(c, lift - this.time);
    }
    this.time = lift;
    const glow = this.glow;
    if (glow && this.glowTime !== undefined && seconds > this.glowTime) {
      const own = seconds - this.glowTime;
      for (const c of [glow.big, glow.little, glow.scale]) critical(c, own);
      glowPointStep(glow, own, this.F.glow.tracking);
      this.glowTime = seconds;
    }
    if (this.pulse) {
      this.track.running = this.pulse.target !== this.pulse.value || this.pulse.velocity !== 0;
      const track = this.track;
      track.takePose = () => {
        const pose = {scale: this.issuedScale ?? [1, 1], translation: this.translation};
        track.takePose = undefined;
        track.running = false;
        this.track = undefined;
        this.channels.forEach((c, i) => Object.assign(c, {value: i < 2 ? 1 : 0, velocity: 0}));
        this.translation = [0, 0];
        this.issuedScale = [1, 1];
        return pose;
      };
      this.pulse = undefined;
    }
    this.resume = this.lead = rest;
    this.active = false;
    this.retarget();
    const G = this.F.glow;
    retarget(this.glow.big, 0, G.release);
    retarget(this.glow.little, 0, G.release);
    retarget(this.glow.scale, G.releaseScale, G.scaleResponse);
  }

  sampleCenter(center, time, continuing = false) {
    const was = this.integrator, gap = was.last === undefined ? null : time - was.last;
    if (gap !== null && gap < 0.0001) return;
    const stale = gap !== null && (this.skipped
      ? continuing ? gap > .05 + 1e-9 : gap >= .05 - 1e-9
      : gap > .05);
    const k = this.F.integrator, start = stale ? {} : was, position = ema(start.position, center, k);
    if (start.last === undefined) { this.integrator = {position, last: time, velocity: [0, 0], acceleration: [0, 0]}; return; }
    const velocity = ema(start.velocityFilter, position.map((v, i) => (v - start.position[i]) / gap), k);
    const speed = this.spec.alongVelocity ? Math.abs : (v) => v;
    const acceleration = ema(start.accelerationFilter, velocity.map((v, i) => (speed(v) - speed(start.velocity[i])) / gap), k);
    this.integrator = {position, last: time, velocity, velocityFilter: velocity, accelerationFilter: acceleration, acceleration};
  }

  menuTargets() {
    const [w, h] = this.size, m = this.F.menuPulse;
    const [x, y] = this.raw.map((r, i) => {
      const inside = Math.abs(this.internal[i]);
      return r === 0 ? 0 : (Math.abs(r) - inside + inside / this.size[i] * m.inside) / this.spec.scaleDistance;
    });
    const sign = 1 - 2 * this.track.anchor[1], v = sign * this.pulse.velocity / m.normalization;
    const sx = (1 + x - y) * lerp(v, 1, (w - m.width) / w);
    const stretch = lerp(v, 1, (h + m.height) / h);
    const sy = (1 - x + y) * stretch;
    return [softLimit(sx, .9, 1.1), softLimit(sy, .9, 1.1), x * Math.sign(this.raw[0]) * w,
      y * Math.sign(this.raw[1]) * h - sign * m.drift * h * (1 - stretch)];
  }

  targets() {
    if (!this.active) return [1, 1, 0, 0];
    if (this.pulse) return this.menuTargets();
    const [w, h] = this.size, {long, lift, scaleDistance} = this.spec;
    let sx = (long + lift) / long, sy = sx, dx = 0, dy = 0;
    const [rx, ry] = this.raw, [ix, iy] = this.internal;
    if (scaleDistance > 0 && rx !== 0) { const a = Math.abs(ix) / (scaleDistance * 4) + (Math.abs(rx) - Math.abs(ix)) / scaleDistance; sy -= a; sx += a; dx = a * Math.sign(rx) * w; }
    if (scaleDistance > 0 && ry !== 0) { const a = Math.abs(iy) / (scaleDistance * 4) + (Math.abs(ry) - Math.abs(iy)) / scaleDistance; sx -= a; sy += a; dy = a * Math.sign(ry) * h; }
    const {movement, movementMin, movementMax, normalization} = this.spec;
    const along = this.spec.alongVelocity ? (this.integrator.velocity ?? [0, 0]).map((v) => (v < 0 ? -1 : 1)) : [1, 1];
    const [ax, ay] = (this.integrator.acceleration ?? [0, 0]).map((v) => v / normalization), [lx, ux] = movementRange(w, movement, movementMin, movementMax), [ly, uy] = movementRange(h, movement, movementMin, movementMax);
    const drift = this.spec.drift ?? 0.2;
    if (ax !== 0) { const own = softLimit(lerp(ax, 1, ux), lx, ux); sx += own - 1; dx += (1 - own) * drift * w * along[0]; sy += softLimit(lerp(ax, 1, ly), ly, uy) - 1; }
    if (ay !== 0) { const own = softLimit(lerp(ay, 1, uy), ly, uy); sy += own - 1; dy += (1 - own) * drift * h * along[1]; sx += softLimit(lerp(ay, 1, lx), lx, ux) - 1; }
    return [sx, sy, dx, dy];
  }

  retarget() {
    const b = this.spec.behavior, response = this.active ? b.trackingResponse : b.releaseResponse, damping = this.active ? b.trackingDamping : b.releaseDamping;
    this.targets().forEach((target, i) => {
      const c = this.channels[i];
      if (c.target === target) return;
      if (this.track) c.velocity += this.F.menuPulse.impulse * (2 * Math.PI / response) ** 2 * (target - c.target);
      Object.assign(c, {target, response, damping});
    });
  }

  /** @param {number} seconds @param {number[]} center @param {number[] | null} [outer] @param {boolean} [passive] @param {boolean} [continuing] */
  frame(seconds, center, outer = null, passive = false, continuing = false) {
    let dt = this.resume || this.time === null ? 0 : seconds - this.time;
    if (this.menuWake !== undefined) {
      const elapsed = seconds - this.menuWake;
      if (elapsed < menuDisplay / 2) dt = 0;
      else if (this.time === null || this.menuWake - this.time > menuDisplay / 2) dt = elapsed;
      this.menuWake = undefined;
    }
    const tick = !this.resume && seconds !== this.time;
    const lead = this.lead && tick ? 0.4 / 60.06 : 0;
    if (tick) this.lead = false;
    this.resume = false;
    if (this.pendingDrag && seconds - this.pendingDrag.at >= menuDisplay / 2) this.applyMenuDrag();
    if (this.pulse && dt > 0) {
      this.retarget();
      step(this.pulse, dt);
    }
    if (this.fluid) this.advanceShape(dt + lead);
    else for (const c of this.channels) step(c, dt + lead);
    if (this.pendingDrag) this.applyMenuDrag();
    const glow = this.glow;
    if (glow && (this.glowTime === undefined || seconds >= this.glowTime)) {
      const own = seconds - (this.glowTime ?? seconds);
      this.glowTime = seconds;
      for (const c of [glow.big, glow.little, glow.scale]) critical(c, own, c === glow.scale || this.active || this.variant ? 0 : this.F.glow.gone);
      glowPointStep(glow, own, this.F.glow.tracking);
    }
    this.time = seconds;
    const issued = this.issuedScale ?? [1, 1];
    let [sx, sy, dx, dy] = this.channels.map((c) => c.value);
    const sample = !passive || deformed(sx, sy) !== deformed(issued[0], issued[1]);
    if (this.active && sample && !this.pulse) this.sampleCenter(center.map((v, i) => v + this.translation[i] * (outer ? issued[i] * outer[i] : 1)), 1 + seconds, continuing);
    this.skipped = !sample;
    if (!this.pulse) this.retarget();
    if (this.track) {
      if (!deformed(sx, sy) && Math.max(Math.abs(dx), Math.abs(dy)) <= .1) {
        sx = sy = 1; dx = dy = 0;
      }
      dx = sx * dx + (.5 - this.track.anchor[0]) * (sx - 1) * this.size[0];
      dy = sy * dy + (.5 - this.track.anchor[1]) * (sy - 1) * this.size[1];
      if (!this.active && this.idle) this.track.running = false;
    }
    this.translation = [dx, dy];
    this.issuedScale = [sx, sy];
    if (!this.shown) this.firstShown = seconds;
    const shown = glow && (glow.big.value > 0 || glow.little.value > 0) ? {first: seconds === this.firstShown, big: glow.big.value, little: glow.little.value, scale: glow.scale.value, position: glow.point, side: Math.min(Math.min(...this.size) * this.F.glow.side.times, this.F.glow.side.max)} : null;
    this.shown = !!shown;
    return {scale: [sx, sy], translation: this.translation, glow: shown};
  }

  advanceShape(dt) {
    if (dt <= 0 || this.channels.every(c => c.value === c.target && c.velocity === 0)) return;
    const b = this.spec.behavior;
    const response = this.active ? b.trackingResponse : b.releaseResponse;
    const dampingFraction = this.active ? b.trackingDamping : b.releaseDamping;
    const settings = {response, dampingFraction, blendDuration: 0};
    const targets = this.channels.map(c => c.target);
    const state = this.fluid;
    let s = state.spring ?? fluidSpring(this.channels.map(c => c.value), targets, settings);
    s.settings = settings;
    if (dt > 1) dt = 1 / 60;
    if (!this.active && state.catchUp) {
      dt += state.catchUp;
      state.catchUp = 0;
    }
    if (!this.active && state.delay) {
      const held = Math.min(state.delay, dt);
      s.target = [s.offset[0], s.offset[1], targets[2], targets[3]];
      s = advanceFluid(s, Math.round((state.elapsed + held) * 1e6) / 1e6);
      state.delay -= held;
    }
    s.target = targets;
    state.elapsed += dt;
    const next = state.spring = advanceFluid(s, Math.round(state.elapsed * 1e6) / 1e6);
    this.channels.forEach((c, i) => {
      const v = next.velocity[i], a = next.force[i], d = c.target - next.offset[i];
      if (Math.max(v * v, a * a) <= .0036 && (!c.target || Math.abs(d) <= Math.abs(c.target) * .01)) {
        next.offset[i] = c.target;
        next.velocity[i] = next.force[i] = 0;
      }
      c.value = next.offset[i];
      c.velocity = next.velocity[i];
    });
    if (this.channels.every(c => c.value === c.target && c.velocity === 0)) {
      state.spring = null;
      state.elapsed = 0;
    }
  }
}
