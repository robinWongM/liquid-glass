import {DOWNSAMPLE_WGSL} from './material/downsample.ts';
import {createLumaPipelines, lumaUniform, lumaDispatch, lumaRegion} from './material/luma.ts';

export const GAUSSIAN = [255, 253, 252, 251, 249, 246, 242, 237, 230, 222, 212, 200, 186, 170, 153, 136, 118, 101, 84, 68, 54, 42, 32, 24, 17, 12, 8, 5, 3, 2, 1, 0];

const WGSL = `
struct U { rect: vec4f, size: vec4f, contour: vec4f, alpha: vec4f, misc: vec4f, m0: vec4f, m1: vec4f, m2: vec4f, mo: vec4f, key: vec4f, keyw: vec4f, wide: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var aux: texture_2d<f32>;
@group(0) @binding(4) var aux2: texture_2d<f32>;
const G = array<f32, 32>(${GAUSSIAN.map((v) => (v / 255).toFixed(8)).join(', ')});
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
}
fn gauss(inside: f32) -> f32 {
  let t = clamp((2.8 - inside / u.contour.z) / 5.6, 0.0, 1.0) * 32.0 - 0.5;
  let i = clamp(floor(t), 0.0, 31.0);
  let f = clamp(t - i, 0.0, 1.0);
  return mix(G[u32(i)], G[u32(min(i + 1.0, 31.0))], f);
}
fn shadow(p: vec2f) -> f32 {
  return gauss(min(p.x - u.contour.x, u.misc.x - p.x)) * gauss(select(p.y - u.contour.y, u.contour.y - p.y, u.misc.z > 0.5));
}
fn origin() -> vec2f { return vec2f(u.contour.w, u.misc.w); }
fn cached(k: vec2f) -> f32 {
  return round(shadow(origin() + (k + 0.5) * 4.0 * u.misc.y) * 255.0) / 255.0;
}
fn portal(k: vec2f) -> f32 { return round(clamp(1.25 * cached(k) - 0.25, 0.0, 1.0) * 255.0) / 255.0; }
fn bilinear(p: vec2f, portalled: bool) -> f32 {
  let f = (p - origin()) / (4.0 * u.misc.y) - 0.5;
  let k = floor(f);
  let t = f - k;
  if (portalled) { return mix(mix(portal(k), portal(k + vec2f(1, 0)), t.x), mix(portal(k + vec2f(0, 1)), portal(k + vec2f(1, 1)), t.x), t.y); }
  return mix(mix(cached(k), cached(k + vec2f(1, 0)), t.x), mix(cached(k + vec2f(0, 1)), cached(k + vec2f(1, 1)), t.x), t.y);
}
fn mask(p: vec2f) -> f32 {
  if (u.alpha.w > 0.5) { return 1.0; }
  return bilinear(p, false);
}
@fragment fn capture(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return textureSampleLevel(src, smp, (gridOrigin() + 2.0 * pos.xy) / u.size.zw, 0.0);
}
@fragment fn blur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let a = bilinear(u.rect.xy + 2.0 * pos.xy, true);
  let b = 2.4 * a;
  let lod = max(0.0, log2(select(b, 1.0 + 0.5 * b, b < 2.0)));
  let uv = pos.xy / u.size.xy;
  let d = lod * 0.25 / u.size.xy;
  var c = textureSampleLevel(src, smp, uv + d, lod) + textureSampleLevel(src, smp, uv + vec2f(d.x, -d.y), lod);
  c = c + textureSampleLevel(src, smp, uv + vec2f(-d.x, d.y), lod) + textureSampleLevel(src, smp, uv - d, lod);
  c = c * 0.25;
  return vec4f(c.rgb / max(c.a, 0.001), 1.0) * clamp(12.5 * b - 0.25, 0.0, 1.0);
}
@fragment fn box4(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let q = pos.xy * 4.0;
  let d = vec2f(textureDimensions(src));
  return (textureSampleLevel(src, smp, (q + vec2f(-1, 1)) / d, 0.0) + textureSampleLevel(src, smp, (q + vec2f(1, 1)) / d, 0.0)
    + textureSampleLevel(src, smp, (q + vec2f(-1, -1)) / d, 0.0) + textureSampleLevel(src, smp, (q + vec2f(1, -1)) / d, 0.0)) * 0.25;
}
fn narrow(uv: vec2f, axis: vec2f) -> vec4f {
  let o = array<f32, 3>(0.6168994903564453, 2.252807855606079, 4.124483108520508);
  let w = array<f32, 3>(0.34292152523994446, 0.14772279560565948, 0.009355677291750908);
  var c = vec4f(0);
  for (var i = 0; i < 3; i++) { let d = axis * o[i] / vec2f(textureDimensions(src)); c += (textureSampleLevel(src, smp, uv + d, 0.0) + textureSampleLevel(src, smp, uv - d, 0.0)) * w[i]; }
  return c;
}
@fragment fn narrowX(@builtin(position) pos: vec4f) -> @location(0) vec4f { return narrow(pos.xy / vec2f(textureDimensions(src)), vec2f(1, 0)); }
@fragment fn narrowY(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = narrow(pos.xy / vec2f(textureDimensions(src)), vec2f(0, 1));
  return vec4f(c.rgb / max(c.a, 0.001), 1.0);
}
fn gridOrigin() -> vec2f { return u.rect.xy - vec2f(u.m0.w, u.m1.w); }
fn fromEdge(p: vec2f) -> f32 { return select(u.rect.y + u.rect.w - p.y, p.y - u.rect.y, u.misc.z > 0.5); }
fn mask27rg(p: vec2f) -> vec2f { return textureSampleLevel(aux2, smp, vec2f(0.5, clamp(fromEdge(p) / u.rect.w, 0.0, 1.0)), 0.0).rg; }
fn blurLod(b: f32) -> f32 { return max(0.0, log2(select(b, 1.0 + 0.5 * b, b < 2.0))); }
fn vblur(uv: vec2f, b: f32) -> vec4f {
  let l = blurLod(b);
  let o = 0.25 * l / vec2f(textureDimensions(src));
  return 0.25 * (textureSampleLevel(src, smp, uv + o, l) + textureSampleLevel(src, smp, uv + vec2f(o.x, -o.y), l)
    + textureSampleLevel(src, smp, uv + vec2f(-o.x, o.y), l) + textureSampleLevel(src, smp, uv - o, l));
}
fn vblurWide(uv: vec2f, b: f32) -> vec4f {
  let l = blurLod(b);
  let o = 0.25 * l / vec2f(textureDimensions(src));
  return 0.5 * (textureSampleLevel(src, smp, uv + o, l) + textureSampleLevel(src, smp, uv - o, l));
}
@fragment fn replay27(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = (pos.xy - gridOrigin()) / (2.0 * u.size.xy);
  let t = clamp((fromEdge(pos.xy) - u.keyw.z) / max(u.rect.w - u.keyw.z, 1.0), 0.0, 1.0);
  let a = u.alpha.y * u.alpha.x * select(textureSampleLevel(aux2, smp, vec2f(0.5, t), 0.0).r, 1.0, u.alpha.w > 0.5);
  return vec4f(textureSampleLevel(aux, smp, uv, 0.0).rgb * a, a);
}
@fragment fn blur27(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let m = mask27rg(gridOrigin() + 2.0 * pos.xy);
  let b = u.alpha.z * m.r;
  let uv = (pos.xy + u.keyw.yw) / vec2f(textureDimensions(src));
  let a = vblur(uv, b);
  let c = a.rgb / max(a.a, 0.001);
  let wa = vblurWide(uv, u.wide.w);
  let w = wa.rgb / max(wa.a, 1e-6);
  let lo = m.g * u.wide.x;
  let hi = m.g * u.wide.y;
  let k = mix(lo * min(c, w) + hi * max(c, w) + (1.0 - lo - hi) * c, w, m.g * u.wide.z);
  return vec4f(k, 1.0) * clamp(12.5 * b - 0.25, 0.0, 1.0);
}
@fragment fn composite27(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var c = textureSampleLevel(src, smp, (pos.xy - gridOrigin()) / (2.0 * u.size.xy), 0.0);
  if (u.mo.w < 0.5) { return c * u.alpha.x; }
  let rgb = c.rgb / max(c.a, 0.001);
  let m = clamp(vec3f(dot(u.m0.rgb, rgb), dot(u.m1.rgb, rgb), dot(u.m2.rgb, rgb)) + u.mo.rgb, vec3f(0), vec3f(1));
  c = vec4f(m * c.a, c.a);
  let d = u.rect.w - fromEdge(pos.xy);
  let k = u.key * clamp(min(d + 0.5, u.keyw.x) - max(d - 0.5, 0.0), 0.0, 1.0);
  return (k + c * (1.0 - k.a)) * u.alpha.x;
}
@fragment fn composite(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = (pos.xy - u.rect.xy) / (2.0 * u.size.xy);
  let m = mask(pos.xy);
  let op = u.alpha.x;
  let r = u.alpha.y;
  let k = u.alpha.z;
  let uvE = select(uv, (pos.xy - u.rect.xy) / (8.0 * vec2f(textureDimensions(src))), u.alpha.w > 0.5);
  let e = textureSampleLevel(src, smp, uvE, 0.0) * op;
  let b = textureSampleLevel(aux, smp, uv, 0.0);
  let l = vec4f(b.rgb * r * (1.0 - k), k + r * (1.0 - k)) * m * op;
  let d = vec4f(0, 0, 0, select(quantizeToF16(3.0 / 255.0), 0.0, u.alpha.w > 0.5) * m * op);
  let le = l + e * (1.0 - l.a);
  return d + le * (1.0 - d.a);
}
`;

