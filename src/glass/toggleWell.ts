export type Well = {
  from: number; to: number; t0: number; response: number; duration: number;
  issued?: number; step?: number; priorStep?: number;
};

export function wellAt(w: Well, t: number) {
  const u = Math.max(0, t - w.t0), o = (2 * Math.PI) / w.response, p = 1 - (1 + o * u) * Math.exp(-o * u);
  return w.from + (w.to - w.from) * p;
}

const maxGap = 1 / 30;
export function issueHiddenWell(w: Well, t: number) {
  if (t === w.issued) return;
  const step = t - (w.issued ?? t);
  w.priorStep = w.step;
  w.step = step > 0 && step <= maxGap ? step : undefined;
  w.issued = t;
}

export function wellFrom(w: Well, t: number, hidden: boolean) {
  if (!hidden || w.issued === undefined || t < w.issued || t - w.issued > maxGap) return wellAt(w, t);
  if (t > w.issued) return wellAt(w, w.issued);
  const age = w.step ? Math.max(w.step, w.priorStep ?? 0) : 0;
  return wellAt(w, t - age);
}
