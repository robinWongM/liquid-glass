import {contentLensWGSL, copyWGSL, glyphWGSL, premultiplyWGSL, quadWGSL, vibrantWGSL} from './shaders';
import {continuousRectPath} from './supercircle';
import {barDisabledTintMatrix, barProminentLabel, clampsBeforeCoverage, disabledLabel, disabledTintMatrix, paletteVars, prominentLabel, tintMatrix, tintRGBA, toneFromMatrix, toneMatrix, type GlassScheme, type GlassTint, type Tone} from './palette';
import {createRegularGlassRenderer} from './glassGPU.js';
import {createLensPasses, type LensFrame} from './lensGPU';
import {Flex} from './motion/flex.js';
import {advanceFluid, DEFAULT_SPRING, fluidSpring, outputSpring as createMaterialOutputSpring, retargetFluid, type FluidSpring} from './motion/spring.ts';
type MaterialOutputSpring = ReturnType<typeof createMaterialOutputSpring>;
import {MaterialPath} from './material/materialPath.js';
import {createAppearance as createWebToolbarMaterialAppearance} from './material/appearance.ts';
import {lumaNotification, LUMA_LIMITS} from './material/luma.ts';
import {providerMargin, schemeRecipe} from './material/recipe.ts';
import {criticalSpring, edgePocketsOf, pocketAlphas, pocketFloatingStyle, pocketLumaStyle, pocketLuminance, pocketMaterial, pocketOf, quantizeLuma, type PocketState} from './pocket';
import {IOS26_5} from './platform/ios26_5.ts';
import type {PageSwitch, PaneKind, Platform} from './platform/types.ts';
import {createPagesGPU, pagesAt} from './pagesGPU';
import {createPocketGPU, type PocketFrame, type PocketGPU} from './pocketGPU';
import {createGroupGPU, type GroupGPU, type GroupSaved} from './groupGPU';
import {cacheDevice, type DeviceCache, uniformPool} from './gpuCache';
import {bbox, SceneWrites} from './sceneWrites';
import {addPainter, frameNow, presentationOf, presentedEach, presentedGlass, presentedOffset, presentedOpacity, requestFrame} from './frame';
import {createCATransitionBlur, transitionBlurPlan} from './render/transitionBlur.js';
import {createBackdropGPU, type BackdropSpec} from './backdropGPU';
import {createEdgeGPU} from './edgeGPU';
import {createExtGPU} from './extGPU';
import {flattenPath, type Contour} from './path';

interface AppearanceSnapshot {
  colorScheme: 'light' | 'dark';
  systemColorScheme: 'light' | 'dark';
  luminance: number | null;
  targetLuminance: number | null;
  materialComposite: {colorScheme: 'light' | 'dark'; weight: number}[];
  targetComposite: number[];
  animationActive: boolean;
  systemAppearanceEpoch: number;
}
interface Appearance {
  beginFeedbackSource(): number;
  snapshot(): AppearanceSnapshot;
  advance(nowMilliseconds: number): AppearanceSnapshot;
  accept(feedback: object, sourceEpoch: number, options?: {filteredLuminance?: number}): boolean;
}

interface GlassPasses {
  ready(id: string, ownTints?: number): boolean;
  prepare(id: string, ownTints?: number): Promise<void>;
  encode(enc: GPUCommandEncoder, o: object): unknown;
  encodeHighlight(enc: GPUCommandEncoder, o: object): void;
  encodeTints(enc: GPUCommandEncoder, o: object): void;
  encodeGlow(enc: GPUCommandEncoder, o: object): {tex: GPUTexture; x: number; y: number} | undefined;
  contentBefore(enc: GPUCommandEncoder, o: object): boolean;
  contentMask(enc: GPUCommandEncoder, o: object): void;
  field(id: string): {texture: GPUTexture; origin: number[]} | null;
  collect(onLuma: (id: string, sum: Float32Array) => void): void;
  release(id: string): void;
  endFrame(): void;
  destroy(): void;
}

export interface GlassContainerRecord {
  spacing: number;
  gaussian?: number;
  copies?: [number, number] | null;
  scheme?: GlassScheme | null;
  menuSource?: () => HTMLElement | null;
  material?: {size: [number, number]; progress: number; from?: [number, number] | null; rim?: number; pane?: {kind: PaneKind; weight: number} | null; split?: {kind: 'button' | 'bar' | 'one'; progress: number; returnWeight?: number; buttonReturn?: 'rest' | 'interrupted'} | null} | null;
  backdrop?: HTMLElement | null;
}


export interface GlassRecord {
  el: HTMLElement;
  kind: 'glass' | 'layer' | 'vibrant' | 'root';
  child?: () => GlassRenderer | null;
  tone?: Tone;
  tint?: GlassTint;
  prominent?: boolean;
  disabled?: boolean;
  bar?: boolean;
  radius: number | 'capsule' | 'circle' | 'ellipse' | 'rounded';
  bottomRadius?: number;
  shape?: string;
  tracksLuma?: boolean;
  snap?: boolean;
  corner?: 'continuous' | 'circular';
  variant: 'regular' | 'clear' | 'sheet' | 'text';
  container?: GlassContainerRecord | null;
  union?: string;
  interactive: boolean;
  shapeOnly?: boolean;
  lens?: LensFrame | null;
  flexVariant?: 'menu';
  flex?: Flex;
  pressedAt?: number;
  pressGate?: {p: number[]; t: number; hold: number; platform: Platform; button?: {point: number[]; origin: number[]}};
  buttonRegrab?: number;
  glowFlex?: Flex;
  menuPress?: {retainGlow?: boolean};
  scaled?: boolean;
  pose?: {scale: number[]; translation: number[]; glow: {big: number; little: number; scale: number; position: number[]; side: number} | null; rested?: boolean};

  motion?: GlassMotion;
}

export interface GlassMotion {
  scale: [number, number]; translation: [number, number]; shape: number | [number, number]; radius?: number; glow?: number;
  menuTrack?: {
    anchor: [number, number];
    origin?: [number, number];
    running: boolean;
    takePose?: () => {scale: number[]; translation: number[]};
  };
}

export interface SceneSource {
  root: () => HTMLElement | null;
  glasses: () => GlassRecord[];
  dark: () => boolean;
  platform?: () => Platform;
  drawn?: () => void;
  nested?: {onRender: () => void};
}

let sharedDevicePromise: Promise<{device: GPUDevice; cache: DeviceCache}> | null = null;
function getSharedDevice(): Promise<{device: GPUDevice; cache: DeviceCache}> {
  if (!sharedDevicePromise) {
    sharedDevicePromise = (async () => {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('No WebGPU adapter');
      const device = await adapter.requestDevice({requiredLimits: LUMA_LIMITS});
      if (typeof (device.queue as DrawQueue).drawElementImageToTexture !== 'function')
        throw new Error('GPUQueue.drawElementImageToTexture missing');
      device.addEventListener('uncapturederror', (e) => console.error('[glass] gpu:', (e as GPUUncapturedErrorEvent).error.message));
      device.lost.then(() => { sharedDevicePromise = null; });
      const cache = cacheDevice(device);
      return {device, cache};
    })().catch((err) => { sharedDevicePromise = null; throw err; });
  }
  return sharedDevicePromise;
}

type DrawableCanvas = HTMLCanvasElement & {
  requestPaint(): void;
  updateElementGeometry(el: Element, opts?: {canvasTransform?: DOMMatrix}): void;
};
type DrawQueue = GPUQueue & {
  drawElementImageToTexture(src: {source: Element}, dst: {texture: GPUTexture; size?: number[]}): void;
};
type PaintEvent = Event & {changedElements?: Element[]};

let nextId = 0;
export function htmlInCanvasSupported(): boolean {
  if (typeof HTMLCanvasElement === 'undefined' || typeof navigator === 'undefined') return false;
  const p = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  return 'gpu' in navigator && 'requestPaint' in p && 'updateElementGeometry' in p && 'onpaint' in p;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function repaintDrawable(el: HTMLElement) {
  const f = el.style.filter;
  if (f === '' || f === 'opacity(1)' || f === 'brightness(1)') el.style.filter = f === 'opacity(1)' ? 'brightness(1)' : 'opacity(1)';
  else el.style.outline = el.style.outline ? '' : '0px solid transparent';
}
const drawnByUs = (records: GlassRecord[]) => records.filter((g) => (g.kind !== 'vibrant' || g.el.hasAttribute('drawable')) && !g.el.closest('[data-lg-hidden]:not([data-lg-portal])'));
const inPortal = (el: Element) => !!el.closest('[data-lg-portal]');

type LayoutMemo = {offset: Map<HTMLElement, [number, number]>; size: Map<HTMLElement, [number, number]>; scroll: Map<HTMLElement, [number, number]>;
  client: Map<HTMLElement, [number, number, number, number]>; overflows: Map<HTMLElement, boolean>; clip: Map<HTMLElement, Rect>; clipAll: Map<HTMLElement, Rect>; z: Map<HTMLElement, {el: HTMLElement; z: number}[]>;
  zNode: Map<HTMLElement, number | null>; box: Map<HTMLElement, Rect>; style: Map<HTMLElement, CSSStyleDeclaration>;
  parent: Map<HTMLElement, HTMLElement | null>; root: HTMLElement};
let memo: LayoutMemo | null = null;
const openLayoutMemo = (root: HTMLElement) => { memo = {offset: new Map(), size: new Map(), scroll: new Map(), client: new Map(), overflows: new Map(), clip: new Map(), clipAll: new Map(), z: new Map(),
  zNode: new Map(), box: new Map(), style: new Map(), parent: new Map(), root}; };
const closeLayoutMemo = () => { memo = null; };
const styleOf = (e: HTMLElement): CSSStyleDeclaration => {
  let s = memo?.style.get(e);
  if (!s) { s = getComputedStyle(e); memo?.style.set(e, s); }
  return s;
};
const scrollOf = (e: HTMLElement): [number, number] => {
  let v = memo?.scroll.get(e);
  if (!v) { v = [e.scrollLeft, e.scrollTop]; memo?.scroll.set(e, v); }
  return v;
};
const clientOf = (e: HTMLElement): [number, number, number, number] => {
  let v = memo?.client.get(e);
  if (!v) { v = [e.clientLeft, e.clientTop, e.clientWidth, e.clientHeight]; memo?.client.set(e, v); }
  return v;
};

export function layoutBox(el: HTMLElement, root: HTMLElement): Rect {
  const m = memo?.root === root ? memo : null;
  const known = m?.box.get(el);
  if (known) return {...known};
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e && e !== root; e = offsetParentOf(e, m)) {
    const [ox, oy] = fractionalOffset(e);
    x += ox;
    y += oy;
  }
  for (let e = el.parentElement; e && e !== root; e = e.parentElement) {
    const [sl, st] = scrollOf(e);
    x -= sl;
    y -= st;
  }
  const [px, py] = presentedOffset(el, root);
  const [w, h] = borderBoxSize(el);
  const r = {x: x + px, y: y + py, w, h};
  m?.box.set(el, r);
  return {...r};
}

export function windowPoint(root: HTMLElement, clientX: number, clientY: number) {
  const r = root.getBoundingClientRect(), k = r.width / borderBoxSize(root)[0] || 1;
  return [(clientX - r.left) / k, (clientY - r.top) / k];
}

export function layoutPoint(el: HTMLElement, root: HTMLElement, clientX: number, clientY: number) {
  const box = layoutBox(el, root), [x, y] = windowPoint(root, clientX, clientY);
  return {x: x - box.x, y: y - box.y, w: box.w, h: box.h};
}

function offsetParentOf(e: HTMLElement, m: LayoutMemo | null): HTMLElement | null {
  if (!m) return e.offsetParent as HTMLElement | null;
  let v = m.parent.get(e);
  if (v === undefined) { v = e.offsetParent as HTMLElement | null; m.parent.set(e, v); }
  return v;
}

function inFadingGroup(el: HTMLElement, root: HTMLElement): boolean {
  for (let e = el.closest<HTMLElement>('[data-lg-group]'); e && e !== root; e = e.parentElement?.closest<HTMLElement>('[data-lg-group]') ?? null) if ((presentationOf(e)?.opacity ?? 1) < 1) return true;
  return false;
}

function presentedScale(el: HTMLElement, root: HTMLElement, cx: number, cy: number) {
  let sx = 1, sy = 1, x = cx, y = cy;
  for (let e: HTMLElement | null = el; e && e !== root; e = e.parentElement) {
    const s = presentationOf(e)?.scale;
    if (!s) continue;
    const b = e === el ? null : layoutBox(e, root), ax = b ? b.x + b.w / 2 : x, ay = b ? b.y + b.h / 2 : y;
    x = ax + (x - ax) * s[0]; y = ay + (y - ay) * s[1]; sx *= s[0]; sy *= s[1];
  }
  return {sx, sy, dx: x - cx, dy: y - cy};
}

function snapDevicePixel(v: number): number {
  return Math.floor(v + 0.5 + 0.025);
}


export const roundedRadius = (height: number) => Math.ceil(height * .35 * .5);

function borderBoxSize(el: HTMLElement): [number, number] {
  const known = memo?.size.get(el);
  if (known) return known;
  const v = borderBoxSizeLive(el);
  memo?.size.set(el, v);
  return v;
}
function borderBoxSizeLive(el: HTMLElement): [number, number] {
  const s = styleOf(el);
  const w = parseFloat(s.width), h = parseFloat(s.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return [el.offsetWidth, el.offsetHeight];
  if (s.boxSizing === 'border-box') return [w, h];
  return [
    w + (parseFloat(s.paddingLeft) || 0) + (parseFloat(s.paddingRight) || 0) + (parseFloat(s.borderLeftWidth) || 0) + (parseFloat(s.borderRightWidth) || 0),
    h + (parseFloat(s.paddingTop) || 0) + (parseFloat(s.paddingBottom) || 0) + (parseFloat(s.borderTopWidth) || 0) + (parseFloat(s.borderBottomWidth) || 0),
  ];
}

function fractionalOffset(e: HTMLElement): [number, number] {
  const known = memo?.offset.get(e);
  if (known) return known;
  const v = fractionalOffsetLive(e);
  memo?.offset.set(e, v);
  return v;
}
function fractionalOffsetLive(e: HTMLElement): [number, number] {
  if (e.dataset.lgOrigin !== undefined) {
    const [x, y] = e.dataset.lgOrigin.split(' ').map(Number);
    return [x, y];
  }
  const p = offsetParentOf(e, memo);
  if (e.dataset.lgExact != null && p && p === e.parentElement) {
    const r = e.getBoundingClientRect(), q = p.getBoundingClientRect(), k = q.width / borderBoxSize(p)[0] || 1;
    return [(r.left - q.left) / k - p.clientLeft + p.scrollLeft, (r.top - q.top) / k - p.clientTop + p.scrollTop];
  }
  const s = styleOf(e);
  if (s.position === 'absolute' || s.position === 'fixed') {
    const left = parseFloat(s.left), top = parseFloat(s.top);
    if (Number.isFinite(left) && Number.isFinite(top)) return [left + (parseFloat(s.marginLeft) || 0), top + (parseFloat(s.marginTop) || 0)];
  }
  return [e.offsetLeft, e.offsetTop];
}

type ClipRect = Rect & {r?: [number, number, number, number]};
function clipBox(el: HTMLElement, root: HTMLElement, screen = true, stop: HTMLElement = root): ClipRect {
  const cache = stop === root && memo && memo.root === root ? (screen ? memo.clip : memo.clipAll) : null, known = cache?.get(el);
  if (known) return {...known};
  const [, , rw, rh] = clientOf(root);
  let c: ClipRect = screen ? {x: 0, y: 0, w: rw, h: rh} : {x: -1e6, y: -1e6, w: 2e6, h: 2e6};
  for (let e = el.parentElement; e && e !== root && e !== stop; e = e.parentElement) {
    let clips = memo?.overflows.get(e);
    if (clips === undefined) { const s = styleOf(e); clips = !(s.overflowX === 'visible' && s.overflowY === 'visible'); memo?.overflows.set(e, clips); }
    if (!clips) continue;
    const skipSelf = e.hasAttribute('data-lg-sheet') && el.hasAttribute('data-lg-sheet-raw-clip') && e === el.parentElement;
    const l = layoutBox(e, root), [cl0, ct0, cw0, ch0] = clientOf(e), ps = presentedScale(skipSelf ? e.parentElement ?? root : e, root, l.x + l.w / 2, l.y + l.h / 2);
    const b = ps.sx === 1 && ps.sy === 1 ? l : {x: l.x + l.w / 2 + ps.dx - l.w / 2 * ps.sx, y: l.y + l.h / 2 + ps.dy - l.h / 2 * ps.sy};
    const cl = cl0 * ps.sx, ct = ct0 * ps.sy, cw = cw0 * ps.sx, ch = ch0 * ps.sy;
    const x0 = Math.max(c.x, b.x + cl), y0 = Math.max(c.y, b.y + ct);
    const x1 = Math.min(c.x + c.w, b.x + cl + cw), y1 = Math.min(c.y + c.h, b.y + ct + ch);
    const round = e.dataset.lgClipRound?.split(' ').map((v) => Number(v) * Math.min(ps.sx, ps.sy)), ex0 = b.x + cl, ey0 = b.y + ct, ex1 = ex0 + cw, ey1 = ey0 + ch, near = (a: number, v: number) => Math.abs(a - v) < .01;
    const corner = (k: number, cx: number, cy: number, xs: number[], ys: number[]) => round && near(cx, xs[0]) && near(cy, ys[0]) ? round[k] ?? 0
      : c.r && near(cx, xs[1]) && near(cy, ys[1]) ? c.r[k] : 0;
    const r: [number, number, number, number] = [corner(0, x0, y0, [ex0, c.x], [ey0, c.y]), corner(1, x1, y0, [ex1, c.x + c.w], [ey0, c.y]),
      corner(2, x1, y1, [ex1, c.x + c.w], [ey1, c.y + c.h]), corner(3, x0, y1, [ex0, c.x], [ey1, c.y + c.h])];
    c = {x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0), ...(r.some((v) => v > 0) ? {r} : null)};
  }
  cache?.set(el, c);
  return {...c};
}

function zPath(el: HTMLElement, root: HTMLElement): {el: HTMLElement; z: number}[] {
  const known = memo && memo.root === root ? memo.z.get(el) : undefined;
  if (known) return known;
  const v = zPathLive(el, root);
  if (memo && memo.root === root) memo.z.set(el, v);
  return v;
}
function zPathLive(el: HTMLElement, root: HTMLElement): {el: HTMLElement; z: number}[] {
  const m = memo?.root === root ? memo : null;
  const path: {el: HTMLElement; z: number}[] = [];
  for (let e: HTMLElement | null = el; e && e !== root; e = e.parentElement) {
    let z = m?.zNode.get(e);
    if (z === undefined) {
      const s = styleOf(e);
      z = s.position !== 'static' && s.zIndex !== 'auto' ? (Number(s.zIndex) || 0) : null;
      m?.zNode.set(e, z);
    }
    if (z !== null) path.unshift({el: e, z});
  }
  return path;
}

