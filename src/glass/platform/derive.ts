import type {Platform, PlatformInput} from './types.ts';
import {IOS26_5} from './ios26_5.ts';

type DeepPatch<T> = T extends readonly unknown[] ? T : T extends (...a: never[]) => unknown ? T : T extends RegExp | ReadonlySet<unknown> ? T
  : T extends object ? {[K in keyof T]?: DeepPatch<T[K]>} : T;

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

export function resolvePlatform(input: PlatformInput): Platform {
  const {tabPages, palette, lens} = input;
  if (tabPages !== undefined && palette.tabSelection && lens.contentLens && lens.aberration !== undefined) return input as Platform;
  return {...input, tabPages: tabPages === undefined ? IOS26_5.tabPages : tabPages,
    palette: {...palette, tabSelection: palette.tabSelection ?? IOS26_5.palette.tabSelection},
    lens: {...lens, aberration: lens.aberration ?? IOS26_5.lens.aberration, contentLens: lens.contentLens ?? IOS26_5.lens.contentLens}};
}

/** Another platform from `base`: `patch` replaces the numbers it names (a deep merge), `build` names the result. */
export function derivePlatform(base: PlatformInput, patch: DeepPatch<Platform> & {build: string}): Platform {
  const merge = (a: unknown, b: unknown): unknown => {
    if (!plain(a) || !plain(b)) return b === undefined ? a : b;
    const out: Record<string, unknown> = {...a};
    for (const [k, v] of Object.entries(b)) out[k] = merge(a[k], v);
    return out;
  };
  const p = resolvePlatform(base);
  return merge(p.tabPages === null && patch.tabPages ? {...p, tabPages: IOS26_5.tabPages} : p, patch) as Platform;
}
