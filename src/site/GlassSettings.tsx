import type {ReactNode} from 'react';
import {GlassRoot, type GlassRootProps} from '../glass/react';
import {Picker} from '../glass/picker';
import {Slider} from '../glass/slider';
import {LookContext, useCurrentLook, useLook, type Version} from './glassLook';
import './GlassSettings.css';

export function SettingsRoot(props: Omit<GlassRootProps, 'platform' | 'tintAmount'>) {
  const value = useLook();
  return <LookContext.Provider value={value}>
    <GlassRoot {...props} platform={value.platform} tintAmount={value.tintAmount} />
  </LookContext.Provider>;
}

export function Setting({title, note, children}: {title: string; note?: string; children: ReactNode}) {
  return <div className="glass-setting">
    <div className="glass-setting-title">{title}{note && <span className="glass-setting-note">{note}</span>}</div>
    {children}
  </div>;
}
const VERSIONS: {value: Version; label: string}[] = [{value: '26', label: 'iOS 26.5'}, {value: '27', label: 'iOS 27.2'}];
const TINT_TICKS = [0, 0.5, 1];
const LOOKS = [{value: false, label: 'Clear'}, {value: true, label: 'Tinted'}];

export function GlassSettings({width}: {width: number}) {
  const {look, choose: onChange} = useCurrentLook();
  return <>
    <Setting title="Version" note="27.2 is experimental"><Picker options={VERSIONS} selection={look.version} onChange={(version) => onChange({...look, version})} width={width} aria-label="iOS version" /></Setting>
    <Setting title="Liquid Glass">
      <div className="glass-setting-look" style={{width}}>
        {look.version === '26'
          ? <Picker options={LOOKS} selection={look.tinted} onChange={(tinted) => onChange({...look, tinted})} width={width} aria-label="Liquid Glass" />
          : <>
            <Slider ticks={TINT_TICKS} ticksOnly={false} value={look.amount} onChange={(amount) => onChange({...look, amount})} aria-label="Liquid Glass, from Clear to Tinted" style={{width}} />
            <div className="glass-setting-ends" aria-hidden><span>Clear</span><span>Tinted</span></div>
          </>}
      </div>
    </Setting>
  </>;
}
