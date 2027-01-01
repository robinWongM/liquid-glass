import {outgoingRows, spring, step, to} from './menuMorph.ts';

export type MenuChange = 'root' | 'stack' | 'remove';

export class MenuListUpdate {
  readonly kind: MenuChange;
  private leaving = outgoingRows();
  private entering = to(spring(0), 1, .4, 1);
  private removal = to(spring(0), 1, .32, 1);

  constructor(kind: MenuChange) { this.kind = kind; }

  advance(dt: number) {
    while (dt > 1e-9) {
      const d = Math.min(dt, 1 / 60);
      step(this.leaving, d);
      if (this.kind === 'remove') {
        step(this.removal, d);
        this.entering.target = this.removal.value;
      }
      step(this.entering, d);
      dt -= d;
    }
  }

  get incoming() { return this.entering.value; }
  get outgoing() { return this.kind === 'root' ? 1 - this.incoming : this.leaving.value; }
  get layout() { return 1 - this.leaving.value; }
  get childOpacity() { return 1 - this.removal.value; }
  get childScale() { return 1 - .03 * this.removal.value; }
  get parentScale() { return .97 + .03 * this.removal.value; }
  get finished() { return this.incoming > .999 && this.layout > .999; }

  shift(before: number, after: number, pivot: number) {
    if (before === after || before <= 0 || after <= 0) return 0;
    const size = this.kind === 'stack' ? this.layout : this.incoming;
    const anchor = this.kind === 'remove' ? this.incoming : this.layout;
    const h = before + (after - before) * size;
    return pivot - h * (pivot / before + (pivot / after - pivot / before) * anchor);
  }
}
