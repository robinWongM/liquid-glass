import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {commit, frameLoop, presentationOf, unpresented} from './frame';

function presentedScaled(el: Element) {
  for (let e: Element | null = el; e; e = e.parentElement) if (presentationOf(e)?.scale) return true;
  return false;
}

export function usePixelSnap(root: RefObject<HTMLElement | null>, dpr: number, placed?: (b: DOMRect) => void): [number, number] {
  const [snap, setSnap] = useState<[number, number]>([0, 0]);
  const st = useRef({loop: frameLoop(() => root.current), waiting: false, at: ''}).current;
  const keyOf = (b: DOMRect) => `${b.left} ${b.top} ${b.width}`;
  const read = (el: HTMLElement, b: DOMRect) => {
    const k = b.width / (el.offsetWidth || 1);
    if (!(k > 0)) return;
    const to = (v: number) => (Math.floor(v * dpr + 0.5) - v * dpr) / dpr / k, p: [number, number] = [to(b.left), to(b.top)];
    st.at = keyOf(b);
    setSnap((s) => (Math.abs(p[0] - s[0]) > 1e-6 || Math.abs(p[1] - s[1]) > 1e-6 ? p : s));
    placed?.(b);
  };
  const latest = useRef(read); latest.current = read;
  const measure = (settle = false) => {
    const el = root.current; if (!el) return;
    const b = el.getBoundingClientRect();
    if (!settle && !presentedScaled(el)) return latest.current(el, b);
    if (st.waiting || (!settle && keyOf(b) === st.at)) return;
    st.waiting = true;
    let last = '', still = 0;
    st.loop.start(() => {
      const now = root.current; if (!now) return st.waiting = false;
      const r = now.getBoundingClientRect(), key = keyOf(r);
      still = key === last ? still + 1 : 0; last = key;
      if (still < 2) return true;
      commit(() => latest.current(now, r));
      return st.waiting = false;
    });
  };
  useLayoutEffect(() => measure());
  useEffect(() => {
    const f = requestAnimationFrame(() => measure()), again = (el: Element) => { if (root.current && el.contains(root.current)) measure(true); };
    unpresented.add(again);
    return () => { cancelAnimationFrame(f); unpresented.delete(again); st.loop.stop(); st.waiting = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return snap;
}