export function paintOrder<T extends {el: HTMLElement}>(records: T[], root: HTMLElement): T[] {
  const keyed = records.map((r) => ({r, z: zPath(r.el, root)}));
  keyed.sort((a, b) => {
    for (let i = 0; i < Math.max(a.z.length, b.z.length); i++) {
      const ae = a.z[i], be = b.z[i];
      if (ae && be && ae.el === be.el) continue;
      const d = (ae?.z ?? 0) - (be?.z ?? 0);
      if (d) return d;
      break;
    }
    return a.r.el.compareDocumentPosition(b.r.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  return keyed.map((k) => k.r);
}

function clipPathFor(box: Rect, sx: number, sy: number, cx: number, cy: number, clip: ClipRect): string {
  const x0 = cx - (box.w / 2) * sx, y0 = cy - (box.h / 2) * sy;
  const top = Math.max(0, (clip.y - y0) / sy), left = Math.max(0, (clip.x - x0) / sx);
  const bottom = Math.max(0, (y0 + box.h * sy - (clip.y + clip.h)) / sy);
  const right = Math.max(0, (x0 + box.w * sx - (clip.x + clip.w)) / sx);
  const e = .01, reach = [x0 <= clip.x + e && y0 <= clip.y + e, x0 + box.w * sx >= clip.x + clip.w - e && y0 <= clip.y + e,
    x0 + box.w * sx >= clip.x + clip.w - e && y0 + box.h * sy >= clip.y + clip.h - e, x0 <= clip.x + e && y0 + box.h * sy >= clip.y + clip.h - e];
  const radii = clip.r ? clip.r.map((v, k) => (reach[k] ? v : 0)) : null, rounded = radii && radii.some((v) => v > 0);
  if (top + left + bottom + right < 0.01 && !rounded) return '';
  const r = (v: number) => `${Math.round(v * 100) / 100}px`;
  if (rounded) return `path('${continuousRectPath(left, top, box.w - left - right, box.h - top - bottom, radii.map((v) => v / sx), radii.map((v) => v / sy))}')`;
  return `inset(${r(top)} ${r(right)} ${r(bottom)} ${r(left)})`;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const EVEN_MASK: number[] = new Array(384).fill(255);
const edgeMasks = new Map<string, number[]>();
function edgeMask(h: number, reach: number, least: number) {
  const key = `${h} ${reach} ${least}`;
  let m = edgeMasks.get(key);
  if (!m) {
    if (edgeMasks.size > 32) edgeMasks.clear();
    edgeMasks.set(key, m = Array.from({length: 384}, (_, i) => Math.floor(255 * (least + (1 - least) * easeInOut(Math.min(1, (1 - (i + .5) / 384) * h / reach))))));
  }
  return m;
}
function easeInOut(t: number) {
  if (t >= 1) return 1;
  let u = t;
  for (let k = 0; k < 8; k++) u -= (3 * (1 - u) * (1 - u) * u * .42 + 3 * (1 - u) * u * u * .58 + u * u * u - t) / (3 * (1 - u) * (1 - u) * .42 + 6 * (1 - u) * u * .16 + 3 * u * u * .42);
  return 3 * (1 - u) * u * u + u * u * u;
}
const SHADOW_MARGIN_PT = 32;
const UNIFORM_STRIDE = 256;
let texUsage = 0;
const TEX_USAGE_OF = () => texUsage ||= GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;


export class GlassRenderer {
  private get platform(): Platform { return this.source.platform?.() ?? IOS26_5; }
  private ctx: GPUCanvasContext;
  private format: GPUTextureFormat;
  private sampler: GPUSampler;
  private pipes!: {quad: GPURenderPipeline; quadStraight: GPURenderPipeline; quadRounded: GPURenderPipeline; present: GPURenderPipeline; vibrant: GPURenderPipeline; premultiply: GPURenderPipeline; glyph: GPURenderPipeline;
    layer: GPURenderPipeline; lensLayer: GPURenderPipeline; contentLens: GPURenderPipeline; portal: GPURenderPipeline; vibrantLayer: GPURenderPipeline; glyphLayer: GPURenderPipeline};
  private backdrops!: ReturnType<typeof createBackdropGPU>;
  private edges!: ReturnType<typeof createEdgeGPU>;
  private bgExt!: ReturnType<typeof createExtGPU>;
  private layerBlur!: {encode(a: {encoder: GPUCommandEncoder; source: GPUTexture; plan: unknown; id: unknown}): {texture: GPUTexture}; retain(ids: Set<unknown>): void; destroy(): void};
  private layerTextures: GPUTexture[] = [];
  private texturePool = new Map<string, {tex: GPUTexture; since: number}[]>();
  private texturePaints = 0;
  private frameTexture(w: number, h: number) {
    const tex = this.texturePool.get(`${w}x${h}`)?.pop()?.tex ?? this.device.createTexture({size: [w, h], format: 'rgba8unorm', usage: TEX_USAGE_OF()});
    this.layerTextures.push(tex);
    return tex;
  }
  private recycleFrameTextures() {
    const n = ++this.texturePaints;
    for (const x of this.layerTextures) { const k = `${x.width}x${x.height}`; let l = this.texturePool.get(k); if (!l) this.texturePool.set(k, l = []); l.push({tex: x, since: n}); }
    this.layerTextures = [];
    for (const l of this.texturePool.values()) while (l.length && n - l[0].since > 60) l.shift()!.tex.destroy();
  }
  private glyphTextures = new Map<string, GPUTexture | null>();
  private shapeTextures: GPUTexture[] = [];
  private shapeCache = new Map<string, {path: Path2D; rule: CanvasFillRule; x: number; y: number}[]>();
  private parsedShapes(json: string) {
    let v = this.shapeCache.get(json);
    if (!v) {
      v = (JSON.parse(json) as {x: number; y: number; rule: string; d: string}[]).map((sh) => ({path: new Path2D(sh.d), rule: sh.rule === 'even-odd' ? 'evenodd' : 'nonzero', x: sh.x, y: sh.y}));
      this.shapeCache.set(json, v);
    }
    return v;
  }
  private targets: {w: number; h: number; scene: GPUTexture; sample: GPUTexture; dest: GPUTexture} | null = null;
  private offscreen: GPUTexture | null = null;
  private grouped: GPUTexture | null = null;
  private routeRest: GPUTexture | null = null;
  private glassIds = new WeakMap<object, string>();
  private liveIds = new Map<string, number>();
  private paths = new Map<string, MaterialPath>();
  private appearances = new Map<string, {app: Appearance; epoch: number; feedbackId: number; pocket: string | null; topBarLuma: boolean; outputs: MaterialOutputSpring | null; lumaAt: number; timer: number | null; ownSum?: Float32Array; tone: {spring: FluidSpring | null; w: number; target: number; epoch: number} | null}>();
  private lookIds = new Map<string, string>();
  private pockets = new Map<string, PocketState & { shown?: boolean; shownAt?: number; style: 'soft' | 'hard' | 'hidden'; drawn?: 'soft' | 'hard' | 'hidden'; attached?: boolean; atOnce?: string; inherited?: boolean; born?: boolean; lumaOff?: boolean; darkening: number; glass: 'light' | 'dark'; material: ReturnType<typeof pocketMaterial>;
    visibility: ReturnType<typeof criticalSpring>; replayAlpha: ReturnType<typeof criticalSpring>; blackAlpha: ReturnType<typeof criticalSpring>;
    velocity: number; scrollTop: number; scrollAt: number | null; lumaAt: number | null; timer: number | null;
    latchAt?: number;
    floating?: ReturnType<typeof criticalSpring>; floatingVisible?: boolean;
    host?: HTMLElement}>();
  private pocketIds = new WeakMap<HTMLElement, string>();
  private orderedCache: {raw: GlassRecord[]; sorted: GlassRecord[]} | null = null;
  private paintOrderDirty = true;
  private pendingChanged = new Set<Element>();
  private snapshots = new Map<Element, {raw: GPUTexture; tex: GPUTexture | null; premul: boolean; seen: number}>();
  private schemes = new WeakMap<HTMLElement, string>();
  private env: {dark: number; platform: Platform; dpr: number} | null = null;
  private uniforms: GPUBuffer | null = null;
  private offPaint: () => void;
  private frames = 0;

  static async create(canvas: HTMLCanvasElement, source: SceneSource): Promise<GlassRenderer> {
    const {device, cache} = await getSharedDevice();
    const passes = (await createRegularGlassRenderer(device)) as GlassPasses;
    const r = new GlassRenderer(canvas as DrawableCanvas, device, source, passes, await createPocketGPU(device), await createGroupGPU(device));
    r.deviceCache = cache;
    return r;
  }

  private lens: ReturnType<typeof createLensPasses>;
  private toneSystem(el: Element, scheme: GlassScheme): GlassScheme {
    return el.closest('[data-lg-tone-color="page"]') ? (this.source.dark() ? 'dark' : 'light') : scheme;
  }
  sceneTexture(): GPUTexture | null {
    return this.drawn ? this.targets?.scene ?? null : null;
  }
  private pages = null as {host: HTMLElement; spec: PageSwitch; at: number; swapped: boolean; tex: GPUTexture | null} | null;
  private pagesNow: GPUTexture | null = null;
  private pagesGPU: ReturnType<typeof createPagesGPU> | null = null;
  switchPages(host: HTMLElement, spec: PageSwitch, at: number) {
    if (!this.drawn) return null;
    const run: NonNullable<GlassRenderer['pages']> = {host, spec, at, swapped: false, tex: this.pages?.tex ?? null};
    if (this.pages) this.pages.tex = null;
    this.pages = run;
    this.invalidate();
    return {
      swapped: () => { if (this.pages === run) { run.swapped = true; this.invalidate(); } },
      cancel: () => { if (this.pages === run) { this.releasePages(); this.invalidate(); } },
    };
  }
  private releasePages() {
    if (!this.pages) return;
    this.pages.tex?.destroy();
    this.pages.tex = null;
    this.pages = null;
  }
  private resizeSnap: {tex: GPUTexture; at: number; duration: number} | null = null;
  crossfadeResize(durationMs = 100) {
    const src = this.drawn ? this.targets?.scene : null;
    if (!src || durationMs <= 0) return;
    this.resizeSnap?.tex.destroy();
    const tex = this.device.createTexture({size: [src.width, src.height], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING});
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToTexture({texture: src}, {texture: tex}, [src.width, src.height]);
    this.device.queue.submit([enc.finish()]);
    this.resizeSnap = {tex, at: performance.now(), duration: durationMs};
    this.invalidate();
  }
  setNear(v: boolean) {
    if (v === this.near) return;
    this.near = v;
    if (v && (!this.drawn || this.asked || this.missed.size > 0)) this.canvas.requestPaint();
  }
  private constructor(private canvas: DrawableCanvas, private device: GPUDevice, private source: SceneSource, private passes: GlassPasses, private pocketGPU: PocketGPU, private groupGPU: GroupGPU) {
    this.uniformPool = uniformPool(device);
    if (source.nested) this.near = false;
    this.lens = createLensPasses(device);
    this.ctx = canvas.getContext('webgpu')!;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.ctx.configure({device, format: this.format, alphaMode: 'opaque'});
    type UAData = {getHighEntropyValues(hints: string[]): Promise<{fullVersionList?: {brand: string; version: string}[]}>};
    (navigator as unknown as {userAgentData?: UAData}).userAgentData?.getHighEntropyValues(['fullVersionList']).then((v) => {
      const build = Number(v.fullVersionList?.find((b) => b.brand === 'Chromium')?.version.split('.')[2]);
      this.nestedRecordFixed = build >= 8118;
    }).catch(() => {});
    this.sampler = device.createSampler({magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge'});
    this.createPipelines();
    const owns = (node: Node | null): boolean => {
      const el = node instanceof Element ? node : node?.parentElement ?? null;
      if (!el) return true;
      if (el === canvas) return false;
      const c = el.closest('canvas');
      return c === canvas || (c === el && el.parentElement?.closest('canvas') === canvas);
    };
    let recorded: Rect = {x: 0, y: 0, w: 0, h: 0};
    const inView = (): Rect => {
      const r = canvas.getBoundingClientRect(), k = r.width > 0 ? canvas.clientWidth / r.width : 1;
      const x0 = Math.max(0, -r.left), y0 = Math.max(0, -r.top), x1 = Math.min(r.width, innerWidth - r.left), y1 = Math.min(r.height, innerHeight - r.top);
      return {x: x0 * k, y: y0 * k, w: Math.max(0, x1 - x0) * k, h: Math.max(0, y1 - y0) * k};
    };
    const check = () => {
      if (this.nestedRecordFixed) return;
      const v = inView();
      if (v.w < 1 || v.h < 1) return;
      if (v.x >= recorded.x - 1 && v.y >= recorded.y - 1 && v.x + v.w <= recorded.x + recorded.w + 1 && v.y + v.h <= recorded.y + recorded.h + 1) return;
      recorded = v;
      for (const el of canvas.querySelectorAll<HTMLElement>('[drawable]')) if (el.closest('canvas') === canvas) repaintDrawable(el);
      this.invalidate();
    };
    const onResize = () => {
      check();
      const dpr = window.devicePixelRatio || 1, [cw, ch] = borderBoxSize(canvas);
      if (canvas.width !== Math.max(1, Math.round(cw * dpr)) || canvas.height !== Math.max(1, Math.round(ch * dpr))) this.invalidate();
    };
    const seen = new IntersectionObserver(check, {threshold: Array.from({length: 21}, (_, i) => i / 20)});
    seen.observe(canvas);
    addEventListener('scroll', check, {capture: true, passive: true});
    addEventListener('resize', onResize);
    const nearby = source.nested ? null : new IntersectionObserver((es) => {
      const v = es[es.length - 1].isIntersecting;
      if (v === this.near) return;
      this.near = v;
      if (v) canvas.requestPaint();
    }, {rootMargin: '25%'});
    nearby?.observe(canvas);
    const onPaint = (e: Event) => {
      const changed0 = (e as PaintEvent).changedElements ?? [], dpr = window.devicePixelRatio || 1;
      const [cw0, ch0] = borderBoxSize(canvas);
      if (!changed0.length && !this.asked && canvas.width === Math.max(1, Math.round(cw0 * dpr)) && canvas.height === Math.max(1, Math.round(ch0 * dpr))) return;
      if (!this.near && (this.drawn || source.nested)) { for (const el of changed0) this.missed.add(el); this.asked = true; return; }
      this.asked = false;
      try {
        const changed = this.missed.size ? [...this.missed, ...changed0] : changed0;
        this.missed.clear();
        if (changed.length) { const v = inView(), x0 = Math.max(v.x, recorded.x), y0 = Math.max(v.y, recorded.y);
          recorded = {x: x0, y: y0, w: Math.max(0, Math.min(v.x + v.w, recorded.x + recorded.w) - x0), h: Math.max(0, Math.min(v.y + v.h, recorded.y + recorded.h) - y0)}; }
        const root = this.source.root();
        if (root) openLayoutMemo(root);
        this.render(new Set(changed));
        this.drawn = true;
        this.source.nested?.onRender();
      } catch (error) {
        console.error('[glass] render failed', error);
      } finally { closeLayoutMemo(); if (!this.source.nested) this.deviceCache?.frame(); this.uniformPool.recycle(); }
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Element && !owns(e.target)) return;
      this.asked = true; this.syncClips(e.target instanceof Element ? e.target : null);
    };
    const mutated = new MutationObserver((records) => {
      let mine = false;
      for (const r of records) if (owns(r.target)) { mine = true; break; }
      if (!mine) return;
      this.paintOrderDirty = true;
      if (this.asked) return;
      const first = new Map<Node, Map<string | null, string | null>>();
      for (const r of records) {
        if (!owns(r.target)) continue;
        if (r.type === 'childList') { this.invalidate(); return; }
        const m = first.get(r.target) ?? first.set(r.target, new Map()).get(r.target)!;
        if (!m.has(r.attributeName)) m.set(r.attributeName, r.oldValue);
      }
      for (const [node, m] of first) for (const [name, was] of m) {
        if ((name === null ? node.nodeValue : (node as Element).getAttribute(name)) !== was) { this.invalidate(); return; }
      }
    });
    mutated.observe(canvas, {subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true, characterDataOldValue: true});
    canvas.addEventListener('paint', onPaint);
    canvas.addEventListener('scroll', onScroll, {capture: true, passive: true});
    const offPainter = addPainter(() => this.invalidate(), canvas);
    this.offPaint = () => {
      seen.disconnect(); nearby?.disconnect(); mutated.disconnect(); removeEventListener('scroll', check, {capture: true}); removeEventListener('resize', onResize);
      offPainter();
      canvas.removeEventListener('paint', onPaint);
      canvas.removeEventListener('scroll', onScroll, {capture: true});
    };
  }

  private clipPaths = new Map<HTMLElement, string>();

  touch(g: GlassRecord, type: 'down' | 'move' | 'up', clientX: number, clientY: number, timeStamp: number, origin?: [number, number]) {
    const root = this.source.root();
    if (!root) return;
    const box = layoutBox(g.el, root), track = g.motion?.menuTrack;
    if (track?.origin) {
      if (Math.abs(box.x - track.origin[0]) <= 1 / 64) box.x = track.origin[0];
      if (Math.abs(box.y - track.origin[1]) <= 1 / 64) box.y = track.origin[1];
    }
    const [x, y] = windowPoint(root, clientX, clientY), p = [x - box.x, y - box.y];
    const start = (wx: number, wy: number) => [Math.trunc(wx) - box.x, Math.trunc(wy) - box.y];
    const gate = this.platform.pressGate, menu = g.el.getAttribute('aria-haspopup') === 'menu';
    const gated = gate && !g.bar && !g.flexVariant && !g.lens && !g.el.hasAttribute('data-lg-uikit-platter') && (!menu || gate.menu !== undefined);
    const button = type === 'down' ? gated && !menu && !!this.platform.flex.buttonFluid && g.el.hasAttribute('data-lg-button')
      : !!(g.pressGate?.button || g.flex?.fluid);
    if (type === 'down') g.menuPress = gated && menu ? {retainGlow: this.platform.menuOneGlass} : undefined;
    const seconds = (button || g.menuPress || track ? frameNow() : timeStamp) / 1000;
    if (type === 'down') {
      const previous = g.flex ?? g.glowFlex;
      if (previous && (previous.F !== this.platform.flex || (g.flex && !!g.flex.fluid !== !!button))) {
        g.flex = g.glowFlex = g.pose = undefined;
        g.pressGate = g.buttonRegrab = undefined;
      }
    }
    if (gated && type === 'down' && !g.flex?.active) {
      g.buttonRegrab = undefined;
      if (button && g.flex && !g.flex.idle) {
        g.buttonRegrab = g.pressedAt = seconds;
        g.flex.resize([box.w, box.h]);
        g.flex.frame(seconds, [0, 0]);
        g.flex.down(p, seconds, start(x, y), [box.x, box.y]);
        g.flex.frame(seconds, [0, 0]);
      } else g.pressGate = {p, t: seconds, platform: this.platform, hold: menu ? gate.menu! : gate.hold,
        button: button ? {point: p, origin: start(x, y)} : undefined};
      g.scaled = false;
      g.glowFlex = new Flex([box.w, box.h], window.devicePixelRatio, g.flexVariant, this.platform);
      g.glowFlex.down(p, seconds + ((button || menu) ? 1 / 60 + .4 / 60.06 : 0), null);
      this.invalidate(); return;
    }
    if (type === 'move') g.glowFlex?.move(p); else if (type === 'up') g.glowFlex?.up(seconds);
    if (g.pressGate) this.openGate(g, root, seconds);
    if (g.pressGate) { if (type === 'move') g.pressGate.p = p; else if (type === 'up') g.pressGate = undefined; this.invalidate(); return; }
    const flex = (g.flex ??= new Flex([box.w, box.h], window.devicePixelRatio, g.flexVariant, this.platform));
    const measuredStart = !flex.F.continuousInput || button || track;
    if (type === 'down') {
      const platter = g.bar || g.el.parentElement?.hasAttribute('data-lg-piece');
      g.scaled = false;
      flex.resize([box.w, box.h]);
      if (!measuredStart) flex.down(p, seconds, null);
      else flex.down(p, seconds, platter || (g.flexVariant && !track) ? null : start(x, y), [box.x, box.y], track);
      if (g.el.hasAttribute('data-lg-taken')) flex.hush();
      g.pressedAt = seconds;
    } else if (type === 'move' && !measuredStart) flex.move(p);
    else if (type === 'move') {
      const first = origin && windowPoint(root, ...origin);
      flex.move(p, first && start(first[0], first[1]), seconds, [box.x, box.y]);
    } else flex.up(this.pressTime(g, seconds));
    this.invalidate();
  }

  private pressTime(g: GlassRecord, seconds: number) {
    if (g.buttonRegrab === undefined || !g.flex?.fluid || !g.el.hasAttribute('data-lg-button')) return seconds;
    return g.flex?.active ? Math.max(g.buttonRegrab, seconds - 2 / 60) : seconds + 1 / 60;
  }

  menuSourceScale(g: GlassRecord, root: HTMLElement): number {
    const gate = this.platform.pressGate;
    if (g.flex && !g.flex.idle && g.pose) return g.pose.scale[1];
    if (!gate) return 1;
    const box = layoutBox(g.el, root), f = new Flex([box.w, box.h], window.devicePixelRatio, g.flexVariant, this.platform), c = [box.w / 2, box.h / 2];
    f.down(c, 0, null); f.frame(0, [0, 0]);
    return f.frame(gate.age, [0, 0]).scale[1];
  }

  private pressPose(g: GlassRecord, seconds: number, center = [0, 0]): boolean {
    let moving = false;
    if (g.flex) { g.pose = g.flex.frame(this.pressTime(g, seconds), center); moving = !g.flex.settled; }
    if (g.glowFlex) {
      const glow = g.glowFlex.frame(seconds, [0, 0]).glow;
      g.pose = {scale: g.pose?.scale ?? [1, 1], translation: g.pose?.translation ?? [0, 0], glow};
      if (!g.glowFlex.settled) moving = true; else if (!g.glowFlex.active) g.glowFlex = undefined;
    }
    if (g.pose) { if (g.pose.scale.some((s) => s !== 1)) g.scaled = true; g.pose.rested = !!g.flex?.idle && !!g.scaled; }
    return moving;
  }

  private openGate(g: GlassRecord, root: HTMLElement, seconds: number) {
    const pending = g.pressGate, gate = pending?.platform.pressGate;
    if (!gate || !pending || seconds - pending.t < pending.hold) return;
    g.pressGate = undefined;
    const box = layoutBox(g.el, root), start = pending.t + pending.hold - gate.age;
    const flex = (g.flex ??= new Flex([box.w, box.h], window.devicePixelRatio, g.flexVariant, pending.platform, !!pending.button));
    flex.resize([box.w, box.h]);
    const button = pending.button;
    flex.down(button?.point ?? pending.p, start, button?.origin ?? null, button && [box.x, box.y]);
    if (button && pending.p !== button.point) flex.move(pending.p);
    flex.frame(start, [0, 0]);
    g.pressedAt = start;
  }

  private place(g: GlassRecord, root: HTMLElement) {
    const nav = g.el.closest<HTMLElement>('[data-lg-nav-key]');
    const np = nav ? presentationOf(nav) : undefined;
    const navMoving = !!np && ((np.x ?? 0) !== 0 || (np.y ?? 0) !== 0);
    const box = layoutBox(g.el, root), clip = clipBox(g.el, root), hitClip = clipBox(g.el, root, false, navMoving && nav ? nav : root);
    const ps = presentedScale(g.el, root, box.x + box.w / 2, box.y + box.h / 2);
    const pose = g.pose && !g.el.hasAttribute('data-lg-portal') && !(this.platform.menuSourcePress && g.el.closest('[data-lg-portal]')) ? g.pose : undefined;
    const mo = g.motion, sx = (pose?.scale[0] ?? 1) * (mo?.scale[0] ?? 1) * ps.sx, sy = (pose?.scale[1] ?? 1) * (mo?.scale[1] ?? 1) * ps.sy;
    const tx = (pose?.translation[0] ?? 0) + (mo?.translation[0] ?? 0) + ps.dx, ty = (pose?.translation[1] ?? 0) + (mo?.translation[1] ?? 0) + ps.dy, shape = mo?.shape ?? 1;
    const shx = typeof shape === 'number' ? shape : shape[0], shy = typeof shape === 'number' ? shape : shape[1];
    let cx = box.x + box.w / 2 + tx, cy = box.y + box.h / 2 + ty;
    const host = g.kind === 'glass' && !g.interactive ? this.flexHostOf(g.el) : null;
    let still = {cx: box.x + box.w / 2 + ps.dx, cy: box.y + box.h / 2 + ps.dy, sx: ps.sx, sy: ps.sy}, fsx = sx, fsy = sy;
    if (host?.pose) {
      const hb = layoutBox(host.el, root), hx = hb.x + hb.w / 2, hy = hb.y + hb.h / 2, [hs0, hs1] = host.pose.scale, [ht0, ht1] = host.pose.translation;
      const H = (x: number, y: number) => [hx + (x - hx) * hs0 + ht0, hy + (y - hy) * hs1 + ht1];
      [cx, cy] = H(cx, cy);
      const [bx, by] = H(still.cx, still.cy); still = {cx: bx, cy: by, sx: still.sx * hs0, sy: still.sy * hs1};
      fsx = sx * hs0; fsy = sy * hs1;
    }
    const m = g.kind === 'glass' ? SHADOW_MARGIN_PT : 0, rx = fsx * Math.max(1, shx), ry = fsy * Math.max(1, shy);
    const reach: Rect = {x: cx - (box.w / 2) * rx - m, y: cy - (box.h / 2) * ry - m, w: box.w * rx + 2 * m, h: box.h * ry + 2 * m};
    const pad = Math.max(g.kind === 'glass' ? 64 : Math.ceil(3 * (presentationOf(g.el)?.blur ?? 0)) + 2, this.nestedRecordFixed ? 0 : 100);
    const onScreen = overlaps({x: reach.x - pad, y: reach.y - pad, w: reach.w + 2 * pad, h: reach.h + 2 * pad}, clip) || inPortal(g.el);
    const visible = box.w > 0 && box.h > 0 && clip.w > 0 && clip.h > 0 && onScreen;
    const free = ps.sx !== 1 || ps.sy !== 1 ? presentedOffset(g.el, root) : null;
    return {g, box, clip, hitClip, sx: fsx, sy: fsy, tx: cx - (box.x + box.w / 2), ty: cy - (box.y + box.h / 2), cx, cy, reach, visible, shx, shy, still, free};
  }

  private flexHostOf(el: HTMLElement): GlassRecord | null {
    const hostEl = el.closest('[data-lg-flex-scope]')?.querySelector('[data-lg-flex-host]');
    if (!hostEl || hostEl === el) return null;
    for (const r of this.source.glasses()) if (r.el === hostEl) return r;
    return null;
  }

  private rasterCover = new WeakMap<Element, Rect>();
  private placedOnCanvas = new WeakMap<Element, Rect>();
  private recull = new WeakSet<Element>();
  private nestedRecordFixed = false;
  deviceCache: DeviceCache | null = null;
  private uniformPool: ReturnType<typeof uniformPool>;
  private writes = new SceneWrites();

  private applyClip(p: ReturnType<GlassRenderer['place']>) {
    if (!p.visible && !p.hitClip.r) return;
    const shown = p.box.w > 0 && p.box.h > 0 && p.hitClip.w > 0 && p.hitClip.h > 0;
    const value = shown ? clipPathFor(p.box, p.sx, p.sy, p.cx, p.cy, p.hitClip) : 'inset(100%)';
    if ((this.clipPaths.get(p.g.el) ?? '') === value) return;
    this.clipPaths.set(p.g.el, value);
    p.g.el.style.clipPath = value;
  }

  private syncClips(scrolled: Element | null = null) {
    const root = this.source.root();
    if (!root) return;
    const own = !memo;
    if (own) openLayoutMemo(root);
    let places: ReturnType<GlassRenderer['place']>[];
    try {
      const all = drawnByUs(this.source.glasses());
      const affected = scrolled && scrolled !== root ? all.filter((g) => scrolled.contains(g.el)) : all;
      places = affected.map((g) => this.place(g, root));
    } finally { if (own) closeLayoutMemo(); }
    for (const p of places) this.applyClip(p);
  }

  private materialPath(glass: {id: string}, surfaces: {member: {g: GlassRecord}; rect: {w: number; h: number}; contents: number | null}[], seconds: number) {
    if (surfaces.some((e) => e.contents !== null)) return 'T';
    if (surfaces.some((e) => e.member.g.bottomRadius !== undefined)) return 'T';
    if (surfaces.length !== 1) { this.paths.delete(glass.id); return 'T'; }
    let state = this.paths.get(glass.id);
    if (!state) { this.paths.set(glass.id, (state = new MaterialPath())); if (this.platform.freshMaterialPath) state.invalidate(seconds); }
    const {member: {g}, rect: {w, h}} = surfaces[0];
    if (g.lens?.localScale) return 'T';
    if (g.pressedAt !== undefined) { state.invalidate(g.pressedAt); g.pressedAt = undefined; state.pressing = true; }
    else if (state.pressing && g.flex?.idle) { state.invalidate(seconds); state.pressing = false; }
    const path = state.update(seconds, [w, h], [w, h]);
    return path;
  }

  private asked = true;
  private near = true;
  private drawn = false;
  private missed = new Set<Element>();
  invalidate() {
    this.asked = true;
    if (this.near || (!this.drawn && !this.source.nested)) this.canvas.requestPaint();
  }

  private lumaDue(st: {lumaAt: number | null; timer: number | null}, wall: number) {
    const I = this.platform.pocket.interval, EARLY = 35;
    const deadline = st.lumaAt ?? wall;
    if (wall < deadline - EARLY) {
      if (st.timer === null) st.timer = window.setTimeout(() => { st.timer = null; this.invalidate(); }, deadline - EARLY - wall + 1);
      return false;
    }
    st.lumaAt = (Math.floor(Math.max(wall, deadline) / I) + 1) * I;
    return true;
  }

  destroy() {
    this.offPaint();
    for (const st of this.pockets.values()) if (st.timer !== null) clearTimeout(st.timer);
    for (const a of this.appearances.values()) if (a.timer !== null) clearTimeout(a.timer);
    this.pockets.clear();
    this.appearances.clear();
    for (const id of this.pocketGPU.ids()) { this.pocketGPU.release(id); }
    this.groupGPU.destroy();
    this.bgExt.destroy();
    this.offscreen?.destroy(); this.offscreen = null;
    this.passes.destroy();
    this.layerBlur.destroy();
    if (this.targets) { this.targets.scene.destroy(); this.targets.sample.destroy(); this.targets.dest.destroy(); this.targets = null; }
    this.resizeSnap?.tex.destroy(); this.resizeSnap = null;
    this.releasePages(); this.pagesNow?.destroy(); this.pagesNow = null;
    for (const s of this.snapshots.values()) { s.raw.destroy(); s.tex?.destroy(); }
    this.snapshots.clear();
    this.grouped?.destroy(); this.grouped = null;
    this.routeRest?.destroy(); this.routeRest = null;
    this.uniforms?.destroy(); this.uniforms = null;
    for (const x of this.layerTextures) x.destroy();
    this.layerTextures = [];
    for (const l of this.texturePool.values()) for (const e of l) e.tex.destroy();
    this.texturePool.clear();
    for (const t of this.glyphTextures.values()) t?.destroy();
    this.glyphTextures.clear();
    for (const t of this.shapeTextures) t.destroy();
    this.shapeTextures = [];
  }

  private createPipelines() {
    const d = this.device;
    const mod = (code: string) => d.createShaderModule({code});
    const copy = mod(copyWGSL), quad = mod(quadWGSL), vibrant = mod(vibrantWGSL), premultiply = mod(premultiplyWGSL), glyph = mod(glyphWGSL);
    const premul: GPUBlendState = {color: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}, alpha: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}};
    const pipe = (module: GPUShaderModule, vs: string, fs: string, format: GPUTextureFormat, blend?: GPUBlendState) =>
      d.createRenderPipeline({layout: 'auto', vertex: {module, entryPoint: vs}, fragment: {module, entryPoint: fs, targets: [{format, blend}]}, primitive: {topology: 'triangle-list'}});
    this.pipes = {
      quad: pipe(quad, 'vsQuad', 'fsQuad', 'rgba8unorm', premul),
      quadStraight: pipe(quad, 'vsQuad', 'fsQuadStraight', 'rgba8unorm', premul),
      quadRounded: pipe(quad, 'vsQuad', 'fsQuadRounded', 'rgba8unorm', premul),
      present: pipe(copy, 'vsFull', 'fsCopy', this.format),
      vibrant: pipe(vibrant, 'vsQuad', 'fsVibrant', 'rgba8unorm'),
      premultiply: pipe(premultiply, 'vsFull', 'fsPremultiply', 'rgba16float'),
      glyph: pipe(glyph, 'vsQuad', 'fsGlyph', 'rgba8unorm'),
      layer: pipe(quad, 'vsQuad', 'fsLayer', 'rgba8unorm', premul),
      lensLayer: pipe(quad, 'vsQuad', 'fsLensLayer', 'rgba8unorm', premul),
      contentLens: pipe(mod(contentLensWGSL), 'vsQuad', 'fsContentLens', 'rgba8unorm', premul),
      portal: pipe(quad, 'vsQuad', 'fsPortal', 'rgba8unorm'),
      vibrantLayer: pipe(vibrant, 'vsQuad', 'fsVibrant', 'rgba8unorm', premul),
      glyphLayer: pipe(glyph, 'vsQuad', 'fsGlyph', 'rgba8unorm', premul),
    };
    this.layerBlur = createCATransitionBlur(d, 'rgba8unorm');
    this.backdrops = createBackdropGPU(d);
    this.edges = createEdgeGPU(d);
    this.bgExt = createExtGPU(d);
  }

  private ensureTargets(w: number, h: number) {
    if (this.targets && this.targets.w === w && this.targets.h === h) return this.targets;
    if (this.targets) for (const t of [this.targets.scene, this.targets.sample, this.targets.dest]) t.destroy();
    const tex = (tw: number, th: number) => this.device.createTexture({size: [Math.max(1, tw), Math.max(1, th)], format: 'rgba8unorm', usage: TEX_USAGE_OF()});
    this.targets = {w, h, scene: tex(w, h), sample: tex(w, h), dest: tex(w, h)};
    this.writes.track(this.targets.scene); this.writes.track(this.targets.sample);
    return this.targets;
  }

  private snapshot(el: HTMLElement, dpr: number, changed: Set<Element>, premul = true, enc?: GPUCommandEncoder): GPUTexture | null {
    const [bw, bh] = borderBoxSize(el), w = Math.round(bw * dpr), h = Math.round(bh * dpr);
    if (w < 1 || h < 1) return null;
    let s = this.snapshots.get(el);
    const stale = !s || s.raw.width !== w || s.raw.height !== h;
    if (stale) {
      s?.raw.destroy(); s?.tex?.destroy();
      s = {raw: this.device.createTexture({size: [w, h], format: 'rgba8unorm', usage: TEX_USAGE_OF()}), tex: null, premul: false, seen: this.frames};
      this.snapshots.set(el, s);
    } else s!.seen = this.frames;
    if (stale || changed.has(el)) {
      try {
        (this.device.queue as DrawQueue).drawElementImageToTexture({source: el}, {texture: s!.raw, size: [w, h]});
        changed.delete(el);
        s!.premul = false;
      } catch {
        this.snapshots.delete(el);
        s!.raw.destroy(); s!.tex?.destroy();
        return null;
      }
    }
    if (!premul) return s!.raw;
    if (!s!.tex) s!.tex = this.device.createTexture({size: [w, h], format: 'rgba16float', usage: TEX_USAGE_OF()});
    if (!s!.premul) {
      const own = !enc, e = enc ?? this.device.createCommandEncoder();
      const p = e.beginRenderPass({colorAttachments: [{view: s!.tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
      p.setPipeline(this.pipes.premultiply);
      p.setBindGroup(0, this.device.createBindGroup({layout: this.pipes.premultiply.getBindGroupLayout(0), entries: [{binding: 0, resource: s!.raw.createView()}]}));
      p.draw(3);
      p.end();
      if (own) this.device.queue.submit([e.finish()]);
      s!.premul = true;
    }
    return s!.tex;
  }

  private applyGlassPalette(g: GlassRecord, glassScheme: GlassScheme, platform: Platform) {
    const tint = g.tint ?? (g.prominent ? 'blue' : undefined);
    const paletteKey = `${glassScheme}/${g.prominent ? tint : ''}/${g.disabled ? 'off' : ''}`;
    if (this.schemes.get(g.el) === paletteKey) return;
    this.schemes.set(g.el, paletteKey);
    const vars = paletteVars(glassScheme, platform);
    if (g.prominent && tint) vars['--lg-label'] = g.bar ? barProminentLabel(glassScheme, this.platform) : prominentLabel(tint, glassScheme);
    if (g.disabled && !g.bar) vars['--lg-label'] = disabledLabel(glassScheme, platform);
    for (const [key, val] of Object.entries(vars)) g.el.style.setProperty(key, val);
    g.el.dataset.glassScheme = glassScheme;
  }

  private syncEnvironment(dark: number, platform: Platform, dpr: number, rawGlasses: GlassRecord[]) {
    const prev = this.env;
    this.env = {dark, platform, dpr};
    if (!prev) return;
    const darkChanged = prev.dark !== dark;
    const platformChanged = prev.platform !== platform;
    const diffusionChanged = prev.platform.diffusion.increased !== platform.diffusion.increased;
    const paletteChanged = prev.platform.palette !== platform.palette;
    const before = prev.platform.pocket.springs, after = platform.pocket.springs;
    if (darkChanged || diffusionChanged || before.visibility !== after.visibility || before.alpha !== after.alpha) {
      for (const st of this.pockets.values()) if (st.timer !== null) clearTimeout(st.timer);
      this.pockets.clear();
    }
    if (darkChanged || platformChanged) {
      for (const a of this.appearances.values()) {
        a.outputs?.reset();
        if (darkChanged) a.tone = null;
      }
    }
    if (darkChanged || paletteChanged) {
      this.schemes = new WeakMap();
      const nextScheme: GlassScheme = dark ? 'dark' : 'light';
      for (const g of rawGlasses) {
        if (g.kind !== 'glass' || !g.el.closest('[data-lg-hidden]')) continue;
        this.applyGlassPalette(g, nextScheme, platform);
        this.pendingChanged.add(g.el);
        for (const w of g.el.querySelectorAll<HTMLElement>('[data-lg-item]')) if (w.closest('.lg-glass') === g.el) this.pendingChanged.add(w);
      }
    }
    if (prev.dpr !== dpr) this.clipPaths.clear();
  }

  private render(changed: Set<Element>) {
    const canvas = this.canvas, root = this.source.root(), dpr = window.devicePixelRatio || 1;
    if (!root) return;
    const [cssW, cssH] = borderBoxSize(canvas);
    const W = Math.max(1, Math.round(cssW * dpr)), H = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const now = performance.now();
    for (const el of this.pendingChanged) if (el.isConnected) changed.add(el);
    this.pendingChanged.clear();
    for (const el of changed) { const p = this.placedOnCanvas.get(el); if (p) this.rasterCover.set(el, p); this.recull.delete(el); }

    const t = this.ensureTargets(W, H);
    const writes = this.writes;
    writes.begin();
    const enc = writes.encoder(this.device.createCommandEncoder());
    const rawGlasses = this.source.glasses();
    let glasses: GlassRecord[];
    if (!this.paintOrderDirty && this.orderedCache && this.orderedCache.raw.length === rawGlasses.length && this.orderedCache.raw.every((g, i) => g === rawGlasses[i])) {
      glasses = this.orderedCache.sorted;
    } else {
      glasses = paintOrder(drawnByUs(rawGlasses), root);
      this.orderedCache = {raw: rawGlasses, sorted: glasses};
      this.paintOrderDirty = false;
    }
    const dark = this.source.dark() ? 1 : 0;
    const platform = this.platform;
    this.syncEnvironment(dark, platform, dpr, rawGlasses);
    const rootChanged = changed.has(root);
    const rootTex = this.snapshot(root, dpr, changed, false, enc);

    let moving = false;
    for (const g of this.source.glasses()) if ((g.flex || g.glowFlex) && g.el.closest('[data-lg-hidden]') && this.pressPose(g, now / 1000)) moving = true;
    const placed: ReturnType<GlassRenderer['place']>[] = [];
    const nearPad = Math.max(cssW, cssH) * 0.25;
    const items = glasses.flatMap((g) => {
      if (g.disabled && g.el.hasAttribute('data-lg-menu-disabled')) {
        g.pressGate = undefined;
        if (g.flex?.active) g.flex.up(now / 1000);
        if (g.glowFlex?.active) g.glowFlex.up(now / 1000);
      }
      if (g.pressGate) { this.openGate(g, root, now / 1000); if (g.pressGate) moving = true; }
      if (g.flex || g.glowFlex) {
        let center = [0, 0];
        if (g.flex?.active && !g.flex.fluid && g.el.hasAttribute('data-lg-button')) {
          const box = layoutBox(g.el, root);
          g.flex.resize([box.w, box.h]);
          if (g.el.style.touchAction === 'pan-y') center = [box.x + box.w / 2, box.y + box.h / 2];
        }
        if (this.pressPose(g, now / 1000, center)) moving = true;
      }
      const p = this.place(g, root);
      placed.push(p);
      if (g.kind === 'root') {
        changed.delete(g.el);
        const isNear = p.box.w > 0 && p.box.h > 0 && p.clip.w > 0 && p.clip.h > 0
          && overlaps({x: p.reach.x - nearPad, y: p.reach.y - nearPad, w: p.reach.w + 2 * nearPad, h: p.reach.h + 2 * nearPad}, p.clip);
        g.child?.()?.setNear(isNear);
        return p.visible ? [{...p, straight: false, fg: null}] : [];
      }
      const isWhole = (v: number) => Math.abs(v - Math.round(v)) < 1e-3;
      const straight = g.kind === 'layer' && p.sx === 1 && p.sy === 1 && !((presentationOf(g.el)?.blur ?? 0) * dpr > .05) && !(presentedEach(g.el, root) < 1)
        && isWhole((p.cx - p.box.w / 2) * dpr) && isWhole((p.cy - p.box.h / 2) * dpr)
        && isWhole(p.box.w * dpr) && isWhole(p.box.h * dpr);
      if (g.kind === 'layer' && g.el.dataset.lgSheetEdge !== undefined) { changed.delete(g.el); return p.visible ? [{...p, straight: false, fg: null}] : []; }
      return p.visible ? [{...p, straight, fg: this.snapshot(g.el, dpr, changed, !straight, enc)}] : [];
    });
    for (const p of placed) this.applyClip(p);
    type Frame = {g: {el: HTMLElement}; box: Rect; cx: number; cy: number; sx: number; sy: number};
    const rootFrame: Frame = {g: {el: root}, box: layoutBox(root, root), cx: root.offsetWidth / 2, cy: root.offsetHeight / 2, sx: 1, sy: 1};
    const glassItems = new Map(items.filter((i) => i.g.kind === 'glass').map((i) => [i.g.el, i]));
    const frameOf = (el: HTMLElement): Frame => { const o = glassItems.get(el); return !o ? rootFrame : o.g.lens ? {...o, ...o.still} : o; };
    const toCanvas = (f: Frame, x: number, y: number): [number, number] => [f.cx + (x - (f.box.x + f.box.w / 2)) * f.sx, f.cy + (y - (f.box.y + f.box.h / 2)) * f.sy];
    const drawableAbove = (el: Element): HTMLElement => { for (let a = el.parentElement; a && a !== root; a = a.parentElement) if (a.hasAttribute('drawable')) return a; return root; };
    const cssShift = (el: Element, f: Element): [number, number] => {
      let x = 0, y = 0;
      for (let a = el.parentElement; a && a !== f && a !== root; a = a.parentElement) {
        if (a.dataset.lgExact != null) continue;
        const s = getComputedStyle(a), t = s.translate === 'none' ? [] : s.translate.split(' ').map(parseFloat), m = s.transform === 'none' ? null : new DOMMatrix(s.transform);
        x += (t[0] || 0) + (m?.m41 ?? 0); y += (t[1] || 0) + (m?.m42 ?? 0);
      }
      return [x, y];
    };
    const placeIn = (n: HTMLElement, f: HTMLElement): Rect => {
      if (n.dataset.lgItem !== undefined && n.parentElement) {
        const h = inFrame(n.parentElement, f), [w, hh] = borderBoxSize(n);
        return {x: h.x + h.w / 2 - w / 2, y: h.y + h.h / 2 - hh / 2, w, h: hh};
      }
      const b = layoutBox(n, root), [dx, dy] = cssShift(n, f);
      return {x: b.x + dx, y: b.y + dy, w: b.w, h: b.h};
    };
    const inFrame = (el: HTMLElement, f: HTMLElement, unscale?: {host: HTMLElement; x: number; y: number; s: number}): Rect => {
      if (el === f) return f === root ? rootFrame.box : layoutBox(f, root);
      if (el !== root && el.hasAttribute('drawable')) return placeIn(el, f);
      const d = drawableAbove(el), db = d === root ? rootFrame.box : layoutBox(d, root), q = d.getBoundingClientRect(), c = el.getBoundingClientRect();
      const kx = q.width / db.w || 1, ky = q.height / db.h || 1;
      let left = c.left, top = c.top, w = c.width, h = c.height;
      if (unscale && unscale.host.contains(el) && d.contains(unscale.host)) { left = unscale.x + (left - unscale.x) / unscale.s; top = unscale.y + (top - unscale.y) / unscale.s; w /= unscale.s; h /= unscale.s; }
      const e = {x: db.x + (left - q.left) / kx, y: db.y + (top - q.top) / ky, w: w / kx, h: h / ky};
      if (d === f || d === root) return e;
      const p = inFrame(d, f);
      return {x: e.x - db.x + p.x, y: e.y - db.y + p.y, w: e.w, h: e.h};
    };
    for (const it of items) {
      if (it.g.kind !== 'vibrant') continue;
      const o = it.g.el.parentElement?.closest<HTMLElement>('.lg-glass');
      if (!o || !glassItems.has(o)) continue;
      const f = frameOf(o), b = placeIn(it.g.el, o);
      [it.cx, it.cy] = toCanvas(f, b.x + b.w / 2, b.y + b.h / 2);
      it.sx = f.sx; it.sy = f.sy;
    }

    const slots = 2 + items.length * 2;
    if (!this.uniforms || this.uniforms.size < slots * UNIFORM_STRIDE) {
      this.uniforms?.destroy();
      this.uniforms = this.device.createBuffer({size: Math.max(4, slots * 2) * UNIFORM_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    }
    const u = new Float32Array((slots * UNIFORM_STRIDE) / 4);
    const at = (slot: number) => (slot * UNIFORM_STRIDE) / 4;
    const rw0 = rootTex ? rootTex.width : W, rh0 = rootTex ? rootTex.height : H;
    u.set([W, H, rw0 / 2, rh0 / 2, rw0 / 2, rh0 / 2], at(0));
    items.forEach((it, i) => {
      const hw = (it.box.w / 2) * it.sx * dpr, hh = (it.box.h / 2) * it.sy * dpr;
      u.set([W, H, it.cx * dpr, it.cy * dpr, hw, hh], at(2 + i * 2));
    });
    this.device.queue.writeBuffer(this.uniforms, 0, u);

    const buf = (slot: number, size: number): GPUBindingResource => ({buffer: this.uniforms!, offset: slot * UNIFORM_STRIDE, size});
    const group = (p: GPURenderPipeline, entries: GPUBindingResource[]) =>
      this.device.createBindGroup({layout: p.getBindGroupLayout(0), entries: entries.map((resource, binding) => ({binding, resource}))});
    const view = (tex: GPUTexture) => tex.createView();
    const bg = dark ? {r: 0, g: 0, b: 0, a: 1} : {r: 1, g: 1, b: 1, a: 1};
    const pass = (target: GPUTexture | GPUTextureView, load: 'clear' | 'load', draw: (p: GPURenderPassEncoder) => void) => {
      const v = target instanceof GPUTexture ? target.createView() : target;
      const p = enc.beginRenderPass({colorAttachments: [{view: v, loadOp: load, storeOp: 'store', clearValue: bg}]});
      draw(p);
      p.end();
    };
    const fullscreen = (p: GPURenderPassEncoder, pipe: GPURenderPipeline, entries: GPUBindingResource[]) => {
      p.setPipeline(pipe);
      p.setBindGroup(0, group(pipe, entries));
      p.draw(3);
    };
    let routeBase: GPUTexture | null = null;
    let routeRestBase: GPUTexture | null = null;
    const glassRegions: Rect[] = [];
    const addRegion = (x0: number, y0: number, x1: number, y1: number) => {
      const rx0 = Math.max(0, Math.floor(x0)), ry0 = Math.max(0, Math.floor(y0));
      const rx1 = Math.min(W, Math.ceil(x1)), ry1 = Math.min(H, Math.ceil(y1));
      if (rx1 <= rx0 || ry1 <= ry0) return;
      let r: Rect = {x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0};
      for (let i = glassRegions.length - 1; i >= 0; i--) {
        if (overlaps(r, glassRegions[i])) { r = bbox([r, glassRegions[i]])!; glassRegions.splice(i, 1); }
      }
      glassRegions.push(r);
    };
    const sampleMargin = (wPt: number, hPt: number, variant: GlassRecord['variant'], lens: LensFrame | null, sc: GlassScheme) => {
      const D = Math.min(wPt, hPt), small = D <= this.platform.luminance.below;
      const r0 = schemeRecipe(this.platform, {scheme: sc, D, Dmin: D, pixelLength: 1 / dpr, frost: 0, small, luminance: sc === 'dark' ? 0 : 1});
      const r1 = schemeRecipe(this.platform, {scheme: sc, D, Dmin: D, pixelLength: 1 / dpr, frost: 0, small, luminance: sc === 'dark' ? 1 : 0});
      const r2 = schemeRecipe(this.platform, {scheme: sc, D, Dmin: D, pixelLength: 1 / dpr, frost: 2, small, luminance: sc === 'dark' ? 0 : 1});
      const pm = Math.max(providerMargin(r0), providerMargin(r1), providerMargin(r2));
      const blur = Math.max(r0.blur.radius2, r1.blur.radius2, r2.blur.radius2, r0.shadow.radius, r1.shadow.radius, r2.shadow.radius);
      const v = this.platform.variants[lens ? 'lens' : variant ?? 'regular'];
      const own = typeof v?.margin === 'function' ? v.margin({width: wPt, height: hPt, scheme: sc, lens: lens ? {h: lens.large ? lens.large.H : lens.glass?.h ?? lens.recipe, ...(lens.glass ? {p: lens.glass.p, blur: lens.glass.blur} : null), tint: lens.tint, shadow: lens.shadow ?? null, large: !!lens.large, q: lens.large?.q ?? 1} : null}) : v?.margin === 'output' ? 0 : v?.margin ?? 0;
      return Math.ceil(Math.max(pm, own ?? 0, lens ? 16 : 0) + 2.8 * blur) * dpr + 8;
    };
    for (const it of items) {
      if (it.g.kind !== 'glass') continue;
      const wPt = Math.max(it.box.w, it.box.w * it.sx * it.shx), hPt = Math.max(it.box.h, it.box.h * it.sy * it.shy);
      const gSc: GlassScheme = dark ? 'dark' : 'light', mg = sampleMargin(wPt, hPt, it.g.variant, it.g.lens ?? null, gSc);
      const image = this.platform.backdropFromShapes && (it.g.shape || it.g.radius === 'ellipse') ? (Math.max(40, it.g.container?.spacing ?? 0) + 1) * dpr : 0;
      const hw = (wPt / 2) * dpr + mg + image, hh = (hPt / 2) * dpr + mg + image;
      addRegion(it.cx * dpr - hw, it.cy * dpr - hh, it.cx * dpr + hw, it.cy * dpr + hh);
      const bd = this.platform.backdropFromShapes ? null : it.g.container?.backdrop;
      if (bd) { const b = layoutBox(bd, root), bmg = sampleMargin(b.w, b.h, it.g.variant, null, gSc); addRegion(b.x * dpr - bmg, b.y * dpr - bmg, (b.x + b.w) * dpr + bmg, (b.y + b.h) * dpr + bmg); }
    }
    let sampleFrom: GPUTexture | null = null, sourceMark = 0, sampleMark = 0, samplePending = false;
    const refreshSample = () => {
      samplePending = false;
      if (!glassRegions.length) return;
      const src = routeBase ?? t.scene, whole = routeBase !== null || src !== sampleFrom || writes.since(t.sample, sampleMark).length > 0;
      const dirty = whole ? [{x: 0, y: 0, w: W, h: H}] : writes.since(src, sourceMark);
      for (const g of glassRegions) {
        const hits: Rect[] = [];
        for (const d of dirty) {
          const x0 = Math.max(g.x, d.x), y0 = Math.max(g.y, d.y), x1 = Math.min(g.x + g.w, d.x + d.w), y1 = Math.min(g.y + g.h, d.y + d.h);
          if (x1 > x0 && y1 > y0) hits.push({x: x0, y: y0, w: x1 - x0, h: y1 - y0});
        }
        const r = bbox(hits);
        if (r) enc.copyTextureToTexture({texture: src, origin: [r.x, r.y]}, {texture: t.sample, origin: [r.x, r.y]}, [r.w, r.h]);
      }
      if (routeBase) { this.lens.group(enc, t.sample, t.scene, 1, false); sampleFrom = null; }
      else sampleFrom = src;
      sourceMark = writes.mark(src); sampleMark = writes.mark(t.sample);
    };
    const scheme = dark ? 'dark' : 'light';
    const idOf = (o: object) => {
      let id = this.glassIds.get(o);
      if (!id) this.glassIds.set(o, (id = `g${nextId++}`));
      return id;
    };
    const liveGlassId = (g: GlassRecord) => g.container ? `${idOf(g.container)}${g.variant === 'clear' ? 'c' : ''}` : idOf(g.el);
    const byGlass = new Map<string, (typeof items)[number][]>();
    const firstFade = new Map<string, string>(), fadeGroups = new Map<string, string>(), lookIds = new Map<string, string>();
    const captures = new Map<string, string>();
    let under: {it: (typeof items)[number]; base: string} | null = null as {it: (typeof items)[number]; base: string} | null;
    for (const it of items) {
      if (it.g.kind !== 'glass') continue;
      const c = inPortal(it.g.el) ? null : it.g.container, base = c ? liveGlassId(it.g) : idOf(it.g.el);
      let id = base;
      if (c) {
        const p = presentedGlass(it.g.el, root), own = it.g.el.dataset.lgOwnGlass;
        const fade = `${p.glass} ${p.layer} ${p.materialize} ${p.dematerialize}${own ?? ''}`, first = firstFade.get(base);
        if (first === undefined) firstFade.set(base, fade);
        else if (first !== fade) { const k = `${base}|${fade}`; id = fadeGroups.get(k) ?? `${base}/${idOf(it.g.el)}`; fadeGroups.set(k, id); }
        lookIds.set(id, base);
        if (own === 'shared') { captures.set(id, base); captures.set(base, base); }
        if (own === 'under') under = {it, base};
      }
      if (!byGlass.has(id)) byGlass.set(id, []);
      byGlass.get(id)!.push(it);
    }
    this.lookIds = lookIds;
    const lookOf = (id: string) => lookIds.get(id) ?? id;
    const glassOf = new Map([...byGlass].flatMap(([id, members]) => members.map((m) => [m, {id, members}] as const)));
    const pocketIdOf = (h: HTMLElement) => {
      let id = this.pocketIds.get(h);
      if (!id) this.pocketIds.set(h, (id = `p${nextId++}`));
      return id;
    };
    const pocketKey = (p: {host: HTMLElement; edge: 'top' | 'bottom'}) => `${pocketIdOf(p.host)}${p.edge === 'top' ? 't' : 'b'}`;
    const bands = new Map<string, {host: HTMLElement; edge: 'top' | 'bottom'; hardBottom?: number; x0: number; y0: number; x1: number; y1: number; floating: HTMLElement[]; attached: boolean; palette?: number; fade?: number; left?: number; hardTop?: number; short?: number}>();
    const addBar = (p: {host: HTMLElement; edge: 'top' | 'bottom'; hardBottom?: number}, b: Rect, attached: boolean) => {
      const key = pocketKey(p), o = bands.get(key);
      if (o) Object.assign(o, {x0: Math.min(o.x0, b.x), y0: Math.min(o.y0, b.y), x1: Math.max(o.x1, b.x + b.w), y1: Math.max(o.y1, b.y + b.h), hardBottom: o.hardBottom ?? p.hardBottom, attached: o.attached || attached});
      else bands.set(key, {...p, x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h, floating: [], attached});
    };
    for (const it of items) {
      const floating = it.g.kind === 'layer' && it.g.el.hasAttribute('data-lg-floating');
      if (!floating && (it.g.kind !== 'glass' || it.g.variant === 'clear' || it.g.variant === 'text' || it.g.lens)) continue;
      if (it.g.el.hasAttribute('data-lg-band-skip')) continue;
      const p = pocketOf(it.g.el), b = p ? layoutBox(it.g.el, root) : null;
      if (!p || !b || !floating && Math.min(b.w, b.h) > 64) continue;
      const key = pocketKey(p), o = bands.get(key);
      if (floating) { if (o) o.floating.push(it.g.el); else bands.set(key, {...p, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, floating: [it.g.el], attached: false}); }
      const region = floating ? it.g.el.dataset.lgPocketRegion?.split(' ').map(Number) : null;
      if (floating && !(region?.length === 2 && region.every(Number.isFinite))) continue;
      const b0 = region ? layoutBox(it.g.el.closest<HTMLElement>('[data-lg-edge]') ?? it.g.el, root) : b;
      if (region) Object.assign(b0, {x: b.x, w: b.w, y: b0.y + region[0], h: region[1] - region[0]});
      const bt = floating ? null : it.g.el.closest<HTMLElement>('[data-lg-band-top]');
      if (bt) { const y = layoutBox(bt, root).y + Number(bt.dataset.lgBandTop); Object.assign(b0, {y, h: b0.y + b0.h - y}); }
      const registered = edgePocketsOf(it.g.el);
      addBar(p, b0, !registered || registered.some((r) => r.host === p.host && r.edge === p.edge));
      for (const r of registered ?? []) if (r.host !== p.host || r.edge !== p.edge) addBar(r, b0, true);
      if (it.g.el.hasAttribute('data-lg-search-drawer')) Object.assign(bands.get(key)!, {palette: b0.h, fade: presentationOf(it.g.el)?.edge?.opacity ?? 1, left: presentationOf(it.g.el)?.edge?.left ?? undefined});
    }
    const pocketFrames = new Map<string, {frame: PocketFrame; scroll: HTMLElement | null; host: HTMLElement}>();
    for (const [id, band] of bands) {
      if (!Number.isFinite(band.y0)) continue;
      const host = band.host, top = band.edge === 'top', pScheme: GlassScheme = dark ? 'dark' : 'light';
      const asked = host.dataset.lgPocket, style = asked === 'soft' || asked === 'hard' || asked === 'hidden' ? asked
        : this.platform.pocket.automatic !== 'byTitle' || band.palette ? 'soft' : band.floating.length ? 'hard' : 'hidden';
      let st = this.pockets.get(id);
      if (!st) {
        st = {replay: false, darkening: 0, style, glass: pScheme, material: pocketMaterial(), visibility: criticalSpring(this.platform.pocket.springs.visibility), replayAlpha: criticalSpring(this.platform.pocket.springs.alpha), blackAlpha: criticalSpring(this.platform.pocket.springs.alpha),
          velocity: 0, scrollTop: 0, scrollAt: null, lumaAt: (Math.floor((performance.now()) / this.platform.pocket.interval) + 1) * this.platform.pocket.interval, timer: null};
        st.darkening = pocketLumaStyle(pScheme, pScheme, pScheme === 'light' ? 1 : 0, st, 0, undefined, this.platform).darkening;
        const a0 = pocketAlphas(style, pScheme, pScheme, st.replay, this.platform);
        st.replayAlpha.set(a0.replay, now); st.blackAlpha.set(a0.black, now);
        const fromId = host.dataset.lgPocketFrom, fromHost = fromId ? document.querySelector<HTMLElement>(`[data-lg-pocket-id="${CSS.escape(fromId)}"]`) : null;
        const src = fromHost ? this.pockets.get(pocketKey({host: fromHost, edge: band.edge})) : undefined;
        if (src) { st.replayAlpha.set(src.replayAlpha.sample(now).value, now); st.blackAlpha.set(src.blackAlpha.sample(now).value, now); st.inherited = true; }
        const [bx, by] = presentedOffset(host, root);
        st.born = bx !== 0 || by !== 0;
        this.pockets.set(id, st);
      }
      const restyled = st.style !== style && !(this.platform.pocket.automatic === 'byTitle' && asked !== 'soft' && asked !== 'hard' && asked !== 'hidden');
      st.style = style;
      const drawn = style === 'hidden' && !restyled && st.drawn === 'hard' && band.attached && !(st.visibility.target === 0 && st.visibility.sample(now).settled) ? 'hard' : style;
      st.drawn = drawn;
      const hb = layoutBox(host, root), x0 = Math.floor(hb.x * dpr), x1 = Math.ceil((hb.x + hb.w) * dpr);
      const moved = top ? Number(host.querySelector<HTMLElement>(':scope > [data-lg-scroll]')?.dataset.lgEdgeBottom) : NaN, by1 = Number.isFinite(moved) && !(band.palette && this.platform.pocket.rebuilt?.palette) ? moved : band.y1;
      const oy = top ? hb.y * dpr : (band.y0 - 64.8) * dpr;
      const y0 = Math.floor(top ? oy : style === 'hard' ? band.y0 * dpr : oy), y1 = Math.ceil(top ? (style === 'hard' ? Math.max(by1, band.hardBottom ?? 0) : by1 + 64.8) * dpr : (hb.y + hb.h) * dpr);
      st.host = host;
      const [mx, my] = st.born ? presentedOffset(host, root) : [0, 0];
      const lumaLead = top ? Number(host.querySelector<HTMLElement>(':scope > [data-lg-scroll]')?.dataset.lgLumaLead) || 0 : 0;
      const lx0 = Math.max(hb.x, (top ? hb.x + lumaLead : band.x0) + mx), lx1 = Math.min(hb.x + hb.w, (top ? hb.x + hb.w : band.x1) + mx);
      st.lumaOff = lx1 - lx0 < 1;
      const cx0 = x0 + Math.floor((lx0 * dpr - x0) / 16) * 16, cx1 = x0 + Math.ceil((lx1 * dpr - x0) / 16) * 16;
      const cy0 = oy + Math.floor(((band.y0 + my) * dpr - oy) / 16) * 16, cy1 = oy + Math.ceil(((band.y1 + my) * dpr - oy) / 16) * 16;
      const scroll = host.querySelector<HTMLElement>(':scope > [data-lg-scroll]');
      let reaches = true;
      if (scroll) {
        const sTop = scroll.scrollTop;
        if (st.scrollAt !== null && now > st.scrollAt) st.velocity = Math.abs(sTop - st.scrollTop) / (now - st.scrollAt);
        st.scrollTop = sTop; st.scrollAt = now;
        let extent = 0;
        for (const c of scroll.children) if (c instanceof HTMLElement) extent = Math.max(extent, c.offsetTop + c.offsetHeight + (parseFloat(getComputedStyle(c).marginBottom) || 0));
        extent = Math.min(scroll.scrollHeight, extent + (parseFloat(getComputedStyle(scroll).paddingBottom) || 0));
        const sb = layoutBox(scroll, root), contentTop = sb.y - sTop + (Number(scroll.dataset.lgContentTop) || 0), contentBottom = sb.y - sTop + extent;
        reaches = Math.min(band.y1, contentBottom) > Math.max(band.y0, contentTop) + .0001;
      }
      const target = pocketAlphas(style, pScheme, st.glass, st.replay, this.platform), visible = style === 'hidden' || !band.attached ? 0 : asked === 'hard' || reaches ? 1 : 0;
      const reattached = st.attached !== band.attached;
      st.attached = band.attached;
      const atOnce = scroll?.dataset.lgEdgeAtOnce, snap = atOnce !== undefined && atOnce !== st.atOnce;
      st.atOnce = atOnce;
      const latchAt = Math.max(now, st.latchAt ?? now);
      const fade = band.fade ?? 1, held = fade < 1 && st.shown !== undefined, shows = held && fade > 0 ? +st.shown! : visible;
      for (const [spring, v] of [[st.replayAlpha, target.replay], [st.blackAlpha, target.black], [st.visibility, shows]] as const)
        if (held && spring === st.visibility) spring.set(v, now); else if (restyled || (reattached || snap) && spring === st.visibility) spring.set(v, now); else spring.retarget(v, spring === st.visibility ? now : latchAt);
      const appear = band.palette ? this.platform.pocket.rebuilt?.palette?.appear : undefined;
      if (shows && !st.shown) st.shownAt = appear && st.shown !== undefined && !held ? now : -Infinity;
      st.shown = shows > 0;
      const grown = appear && st.shownAt !== undefined ? easeInOut(Math.min(1, Math.max(0, (now - st.shownAt) / (appear.seconds * 1000)))) : 1;
      if (grown < 1) moving = true;
      const vis = st.visibility.sample(now), ra = st.replayAlpha.sample(now), ba = st.blackAlpha.sample(now);
      if (!vis.settled || !ra.settled || !ba.settled) moving = true;
      const a = {replay: ra.value, black: ba.value};
      if (st.inherited && ra.settled && ba.settled) st.inherited = false;
      const label = this.platform.pocket.titleColor === 'label';
      const fstyle = label ? pScheme : pocketFloatingStyle(pScheme, visible > 0, st.inherited ? (ba.value * 2 > pocketAlphas(style, pScheme, st.glass, false, this.platform).black ? 1 : 0) : st.darkening);
      const ink = fstyle === 'dark' ? 1 : 0, shown = visible > 0;
      st.floating ??= criticalSpring(this.platform.pocket.springs.alpha, ink);
      if (st.floating.target !== ink) {
        if (!label && st.floatingVisible === shown && !st.inherited && st.latchAt !== undefined) st.floating.retarget(ink, Math.max(now, st.latchAt + this.platform.pocket.springs.floatingDelay));
        else st.floating.set(ink, now);
      }
      st.floatingVisible = shown;
      const fl = st.floating.sample(now);
      if (!fl.settled) moving = true;
      const level = Math.round(Math.min(1, Math.max(0, fl.value)) * 255), color = level === 255 ? '#fff' : level === 0 ? '#000' : `rgb(${level}, ${level}, ${level})`;
      for (const el of band.floating) {
        if (el.dataset.lgFloatingStyle !== fstyle) el.dataset.lgFloatingStyle = fstyle;
        if (el.style.getPropertyValue('--lg-floating') !== color) el.style.setProperty('--lg-floating', color);
      }
      const floats = band.floating.length > 0, inset = floats ? 0 : Math.min(10, (band.y1 - band.y0) / 2);
      const contourY = (top ? by1 - inset : band.y0 + inset) * dpr;
      const rp = this.platform.pocket.rebuilt, rb = drawn === 'soft' || (drawn === 'hard' && rp?.hard) ? rp : undefined, rhard = drawn === 'hard' ? rp?.hard : undefined;
      const pal = top && style === 'soft' && band.palette ? rb?.palette : undefined;
      const leaving = pal && band.left !== undefined;
      const rh = !rb ? 0 : pal ? Math.round((by1 + pal.outset - hb.y - (leaving ? Math.max(0, band.left! - pal.appear.from) : pal.appear.from * (1 - grown))) * dpr) : rhard ? Math.round((top ? Math.max(by1 + rhard.outset, band.hardBottom ?? 0) - hb.y : hb.y + hb.h - (band.short ?? 0) - (band.hardTop ?? band.y0) + rhard.outset) * dpr) : Math.round(rb.height * dpr);
      const ry0 = rb ? (top ? Math.floor(hb.y * dpr) : Math.ceil((hb.y + hb.h - (rhard ? band.short ?? 0 : 0)) * dpr) - rh) : y0, ry1 = rb ? ry0 + rh : y1;
      const frame: PocketFrame = {rect: [x0, ry0, x1 - x0, ry1 - ry0], style: drawn, ...(rb ? {rebuilt: rhard
        ? {replay: rb.replay[pScheme], radius: rhard.radius.from + (rhard.radius.to - rhard.radius.from) * Math.max(0, Math.min(1, (rh / dpr - rhard.radius.at[0]) / (rhard.radius.at[1] - rhard.radius.at[0]))), mask: edgeMask(rh / dpr, rhard.reach, rhard.least), maskG: EVEN_MASK, wide: {radius: rb.wide.radius, ...rb.wide[pScheme]},
          matrix: rhard.matrix, keyline: {color: rhard.keyline[pScheme], width: rhard.keyline.width}}
        : {replay: leaving ? 0 : rb.replay[pScheme], ...(pal ? {replayFrom: rh * (by1 - band.palette! - hb.y) / (by1 + pal.outset - hb.y)} : {}), radius: (pal ?? rb).radius, mask: leaving ? EVEN_MASK : rb.mask, maskG: leaving ? EVEN_MASK : rb.mask, wide: {radius: rb.wide.radius, ...rb.wide[pScheme]}}} : {}), blur: floats, top, grid: top ? [(hb.x - 120) * dpr, (hb.y - 120) * dpr] : [(hb.x - 65 - 120) * dpr, contourY - 120 * dpr], contour: [(hb.x - 65) * dpr, contourY, (hb.x + hb.w + 65) * dpr],
        radius: (floats ? 18 : 24) * dpr, dpr, opacity: vis.value * grown * (pal ? band.fade ?? 1 : 1), replay: a.replay, black: a.black, luma: [cx0, cy0, cx1 - cx0, cy1 - cy0]};
      pocketFrames.set(id, {frame, scroll, host});
    }
    for (const id of this.pocketGPU.ids()) if (!pocketFrames.has(id)) { this.pocketGPU.release(id); this.pockets.delete(id); }
    const pocketStarts = new Map<HTMLElement, string[]>(), pocketEnds = new Map<(typeof items)[number] | null, string[]>();
    for (const [id, {scroll}] of pocketFrames) {
      const k = scroll ? items.findIndex((it) => it.g.el === scroll) : -1;
      if (scroll && k >= 0) pocketStarts.set(scroll, [...(pocketStarts.get(scroll) ?? []), id]);
      let e = k + 1;
      while (scroll && e < items.length && scroll.contains(items[e].g.el)) e++;
      const at = e < items.length ? items[e] : null;
      pocketEnds.set(at, [...(pocketEnds.get(at) ?? []), id]);
    }
    this.groupGPU.begin(writes, (n) => this.uniformPool.take(n));
    const groups = new Map<HTMLElement, {first: number; last: number; saved: GroupSaved | null; done: boolean}>(), itemIndex = new Map(items.map((it, i) => [it, i]));
    const identity = new Map<HTMLElement, boolean>(), isIdentity = (el: HTMLElement) => {
      let v = identity.get(el);
      if (v === undefined) { const o = presentationOf(el)?.opacity ?? 1; identity.set(el, v = !(o < 1) && !el.dataset.lgCard && !el.hasAttribute('data-lg-below-card') && el.dataset.lgGroup !== 'clip'); }
      return v;
    };
    items.forEach((it, i) => {
      for (let gEl = it.g.el.closest<HTMLElement>('[data-lg-group]'); gEl; gEl = gEl.parentElement?.closest<HTMLElement>('[data-lg-group]') ?? null) {
        if (isIdentity(gEl)) continue;
        const g = groups.get(gEl);
        if (g) g.last = i; else groups.set(gEl, {first: i, last: i, saved: null, done: false});
      }
    });
    const elementOf = (it: (typeof items)[number]) => {
      const wPt = it.box.w * it.sx * it.shx, hPt = it.box.h * it.sy * it.shy;
      const snap = it.g.lens || it.g.snap === false ? (v: number) => v : snapDevicePixel;
      const [fx, fy] = it.free ?? [0, 0], lx = snap((it.box.x - fx) * dpr), ly = snap((it.box.y - fy) * dpr), x0 = lx + fx * dpr, y0 = ly + fy * dpr;
      const w0 = snap((it.box.x - fx + it.box.w) * dpr) - lx, h0 = snap((it.box.y - fy + it.box.h) * dpr) - ly;
      const w = w0 * it.sx * it.shx, h = h0 * it.sy * it.shy;
      return {member: it, contents: null as number | null, path: null as {local: {segments: Float32Array; contours: Contour[]; at: number[]; k: number[]}; key: string} | null, rect: {x: x0 + (w0 - w) / 2 + it.tx * dpr, y: y0 + (h0 - h) / 2 + it.ty * dpr, w, h},
        radius: it.g.motion?.radius !== undefined ? it.g.motion.radius : typeof it.g.radius === 'number' ? it.g.radius * Math.min(it.sx * it.shx, it.sy * it.shy) : it.g.radius === 'rounded' ? (this.platform.pressedRecipeAtLayout ? roundedRadius(h0 / dpr) * Math.min(it.sx * it.shx, it.sy * it.shy) : roundedRadius(h / dpr)) : Math.min(wPt, hPt) / 2, cornerStyle: it.g.radius === 'circle' || it.g.radius === 'ellipse' || it.g.radius === 0 || it.g.corner === 'circular' ? 0 : 1,
        bottomRadius: typeof it.g.radius === 'number' && it.g.bottomRadius !== undefined && it.g.motion?.radius === undefined ? it.g.bottomRadius * Math.min(it.sx * it.shx, it.sy * it.shy) : undefined};
    };
    const reach = (e: ReturnType<typeof elementOf>) => e.member.g.tint || e.member.g.prominent ? 11 : 0;
    const inBox = (e: ReturnType<typeof elementOf>) => {
      if (e.member.g.shape) {
        const f = flattenPath(e.member.g.shape), X = e.rect.x / dpr, Y = e.rect.y / dpr, kx = e.rect.w / dpr / e.member.box.w, ky = e.rect.h / dpr / e.member.box.h;
        const key = `${X},${Y},${kx},${ky}|${e.member.g.shape}`, b = f.bounds;
        return {...e, contents: reach(e), path: {local: {segments: f.segments, contours: f.contours, at: [X, Y], k: [kx, ky]}, key}, rect: {x: (X + b.x * kx) * dpr, y: (Y + b.y * ky) * dpr, w: b.w * kx * dpr, h: b.h * ky * dpr}};
      }
      if (e.member.g.radius === 'capsule') e.radius = Math.min(e.rect.w, e.rect.h) / dpr / 2;
      if (e.member.g.radius === 'ellipse' && Math.abs(e.rect.w - e.rect.h) / dpr >= .001) return {...e, contents: reach(e)};
      if (e.member.g.radius !== 'circle' && e.member.g.radius !== 'ellipse') return e;
      const side = Math.min(e.rect.w, e.rect.h);
      return {...e, radius: side / dpr / 2, rect: {x: e.rect.x + (e.rect.w - side) / 2, y: e.rect.y + (e.rect.h - side) / 2, w: side, h: side}};
    };
    const hull = (a: Rect, b: Rect): Rect => {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      return {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y};
    };
    const elementsOf = (members: (typeof items)[number][]) => {
      const out: ReturnType<typeof elementOf>[] = [], unions = new Map<string, ReturnType<typeof elementOf>>();
      for (const m of members) {
        const e = elementOf(m), first = m.g.container && m.g.union !== undefined ? unions.get(m.g.union) : undefined;
        if (first) first.rect = hull(first.rect, e.rect);
        else {
          out.push(e);
          if (m.g.container && m.g.union !== undefined) unions.set(m.g.union, e);
        }
      }
      return out.map(inBox);
    };
    const live = new Set<string>();
    const ownerOf = (it: (typeof items)[number]) => (it.g.kind === 'vibrant' ? (it.g.el.parentElement?.closest('.lg-glass') as HTMLElement | null) : null);
    const owned = new Set(items.filter((it) => { const o = ownerOf(it); return o && items.some((g) => g.g.el === o && g.g.kind === 'glass'); }));
    const unders = new Map<string, GPUTexture>();
    const underOf = (el: Element) => { const k = el.closest('[data-lg-under]')?.getAttribute('data-lg-under'); return k != null ? unders.get(k) ?? null : null; };
    const underTexture = (k: string) => { let x = unders.get(k); if (!x) { x = this.frameTexture(W, H); enc.copyTextureToTexture({texture: t.scene}, {texture: x}, [W, H]); unders.set(k, x); } return x; };
    const toneWeights = new Map<Element, {scheme: GlassScheme; w: number}>();
    const toneAt = (tone: Tone, scheme: GlassScheme, el: Element) => {
      const to = toneOwn(tone, scheme, el), w = el.closest<HTMLElement>('[data-lg-tone-from]')?.dataset.lgToneFrom, from = w ? toneFromMatrix(tone, scheme, this.platform) : null;
      return from ? from.map((v, i) => v + (to[i] - v) * +w!) : to;
    };
    const toneOwn = (tone: Tone, scheme: GlassScheme, el: Element) => {
      const tw = toneWeights.get(el.parentElement?.closest('.lg-glass') ?? el);
      if (!tw || tw.scheme !== scheme || tw.w === (scheme === 'dark' ? 1 : 0)) return toneMatrix(tone, scheme, this.toneSystem(el, scheme), this.platform);
      const a = toneMatrix(tone, 'light', this.toneSystem(el, 'light'), this.platform), b = toneMatrix(tone, 'dark', this.toneSystem(el, 'dark'), this.platform);
      return a.map((v, i) => v + (b[i] - v) * tw.w);
    };
    const barVibrant = this.platform.menuOneGlass ? '[data-lg-item] .lg-vibrant, [data-lg-portal] .lg-vibrant' : '[data-lg-item] .lg-vibrant';
    const drawVibrants = (list: (typeof items)[number][], scheme: GlassScheme) => {
      let run: NonNullable<ReturnType<typeof vibrantDraw>>[] = [];
      const flush = () => { if (run.length) { const draws = run; run = []; pass(t.scene, 'load', (p) => { for (const v of draws) v.draw(p); }); } };
      for (const vi of list) {
        const v = vibrantDraw(vi, scheme);
        if (!v) continue;
        const [x0, y0, x1, y1] = v.box;
        if (!v.under) {
          if (run.some(({box: b}) => x0 < b[2] && b[0] < x1 && y0 < b[3] && b[1] < y1)) flush();
          enc.copyTextureToTexture({texture: t.scene, origin: [x0, y0]}, {texture: t.dest, origin: [x0, y0]}, [x1 - x0, y1 - y0]);
        }
        run.push(v);
      }
      flush();
    };
    const vibrantDraw = (vi: (typeof items)[number], scheme: GlassScheme) => {
      const j = items.indexOf(vi), under = underOf(vi.g.el);
      if (!vi.fg || !vi.g.tone) return null;
      if (offscreen && bare && vi.g.el.matches(barVibrant)) return null;
      const bx = vi.cx - (vi.box.w / 2) * vi.sx, by = vi.cy - (vi.box.h / 2) * vi.sy, bw = vi.box.w * vi.sx, bh = vi.box.h * vi.sy;
      const x0 = Math.max(0, Math.floor(Math.max(bx, vi.clip.x) * dpr)), y0 = Math.max(0, Math.floor(Math.max(by, vi.clip.y) * dpr));
      const x1 = Math.min(W, Math.ceil(Math.min(bx + bw, vi.clip.x + vi.clip.w) * dpr)), y1 = Math.min(H, Math.ceil(Math.min(by + bh, vi.clip.y + vi.clip.h) * dpr));
      if (x1 <= x0 || y1 <= y0) return null;
      let opacity = presentedEach(vi.g.el, root);
      for (let a: HTMLElement | null = vi.g.el.parentElement; a && a !== root; a = a.parentElement) opacity *= parseFloat(getComputedStyle(a).opacity);
      if (opacity <= 0) return null;
      this.device.queue.writeBuffer(this.uniforms!, (3 + j * 2) * UNIFORM_STRIDE, new Float32Array([...toneAt(vi.g.tone, scheme, vi.g.el), opacity, under ? 1 : 0, clampsBeforeCoverage(vi.g.tone, this.platform) ? 1 : 0]));
      const pipe = under ? this.pipes.vibrantLayer : this.pipes.vibrant;
      return {box: [x0, y0, x1, y1], under, draw: (p: GPURenderPassEncoder) => {
        p.setScissorRect(x0, y0, x1 - x0, y1 - y0);
        p.setPipeline(pipe);
        p.setBindGroup(0, group(pipe, [view(vi.fg!), this.sampler, buf(2 + j * 2, 32), view(under ?? t.dest), buf(3 + j * 2, 96)]));
        p.draw(6);
      }};
    };

    this.backdrops.flush();
    this.edges.flush();
    this.bgExt.flush();
    for (const x of this.shapeTextures) x.destroy();
    this.shapeTextures = [];
    const glyphTexture = (url: string) => {
      if (!this.glyphTextures.has(url)) {
        this.glyphTextures.set(url, null);
        fetch(url).then((r) => r.blob()).then((b) => createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'})).then((bitmap) => {
          const tex = this.device.createTexture({size: [bitmap.width, bitmap.height], format: 'rgba8unorm', usage: TEX_USAGE_OF()});
          this.device.queue.copyExternalImageToTexture({source: bitmap}, {texture: tex}, [bitmap.width, bitmap.height]);
          this.glyphTextures.set(url, tex);
          this.invalidate();
        });
      }
      return this.glyphTextures.get(url);
    };
    const glyphPlace = (m: Frame, el: HTMLElement, unscale?: {host: HTMLElement; x: number; y: number; s: number}, listY = 0) => {
      let tex = glyphTexture(el.dataset.lgGlyphsGpu!);
      if (!tex) return null;
      const r = layoutBox(el, root), e = inFrame(el, m.g.el, unscale);
      const v = el.dataset.lgEdge !== undefined ? el.closest<HTMLElement>('.lg-vibrant') : null, vp = v?.parentElement;
      let ex = 0, ey = 0;
      if (v && vp && m.g.el.contains(v) && vp.children.length === 1 && !vp.hasAttribute('drawable')) {
        const a = placeIn(v, m.g.el), b = inFrame(vp, m.g.el);
        if (Math.abs(a.w - b.w) < .02 && Math.abs(a.h - b.h) < .02) { ex = b.x - a.x; ey = b.y - a.y; }
      }
      const own = unscale || !r.w ? 1 : e.w / r.w, ownY = unscale || !r.h ? 1 : e.h / r.h;
      const lx = e.x + ex + (r.w * own) / 2 - (m.box.x + m.box.w / 2), ly = e.y + ey + (r.h * ownY) / 2 - (m.box.y + m.box.h / 2);
      const hw0 = (tex.width / 2) * (dpr / Math.round(tex.width / r.w)) * own, hh0 = (tex.height / 2) * (dpr / Math.round(tex.width / r.w)) * ownY;
      const phase = (el.closest<HTMLElement>('[data-lg-phase]')?.dataset.lgPhase ?? '0 0').split(' ').map(Number), own0 = phase[0] && el.closest('[data-lg-unsnapped]') ? phase[0] : 0;
      const restX = snapDevicePixel((m.box.x + m.box.w / 2 + lx) * dpr - hw0 - own0) + own0 + hw0 - (m.box.x + m.box.w / 2) * dpr;
      const listPx = listY * dpr;
      const restY = snapDevicePixel((m.box.y + m.box.h / 2 + ly) * dpr - hh0 - listPx) + listPx + hh0 - (m.box.y + m.box.h / 2) * dpr;
      let cx = m.cx * dpr + restX * m.sx, cy = m.cy * dpr + restY * m.sy;
      const texel = dpr / Math.round(tex.width / r.w);
      let hw = (tex.width / 2) * texel * m.sx * own, hh = (tex.height / 2) * texel * m.sy * ownY;
      if (m.sx === 1 && m.sy === 1) { cx = snapDevicePixel(cx - hw - phase[0]) + hw + phase[0]; cy = snapDevicePixel(cy - hh - phase[1]) + hh + phase[1]; }
      let pad = el.dataset.lgEdge !== undefined ? 1 : 0;
      const shapes = el.dataset.lgShapes;
      if (shapes && !(m.sx === 1 && m.sy === 1)) {
        const X0 = Math.floor(cx - hw) - 1, Y0 = Math.floor(cy - hh) - 1, cw = Math.ceil(cx + hw) + 1 - X0, ch = Math.ceil(cy + hh) + 1 - Y0;
        const canvas = new OffscreenCanvas(cw, ch), c = canvas.getContext('2d')!;
        c.fillStyle = '#fff';
        for (const sh of this.parsedShapes(shapes)) {
          c.setTransform(m.sx * dpr, 0, 0, m.sy * dpr, cx - hw - X0 + sh.x * m.sx * dpr, cy - hh - Y0 + sh.y * m.sy * dpr);
          c.fill(sh.path, sh.rule);
        }
        tex = this.device.createTexture({size: [cw, ch], format: 'rgba8unorm', usage: TEX_USAGE_OF()});
        this.device.queue.copyExternalImageToTexture({source: canvas}, {texture: tex}, [cw, ch]);
        this.shapeTextures.push(tex);
        cx = X0 + cw / 2; cy = Y0 + ch / 2; hw = cw / 2; hh = ch / 2; pad = 0;
      }
      const rot = (Number(el.closest<HTMLElement>('[data-lg-rotate]')?.dataset.lgRotate) || 0) * Math.PI / 180;
      return {tex, cx, cy, hw, hh, pad, rot};
    };
    const drawGlyphs = (m: (typeof items)[number], s: number[], scheme: GlassScheme, overPage = false) => {
      for (const el of m.g.el.querySelectorAll<HTMLElement>('[data-lg-glyphs-gpu]')) {
        if (layerOf(el)) continue;
        if (offscreen && bare && el.closest(barVibrant)) continue;
        const at = glyphPlace(m, el);
        if (!at) continue;
        const {tex, cx, cy, pad, rot} = at, hw = Math.abs(Math.cos(rot)) * at.hw + Math.abs(Math.sin(rot)) * at.hh, hh = Math.abs(Math.sin(rot)) * at.hw + Math.abs(Math.cos(rot)) * at.hh;
        const cb = clipBox(el, root), c0 = Math.floor(cb.x * dpr + 1e-6), c1 = Math.floor(cb.y * dpr + 1e-6), c2 = Math.ceil((cb.x + cb.w) * dpr - 1e-6), c3 = Math.ceil((cb.y + cb.h) * dpr - 1e-6);
        const x0 = Math.max(s[0], c0, Math.floor(cx - hw) - pad), y0 = Math.max(s[1], c1, Math.floor(cy - hh) - pad), x1 = Math.min(s[0] + s[2], c2, Math.ceil(cx + hw) + pad), y1 = Math.min(s[1] + s[3], c3, Math.ceil(cy + hh) + pad);
        if (x1 <= x0 || y1 <= y0) continue;
        const rgba = getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number);
        let opacity = presentedEach(el, root);
        for (let a: HTMLElement | null = el.parentElement; a && a !== root; a = a.parentElement) opacity *= parseFloat(getComputedStyle(a).opacity);
        rgba[3] = (rgba[3] ?? 1) * opacity;
        const u = this.uniformPool.take(368);
        this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, cx, cy, at.hw, at.hh, pad, rot]));
        const tone = items.find((v) => v.g.kind === 'vibrant' && v.g.tone && v.g.el.contains(el))?.g.tone;
        const under = tone ? underOf(el) : null, pipe = under ? this.pipes.glyphLayer : this.pipes.glyph;
        this.device.queue.writeBuffer(u, 256, new Float32Array([rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, rgba[3] ?? 1, ...(tone ? toneAt(tone, scheme, el) : new Float32Array(20)), tone ? 1 : 0, overPage ? 1 : 0, under ? 1 : 0, tone && clampsBeforeCoverage(tone, this.platform) ? 1 : 0]));
        if (!under) enc.copyTextureToTexture({texture: t.scene, origin: [x0, y0]}, {texture: t.dest, origin: [x0, y0]}, [x1 - x0, y1 - y0]);
        pass(t.scene, 'load', (p) => {
          p.setScissorRect(x0, y0, x1 - x0, y1 - y0);
          p.setPipeline(pipe);
          p.setBindGroup(0, group(pipe, [view(tex), this.sampler, {buffer: u, offset: 0, size: 32}, view(under ?? t.dest), {buffer: u, offset: 256, size: 112}]));
          p.draw(6);
        });
      }
    };

    this.recycleFrameTextures();
    const usedEls = new Set<Element>(), layerIds = new Set<unknown>(), drawnLayers = new Set<Element>();
    let drawOne: (it: (typeof items)[number]) => void = () => {};
    let offscreen = 0, bare = false;
    let consumer = -1;
    const layerOf = (el: Element) => el.closest<HTMLElement>('[data-lg-layer]');
    const layerGlass = (h: HTMLElement) => { for (let e = h.parentElement?.closest<HTMLElement>('.lg-glass'); e; e = e.parentElement?.closest<HTMLElement>('.lg-glass')) if (glassItems.has(e)) return e; return null; };
    const placedItems: {el: HTMLElement; m: DOMMatrix; w: number; h: number; owner: HTMLElement}[] = [];
    const itemTexture = (host: HTMLElement) => {
      const w = host.querySelector<HTMLElement>(':scope > [data-lg-item]');
      if (!w) return null;
      const src = (w as unknown as {__lgSource?: Element}).__lgSource;
      usedEls.add(w); if (src) usedEls.add(src);
      return this.snapshot(w, dpr, changed, true, enc) ?? (src ? this.snapshots.get(src)?.tex ?? null : null);
    };
    const itemAt = (host: HTMLElement, o: (typeof items)[number] | null) => {
      const fe = o ? o.g.el : root, f = frameOf(fe), h = inFrame(host, fe), [cx, cy] = toCanvas(f, h.x + h.w / 2, h.y + h.h / 2);
      return {cx, cy, sx: f.sx, sy: f.sy};
    };
    const drawItems = (scope: HTMLElement, o: (typeof items)[number] | null, s: number[]) => {
      for (const w of scope.querySelectorAll<HTMLElement>('[data-lg-item]')) {
        if (w.closest('canvas') !== canvas) continue;
        const host = w.parentElement!;
        if ((o ? host.closest('.lg-glass') !== o.g.el : !!host.closest('.lg-glass'))) continue;
        const at = itemAt(host, o), [lw, lh] = borderBoxSize(w);
        placedItems.push({el: w, m: new DOMMatrix([at.sx, 0, 0, at.sy, at.cx - lw / 2 * at.sx, at.cy - lh / 2 * at.sy]), w: lw, h: lh, owner: o ? o.g.el : root});
        if (layerOf(host)) continue;
        const tex = itemTexture(host);
        let a = presentedEach(host, root);
        for (let e: HTMLElement | null = host; e && e !== scope && e !== root; e = e.parentElement) a *= parseFloat(getComputedStyle(e).opacity);
        if (!tex || !(a > 0)) continue;
        const u = this.uniformPool.take(32);
        this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, at.cx * dpr, at.cy * dpr, tex.width / 2 * at.sx, tex.height / 2 * at.sy, a, 0]));
        pass(t.scene, 'load', (p) => { p.setScissorRect(s[0], s[1], s[2], s[3]); p.setPipeline(this.pipes.layer); p.setBindGroup(0, group(this.pipes.layer, [view(tex), this.sampler, {buffer: u, offset: 0, size: 32}])); p.draw(6); });
      }
    };
    const drawLayer = (host: HTMLElement, o: (typeof items)[number] | null, s: number[], scheme: GlassScheme, overPage: boolean) => {
      if (drawnLayers.has(host)) return;
      if (consumer === 0 && host.dataset.lgConsumer === '1') return;
      drawnLayers.add(host);
      const [alpha, scale, given, projected = 1, listY] = (host.dataset.lgLayer ?? '').split(' ').map(Number);
      const dimRows = host === o?.g.el && o.g.flexVariant === 'menu' && host.dataset.lgLens === undefined;
      const inkOpacity = dimRows ? alpha : 1, opacity = (dimRows ? 1 : alpha) * presentedEach(host, root);
      const portalSpec = host.dataset.lgPortalSpec?.split(' ') ?? null;
      const own = portalSpec ? null : host === o?.g.el ? o.fg : itemTexture(host);
      if (!(opacity > 0) || !(scale > 0)) return;
      const fe = o ? o.g.el : root, base = frameOf(fe), hp = inFrame(host, fe);
      const sx = base.sx * projected, sy = base.sy * projected;
      const frame = projected === 1 ? base : {...base, sx, sy};
      const blur = given * (sx + sy) / 2;
      const hs = getComputedStyle(host), hm = hs.transform === 'none' ? null : new DOMMatrix(hs.transform), ks = (parseFloat(hs.scale) || 1) * (hm ? hm.a : 1);
      const [ox, oy] = hs.transformOrigin.split(' ').map(parseFloat), [bw, bh] = borderBoxSize(host), fx = bw > 0 ? ox / bw : .5, fy = bh > 0 ? oy / bh : .5;
      const [cx, cy] = toCanvas(frame, hp.x + fx * hp.w, hp.y + fy * hp.h);
      const hc = host.getBoundingClientRect(), unscale = {host, x: hc.left + fx * hc.width, y: hc.top + fy * hc.height, s: ks};
      type Draw = {rect: Rect; paired?: boolean; draw: (p: GPURenderPassEncoder, X0: number, Y0: number, Lw: number, Lh: number, dest: GPUTexture) => void};
      const between = (el: Element) => { let a = inkOpacity; for (let e = el.parentElement; e && e !== host; e = e.parentElement) a *= parseFloat(getComputedStyle(e).opacity); return a; };
      const draws: Draw[] = [];
      let projection: {source: (typeof items)[number]; k: number; x: number; y: number; clip: Rect; radius: number} | undefined;
      if (own) {
        const hw = own.width / 2 * sx, hh = own.height / 2 * sy, qx = cx * dpr, qy = cy * dpr;
        const u = this.uniformPool.take(32);
        draws.push({rect: {x: qx - hw, y: qy - hh, w: 2 * hw, h: 2 * hh}, draw: (p, X0, Y0, Lw, Lh) => {
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, qx - X0, qy - Y0, hw, hh, inkOpacity, 0]));
          p.setPipeline(this.pipes.layer); p.setBindGroup(0, group(this.pipes.layer, [view(own), this.sampler, {buffer: u, offset: 0, size: 32}])); p.draw(6);
        }});
      }
      if (portalSpec) {
        const [key, ...rest] = portalSpec, [expanded, sc, pcx, pcy, ps, clipW, clipH, r, bx0, by0, bw, bh, contentOnly] = rest.map(Number);
        const it = items.find((i) => i.g.kind === 'glass' && i.g.el.closest(`[data-lg-portal="${CSS.escape(key)}"]`));
        if (!it || !(ps > 0) || !(sc > 0)) return;
        if (this.offscreen?.width !== W || this.offscreen?.height !== H) { this.offscreen?.destroy(); this.offscreen = this.device.createTexture({size: [W, H], format: 'rgba8unorm', usage: TEX_USAGE_OF()}); this.writes.track(this.offscreen); }
        const O = this.offscreen!;
        enc.beginRenderPass({colorAttachments: [{view: O.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]}).end();
        if (samplePending) refreshSample();
        const scene = t.scene;
        t.scene = O; offscreen++; bare = contentOnly === 1;
        try { drawOne(it); } finally { offscreen--; bare = false; t.scene = scene; }
        const cw = clipW * ps * dpr, ch = clipH * ps * dpr, qx = pcx * dpr, qy = pcy * dpr;
        const hw = cw / 2 + 1, hh = ch / 2 + 1;
        const u = this.uniformPool.take(320);
        draws.push({rect: {x: qx - hw, y: qy - hh, w: 2 * hw, h: 2 * hh}, draw: (p, X0, Y0, Lw, Lh) => {
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, qx - X0, qy - Y0, hw, hh, 0, 0]));
          this.device.queue.writeBuffer(u, 256, new Float32Array([X0, Y0, dpr, expanded, pcx, pcy, ps, sc, clipW, clipH, r, 0, bx0, by0, bw, bh]));
          p.setPipeline(this.pipes.portal); p.setBindGroup(0, group(this.pipes.portal, [view(O), this.sampler, {buffer: u, offset: 0, size: 32}, {buffer: u, offset: 256, size: 64}])); p.draw(6);
        }});
        if (contentOnly === 1) {
          const k = ps * (sc + (1 - sc) * expanded);
          const clip = {x: qx - cw / 2, y: qy - ch / 2, w: cw, h: ch};
          projection = {source: it, k, x: clip.x - bx0 * k * dpr, y: clip.y - by0 * k * dpr, clip, radius: r};
        }
        if (projection) for (const vi of items) {
          if (vi.g.kind !== 'vibrant' || !vi.fg || !vi.g.tone || !it.g.el.contains(vi.g.el) || !vi.g.el.matches(barVibrant)) continue;
          const {k, x, y} = projection;
          const vx = x + vi.cx * dpr * k, vy = y + vi.cy * dpr * k;
          const vw = vi.box.w / 2 * vi.sx * k * dpr, vh = vi.box.h / 2 * vi.sy * k * dpr;
          const uv = this.uniformPool.take(352), tone = vi.g.tone, fg = vi.fg;
          this.device.queue.writeBuffer(uv, 256, new Float32Array([...toneAt(tone, scheme, vi.g.el), between(vi.g.el), 1, clampsBeforeCoverage(tone, this.platform) ? 1 : 0]));
          draws.push({rect: {x: vx - vw, y: vy - vh, w: 2 * vw, h: 2 * vh}, draw: (p, X0, Y0, Lw, Lh, dest) => {
            this.device.queue.writeBuffer(uv, 0, new Float32Array([Lw, Lh, vx - X0, vy - Y0, vw, vh, 0, 0]));
            p.setPipeline(this.pipes.vibrantLayer); p.setBindGroup(0, group(this.pipes.vibrantLayer, [view(fg), this.sampler, {buffer: uv, offset: 0, size: 32}, view(dest), {buffer: uv, offset: 256, size: 96}])); p.draw(6);
          }});
        }
      }
      if (!portalSpec) for (const v of host.querySelectorAll<HTMLElement>('.lg-vibrant')) {
        const tone = v.dataset.lgTone as Tone | undefined, src = (v as unknown as {__lgSource?: Element}).__lgSource;
        const fg = this.snapshot(v, dpr, changed, true, enc) ?? (src ? this.snapshots.get(src)?.tex : undefined);
        usedEls.add(v); if (src) usedEls.add(src);
        if (!fg || !tone) continue;
        const vb = placeIn(v, fe), [vx, vy] = toCanvas(frame, vb.x + vb.w / 2, vb.y + vb.h / 2).map((c) => c * dpr);
        const vw = vb.w / 2 * sx * dpr, vh = vb.h / 2 * sy * dpr;
        const u = this.uniformPool.take(352);
        this.device.queue.writeBuffer(u, 256, new Float32Array([...toneAt(tone, scheme, v), between(v), 1, clampsBeforeCoverage(tone, this.platform) ? 1 : 0]));
        draws.push({rect: {x: vx - vw, y: vy - vh, w: 2 * vw, h: 2 * vh}, draw: (p, X0, Y0, Lw, Lh, dest) => {
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, vx - X0, vy - Y0, vw, vh, 0, 0]));
          p.setPipeline(this.pipes.vibrantLayer); p.setBindGroup(0, group(this.pipes.vibrantLayer, [view(fg), this.sampler, {buffer: u, offset: 0, size: 32}, view(dest), {buffer: u, offset: 256, size: 96}])); p.draw(6);
        }});
      }
      const glyphHost = portalSpec ? projection?.source.g.el : host;
      const gens = host.dataset.lgGenerations?.split(' ').map(Number);
      const pair = listY !== undefined && this.platform.menuOneGlass && host.dataset.lgConsumer === '1' &&
        gens?.length === 2 && gens.every(a => a > 0 && a <= 1) ? gens : null;
      if (glyphHost) for (const el of glyphHost.querySelectorAll<HTMLElement>('[data-lg-glyphs-gpu]')) {
        if (projection && (layerOf(el) || !el.closest(barVibrant))) continue;
        const at = projection ? glyphPlace(projection.source, el) : glyphPlace(frame, el, unscale, listY);
        if (!at) continue;
        if (projection) {
          const {k, x, y} = projection;
          at.cx = x + at.cx * k; at.cy = y + at.cy * k;
          at.hw *= k; at.hh *= k;
        }
        const {tex, cx: gx, cy: gy, hw, hh, pad} = at;
        const rgba = getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number), toneEl = el.closest<HTMLElement>('.lg-vibrant'), tone = toneEl && glyphHost.contains(toneEl) ? toneEl.dataset.lgTone as Tone | undefined : undefined;
        const u = this.uniformPool.take(368);
        const paired = pair && tone && toneEl?.parentElement?.hasAttribute('data-menu-row');
        this.device.queue.writeBuffer(u, 256, new Float32Array([paired ? pair[0] : rgba[0] / 255, paired ? pair[1] : rgba[1] / 255, rgba[2] / 255, (rgba[3] ?? 1) * between(el), ...(tone ? toneAt(tone, scheme, el) : new Float32Array(20)), tone ? 1 : 0, overPage ? 1 : 0, paired ? 2 : 1, tone && clampsBeforeCoverage(tone, this.platform) ? 1 : 0]));
        draws.push({paired: !!paired, rect: {x: gx - hw - pad, y: gy - hh - pad, w: 2 * (hw + pad), h: 2 * (hh + pad)}, draw: (p, X0, Y0, Lw, Lh, dest) => {
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, gx - X0, gy - Y0, hw, hh, pad, 0]));
          p.setPipeline(this.pipes.glyphLayer); p.setBindGroup(0, group(this.pipes.glyphLayer, [view(tex), this.sampler, {buffer: u, offset: 0, size: 32}, view(dest), {buffer: u, offset: 256, size: 112}])); p.draw(6);
        }});
      }
      if (!draws.length) return;
      const viewport = host === o?.g.el && o.g.flexVariant === 'menu' && host.hasAttribute('data-lg-scroll-menu')
        ? host.querySelector<HTMLElement>('[data-lg-viewport]') : null;
      let all: Rect;
      if (viewport) {
        const b = inFrame(viewport, fe), [x, y] = toCanvas(frame, b.x, b.y);
        all = {x: x * dpr, y: y * dpr, w: b.w * sx * dpr, h: b.h * sy * dpr};
        if (own) all = hull(all, draws[0].rect);
      } else all = draws.map((d) => d.rect).reduce(hull);
      const mg = blur > 0 ? Math.ceil(3 * blur * dpr) + 2 : 1;
      const X0 = Math.floor(all.x) - mg, Y0 = Math.floor(all.y) - mg, Lw = Math.ceil(all.x + all.w) + mg - X0, Lh = Math.ceil(all.y + all.h) + mg - Y0;
      if (Lw > 4096 || Lh > 4096) return;
      const L = this.frameTexture(Lw, Lh), dest = this.frameTexture(Lw, Lh);
      const ix0 = Math.max(0, X0), iy0 = Math.max(0, Y0), ix1 = Math.min(W, X0 + Lw), iy1 = Math.min(H, Y0 + Lh);
      if (ix0 !== X0 || iy0 !== Y0 || ix1 !== X0 + Lw || iy1 !== Y0 + Lh) enc.beginRenderPass({colorAttachments: [{view: dest.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]}).end();
      if (ix1 > ix0 && iy1 > iy0) enc.copyTextureToTexture({texture: t.scene, origin: [ix0, iy0]}, {texture: dest, origin: [ix0 - X0, iy0 - Y0]}, [ix1 - ix0, iy1 - iy0]);
      if (own) { const dp = enc.beginRenderPass({colorAttachments: [{view: dest.createView(), loadOp: 'load', storeOp: 'store'}]}); draws[0].draw(dp, X0, Y0, Lw, Lh, dest); dp.end(); }
      const lp = enc.beginRenderPass({colorAttachments: [{view: L.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
      for (const d of draws) if (!d.paired) d.draw(lp, X0, Y0, Lw, Lh, dest);
      lp.end();
      const press = projection?.source.g.pose?.glow;
      if (projection && o && press) {
        const over = (target: GPUTexture, tex: GPUTexture, x: number, y: number) => {
          const u = this.uniformPool.take(32), w = tex.width / 2, h = tex.height / 2;
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, x + w, y + h, w, h, 1, 0]));
          pass(target, 'load', p => {
            p.setPipeline(this.pipes.layer); p.setBindGroup(0, group(this.pipes.layer, [view(tex), this.sampler, {buffer: u, offset: 0, size: 32}])); p.draw(6);
          });
        };
        over(dest, L, 0, 0);
        const {clip, source, radius} = projection;
        const glow = this.passes.encodeGlow(enc, {id: glassOf.get(o)?.id, target: dest, element: elementOf(o), glow: press,
          view: {...clip, x: clip.x - X0, y: clip.y - Y0}, size: [source.box.w, source.box.h], viewRadius: radius,
          scissor: [0, 0, Lw, Lh], layer: true, inPlace: true});
        if (glow) over(L, glow.tex, glow.x, glow.y);
      }
      let content = L;
      if (gens && gens.length === 2 && gens.every(Number.isFinite)) {
        content = this.frameTexture(Lw, Lh);
        const gp = enc.beginRenderPass({colorAttachments: [{view: content.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
        for (const a of gens) {
          if (!(a > 0)) continue;
          const gu = this.uniformPool.take(32);
          this.device.queue.writeBuffer(gu, 0, new Float32Array([Lw, Lh, Lw / 2, Lh / 2, Lw / 2, Lh / 2, Math.min(1, a), 0]));
          gp.setPipeline(this.pipes.layer); gp.setBindGroup(0, group(this.pipes.layer, [view(L), this.sampler, {buffer: gu, offset: 0, size: 32}])); gp.draw(6);
        }
        if (pair) for (const d of draws) if (d.paired) d.draw(gp, X0, Y0, Lw, Lh, dest);
        gp.end();
      }
      const plan = blur * dpr > .05 ? transitionBlurPlan(blur, dpr) : null;
      layerIds.add(host);
      const out = plan ? this.layerBlur.encode({encoder: enc, source: content, plan, id: host}).texture : content;
      const px = cx * dpr, py = cy * dpr, qx = px + (X0 + Lw / 2 - px) * scale, qy = py + (Y0 + Lh / 2 - py) * scale;
      const lens = host.dataset.lgLens?.split(' ').map(Number) ?? null, valid = !!lens && lens.length >= 2 && lens.every(Number.isFinite);
      const local = valid && lens!.length >= 3 && o?.g.lens ? o : null, field = valid && o && !local ? this.passes.field(glassOf.get(o)?.id ?? '') : null;
      const lensed = !!field;
      const u = this.uniformPool.take(lensed || local ? 320 : 32);
      const sx0 = qx - Lw / 2 * scale, sy0 = qy - Lh / 2 * scale;
      if (local) {
        const Ax = dpr * local.sx, Ay = dpr * local.sy, lx = local.cx * dpr, ly = local.cy * dpr, hw = local.box.w / 2, hh = local.box.h / 2;
        const x0 = Math.min(sx0, lx - hw * Ax), y0 = Math.min(sy0, ly - hh * Ay), x1 = Math.max(sx0 + Lw * scale, lx + hw * Ax), y1 = Math.max(sy0 + Lh * scale, ly + hh * Ay);
        this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, opacity, 0]));
        this.device.queue.writeBuffer(u, 256, new Float32Array([lx, ly, hw, hh, Ax, Ay, lens![1], lens![3] ?? lens![1], lens![2], 0.5, lens![0], 0, sx0, sy0, Lw * scale, Lh * scale]));
      } else this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, qx, qy, Lw / 2 * scale, Lh / 2 * scale, opacity, 0]));
      if (lensed) this.device.queue.writeBuffer(u, 256, new Float32Array([field!.origin[0], field!.origin[1], lens![0], lens![1] * dpr]));
      const pipe = local ? this.pipes.contentLens : lensed ? this.pipes.lensLayer : this.pipes.layer;
      const extra = local ? [{buffer: u, offset: 256, size: 64}] : lensed ? [{buffer: u, offset: 256, size: 16}, view(field!.texture)] : [];
      let [c0, c1, c2, c3] = [s[0], s[1], s[0] + s[2], s[1] + s[3]];
      if (o) for (let e = host.parentElement; e && fe.contains(e); e = e.parentElement) {
        const es = getComputedStyle(e);
        if (es.overflowX !== 'visible' || es.overflowY !== 'visible') {
          const b = inFrame(e, fe), [x0, y0] = toCanvas(frame, b.x + e.clientLeft, b.y + e.clientTop), [x1, y1] = toCanvas(frame, b.x + e.clientLeft + e.clientWidth, b.y + e.clientTop + e.clientHeight);
          c0 = Math.max(c0, Math.floor(x0 * dpr + 1e-6)); c1 = Math.max(c1, Math.floor(y0 * dpr + 1e-6)); c2 = Math.min(c2, Math.ceil(x1 * dpr - 1e-6)); c3 = Math.min(c3, Math.ceil(y1 * dpr - 1e-6));
        }
        if (e === fe) break;
      }
      if (c2 <= c0 || c3 <= c1) return;
      pass(t.scene, 'load', (p) => { p.setScissorRect(c0, c1, c2 - c0, c3 - c1); p.setPipeline(pipe); p.setBindGroup(0, group(pipe, [view(out), this.sampler, {buffer: u, offset: 0, size: 32}, ...extra])); p.draw(6); });
    };

    pass(t.scene, 'clear', (p) => {
      if (!rootTex) return;
      p.setPipeline(this.pipes.quadStraight);
      p.setBindGroup(0, group(this.pipes.quadStraight, [view(rootTex), this.sampler, buf(0, 32)]));
      p.draw(6);
    });
    drawItems(root, null, [0, 0, W, H]);
    for (const h of root.querySelectorAll<HTMLElement>('[data-lg-layer]')) if (h.closest('canvas') === canvas && !h.closest('.lg-glass') && !h.closest('[data-lg-on-glass]')) drawLayer(h, null, [0, 0, W, H], scheme, true);
    if (glassRegions.length) samplePending = true;

    const drawn: Rect[] = [];
    if (this.pages && (!this.pages.host.isConnected || !root.contains(this.pages.host))) this.releasePages();
    const sw = this.pages;
    const inPages = (el: Element) => { let e: Element | null = el; while (e && e.parentElement !== sw!.host) e = e.parentElement; return e?.getAttribute('role') === 'tabpanel'; };
    const pagesEnd = !sw ? Infinity : Math.max(items.findIndex((it) => sw.host.contains(it.g.el)), items.reduce((last, it, i) => (inPages(it.g.el) ? i + 1 : last), 0));
    let mixed = false;
    const mixPages = () => {
      if (!sw || mixed) return;
      mixed = true;
      const m = pagesAt(sw.spec, (performance.now()) - sw.at, sw.swapped);
      if (sw.swapped && !m.live) { this.releasePages(); return; }
      if (sw.tex && (sw.tex.width !== W || sw.tex.height !== H)) { sw.tex.destroy(); sw.tex = null; }
      if (sw.swapped && !sw.tex) { this.releasePages(); return; }
      const copy = () => this.device.createTexture({size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING});
      if (this.pagesNow?.width !== W || this.pagesNow?.height !== H) { this.pagesNow?.destroy(); this.pagesNow = copy(); }
      if (!sw.swapped) enc.copyTextureToTexture({texture: t.scene}, {texture: (sw.tex ??= copy())}, [W, H]);
      enc.copyTextureToTexture({texture: t.scene}, {texture: this.pagesNow!}, [W, H]);
      const b = layoutBox(sw.host, root);
      pass(t.scene, 'load', (p) => (this.pagesGPU ??= createPagesGPU(this.device)).draw(p, this.uniformPool.take(48), sw.tex!, this.pagesNow!, {x: b.x * dpr, y: b.y * dpr, w: b.w * dpr, h: b.h * dpr}, dpr, m, sw.spec.inset));
      samplePending = true; drawn.length = 0; moving = true;
    };
    let captured: string | undefined;
    let part: 'glass' | 'content' | null = null;
    const runEdges = (at: (typeof items)[number] | null) => {
      const i = at ? itemIndex.get(at) ?? -1 : items.length, ending = pocketEnds.get(at) ?? [];
      const scrolls = ending.map((id) => pocketFrames.get(id)!.scroll).filter((e): e is HTMLElement => !!e);
      const finish = (inside: boolean) => {
        for (const [el, g] of [...groups].sort((a, b) => (a[1].last - a[1].first) - (b[1].last - b[1].first))) {
          if (g.done || !g.saved || g.last >= i || scrolls.some((sc) => sc.contains(el)) !== inside) continue;
          g.done = true;
          const opacity = presentationOf(el)?.opacity ?? 1, card = el.dataset.lgCard ? Number(el.dataset.lgCard) : null, b = card !== null ? layoutBox(el, root) : null;
          const clipRound = el.dataset.lgGroup === 'clip' ? el.dataset.lgClipRound?.split(' ').map(Number) : undefined;
          const clipB = clipRound?.length === 4 && clipRound.some((r) => r > 0) ? layoutBox(el, root) : null;
          const over = el.hasAttribute('data-lg-below-card') ? el.closest('[data-lg-nav-stack]')?.querySelector<HTMLElement>('[data-lg-card]') ?? null : null, ob = over ? layoutBox(over, root) : null;
          this.groupGPU.composite(enc, t.scene, g.saved, {opacity: Number.isFinite(opacity) ? opacity : 1, blur: el.dataset.lgGroup === 'blur' ? (presentationOf(el)?.blur ?? 0) * dpr : 0,
            under: ob ? {rect: [ob.x * dpr, ob.y * dpr, ob.w * dpr, ob.h * dpr], radius: Number(over!.dataset.lgCard) * dpr} : undefined,
            card: b ? {rect: [b.x * dpr, b.y * dpr, b.w * dpr, b.h * dpr], radius: card! * dpr, shadow: [.04, 12 * dpr, -3 * dpr]} : undefined,
            clip: clipB ? {rect: [clipB.x * dpr, clipB.y * dpr, clipB.w * dpr, clipB.h * dpr], radii: clipRound!.map((r) => r * dpr) as [number, number, number, number]} : undefined});
          samplePending = true; drawn.length = 0;
        }
      };
      finish(true);
      for (const sc of scrolls) {
        const exts = sc.querySelectorAll<HTMLElement>('[data-lg-bg-ext]');
        if (!exts.length) continue;
        const sb = layoutBox(sc, root);
        for (const el of exts) {
          if (el.closest('canvas') !== canvas || el.closest('[data-lg-hidden]')) continue;
          const eb = layoutBox(el, root);
          const seamPx = eb.x * dpr, splitPx = Math.ceil(seamPx);
          const dstX0 = Math.max(0, Math.floor(sb.x * dpr)), dstX1 = Math.min(W, splitPx);
          const srcX0 = Math.max(0, splitPx), srcX1 = Math.min(W, Math.ceil((eb.x + eb.w) * dpr));
          const cy0 = Math.max(sb.y, eb.y), cy1 = Math.min(sb.y + sb.h, eb.y + eb.h);
          const y0 = Math.max(0, Math.floor(cy0 * dpr)), y1 = Math.min(H, Math.ceil(cy1 * dpr));
          if (dstX1 <= dstX0 || srcX1 <= srcX0 || y1 <= y0) continue;
          this.bgExt.encode(enc, {target: t.scene, src: [srcX0, y0, srcX1 - srcX0, y1 - y0], dst: [dstX0, y0, dstX1 - dstX0, y1 - y0], seam: seamPx, sourceWidth: eb.w * dpr, dpr});
          samplePending = true; drawn.length = 0;
        }
      }
      for (const id of ending) if (this.pocketGPU.edge(enc, id, t.scene, pocketFrames.get(id)!.frame)) { samplePending = true; drawn.length = 0; }
      pocketEnds.delete(at);
      finish(false);
      for (const g of [...groups.values()].sort((a, b) => (b.last - b.first) - (a.last - a.first))) if (g.first === i && !g.saved) g.saved = this.groupGPU.save(enc, t.scene);
    };
    const sharedCapture = (id: string) => {
      const all = [...byGlass].filter(([k]) => captures.get(k) === id).flatMap(([, m]) => m);
      const size = (m: (typeof items)[number]) => [m.box.w * m.sx, m.box.h * m.sy] as [number, number];
      const rects = all.map((m) => { const [w, h] = size(m); return [m.cx - w / 2, m.cy - h / 2, m.cx + w / 2, m.cy + h / 2]; });
      const [x0, y0, x1, y1] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...rects.map((r) => r[k]))).map((v) => Math.round(v * dpr));
      return {rect: {x: x0, y: y0, w: x1 - x0, h: y1 - y0}, size: all.map(size).reduce((a, b) => (b[0] * b[1] > a[0] * a[1] ? b : a))};
    };
    const onHardBar = (els: HTMLElement[]) => {
      const over = platform.pocket.hardBar ? pocketOf(els[0]) : null;
      return !!over && this.pockets.get(pocketKey(over))?.style === 'hard' && (over.edge === 'top' || els.every((e) => e.hasAttribute('data-lg-uikit-platter')));
    };
    const pocketAt = (id: string | null) => {
      const pocket = id && this.pockets.get(id);
      if (!pocket) return null;
      const hard = pocket.style === 'hard', pm = platform.diffusion.increased ? null : pocket.material.advance(now);
      if (pm?.moving) moving = true;
      const frost: 1 | 2 = hard ? 2 : 1;
      return {pocket, pm, glass: {frost, fill: hard ? 0 : pm?.fill ?? 0}};
    };
    const reached = (it: (typeof items)[number]) => {
      for (const id of pocketStarts.get(it.g.el) ?? []) { const f = pocketFrames.get(id)!.frame; if (f.style !== 'hidden') this.pocketGPU.background(enc, id, t.scene, f); }
      runEdges(it);
      if ((itemIndex.get(it) ?? -1) >= pagesEnd) mixPages();
    };
    drawOne = (it) => {
      if (!offscreen && consumer < 0 && part !== 'glass') reached(it);
      if (owned.has(it)) return;
      if (!offscreen && inPortal(it.g.el)) return;
      const uk = !offscreen ? it.g.el.closest('[data-lg-under]')?.getAttribute('data-lg-under') : null;
      if (uk != null) underTexture(uk);
      if (it.g.kind === 'root') {
        const child = it.g.child?.();
        const tex = child?.sceneTexture() ?? null;
        const sx0 = Math.max(0, Math.floor(it.clip.x * dpr)), sy0 = Math.max(0, Math.floor(it.clip.y * dpr));
        const sx1 = Math.min(W, Math.ceil((it.clip.x + it.clip.w) * dpr)), sy1 = Math.min(H, Math.ceil((it.clip.y + it.clip.h) * dpr));
        if (tex && sx1 > sx0 && sy1 > sy0) {
          const cr = it.g.el.dataset.lgClipRound?.split(' ').map(Number);
          const clipRound = cr?.length === 4 && cr.some((r) => r > 0) ? (cr.map((r) => r * dpr * Math.min(it.sx, it.sy)) as [number, number, number, number]) : null;
          const fade = 1 - presentedOpacity(it.g.el, root), rounded = clipRound ?? (fade > 0 ? [0, 0, 0, 0] : null);
          const sameSize = tex.width === Math.max(1, Math.round(it.box.w * dpr)) && tex.height === Math.max(1, Math.round(it.box.h * dpr));
          if (!sameSize) child?.invalidate();
          const unscaled = it.sx === 1 && it.sy === 1 && sameSize;
          const x = unscaled ? Math.round((it.cx - it.box.w / 2) * dpr) : (it.cx - (it.box.w / 2) * it.sx) * dpr;
          const y = unscaled ? Math.round((it.cy - it.box.h / 2) * dpr) : (it.cy - (it.box.h / 2) * it.sy) * dpr;
          const w = unscaled ? tex.width : it.box.w * it.sx * dpr;
          const h = unscaled ? tex.height : it.box.h * it.sy * dpr;
          if (rounded) {
            const u = this.uniformPool.take(320);
            this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, x + w / 2, y + h / 2, w / 2, h / 2, 0, 0]));
            this.device.queue.writeBuffer(u, 256, new Float32Array([x, y, w, h, ...rounded, fade, 0, 0, 0, 0, 0, 0, 0]));
            pass(t.scene, 'load', (p) => {
              p.setScissorRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
              p.setPipeline(this.pipes.quadRounded);
              p.setBindGroup(0, group(this.pipes.quadRounded, [view(tex), this.sampler, {buffer: u, offset: 0, size: 32}, {buffer: u, offset: 256, size: 64}]));
              p.draw(6);
            });
          } else if (unscaled) {
            const cx0 = Math.max(sx0, x), cy0 = Math.max(sy0, y);
            const cx1 = Math.min(sx1, x + tex.width), cy1 = Math.min(sy1, y + tex.height);
            if (cx1 > cx0 && cy1 > cy0)
              enc.copyTextureToTexture({texture: tex, origin: [cx0 - x, cy0 - y]}, {texture: t.scene, origin: [cx0, cy0]}, [cx1 - cx0, cy1 - cy0]);
          } else {
            pass(t.scene, 'load', (p) => {
              p.setScissorRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
              p.setPipeline(this.pipes.quad);
              p.setBindGroup(0, group(this.pipes.quad, [view(tex), this.sampler, buf(2 + items.indexOf(it) * 2, 32)]));
              p.draw(6);
            });
          }
          if (!offscreen && consumer < 0) drawn.push(it.reach);
        }
        return;
      }
      if (it.g.kind === 'vibrant') {
        const own = layerOf(it.g.el);
        if (own) {
          if (!offscreen && !own.closest('.lg-glass') && own.closest('[data-lg-on-glass]')) {
            const c = clipBox(own, root), x0 = Math.max(0, Math.floor(c.x * dpr)), y0 = Math.max(0, Math.floor(c.y * dpr)), x1 = Math.min(W, Math.ceil((c.x + c.w) * dpr)), y1 = Math.min(H, Math.ceil((c.y + c.h) * dpr));
            if (x1 > x0 && y1 > y0) drawLayer(own, null, [x0, y0, x1 - x0, y1 - y0], dark ? 'dark' : 'light', false);
          }
          return;
        }
        const given = it.g.el.closest<HTMLElement>('[data-lg-scheme]')?.dataset.lgScheme, vScheme: GlassScheme = given === 'light' || given === 'dark' ? given : dark ? 'dark' : 'light';
        drawVibrants([it], vScheme);
        const c = it.clip, sx = Math.max(0, Math.floor(c.x * dpr)), sy = Math.max(0, Math.floor(c.y * dpr));
        const ex = Math.min(W, Math.ceil((c.x + c.w) * dpr)), ey = Math.min(H, Math.ceil((c.y + c.h) * dpr));
        if (ex > sx && ey > sy) drawGlyphs(it, [sx, sy, ex - sx, ey - sy], vScheme, !it.g.el.closest('[data-lg-on-glass]'));
        return;
      }
      const isGlass = it.g.kind === 'glass';
      const owner = glassOf.get(it);
      if (owner && owner.members[0] !== it) return;
      const members = owner?.members ?? [it];
      const capture = owner && captures.get(owner.id), reach = members.map((m) => m.reach);
      const m4 = isGlass && !offscreen && consumer < 0 && it.g.lens ? Math.min(1, 4 * it.g.lens.provider) : 1;
      if (m4 > 0 && m4 <= 0.998039186) {
        if (this.grouped?.width !== W || this.grouped?.height !== H) { this.grouped?.destroy(); this.grouped = this.device.createTexture({size: [W, H], format: 'rgba8unorm', usage: TEX_USAGE_OF()}); this.writes.track(this.grouped); }
        const G = this.grouped!;
        const restBackdrop = !!it.g.lens?.rest.backdrop;
        if (restBackdrop) {
          if (this.routeRest?.width !== W || this.routeRest?.height !== H) { this.routeRest?.destroy(); this.routeRest = this.device.createTexture({size: [W, H], format: 'rgba8unorm', usage: TEX_USAGE_OF()}); }
          enc.copyTextureToTexture({texture: t.scene}, {texture: this.routeRest!}, [W, H]);
        }
        for (const first of [true, false]) {
          refreshSample();
          enc.beginRenderPass({colorAttachments: [{view: G.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]}).end();
          const scene = t.scene; routeBase = scene; routeRestBase = restBackdrop ? this.routeRest : null; t.scene = G; consumer = 0;
          for (const m of members) for (const h of [m.g.el, ...m.g.el.querySelectorAll('[data-lg-layer]')]) drawnLayers.delete(h);
          try { drawOne(it); } finally { consumer = -1; t.scene = scene; routeBase = null; routeRestBase = null; }
          this.lens.group(enc, t.scene, G, m4, first);
        }
        drawn.length = 0; drawn.push(...reach);
        return;
      }
      const copies = isGlass && !offscreen && consumer < 0 ? it.g.container?.copies ?? null : null;
      if (copies) {
        if (this.grouped?.width !== W || this.grouped?.height !== H) { this.grouped?.destroy(); this.grouped = this.device.createTexture({size: [W, H], format: 'rgba8unorm', usage: TEX_USAGE_OF()}); this.writes.track(this.grouped); }
        const G = this.grouped!;
        copies.forEach((w, k) => {
          if (!(w > 0)) return;
          refreshSample();
          enc.beginRenderPass({colorAttachments: [{view: G.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]}).end();
          const scene = t.scene;
          t.scene = G; consumer = k;
          for (const m of members) for (const h of [m.g.el, ...m.g.el.querySelectorAll('[data-lg-layer]')]) drawnLayers.delete(h);
          try { drawOne(it); } finally { consumer = -1; t.scene = scene; }
          const u = this.uniformPool.take(32);
          this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, W / 2, H / 2, W / 2, H / 2, w, 0]));
          pass(t.scene, 'load', (p) => { p.setPipeline(this.pipes.layer); p.setBindGroup(0, group(this.pipes.layer, [view(G), this.sampler, {buffer: u, offset: 0, size: 32}])); p.draw(6); });
        });
        drawn.length = 0; drawn.push(...reach);
        return;
      }
      if (isGlass && part !== 'content' && !offscreen && consumer < 0 && !(capture && capture === captured) && (samplePending || drawn.some((r) => reach.some((m) => overlaps(r, m))))) {
        refreshSample();
        drawn.length = 0;
      }
      if (isGlass && !offscreen && consumer < 0) captured = capture;
      const scissorOf = (c: Rect) => {
        const sx = Math.max(0, Math.floor(c.x * dpr)), sy = Math.max(0, Math.floor(c.y * dpr));
        const ex = Math.min(W, Math.ceil((c.x + c.w) * dpr)), ey = Math.min(H, Math.ceil((c.y + c.h) * dpr));
        return ex > sx && ey > sy ? [sx, sy, ex - sx, ey - sy] : null;
      };
      const quadIn = (m: (typeof items)[number], s: number[]) => {
        const hw = (m.box.w / 2) * m.sx * dpr, hh = (m.box.h / 2) * m.sy * dpr;
        const x0 = Math.max(s[0], Math.floor(m.cx * dpr - hw)), y0 = Math.max(s[1], Math.floor(m.cy * dpr - hh)), x1 = Math.min(s[0] + s[2], Math.ceil(m.cx * dpr + hw)), y1 = Math.min(s[1] + s[3], Math.ceil(m.cy * dpr + hh));
        return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
      };
      const clip = members.map((m) => m.clip).reduce(hull);
      const scissor = scissorOf(clip);
      if (!scissor) return;
      const surfaces = isGlass ? elementsOf(members) : [];
      const out = 64 * dpr;
      if (isGlass && surfaces.length && surfaces.every((e) => e.rect.y + e.rect.h <= -out || e.rect.y >= H + out || e.rect.x + e.rect.w <= -out || e.rect.x >= W + out)) return;
      const bd = this.platform.backdropFromShapes ? null : it.g.container?.backdrop, bdBox = bd ? layoutBox(bd, root) : null;
      const gScheme: GlassScheme = dark ? 'dark' : 'light';
      const ownScheme = (isGlass && it.g.container?.scheme) || gScheme;
      const {glass: recede, layer, materialize: grow, dematerialize: shrink, fill: fromFill} = isGlass ? presentedGlass(members[0].g.el, root) : {glass: 1, layer: 1, materialize: null, dematerialize: 1, fill: null}, fade = recede * layer;
      const stacked = it.g.flexVariant === 'menu' && it.g.el.dataset.lgLayer !== undefined && !it.g.container?.material;
      const popup = isGlass && it.sx !== 1 && it.sx === it.sy && !!it.g.el.closest('[data-lg-popup]:not([data-lg-sheet])');
      const unscale = isGlass && (it.g.variant === 'sheet' || stacked || popup) ? it.sx : 1;
      const pressedAt = isGlass && this.platform.pressedRecipeAtLayout && !it.g.lens && members.length === 1
        && members[0].g.flex && !members[0].g.flex.idle && !members[0].g.el.hasAttribute('data-lg-uikit-platter') ? [it.box.w, it.box.h] as [number, number] : null;
      if (unscale !== 1) for (const e of surfaces) { e.radius /= unscale; if (e.bottomRadius !== undefined) e.bottomRadius /= unscale;
        if (e.path) { const {at, k} = e.path.local; e.path = {key: `${e.path.key}/${unscale}`, local: {...e.path.local, at: at.map((v) => v / unscale), k: k.map((v) => v / unscale)}}; } }
      const sourceEl = isGlass ? it.g.container?.menuSource?.() : null;
      const source = sourceEl && rawGlasses.find(g => g.el === sourceEl);
      const sourceId = source && liveGlassId(source);
      if (sourceId && this.liveIds.has(sourceId)) live.add(sourceId);
      const material = it.g.container?.material, split = material?.split;
      const sourceLook = split && sourceId ? this.appearances.get(sourceId)?.app.snapshot() : null;
      const sourceHost = split?.kind === 'bar' && source ? pocketOf(source.el) : null;
      const sourcePocket = sourceHost && pocketAt(pocketKey(sourceHost));
      const materialSplit = split && source ? {...split, source: {
        scheme: sourceLook?.colorScheme ?? gScheme, luminance: sourcePocket?.pm?.luminance ?? sourceLook?.luminance ?? null,
        ...(platform.pocket.hardBar ? {frost: onHardBar([source.el]) ? 2 as const : 0 as const} : sourcePocket ? {frost: sourcePocket.glass.frost, pocketFill: sourcePocket.glass.fill} : null),
        materialComposite: sourceLook?.materialComposite ?? null, noLuminance: source.tracksLuma === false,
      }} : split ?? null;
      const glass = isGlass ? {id: owner!.id, target: t.scene, dpr: dpr * unscale, displayScale: dpr, scheme: ownScheme, scissor, variant: it.g.variant, surfaces, spacing: it.g.container?.spacing ?? null, gaussian: it.g.container?.gaussian ?? 0, materialSize: material?.size ?? (it.g.variant === 'sheet' ? [it.box.w, it.box.h] as [number, number] : pressedAt), materialProgress: (material?.progress ?? 1) * recede * shrink, materialFrom: material?.from ?? null, materialFill: fromFill,
        materialSplit, materialPane: material?.pane ?? null, masked: it.g.el.hasAttribute('data-lg-masked'), rimOpacity: (material?.rim ?? 1) * fade * shrink,
        rect: bdBox ? {x: snapDevicePixel(bdBox.x * dpr), y: snapDevicePixel(bdBox.y * dpr), w: Math.round(bdBox.w * dpr), h: Math.round(bdBox.h * dpr)} : surfaces.map((e) => e.rect).reduce(hull)} : null;
      const tintOf = (m: (typeof items)[number]) => m.g.tint ?? (m.g.prominent ? 'blue' : undefined);
      const tintPasses = new Map<string, {member: (typeof items)[number]; own: typeof surfaces}>();
      for (const e of surfaces) {
        const tint = tintOf(e.member);
        if (!tint) continue;
        const member = e.member.g;
        const key = member.disabled && member.prominent
          ? member.bar ? `${tint}/bar-off` : this.platform.palette.disabled.fill ? `disabled/off/${member.tint ?? 'implicit'}` : 'disabled/off'
          : tint.startsWith('#') ? tintRGBA(tint, scheme, this.platform).join() : tint;
        if (!tintPasses.has(key)) tintPasses.set(key, {member: e.member, own: []});
        tintPasses.get(key)!.own.push(e);
      }
      const partial = tintPasses.size > 1 || (tintPasses.size === 1 && [...tintPasses.values()][0].own.length < surfaces.length);
      const ownTints = partial ? tintPasses.size : 0;
      const mat = glass && grow !== null && !it.g.lens ? {...glass, id: `${glass.id} materialize`, materialProgress: glass.materialProgress * grow, rimOpacity: glass.rimOpacity * grow} : null;
      let drawGlass = false;
      if (mat && !(offscreen && bare)) { live.add(mat.id); if (!this.passes.ready(mat.id)) void this.passes.prepare(mat.id); }
      if (glass && !(offscreen && bare)) {
        live.add(glass.id);
        if (this.passes.ready(glass.id, ownTints)) drawGlass = true;
        else {
          const prepared = this.passes.prepare(glass.id, ownTints);
          if (this.passes.ready(glass.id, ownTints)) drawGlass = true;
          else {
            prepared.then(() => { this.invalidate(); }, (e) => console.error('[glass] prepare failed', e));
          }
        }
      }
      if (part === 'content') drawGlass = false;
      let look: AppearanceSnapshot | null = null;
      const lens = isGlass ? it.g.lens ?? null : null;
      const largest = members.reduce((a, b) => (b.box.w * b.box.h > a.box.w * a.box.h ? b : a));
      const tracksGlassLuma = glass !== null && !lens && !glass.materialSize && largest.g.tracksLuma !== false && largest.g.variant !== 'text' && Math.min(largest.box.w, largest.box.h) <= this.platform.luminance.tracksUpTo;
      const lookId = glass ? lookOf(glass.id) : '';
      if (glass && !tracksGlassLuma) this.appearances.delete(lookId);
      const host = glass && tracksGlassLuma && it.g.variant !== 'clear' ? pocketOf(members[0].g.el) : null, inPocket = host ? pocketKey(host) : null;
      const tintedPocket = platform.diffusion.increased && !!inPocket;
      if (glass && tintedPocket) this.appearances.delete(lookId);
      if (glass && drawGlass && it.g.variant !== 'clear' && tracksGlassLuma && !tintedPocket) {
        let a = this.appearances.get(lookId);
        const kept = a && a.pocket !== inPocket ? a.outputs : null, ownSum = a && a.pocket !== inPocket && !inPocket ? a.ownSum : undefined;
        if (a && a.pocket !== inPocket) { this.appearances.delete(lookId); a = undefined; }
        if (!a) {
          const app = createWebToolbarMaterialAppearance(() => (this.source.dark() ? 'dark' : 'light')) as unknown as Appearance;
          const topBarLuma = !inPocket && members[0].g.el.matches('[data-lg-uikit-luma] [data-lg-piece] > *');
          a = {app, epoch: app.beginFeedbackSource(), feedbackId: 0, pocket: inPocket, topBarLuma, outputs: members[0].g.el.hasAttribute('data-lg-uikit-platter') ? kept ?? createMaterialOutputSpring() : null, lumaAt: (Math.floor((performance.now()) / this.platform.pocket.interval) + 1) * this.platform.pocket.interval, timer: null, tone: null};
          this.appearances.set(lookId, a);
          if (ownSum && a.outputs) { const snap = a.app.snapshot(); a.app.accept({sum: ownSum, generation: {feedbackID: ++a.feedbackId, backgroundColorScheme: snap.systemColorScheme,
            materialAppearanceEpoch: snap.systemAppearanceEpoch, requestedFrame: this.frames}}, a.epoch, {filteredLuminance: quantizeLuma(lumaNotification(ownSum, 1), this.platform)}); }
        }
        look = a.app.advance(now);
        if (look.animationActive) moving = true;
      }
      const pid = glass && (look || tintedPocket) ? inPocket : null;
      const edge = pocketAt(pid), pm = edge?.pm, pocket = edge?.pocket, hard = pocket?.style === 'hard';
      const entry = glass && look ? this.appearances.get(lookId) ?? null : null, outputs = entry?.outputs ?? null;
      const fallback = pocket && !tintedPocket ? (() => { const L = gScheme === 'dark' ? 0 : 1; return hard ? L : pocketLuminance(pocket.glass, L, pocket.darkening, this.platform); })() : null;
      const destination = pm ? pm.target ?? fallback : look?.targetLuminance ?? null;
      if (outputs) outputs.response = pm ? this.platform.luminance.outputSpring.pocket : this.platform.luminance.outputSpring.own;
      if (outputs && outputs.advance(now)) moving = true;
      const adapted = look ? {scheme: look.colorScheme,
        materialComposite: outputs ? look.targetComposite.flatMap((weight, i) => weight ? [{colorScheme: i ? 'dark' as const : 'light' as const, weight}] : []) : look.materialComposite,
        luminance: (outputs ? destination ?? null : pm ? pm.luminance ?? look.luminance : look.luminance), outputs: outputs && destination !== null && destination !== undefined ? outputs : null,
        pocket: edge?.glass ?? null}
        : edge ? {pocket: edge.glass} : {};
      if (glass && drawGlass && lens) {
        const warped = this.lens.warp(enc, {target: t.scene, source: routeBase ?? undefined, rect: glass.rect, dpr, frame: lens,
          blur: (source, radius) => { const id = `lens ${glass.id}`; layerIds.add(id); return this.layerBlur.encode({encoder: enc, source, plan: transitionBlurPlan(radius, dpr), id}).texture; }});
        const rested = lens.rest.opacity > 0 && !!lens.rest.image;
        if (rested) this.lens.rest(enc, {target: t.scene, rect: glass.rect, frame: lens, scale: [it.sx, it.sy]});
        const backdropped = this.lens.backdrop(enc, {target: t.scene, source: routeRestBase ?? routeBase ?? undefined, rect: glass.rect, dpr, frame: lens, redraw: rootChanged, useCells: !!this.platform.tabSelectionInside,
          blur: (source, radius, plan) => {
            const id = `lens rest ${glass.id}`;
            layerIds.add(id);
            const passes = plan ?? transitionBlurPlan(radius, dpr, lens.rest.backdrop?.inside);
            return this.layerBlur.encode({encoder: enc, source, plan: passes, id}).texture;
          }});
        if (warped || rested || backdropped) refreshSample();
      }
      const drawMat = !!mat && drawGlass && this.passes.ready(mat.id);
      const c0 = members[0].clip as ClipRect, rounds = isGlass && c0.r && members.every((m) => m.clip.x === c0.x && m.clip.y === c0.y && m.clip.w === c0.w && m.clip.h === c0.h)
        && c0.r.some((r, k) => { if (r <= 0) return false; const E = r * 1.5286649465560913, x = k === 1 || k === 2 ? c0.x + c0.w - E : c0.x, y = k >= 2 ? c0.y + c0.h - E : c0.y;
          return members.some((m) => overlaps(m.reach, {x, y, w: E, h: E})); });
      const roundSaved = rounds ? this.groupGPU.save(enc, t.scene) : null;
      const fadeSaved = glass && drawGlass && fade < 1 ? this.groupGPU.save(enc, t.scene) : null;
      const hardBar = !!glass && !lens && onHardBar(members.map((m) => m.g.el));
      if (glass && drawGlass) {
        const tabBarLuma = !!outputs && !inPocket && !!bdBox && members.length === 1 && members[0].g.el.hasAttribute('data-lg-tab-luma');
        this.passes.encode(enc, {...glass, ...adapted, platform: this.platform, ...(lens ? {variant: 'lens', lens: {h: lens.large ? lens.large.H : lens.glass?.h ?? lens.recipe, ...(lens.glass ? {p: lens.glass.p, blur: lens.glass.blur} : null), tint: lens.tint, shadow: lens.shadow ?? null, large: !!lens.large, q: lens.large?.q ?? 1}} : null), backdrop: t.sample, materialPath: this.materialPath(glass, surfaces, now / 1000), tracks: tracksGlassLuma,
          noLuminance: largest.g.tracksLuma === false, unfilteredLuma: !this.platform.backdropFromShapes && (entry?.topBarLuma || tabBarLuma),
          oneSize: members.length > 1 && members.every((m) => m.g.el.hasAttribute('data-lg-uikit-platter')),
          hardBar, unionCapture: capture ? sharedCapture(capture) : null,
          layoutShortSide: members.some((m) => m.g.flex && !m.g.flex.idle && m.g.el.hasAttribute('data-lg-uikit-platter')) ? Math.min(largest.box.w, largest.box.h) : null,
          sampleClip: [clip.x * dpr, clip.y * dpr, (clip.x + clip.w) * dpr, (clip.y + clip.h) * dpr]});
        if (outputs?.moving) moving = true;
      }
      if (glass && drawGlass && lens) this.lens.fade(enc, {target: t.scene, sample: t.sample, rect: glass.rect, dpr, frame: lens});
      if (drawMat) {
        this.passes.encodeHighlight(enc, {...glass, ...adapted, platform: this.platform});
        this.passes.encode(enc, {...mat!, ...adapted, platform: this.platform, tracks: tracksGlassLuma, noLuminance: largest.g.tracksLuma === false, backdrop: t.sample, materialPath: surfaces.length === 1 && surfaces[0].contents === null ? 'A' : 'T',
          sampleClip: [clip.x * dpr, clip.y * dpr, (clip.x + clip.w) * dpr, (clip.y + clip.h) * dpr]});
      }
      const glassScheme: GlassScheme = look?.colorScheme ?? ownScheme;
      let highlightComposite: {colorScheme: 'light' | 'dark'; weight: number}[] | undefined;
      if (glass && look) {
        const e = this.appearances.get(lookId);
        const target = look.colorScheme === 'dark' ? 1 : 0;
        let w: number;
        if (e?.outputs) {
          const st = e.tone ??= {spring: null, w: target, target, epoch: now};
          if (st.target !== target) {
            const settings = {...DEFAULT_SPRING, response: e.outputs.response};
            if (st.spring) st.spring = retargetFluid(st.spring, [target], (now - st.epoch) / 1000, settings);
            else { st.spring = fluidSpring([st.w], [target], settings); st.epoch = now; }
            st.target = target;
          }
          if (st.spring) {
            st.spring = advanceFluid(st.spring, (now - st.epoch) / 1000);
            st.w = st.spring.offset[0];
            if (Math.abs(st.w - target) < 1e-4 && Math.abs(st.spring.velocity[0]) < 1e-3) { st.w = target; st.spring = null; } else moving = true;
          }
          w = st.w;
          const cw = Math.max(0, Math.min(1, w));
          highlightComposite = cw < 1e-4 ? [{colorScheme: 'light', weight: 1}] : cw > 1 - 1e-4 ? [{colorScheme: 'dark', weight: 1}] : [{colorScheme: 'light', weight: 1 - cw}, {colorScheme: 'dark', weight: cw}];
        } else w = look.materialComposite.reduce((a, c) => a + (c.colorScheme === 'dark' ? c.weight : 0), 0);
        for (const m of members) toneWeights.set(m.g.el, {scheme: look.colorScheme, w: Math.max(0, Math.min(1, w))});
      }
      const tintAt = shrink * (grow ?? 1), tintSaved = glass && drawGlass && tintPasses.size && tintAt < 1 ? this.groupGPU.save(enc, t.scene) : null;
      if (glass && drawGlass && tintPasses.size) this.passes.encodeTints(enc, {...glass, maskOffset: this.platform.tintMaskOffset?.(dpr, glassScheme) ?? 0, tints: [...tintPasses.values()].map(({member: m, own}) => ({
        matrix: m.g.disabled && m.g.prominent ? (m.g.bar ? barDisabledTintMatrix(tintOf(m)!, gScheme, glassScheme, this.platform) : disabledTintMatrix(gScheme, glassScheme, this.platform, m.g.tint)) : tintMatrix(tintOf(m)!, gScheme, (m.g.variant === 'clear' && this.platform.clearTintMaterial) || glassScheme, this.platform), own: partial ? own : null}))});
      if (tintSaved) this.groupGPU.composite(enc, t.scene, tintSaved, {opacity: tintAt});
      if (fadeSaved) this.groupGPU.composite(enc, t.scene, fadeSaved, {opacity: fade});
      const scrollMenu = glass && drawGlass && !lens && !drawMat && members.length === 1 &&
        it.g.el.hasAttribute('data-lg-scroll-menu') && (!it.g.flex || it.g.flex.idle) && it.sx === 1 && it.sy === 1;
      if (scrollMenu) this.passes.encodeHighlight(enc, {...glass, ...adapted, ...(highlightComposite ? {materialComposite: highlightComposite} : null), platform: this.platform});
      const menuSaved = scrollMenu ? this.groupGPU.save(enc, t.scene) : null;
      if (isGlass) for (const m of members) this.applyGlassPalette(m.g, glassScheme, platform);
      if (part !== 'glass') members.forEach((m) => {
        const s = scissorOf(m.clip);
        const shaped = m.g.el.dataset.lgClip !== undefined && (m.g.el.dataset.lgClip === 'always' || (!!m.g.motion && (typeof m.g.motion.shape === 'number' ? m.g.motion.shape !== 1 : m.g.motion.shape[0] !== 1 || m.g.motion.shape[1] !== 1)));
        const clipped = !!(glass && drawGlass && s && ((m.g.flex && !m.g.flex.idle) || shaped) && this.passes.contentBefore(enc, {id: glass.id, target: t.scene, region: s}));
        const ownLayer = isGlass && !!s && !!layerOf(m.g.el) && m.g.el.dataset.lgLayer !== undefined;
        const outs = isGlass && s ? [...m.g.el.querySelectorAll<HTMLElement>('[data-lg-dest-out]')] : [];
        const outSaved = outs.length ? this.groupGPU.save(enc, t.scene) : null;
        const blur = !isGlass ? presentationOf(m.g.el)?.blur ?? 0 : 0;
        const each = presentedEach(m.g.el, root);
        const backdrop = !isGlass && s ? m.g.el.dataset.lgBackdrop : undefined;
        const edge = !isGlass && s ? m.g.el.dataset.lgSheetEdge : undefined;
        if (edge !== undefined) {
          const w = m.box.w * m.sx, h = m.box.h * m.sy;
          const v = edge.split(' ').map(Number);
          this.edges.encode(enc, {target: t.scene, scale: Math.min(m.sx, m.sy) * dpr, radii: v, amount: v[4] ?? 1,
            shape: {x: (m.cx - w / 2) * dpr, y: (m.cy - h / 2) * dpr, w: w * dpr, h: h * dpr}});
        } else if (backdrop !== undefined) {
          const spec = JSON.parse(backdrop) as BackdropSpec, w = m.box.w * m.sx, h = m.box.h * m.sy, x = m.cx - w / 2, y = m.cy - h / 2;
          const [cx, cy, cw, ch] = spec.capture ?? [0, 0, m.box.w, m.box.h];
          layerIds.add(m.g.el);
          this.backdrops.encode(enc, {target: t.scene, id: m.g.el, dpr, scale: Math.min(m.sx, m.sy), spec, radius: (spec.radius ?? Math.min(m.box.w, m.box.h) / 2) * Math.min(m.sx, m.sy) * dpr,
            shape: {x: x * dpr, y: y * dpr, w: w * dpr, h: h * dpr}, capture: {x: (x + cx * m.sx) * dpr, y: (y + cy * m.sy) * dpr, w: cw * m.sx * dpr, h: ch * m.sy * dpr}});
        } else if (m.fg && s && !ownLayer && blur * dpr > .05) {
          const fg = m.fg, mg = Math.ceil(3 * blur * dpr) + 2, Lw = fg.width + 2 * mg, Lh = fg.height + 2 * mg;
          const P = this.frameTexture(Lw, Lh);
          const u = this.uniformPool.take(288);
          const k = fg.width ? ((m.box.w / 2) * m.sx * dpr) / (fg.width / 2) : 1;
          this.device.queue.writeBuffer(u, 0, new Float32Array([Lw, Lh, Lw / 2, Lh / 2, fg.width / 2, fg.height / 2, 1, 0]));
          this.device.queue.writeBuffer(u, 256, new Float32Array([W, H, m.cx * dpr, m.cy * dpr, (Lw / 2) * k, (Lh / 2) * k, each, 0]));
          const pp = enc.beginRenderPass({colorAttachments: [{view: P.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
          pp.setPipeline(this.pipes.quad); pp.setBindGroup(0, group(this.pipes.quad, [view(fg), this.sampler, {buffer: u, offset: 0, size: 32}])); pp.draw(6); pp.end();
          layerIds.add(m.g.el);
          const out = this.layerBlur.encode({encoder: enc, source: P, plan: transitionBlurPlan(blur, dpr), id: m.g.el}).texture;
          pass(t.scene, 'load', (p) => {
            p.setScissorRect(s[0], s[1], s[2], s[3]);
            p.setPipeline(this.pipes.layer);
            p.setBindGroup(0, group(this.pipes.layer, [view(out), this.sampler, {buffer: u, offset: 256, size: 32}]));
            p.draw(6);
          });
        } else if (m.fg && s && !ownLayer && quadIn(m, s))
          pass(t.scene, 'load', (p) => {
            const q = quadIn(m, s)!;
            const pipe = each < 1 ? this.pipes.layer : m.straight ? this.pipes.quadStraight : this.pipes.quad, fu = each < 1 ? this.uniformPool.take(32) : null;
            if (fu) this.device.queue.writeBuffer(fu, 0, new Float32Array([W, H, m.cx * dpr, m.cy * dpr, (m.box.w / 2) * m.sx * dpr, (m.box.h / 2) * m.sy * dpr, each, 0]));
            p.setScissorRect(q[0], q[1], q[2], q[3]);
            p.setPipeline(pipe);
            p.setBindGroup(0, group(pipe, [view(m.fg!), this.sampler, fu ? {buffer: fu, offset: 0, size: 32} : buf(2 + items.indexOf(m) * 2, 32)]));
            p.draw(6);
          });
        if (isGlass && s) drawItems(m.g.el, m, s);
        const uSrc = isGlass && s && !offscreen ? m.g.el.getAttribute('data-lg-under-source') : null;
        if (uSrc != null && s) {
          const x = underTexture(uSrc), hw = m.box.w / 2 * m.sx, hh = m.box.h / 2 * m.sy;
          const ux = Math.max(0, s[0], Math.floor((m.cx - hw) * dpr)), uy = Math.max(0, s[1], Math.floor((m.cy - hh) * dpr));
          const uw = Math.min(W, s[0] + s[2], Math.ceil((m.cx + hw) * dpr)) - ux, uh = Math.min(H, s[1] + s[3], Math.ceil((m.cy + hh) * dpr)) - uy;
          if (uw > 0 && uh > 0) enc.copyTextureToTexture({texture: t.scene, origin: [ux, uy]}, {texture: x, origin: [ux, uy]}, [uw, uh]);
        }
        if (isGlass) drawVibrants([...owned].filter((vi) => ownerOf(vi) === m.g.el && !layerOf(vi.g.el)), glassScheme);
        if (isGlass && s) drawGlyphs(m, s, glassScheme);
        if (isGlass && s) for (const h of [...(ownLayer ? [m.g.el] : []), ...m.g.el.querySelectorAll<HTMLElement>('[data-lg-layer]')]) if (h === m.g.el || layerGlass(h) === m.g.el) drawLayer(h, m, s, glassScheme, false);
        if (clipped) this.passes.contentMask(enc, {id: glass!.id, target: t.scene, region: s});
        if (outSaved) {
          for (const o of outs) {
            const lh = o.closest<HTMLElement>('[data-lg-layer]'), b = lh && m.g.el.contains(lh) ? inFrame(o, m.g.el) : layoutBox(o, root);
            if (!(b.w > 0 && b.h > 0)) continue;
            this.groupGPU.composite(enc, t.scene, outSaved, {opacity: 1, under: {rect: [(b.x + m.tx) * dpr, (b.y + m.ty) * dpr, b.w * dpr, b.h * dpr], radius: (Math.min(b.w, b.h) / 2) * dpr}});
          }
          samplePending = true;
        }
      });
      if (menuSaved) {
        const r = Number(it.g.radius) * dpr;
        this.groupGPU.composite(enc, t.scene, menuSaved, {opacity: 1, clip: {bounded: true, rect: [(it.cx - it.box.w / 2) * dpr,
          (it.cy - it.box.h / 2) * dpr, it.box.w * dpr, it.box.h * dpr], radii: [r, r, r, r]}});
      }
      const glows = (after: boolean) => { if (glass && drawGlass) for (const e of surfaces) {
        const g = e.member.g;
        if (!g.pose?.glow || (g.flexVariant === 'menu') !== after) continue;
        const w = e.member.box.w, h = e.member.box.h, radius = typeof g.radius === 'number' ? g.radius : g.radius === 'rounded' ? roundedRadius(h) : Math.min(w, h) / 2;
        const share = (g.motion?.glow ?? 1) * (presentationOf(g.el)?.glow ?? 1);
        const retained = g.menuPress?.retainGlow && g.glowFlex?.active && !g.el.closest('[data-lg-portal]');
        const glow = share < 1 ? {...g.pose.glow, big: g.pose.glow.big * share, little: g.pose.glow.little * share}
          : retained ? {...g.pose.glow, first: false} : g.pose.glow;
        this.passes.encodeGlow(enc, {...glass, element: e, view: elementOf(e.member).rect, glow, size: [w, h], viewRadius: radius,
          inPlace: !retained && !inFadingGroup(g.el, root)});
      } };
      const glowAt = fade * shrink, glowSaved = glowAt < 1 && glass && drawGlass && surfaces.some((e) => e.member.g.pose?.glow) ? this.groupGPU.save(enc, t.scene) : null;
      glows(false);
      if (glowSaved) this.groupGPU.composite(enc, t.scene, glowSaved, {opacity: glowAt});
      if (glass && drawGlass && lens) {
        const field = this.passes.field(glass.id); if (field) this.lens.encode(enc, {target: t.scene, rect: glass.rect, field, dpr, frame: lens, scale: [it.sx, it.sy], source: routeBase ?? undefined});
        if (lens.rim) this.passes.encodeHighlight(enc, {...glass, ...adapted, ...(highlightComposite ? {materialComposite: highlightComposite} : null), platform: this.platform, variant: 'lens', rimOpacity: glass.rimOpacity * lens.provider});
      }
      else if (drawMat) this.passes.encodeHighlight(enc, {...mat!, ...adapted, ...(highlightComposite ? {materialComposite: highlightComposite} : null), platform: this.platform});
      else if (glass && drawGlass && !scrollMenu) this.passes.encodeHighlight(enc, {...glass, ...adapted, ...(highlightComposite ? {materialComposite: highlightComposite} : null), platform: this.platform});
      glows(true);
      if (roundSaved) this.groupGPU.composite(enc, t.scene, roundSaved, {opacity: 1, clip: {rect: [c0.x * dpr, c0.y * dpr, c0.w * dpr, c0.h * dpr], radii: c0.r!.map((r) => r * dpr) as [number, number, number, number]}});
      if (!offscreen && consumer < 0) drawn.push(...reach);
    };
    const underBar = under && byGlass.get(under.base)?.[0];
    items.forEach((it) => {
      if (underBar && it === underBar) { reached(it); part = 'glass'; drawOne(under!.it); }
      part = underBar && it === under!.it ? 'content' : null;
      drawOne(it);
      part = null;
    });
    runEdges(null);
    mixPages();

    if (this.resizeSnap) {
      const snap = this.resizeSnap, elapsed = Math.max(0, (performance.now()) - snap.at);
      const a = Math.max(0, 1 - elapsed / snap.duration);
      if (a > 0.001) {
        const u = this.uniformPool.take(32);
        this.device.queue.writeBuffer(u, 0, new Float32Array([W, H, W / 2, H / 2, W / 2, H / 2, a, 0]));
        pass(t.scene, 'load', (p) => { p.setPipeline(this.pipes.layer); p.setBindGroup(0, group(this.pipes.layer, [view(snap.tex), this.sampler, {buffer: u, offset: 0, size: 32}])); p.draw(6); });
        moving = true;
      } else {
        snap.tex.destroy();
        this.resizeSnap = null;
      }
    }

    const fnow = this.frames;
    for (const id of live) this.liveIds.set(id, fnow);
    for (const [id, last] of [...this.liveIds])
      if (!live.has(id) && fnow - last > 120) {
        this.passes.release(id);
        this.appearances.delete(id);
        this.liveIds.delete(id);
      }

    if (!this.source.nested) {
      pass(this.ctx.getCurrentTexture().createView(), 'clear', (p) => fullscreen(p, this.pipes.present, [view(t.scene), this.sampler]));
    }
    this.device.queue.submit([enc.finish()]);
    this.passes.endFrame();
    this.lens.endFrame();
    this.layerBlur.retain(layerIds);
    const frame = this.frames;
    this.passes.collect((id, sum) => {
      const a = this.appearances.get(this.lookIds.get(id) ?? id);
      if (!a) return;
      if (a.pocket) { if (a.outputs) a.ownSum = sum; return; }
      const wall = performance.now();
      if (!this.lumaDue(a, wall)) return;
      const before = a.app.snapshot();
      const accepted = a.app.accept({sum, generation: {feedbackID: ++a.feedbackId, backgroundColorScheme: before.systemColorScheme,
        materialAppearanceEpoch: before.systemAppearanceEpoch, requestedFrame: frame}}, a.epoch, a.outputs || (!this.platform.backdropFromShapes && a.topBarLuma) ? {filteredLuminance: quantizeLuma(lumaNotification(sum, 1), this.platform)} : undefined);
      const after = a.app.snapshot();
      if (accepted && (before.luminance === null || before.targetLuminance !== after.targetLuminance || before.colorScheme !== after.colorScheme || after.animationActive)) {
        this.invalidate();
      }
    });
    this.pocketGPU.collect((pid, c, b) => {
      const st = this.pockets.get(pid);
      if (!st) return;
      const host = pocketFrames.get(pid)?.host, [hx, hy] = host ? presentedOffset(host, root) : [0, 0];
      if ((hx !== 0 || hy !== 0) && (!st.born || st.lumaOff)) return;
      const wall = performance.now();
      const slot = st.lumaAt ?? wall;
      if (!this.lumaDue(st, wall)) return;
      const lumaC = quantizeLuma(lumaNotification(c, 1), this.platform), sum = st.style === 'hard' && b ? b : c;
      const luma = sum === c ? lumaC : quantizeLuma(lumaNotification(sum, 1), this.platform);
      let glass: 'light' | 'dark' | null = null, changed = false;
      for (const a of this.appearances.values()) {
        if (a.pocket !== pid) continue;
        const before = a.app.snapshot();
        const accepted = a.app.accept({sum, generation: {feedbackID: ++a.feedbackId, backgroundColorScheme: before.systemColorScheme,
          materialAppearanceEpoch: before.systemAppearanceEpoch, requestedFrame: frame}}, a.epoch, {filteredLuminance: luma});
        const after = a.app.snapshot();
        glass ??= after.colorScheme;
        if (accepted && (before.luminance === null || before.targetLuminance !== after.targetLuminance || before.colorScheme !== after.colorScheme || after.animationActive)) changed = true;
      }
      const trait: GlassScheme = this.source.dark() ? 'dark' : 'light', ref = b && st.style !== 'hidden' ? quantizeLuma(lumaNotification(b, 1), this.platform) : undefined;
      const replay = st.replay, darkening = pocketLumaStyle(trait, glass ?? st.glass, lumaC, st, st.velocity, ref, this.platform).darkening;
      if (!st.replay && st.velocity >= this.platform.pocket.velocityGate) this.invalidate();
      if (replay !== st.replay) st.latchAt = Math.max(wall, slot);
      st.glass = glass ?? st.glass;
      st.material.retarget([st.style === 'hard' ? luma : pocketLuminance(st.glass, lumaC, darkening, this.platform), st.style === 'hard' || st.glass !== 'light' ? 0 : darkening]);
      if (changed || replay !== st.replay || darkening !== st.darkening) {
        st.darkening = darkening;
        this.invalidate();
      }
    });

    const LEAD = 100;
    const onCanvas = (m: DOMMatrix, w: number, h: number, pad = 0): Rect => {
      if (!(m.a > 0 && m.d > 0)) return {x: 0, y: 0, w: 0, h: 0};
      const x0 = Math.max(0, (-pad - m.e) / m.a), y0 = Math.max(0, (-pad - m.f) / m.d), x1 = Math.min(w, (cssW + pad - m.e) / m.a), y1 = Math.min(h, (cssH + pad - m.f) / m.d);
      return {x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0)};
    };
    const within = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
    const place = (el: HTMLElement, m: DOMMatrix, w: number, h: number) => {
      const fits = w * m.a <= cssW && h * m.d <= cssH;
      const near = onCanvas(m, w, h, fits ? LEAD : 0), cover = this.rasterCover.get(el);
      let at = m;
      if (!this.nestedRecordFixed && near.w > 0.5 && near.h > 0.5 && cover && !within(near, cover)) {
        if (!this.recull.has(el)) { this.recull.add(el); repaintDrawable(el); }
        if (fits) at = new DOMMatrix([m.a, 0, 0, m.d, Math.min(Math.max(m.e, 0), cssW - w * m.a), Math.min(Math.max(m.f, 0), cssH - h * m.d)]);
      }
      this.placedOnCanvas.set(el, onCanvas(at, w, h));
      canvas.updateElementGeometry(el, {canvasTransform: at});
    };
    const nested = new Map<HTMLElement, typeof placedItems>();
    for (const p of placedItems) { const l = nested.get(p.owner); if (l) l.push(p); else nested.set(p.owner, [p]); }
    const placeNested = (owner: HTMLElement) => { for (const {el, m, w, h} of nested.get(owner) ?? []) place(el, m, w, h); nested.delete(owner); };
    canvas.updateElementGeometry(root, {canvasTransform: new DOMMatrix()});
    placeNested(root);
    for (const it of items) {
      const {el} = it.g, {x, y, w, h} = it.box;
      const at = it.g.flexVariant === 'menu' && el.hasAttribute('data-lg-list-update')
        ? new DOMMatrix([1, 0, 0, 1, x, y])
        : new DOMMatrix([it.sx, 0, 0, it.sy, it.cx - (w / 2) * it.sx, it.cy - (h / 2) * it.sy]);
      place(el, at, w, h);
      placeNested(el);
    }
    for (const owner of [...nested.keys()]) placeNested(owner);
    const away = new DOMMatrix([1, 0, 0, 1, -1e5, -1e5]);
    for (const g of glasses) if (!items.some((it) => it.g === g)) {
      canvas.updateElementGeometry(g.el, {canvasTransform: away});
      if (g.kind !== 'root') for (const w of g.el.querySelectorAll<HTMLElement>('[data-lg-item]')) if (w.closest('.lg-glass') === g.el) canvas.updateElementGeometry(w, {canvasTransform: away});
    }
    for (const [el, s] of [...this.snapshots]) {
      if (el !== root && (!el.isConnected || (!glasses.some((g) => g.el === el) && !usedEls.has(el) && fnow - s.seen > 180))) {
        s.raw.destroy(); s.tex?.destroy();
        this.snapshots.delete(el);
      }
    }

    for (const el of changed) if (el.isConnected) this.pendingChanged.add(el);
    this.frames++;
    if (this.frames === 1) this.source.drawn?.();
    if (moving) requestFrame(this.canvas);
  }
}
