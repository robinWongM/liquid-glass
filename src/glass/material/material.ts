import type {Platform, PaneKind, Inputs, LensState, Scheme, VariantContext} from '../platform/types.ts';
import {IOS26_5} from '../platform/ios26_5.ts';
import {schemeRecipe, blend, recipeInputs, outputRange, inputsRange, providerMargin, type Recipe, type RecipeContext} from './recipe.ts';
import {host, packMaterial, type MaterialFields} from './host.ts';
export {packMaterial} from './host.ts';
const SWIFTUI_OUTPUT_SDF_MINIMUM = -10000;

export {LENS_RANGE_UPPER} from '../platform/ios26_5.ts';
export const CLEAR_BACKDROP_SCALE = 0.5;
const f = Math.fround;
type Range = {lower: number; upper: number};
type Colour = {colorSpace: string; components: number[]};
const isColour = (v: unknown): v is Colour => !!v && typeof v === 'object' && Array.isArray((v as Colour).components) && (v as Colour).components.length === 4;


function toward(p: Platform, inputs: Inputs, range: Range, t: number, from: {inputs: Inputs; range: Range} | null = null, split: {kind: string; progress: number} | null = null, keep: RegExp | null | undefined = p.toward.keep) {
  const out: Inputs = {}, keys = split ? p.toward.split[split.kind] : null;
  const splitOne = split?.kind === 'one' ? p.toward.splitOne : undefined;
  for (const [k, v] of Object.entries(inputs)) {
    const o = from?.inputs[k], u = (keys?.has(k) ?? splitOne?.(k)) ? split!.progress : t;
    if (typeof v === 'number') { const a = typeof o === 'number' ? o : keep?.test(k) ? v : k === 'inputMaxHeadroom' ? p.toward.maxHeadroom : p.toward.one.test(k) ? 1 : 0; out[k] = f(a + (v - a) * u); }
    else if (isColour(v)) {
      const pre = (c: number[]) => [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]], b = pre(v.components), a = isColour(o) ? pre(o.components) : [0, 0, 0, 0];
      const m = a.map((x, i) => x + (b[i] - x) * u);
      out[k] = {...v, components: m[3] > 0 ? [m[0] / m[3], m[1] / m[3], m[2] / m[3], m[3]] : [0, 0, 0, 0]};
    } else out[k] = v;
  }
  const lo = from ? from.range.upper : 0;
  return {inputs: out, range: {...range, upper: f(lo + (range.upper - lo) * t)}};
}
function largeToward(p: Platform, inputs: Inputs, range: Range, t: number) {
  const r = toward(p, inputs, range, t, null, null, null);
  r.inputs.inputClamp = inputs.inputClamp;
  for (const [k, v] of Object.entries(inputs)) if (isColour(v)) r.inputs[k] = {...v, components: [...v.components.slice(0, 3), f(v.components[3] * t)]};
  return r;
}
function pocketFilled(inputs: Inputs, alpha: number): Inputs {
  const c = inputs.inputFaceColorMatrixFillColor;
  return isColour(c) ? {...inputs, inputFaceColorMatrixFillColor: {...c, components: [...c.components.slice(0, 3), f(alpha)]}} : {...inputs};
}


function shapeMetrics(entries: number[][]) {
  if (entries.some((e) => e.some((v) => !Number.isFinite(v) || v <= 0))) throw new Error('positive actual material entry geometry required');
  if (!entries.length) return {D: 0, Dmin: 0};
  let Dmin = Infinity, best = -Infinity, D = -Infinity;
  for (const [w, h] of entries) {
    const smaller = h < w ? h : w, larger = w <= h ? h : w, area = smaller * larger;
    if (smaller < Dmin) Dmin = smaller;
    if (best < area) { best = area; D = smaller; }
  }
  return {D, Dmin};
}