export interface PocketFrame {
  rect: [number, number, number, number];
  style: 'soft' | 'hard' | 'hidden';
  top: boolean;
  grid: [number, number];
  contour: [number, number, number];
  radius: number;
  dpr: number;
  blur: boolean;
  opacity: number;
  replay: number;
  black: number;
  rebuilt?: {replay: number; replayFrom?: number; radius: number; mask: number[]; maskG: number[]; wide: {radius: number; min: number; max: number; mix: number}; matrix?: number[];
    keyline?: {color: number[]; width: number}};
  luma: [number, number, number, number];
}

type Slot = {w: number; h: number; pad: readonly number[]; c: GPUTexture; b: GPUTexture; blur: GPUTexture; hard: GPUTexture[]; u: GPUBuffer; mipU: GPUBuffer[];
  luma: {u: GPUBuffer; partial: GPUBuffer | null; out: GPUBuffer; read: GPUBuffer}[]; copied: boolean; mapping: boolean; hasB: boolean};

const REBUILT_MIPS = 7;
const REBUILT_PAD = 32;

export async function createPocketGPU(device: GPUDevice) {
  const module = device.createShaderModule({label: 'scroll pocket', code: WGSL}), mipModule = device.createShaderModule({code: DOWNSAMPLE_WGSL});
  const tex = {sampleType: 'float' as const};
  const layout = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {}}, {binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: tex},
    {binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {}}, {binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: tex},
    {binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: tex}]});
  const over = {color: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}, alpha: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}} as const;
  const pipe = (entry: string, blend = false) => device.createRenderPipelineAsync({layout: device.createPipelineLayout({bindGroupLayouts: [layout]}),
    vertex: {module, entryPoint: 'vs'}, fragment: {module, entryPoint: entry, targets: [{format: 'rgba8unorm', ...(blend ? {blend: over} : {})}]}});
  const [capture, blur, box4, narrowX, narrowY, composite, replay27, blur27, composite27, mip, lumaPipes] = await Promise.all([pipe('capture'), pipe('blur'), pipe('box4'), pipe('narrowX'), pipe('narrowY'),
    pipe('composite', true), pipe('replay27', true), pipe('blur27'), pipe('composite27', true), device.createRenderPipelineAsync({layout: 'auto', vertex: {module: mipModule, entryPoint: 'downsampleBlurVert'},
      fragment: {module: mipModule, entryPoint: 'variableBlurDownsampleFrag', targets: [{format: 'rgba8unorm'}]}}), createLumaPipelines(device)]);
  const linear = device.createSampler({minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear'});
  const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
  const dummy = device.createTexture({size: [1, 1], format: 'rgba8unorm', usage});
  const slots = new Map<string, Slot>();
  const masks = new WeakMap<number[], WeakMap<number[], GPUTexture>>();
  const maskTexture = (r: number[], g: number[]) => {
    let byG = masks.get(r);
    if (!byG) masks.set(r, byG = new WeakMap());
    let t = byG.get(g);
    if (t) return t;
    t = device.createTexture({size: [1, r.length], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST});
    const data = new Uint8Array(r.length * 256);
    r.forEach((v, i) => data.set([v, g[i] ?? v, 0, 255], i * 256));
    device.queue.writeTexture({texture: t}, data, {bytesPerRow: 256}, [1, r.length]);
    byG.set(g, t);
    return t;
  };
  const slotFor = (id: string, w: number, h: number, mips = 3, pad: readonly number[] = [0, 0]) => {
    let s = slots.get(id);
    if (s && s.w === w && s.h === h && s.c.mipLevelCount === mips && s.pad[0] === pad[0] && s.pad[1] === pad[1]) return s;
    if (s) release(id);
    const t = (tw: number, th: number, mips = 1) => device.createTexture({size: [Math.max(1, tw), Math.max(1, th)], format: 'rgba8unorm', usage, mipLevelCount: mips});
    const hw = Math.ceil(w / 4), hh = Math.ceil(h / 4);
    const buf = (size: number, u: number) => device.createBuffer({size, usage: u});
    const whole = (v: number, before: number) => (before ? Math.ceil((before + v + REBUILT_PAD) / 2 ** (mips - 1)) * 2 ** (mips - 1) : v);
    s = {w, h, pad, c: t(whole(w, pad[0]), whole(h, pad[1]), mips), b: t(w, h), blur: t(w, h), hard: [t(hw, hh), t(hw, hh), t(hw, hh)], u: buf(192, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
      mipU: Array.from({length: mips - 1}, () => buf(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)),
      luma: [0, 1].map(() => ({u: buf(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), partial: null, out: buf(16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC),
        read: buf(32, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)})).slice(0, 2), copied: false, mapping: false, hasB: false};
    s.luma[1].read.destroy();
    s.luma[1].read = s.luma[0].read;
    slots.set(id, s);
    return s;
  };
  function release(id: string) {
    const s = slots.get(id);
    if (!s) return;
    for (const t of [s.c, s.b, s.blur, ...s.hard]) t.destroy();
    for (const b of [s.u, ...s.mipU, s.luma[0].u, s.luma[0].partial, s.luma[0].out, s.luma[0].read, s.luma[1].u, s.luma[1].partial, s.luma[1].out]) b?.destroy();
    slots.delete(id);
  }
  const group = (t: GPUTexture, s: Slot, a: GPUTexture = dummy, a2: GPUTexture = dummy, mips?: number) => device.createBindGroup({layout, entries: [
    {binding: 0, resource: {buffer: s.u}}, {binding: 1, resource: t.createView(mips ? {baseMipLevel: 0, mipLevelCount: mips} : {baseMipLevel: 0, mipLevelCount: t.mipLevelCount})},
    {binding: 2, resource: linear}, {binding: 3, resource: a.createView({baseMipLevel: 0, mipLevelCount: 1})}, {binding: 4, resource: a2.createView({baseMipLevel: 0, mipLevelCount: 1})}]});
  const draw = (enc: GPUCommandEncoder, target: GPUTextureView, p: GPURenderPipeline, g: GPUBindGroup, load = false, scissor?: number[]) => {
    const r = enc.beginRenderPass({colorAttachments: [{view: target, loadOp: load ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
    if (scissor) r.setScissorRect(scissor[0], scissor[1], scissor[2], scissor[3]);
    r.setPipeline(p); r.setBindGroup(0, g); r.draw(3); r.end();
  };
  const uniforms = (s: Slot, f: PocketFrame, scene: GPUTexture) => {
    const [x, y] = f.rect;
    device.queue.writeBuffer(s.u, 0, new Float32Array([x, y, f.rect[2], f.rect[3], s.w, s.h, scene.width, scene.height,
      f.contour[0], f.contour[1], f.radius, f.grid[0], f.opacity, f.rebuilt ? f.rebuilt.replay : f.replay, f.rebuilt ? 1.6 * f.rebuilt.radius * f.dpr / 2 : f.black, f.style === 'hard' ? 1 : 0, f.contour[2], f.dpr, f.top ? 1 : 0, f.grid[1], ...extra(s, f)]));
  };
  const extra = (s: Slot, f: PocketFrame) => {
    const m = f.rebuilt?.matrix, k = f.rebuilt?.keyline;
    const w = f.rebuilt?.wide, wide = w ? [w.min, w.max, w.mix, 1.6 * w.radius * f.dpr / 2] : [0, 0, 0, 0];
    const [ox, oy] = odd(f);
    if (!m) return [1, 0, 0, ox, 0, 1, 0, oy, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, s.pad[0], f.rebuilt?.replayFrom ?? 0, s.pad[1], ...wide];
    const c = k?.color ?? [0, 0, 0, 0];
    return [m[0], m[1], m[2], ox, m[5], m[6], m[7], oy, m[10], m[11], m[12], 0, m[4], m[9], m[14], 1, c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3], (k?.width ?? 0) * f.dpr, s.pad[0], 0, s.pad[1], ...wide];
  };
  const odd = (f: PocketFrame) => (f.rebuilt ? [f.rect[0] & 1, f.rect[1] & 1] : [0, 0]) as [number, number];
  const half = (f: PocketFrame) => { const [ox, oy] = odd(f); return [Math.ceil((f.rect[2] + ox) / 2), Math.ceil((f.rect[3] + oy) / 2)] as const; };
  const padOf = (f: PocketFrame) => {
    if (!f.rebuilt) return [0, 0];
    const k = 2 ** (REBUILT_MIPS - 1), o = odd(f);
    return [0, 1].map((i) => { const at = (((f.rect[i] - o[i]) / 2) % k + k) % k; return at < REBUILT_PAD ? at + k : at; });
  };
  const luma = (enc: GPUCommandEncoder, t: GPUTexture, level: number, bounds: number[], l: Slot['luma'][number]) => {
    const region = lumaRegion(bounds, level);
    const dispatch = lumaDispatch(region.origin, region.bounds), bytes = Math.max(1, dispatch.threadGroupCount) * 16;
    if (!l.partial || l.partial.size < bytes) { l.partial?.destroy(); l.partial = device.createBuffer({size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC}); }
    device.queue.writeBuffer(l.u, 0, lumaUniform({origin: region.origin, bounds: region.bounds, level}));
    const c = enc.beginComputePass();
    c.setPipeline(lumaPipes.stage1);
    c.setBindGroup(0, device.createBindGroup({layout: lumaPipes.stage1.getBindGroupLayout(0), entries: [{binding: 0, resource: t.createView({baseMipLevel: level, mipLevelCount: 1})},
      {binding: 1, resource: {buffer: l.u}}, {binding: 2, resource: {buffer: l.partial}}]}));
    c.dispatchWorkgroups(dispatch.groupsX, dispatch.groupsY, 1);
    c.setPipeline(lumaPipes.stage2);
    c.setBindGroup(0, device.createBindGroup({layout: lumaPipes.stage2.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: l.u}},
      {binding: 1, resource: {buffer: l.partial}}, {binding: 2, resource: {buffer: l.out}}]}));
    c.dispatchWorkgroups(1, 1, 1);
    c.end();
  };
  const lumaBounds = (f: PocketFrame, s: Slot, level: number, pad: readonly number[] = [0, 0]) => {
    const [ox, oy] = odd(f), gx = f.rect[0] - ox, gy = f.rect[1] - oy;
    const k = 2 ** level, x0 = Math.max(0, Math.floor((f.luma[0] - gx) / 2)), y0 = Math.max(0, Math.floor((f.luma[1] - gy) / 2));
    const x1 = Math.min(s.w, Math.ceil((f.luma[0] + f.luma[2] - gx) / 2)), y1 = Math.min(s.h, Math.ceil((f.luma[1] + f.luma[3] - gy) / 2));
    return [x0 + pad[0], y0 + pad[1], Math.max(k, x1 - x0), Math.max(k, y1 - y0)];
  };
  return {
    background(enc: GPUCommandEncoder, id: string, scene: GPUTexture, f: PocketFrame) {
      const [w, h] = half(f), s = slotFor(id, w, h, f.rebuilt ? REBUILT_MIPS : 3, padOf(f));
      uniforms(s, f, scene);
      draw(enc, s.b.createView(), capture, group(scene, s));
      s.hasB = true;
    },
    edge(enc: GPUCommandEncoder, id: string, scene: GPUTexture, f: PocketFrame) {
      const mips = f.rebuilt ? REBUILT_MIPS : 3, [w, h] = half(f), s = slotFor(id, w, h, mips, padOf(f));
      uniforms(s, f, scene);
      const x0 = Math.max(0, f.rect[0]), y0 = Math.max(0, f.rect[1]), x1 = Math.min(scene.width, f.rect[0] + f.rect[2]), y1 = Math.min(scene.height, f.rect[1] + f.rect[3]);
      const shown = f.style !== 'hidden' && f.opacity > 0 && s.hasB && x1 > x0 && y1 > y0;
      const rebuilt = f.rebuilt && f.style !== 'hidden' ? f.rebuilt : null;
      if (rebuilt && shown) draw(enc, scene.createView(), replay27, group(dummy, s, s.b, maskTexture(rebuilt.mask, rebuilt.maskG)), true, [x0, y0, x1 - x0, y1 - y0]);
      if (!s.pad[0]) draw(enc, s.c.createView({baseMipLevel: 0, mipLevelCount: 1}), capture, group(scene, s));
      else {
        draw(enc, s.blur.createView(), capture, group(scene, s));
        enc.copyTextureToTexture({texture: s.blur}, {texture: s.c, origin: [s.pad[0], s.pad[1]]}, [w, h]);
      }
      for (let l = 1; l < s.c.mipLevelCount; l++) {
        device.queue.writeBuffer(s.mipU[l - 1], 0, new Float32Array([0, 2 ** (l - 1) / s.c.width, 2 ** (l - 1) / s.c.height, 0, 0, 0, 1, 1]));
        const r = enc.beginRenderPass({colorAttachments: [{view: s.c.createView({baseMipLevel: l, mipLevelCount: 1}), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]});
        r.setPipeline(mip);
        r.setBindGroup(0, device.createBindGroup({layout: mip.getBindGroupLayout(0), entries: [{binding: 0, resource: s.c.createView({baseMipLevel: l - 1, mipLevelCount: 1})},
          {binding: 1, resource: {buffer: s.mipU[l - 1]}}, {binding: 2, resource: linear}]}));
        r.draw(3); r.end();
      }
      if (!s.mapping) {
        luma(enc, s.c, 2, lumaBounds(f, s, 2, s.pad), s.luma[0]);
        enc.copyBufferToBuffer(s.luma[0].out, 0, s.luma[0].read, 0, 16);
        if (s.hasB) { luma(enc, s.b, 0, lumaBounds(f, s, 0), s.luma[1]); enc.copyBufferToBuffer(s.luma[1].out, 0, s.luma[0].read, 16, 16); }
        s.copied = true;
      }
      if (!shown) return false;
      if (rebuilt) {
        draw(enc, s.blur.createView(), blur27, group(s.c, s, dummy, maskTexture(rebuilt.mask, rebuilt.maskG), s.c.mipLevelCount));
        draw(enc, scene.createView(), composite27, group(s.blur, s), true, [x0, y0, x1 - x0, y1 - y0]);
        return true;
      }
      let blurred = s.blur;
      if (f.style === 'soft' && f.blur) draw(enc, s.blur.createView(), blur, group(s.c, s, dummy, dummy, 3));
      else if (f.style === 'soft') { enc.beginRenderPass({colorAttachments: [{view: s.blur.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0]}]}).end(); }
      else {
        draw(enc, s.hard[0].createView(), box4, group(s.c, s, dummy, dummy, 1));
        draw(enc, s.hard[1].createView(), narrowX, group(s.hard[0], s));
        draw(enc, s.hard[2].createView(), narrowY, group(s.hard[1], s));
        blurred = s.hard[2];
      }
      draw(enc, scene.createView(), composite, group(blurred, s, s.b), true, [x0, y0, x1 - x0, y1 - y0]);
      return true;
    },
    collect(onLuma: (id: string, c: Float32Array, b: Float32Array | null) => void) {
      for (const [id, s] of slots) {
        if (!s.copied || s.mapping) continue;
        s.copied = false; s.mapping = true;
        const read = s.luma[0].read, hasB = s.hasB;
        read.mapAsync(GPUMapMode.READ).then(() => {
          const all = new Float32Array(read.getMappedRange().slice(0));
          read.unmap(); s.mapping = false;
          if (slots.get(id) === s) onLuma(id, all.slice(0, 4), hasB ? all.slice(4, 8) : null);
        }, () => { s.mapping = false; });
      }
    },
    release,
    ids: () => [...slots.keys()],
  };
}
export type PocketGPU = Awaited<ReturnType<typeof createPocketGPU>>;
