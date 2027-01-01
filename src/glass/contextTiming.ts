import {spring, step, to} from './menuMorph.ts';
import {IOS26_5} from './platform/ios26_5.ts';

const RESPONSE = .3, DAMPING = .8, IMPULSE = .016, DISPLAY = 1 / 60;
const scale = RESPONSE * DAMPING / Math.PI;
export function contextMaterial() {
  const s = to(spring(IOS26_5.toward.maxHeadroom), Number(IOS26_5.recipe.sdr.maxHeadroom), RESPONSE, DAMPING);
  s.velocity = IMPULSE * (2 * Math.PI / RESPONSE) ** 2 * (s.target - s.value);
  return s;
}

export function contextMaterialSettled(s: ReturnType<typeof contextMaterial>) {
  return (s.target - s.value) ** 2 + (s.velocity * scale) ** 2 <= 1e-6;
}

export function contextUpdates(opened: number) {
  const s = contextMaterial();
  let committed: number | undefined, frame = 0, completed = false, done = false;
  return (now: number, update: () => void) => {
    if (now <= opened) return !done;
    committed ??= now;
    const elapsed = Math.round((now - committed) * 1e9);
    while (!done && elapsed >= Math.round((frame + 1) * DISPLAY * 1e9)) {
      frame++;
      if (completed) {
        done = true;
        update();
      } else {
        step(s, DISPLAY);
        if (contextMaterialSettled(s)) {
          completed = true;
          update();
        }
      }
    }
    return !done;
  };
}