export type MaterialArgs = {
  width: number; height: number; shapes?: number[][] | null; dpr: number; displayScale?: number; scheme: Scheme; variant?: string; luminance?: number | null;
  materialComposite?: {colorScheme: Scheme; weight: number}[] | null; extent: number[]; sourceSize?: number[]; sourceScale?: number;
  sourceUVTransform: number[]; sdfUVTransform: number[]; materialBranch?: 'texture-sdf' | 'analytic-sdf'; progress?: number; from?: number[] | null;
  split?: {kind: string; progress: number; returnWeight?: number;
    source?: {scheme: Scheme; luminance: number | null; materialComposite: {colorScheme: Scheme; weight: number}[] | null; noLuminance: boolean;
      frost?: 0 | 1 | 2; pocketFill?: number | null}} | null;
  lens?: LensState | null; frost?: 0 | 1 | 2; pocketFill?: number | null; optionsDistance?: number | null;
  fill?: number[] | null;
  masked?: boolean; noLuminance?: boolean; pane?: {kind: PaneKind; weight: number} | null; outputs?: {key: string; apply(inputs: Inputs): Inputs} | null; platform?: Platform;
};

export function regularGlassMaterial(a: MaterialArgs) {
  const {extent, sourceUVTransform, sdfUVTransform} = a, m = material(a);
  return {...m, uniform: packMaterial(m.fields, {width: extent[0], height: extent[1], sourceUVTransform, sdfUVTransform})};
}

