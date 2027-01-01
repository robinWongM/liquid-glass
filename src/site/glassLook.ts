import {createContext, useContext, useState} from 'react';
import {IOS26_5, IOS26_5_TINTED, IOS27_2} from '../glass/react';

export type Version = '26' | '27';
export type Look = {version: Version; tinted: boolean; amount: number};
const STORED = 'site-glass', DEFAULT: Look = {version: '26', tinted: false, amount: 0.5};

const unit = (v: unknown) => { const n = typeof v === 'number' || (typeof v === 'string' && v !== '') ? Number(v) : NaN; return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null; };
function read(): Look {
  try {
    const s = localStorage.getItem(STORED);
    if (!s) return DEFAULT;
    if (s === 'tinted') return {...DEFAULT, tinted: true};
    const v = JSON.parse(s) as Partial<Look> | null;
    return {version: v?.version === '27' ? '27' : '26', tinted: v?.tinted === true, amount: unit(v?.amount) ?? 0.5};
  } catch { return DEFAULT; }
}
export function useLook() {
  const [look, setLook] = useState<Look>(() => {
    const q = new URLSearchParams(location.search), ios = q.get('platform') === '24B8117' ? '27' : q.get('ios'), tinted = q.get('tinted'), kept = read();
    return {version: ios === '26' || ios === '27' ? ios : kept.version, tinted: tinted === null ? kept.tinted : tinted === '1', amount: unit(q.get('tint')) ?? kept.amount};
  });
  const choose = (l: Look) => { setLook(l); try { localStorage.setItem(STORED, JSON.stringify(l)); } catch { } };
  const platform = look.version === '27' ? IOS27_2 : look.tinted ? IOS26_5_TINTED : IOS26_5;
  const tintAmount = look.version === '27' ? Math.round(look.amount * 50) / 50 : undefined;
  return {look, choose, platform, tintAmount};
}

export const LookContext = createContext<ReturnType<typeof useLook> | null>(null);
export function useCurrentLook() {
  const value = useContext(LookContext);
  if (!value) throw new Error('Glass settings need a SettingsRoot');
  return value;
}
