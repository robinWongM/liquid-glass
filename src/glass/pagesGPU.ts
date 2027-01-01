import type {PageSwitch} from './platform/types';

const WGSL = `
struct U { rect: vec4f, k: vec4f, size: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var outgoing: texture_2d<f32>;
@group(0) @binding(3) var incoming: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
}
fn axis(p: f32, strip: f32, k: f32) -> f32 {
  let e = strip + (u.k.w - strip) * k; let q = min(p, 1.0 - p);
  let s = select(strip + (q - e) / (1.0 - 2.0 * e) * (1.0 - 2.0 * strip), q / e * strip, q < e);
  return select(s, 1.0 - s, p > 0.5);
}
fn at(pos: vec2f, k: f32) -> vec2f {
  let p = (pos - u.rect.xy) / u.rect.zw; let strip = vec2f(u.size.z) / u.rect.zw;
  return (u.rect.xy + vec2f(axis(p.x, strip.x, k), axis(p.y, strip.y, k)) * u.rect.zw) / u.size.xy;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return mix(textureSampleLevel(outgoing, smp, at(pos.xy, u.k.x), 0.0), textureSampleLevel(incoming, smp, at(pos.xy, u.k.y), 0.0), u.k.z);
}`;

const rest = (response: number, ms: number) => { const x = (2 * Math.PI * Math.max(0, ms)) / 1000 / response; return (1 + x) * Math.exp(-x); };
export function pagesAt(s: PageSwitch, ms: number, swapped: boolean) {
  const back = rest(s.incoming.mesh, ms - s.incoming.meshDelay);
  return {out: 1 - rest(s.outgoing.mesh, ms), back, opacity: swapped ? 1 - rest(s.incoming.opacity, ms - s.incoming.delay) : 0, live: ms < s.incoming.meshDelay || back > 1e-3};
}

export function createPagesGPU(device: GPUDevice) {
  let pipeline: GPURenderPipeline | null = null, sampler: GPUSampler | null = null;
  return {
    draw(pass: GPURenderPassEncoder, buffer: GPUBuffer, outgoing: GPUTexture, incoming: GPUTexture, box: {x: number; y: number; w: number; h: number}, dpr: number, m: {out: number; back: number; opacity: number}, inset: number) {
      if (!pipeline) {
        const module = device.createShaderModule({label: 'pages', code: WGSL});
        pipeline = device.createRenderPipeline({layout: 'auto', vertex: {module, entryPoint: 'vs'}, fragment: {module, entryPoint: 'fs', targets: [{format: 'rgba8unorm'}]}});
        sampler = device.createSampler({minFilter: 'linear', magFilter: 'linear'});
      }
      device.queue.writeBuffer(buffer, 0, new Float32Array([box.x, box.y, box.w, box.h, m.out, m.back, m.opacity, inset, outgoing.width, outgoing.height, dpr, 0]));
      const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y)), r = Math.min(outgoing.width, Math.ceil(box.x + box.w)), b = Math.min(outgoing.height, Math.ceil(box.y + box.h));
      if (r <= x || b <= y) return;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer}}, {binding: 1, resource: sampler!}, {binding: 2, resource: outgoing.createView()}, {binding: 3, resource: incoming.createView()}]}));
      pass.setScissorRect(x, y, r - x, b - y);
      pass.draw(3);
    },
  };
}