const CACHE_SIZE = 256;
const caches = new WeakMap<Platform, Map<string, ReturnType<typeof build>>>();
function material(a: MaterialArgs) {
  const p = a.platform ?? IOS26_5;
  let cache = caches.get(p);
  if (!cache) caches.set(p, cache = new Map());
  const key = JSON.stringify([a.width, a.height, a.shapes, a.dpr, a.displayScale, a.scheme, a.variant, a.luminance, a.materialComposite, a.extent, a.sourceSize, a.sourceScale, a.materialBranch,
    a.progress, a.from, a.split, a.lens, a.frost, a.pocketFill, a.optionsDistance, a.noLuminance, a.pane, a.masked, a.fill]);
  let base = cache.get(key);
  if (base) { cache.delete(key); cache.set(key, base); }
  else {
    base = build({...a, outputs: null, platform: p});
    cache.set(key, base);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  }
  if (!a.outputs) return base;
  let inputs = a.outputs.apply(base.inputs);
  if (inputs === base.inputs) return base;
  const filling = !p.diffusion.increased && a.pocketFill != null && (a.frost ?? 0) !== 0 && a.scheme === 'light';
  if (filling) inputs = pocketFilled(inputs, a.pocketFill!);
  const h = host(inputs, {dpr: a.dpr, extent: a.extent, sourceSize: a.sourceSize ?? [1, 1], sourceScale: a.sourceScale ?? 0.25, raster: (a.materialBranch ?? 'texture-sdf') === 'texture-sdf'});
  return {...base, fields: h.fields, analyticWrapperOuterInputs: h.outer, inputs,
    gradientOvalization: (inputs.inputBleedOpacity as number) > 0 ? p.ovalization : 0,
    domainMaterial: {...base.domainMaterial, backdropBlurContribution: h.blur}};
}
function build({width, height, shapes = null, dpr, displayScale = dpr, scheme, variant = 'regular', luminance = null, materialComposite = null, extent, sourceSize = [1, 1], sourceScale = 0.25,
  sourceUVTransform, sdfUVTransform, materialBranch = 'texture-sdf', progress = 1, from = null, split = null, fill = null, pane = null, lens = null, frost = 0, pocketFill = null, optionsDistance = null,
  noLuminance = false, masked = false, outputs = null, platform: p = IOS26_5}: MaterialArgs): {fields: MaterialFields; analyticWrapperOuterInputs: unknown; inputs: Inputs;
    outputSDFEffect: {minimum: number; inset: number; range: Range}; gradientOvalization: number; domainMaterial: {backdropBlurContribution: unknown; backdropProviderMargin: {value: number}; backdropProviderGeometry: null}} {
  if (!Number.isFinite(dpr) || dpr <= 0) throw new Error('positive material raster scale required');
  const blending = progress !== 1 || !!split;
  const {D, Dmin} = shapeMetrics(shapes ?? [[width, height]]);
  const options = optionsDistance && optionsDistance > 0 ? optionsDistance : D;
  const L = luminance === null ? (scheme === 'dark' ? 0 : 1) : f(luminance);
  const context = (s: Scheme): RecipeContext => ({scheme: s, D, Dmin, pixelLength: 1 / displayScale, frost, small: !noLuminance && options <= p.luminance.below, luminance: L});
  const recipe: Recipe = materialComposite === null ? schemeRecipe(p, context(scheme))
    : blend(materialComposite.map(({colorScheme, weight}) => ({recipe: schemeRecipe(p, context(colorScheme)), weight})));
  let inputs = recipeInputs(recipe), range = outputRange(recipe);

  const filling = !p.diffusion.increased && pocketFill !== null && frost !== 0 && scheme === 'light';
  if (filling) inputs = pocketFilled(inputs, pocketFill!);
  const v = p.variants[variant], vc: VariantContext = {width, height, scheme, lens};
  if (v) {
    const presented = v.inputs(inputs, vc), r = v.rangeFromInputs ? inputsRange(presented) : v.rangeUpper === undefined ? range : {...range, upper: typeof v.rangeUpper === 'function' ? v.rangeUpper(vc) : v.rangeUpper}, q = v.progress?.(vc) ?? null;
    ({inputs, range} = q === null ? {inputs: presented, range: r} : largeToward(p, presented, r, q));
  } else if (variant !== 'regular') throw new RangeError(`unknown glass variant ${variant}`);
  if (!v && blending) {
    const source = (size: number[], returning = false) => {
      const m = material({width: size[0], height: size[1], shapes: [size], dpr, displayScale, scheme, variant, luminance, materialComposite, extent, sourceSize, sourceScale,
        sourceUVTransform, sdfUVTransform, materialBranch, frost, pocketFill, optionsDistance, noLuminance, platform: p,
        ...(returning ? split?.source : null)});
      return {inputs: m.inputs, range: m.outputSDFEffect.range};
    };
    const weight = split?.returnWeight ?? 1;
    let start = from ? source(from, weight > 0) : null;
    if (start && weight < 1) {
      const opening = split?.kind === 'bar' ? source([width, width]) : null;
      start = toward(p, start.inputs, start.range, weight, opening);
    }
    if (!start && fill) start = {inputs: {inputFaceOpacity: 1, inputFaceColorMatrixFillColor: {...(inputs.inputFaceColorMatrixFillColor as Colour), components: fill}}, range: {lower: range.lower, upper: 0}};
    ({inputs, range} = toward(p, inputs, range, Math.max(1e-4, progress), start,
      split ? {kind: split.kind, progress: Math.max(1e-4, split.progress)} : null));
  }
  if (pane && pane.weight > 0 && p.paneInputs) {
    const own: Inputs = {...inputs};
    for (const [k, v] of Object.entries(p.paneInputs[pane.kind][scheme])) own[k] = f((inputs[k] as number) + (v - (inputs[k] as number)) * Math.min(1, pane.weight));
    inputs = own;
  }
  if (outputs) { inputs = outputs.apply(inputs); if (filling) inputs = pocketFilled(inputs, pocketFill!); }

  if (masked) inputs = {...inputs, inputShadowOpacity: 0, inputSDRShadowOpacity: 0};
  const h = host(inputs, {dpr, extent, sourceSize, sourceScale, raster: materialBranch === 'texture-sdf'});
  const own = typeof v?.margin === 'function' ? v.margin(vc) : v?.margin === 'output' ? f(range.upper + 1) : v?.margin ?? null;
  return {fields: h.fields, analyticWrapperOuterInputs: h.outer, inputs, outputSDFEffect: {minimum: SWIFTUI_OUTPUT_SDF_MINIMUM, inset: 0, range},
    gradientOvalization: (inputs.inputBleedOpacity as number) > 0 ? p.ovalization : 0,
    domainMaterial: {backdropBlurContribution: h.blur, backdropProviderMargin: {value: own ?? providerMargin(recipe)}, backdropProviderGeometry: null}};
}
