import {createRoot} from 'react-dom/client';
import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {glassSupported, type Idiom} from '../glass/react';
import {BarFrame, ToolbarGroup, ToolbarItem, ToolbarSpacer, TopBar} from '../glass/toolbar';
import {ScrollView} from '../glass/scrollView';
import {MenuItem} from '../glass/menu';
import {Picker} from '../glass/picker';
import {Popover} from '../glass/popover';
import {lockHeight, Overlays, REPO, Rest, SCENES, type Screen} from './Scenes';
const Lock = SCENES[0].Scene;
import {GlassSettings, Setting, SettingsRoot} from './GlassSettings';
import '../showcase/showcase.css';
import {Auto, Contents, GitHub, Moon, Sun} from './apps/icons';
import './apps/apps.css';
import './site.css';

const dismissBoot = () => {
  const boot = document.getElementById('site-boot');
  if (!boot || boot.dataset.out) return;
  boot.dataset.out = '1'; boot.style.opacity = '0'; boot.style.pointerEvents = 'none';
  setTimeout(() => boot.remove(), 450);
};
setTimeout(dismissBoot, 15000);

type Appearance = 'light' | 'dark' | 'system';
const APPEARANCES: {value: Appearance; label: string}[] = [{value: 'light', label: 'Light'}, {value: 'dark', label: 'Dark'}, {value: 'system', label: 'System'}];
const STORED = 'site-appearance';
function useAppearance() {
  const forced = new URLSearchParams(location.search).get('dark');
  const read = (): Appearance => { try { const v = localStorage.getItem(STORED); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; } };
  const [mode, setMode] = useState<Appearance>(forced === null ? read : forced === '1' ? 'dark' : 'light');
  const q = matchMedia('(prefers-color-scheme: dark)'), [system, setSystem] = useState(q.matches);
  useEffect(() => { const f = () => setSystem(q.matches); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, [q]);
  const dark = mode === 'system' ? system : mode === 'dark';
  useLayoutEffect(() => { document.documentElement.dataset.scheme = dark ? 'dark' : 'light'; }, [dark]);
  const choose = (m: Appearance) => { setMode(m); try { if (m === 'system') localStorage.removeItem(STORED); else localStorage.setItem(STORED, m); } catch { } };
  return {dark, mode, choose};
}
function useWindow() {
  const [size, setSize] = useState({w: innerWidth, h: innerHeight});
  useEffect(() => { const on = () => setSize({w: innerWidth, h: innerHeight}); addEventListener('resize', on); return () => removeEventListener('resize', on); }, []);
  return size;
}
function Site() {
  const {dark, mode, choose} = useAppearance(), {w, h} = useWindow();
  const regular = w >= 668, idiom: Idiom = regular ? 'pad' : 'phone';
  const screen = useMemo<Screen>(() => ({w, h, regular, column: Math.min(1200, w - (regular ? 88 : 32)), gap: regular ? 20 : 16}), [w, h, regular]);
  const scroller = useRef<HTMLDivElement>(null), [host, setHost] = useState<HTMLElement | null>(null);
  const go = (id: string, smooth = true) => {
    const el = document.getElementById(id), s = scroller.current;
    if (!el || !s) return;
    const H = lockHeight(screen), held = Math.min(s.scrollTop, H);
    const top = id === SCENES[0].id ? 0 : Math.round(el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop - held + H - (regular ? 108 : 84));
    s.scrollTo({top, behavior: smooth ? 'smooth' : 'auto'});
    history.replaceState(null, '', id === SCENES[0].id ? location.pathname + location.search : `#${id}`);
  };
  useEffect(() => { const t = location.hash.slice(1); if (SCENES.some((s) => s.id === t)) go(t, false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const settings = useRef<HTMLSpanElement>(null), [open, setOpen] = useState(false);
  const links = SCENES.filter((s) => s.name), wide = w >= 1068;
  const bar = (
    <TopBar titleAlignment="leading" title={<button type="button" className="site-name" onClick={() => go(SCENES[0].id)}>Liquid Glass</button>}>
      <ToolbarGroup>
        {wide ? links.map((s) => <ToolbarItem key={s.id} onClick={() => go(s.id)}>{s.name}</ToolbarItem>)
          : <ToolbarItem icon={<Contents />} aria-label="Contents" menu={<>{links.map((s) => <MenuItem key={s.id} onSelect={() => go(s.id)}>{s.name}</MenuItem>)}</>} />}
      </ToolbarGroup>
      <ToolbarSpacer />
      <ToolbarGroup>
        {regular && <ToolbarItem icon={<GitHub />} aria-label="GitHub" href={REPO} />}
        <ToolbarItem icon={<span style={{display: 'flex', position: 'relative'}}><span ref={settings} aria-hidden style={{position: 'absolute', left: 0, right: 0, top: 'calc(50% - 22px)', height: 44, pointerEvents: 'none'}} />{mode === 'light' ? <Sun /> : mode === 'dark' ? <Moon /> : <Auto />}</span>} aria-label="Appearance" onClick={() => setOpen(!open)} />
      </ToolbarGroup>
    </TopBar>
  );
  const column = useMemo(() => (
    <main className="site-column" style={{width: screen.column}}>
      <Lock dark={dark} screen={screen} go={go} />
      <Rest screen={screen}>{SCENES.slice(1).map(({id, Scene}) => <Scene key={id} dark={dark} screen={screen} go={go} />)}</Rest>
    </main>
  ), [dark, screen]); // eslint-disable-line react-hooks/exhaustive-deps
  const bars = regular ? null : {top: 12, side: 16};
  return (
    <SettingsRoot dark={dark} idiom={idiom} onFirstFrame={dismissBoot} unsupported={<Unsupported />} className="site-app" style={{width: '100vw', height: '100dvh'}}>
      <BarFrame.Provider value={bars}>
        <Overlays.Provider value={host}>
          <ScrollView scrollRef={scroller} bars={bar} className="site-scroll">
            { }
            {column}
          </ScrollView>
        </Overlays.Provider>
        { }
        <div ref={setHost} style={{display: 'contents'}} />
        { }
        <Popover open={open} onOpenChange={setOpen} anchor={settings} safeArea={[0, 0, 0, 0]} compactAdaptation="popover" arrowEdge="top" aria-label="Appearance">
          <div className="glass-settings" style={{width: 312, padding: 20}}>
            <Setting title="Appearance"><Picker options={APPEARANCES} selection={mode} onChange={choose} width={272} aria-label="Appearance" /></Setting>
            <GlassSettings width={272} />
          </div>
        </Popover>
      </BarFrame.Provider>
    </SettingsRoot>
  );
}

function Unsupported() {
  useEffect(dismissBoot, []);
  return (
    <main className="site-unsupported">
      <h1>Liquid Glass couldn’t start.</h1>
      <p>For this demo, use Chromium 158 or later with WebGPU and HTML-in-Canvas enabled. Check that hardware acceleration is available.</p>
      <a href={REPO}>Read the installation guide on GitHub</a>
    </main>
  );
}
function KnownBug({version, onContinue}: {version: number; onContinue: () => void}) {
  useEffect(dismissBoot, []);
  return (
    <main className="site-unsupported">
      <h1>Use Chromium 158 or later for this demo.</h1>
      <p>On Chromium {version || '157 and earlier'}, scrolling can leave parts of the demo blank or crash this tab.</p>
      <a href={REPO}>Read the installation guide on GitHub</a>
      <button type="button" className="site-continue" onClick={onContinue}>Continue anyway</button>
    </main>
  );
}
const CONTINUED = 'site-known-bug-continued';
const continued = () => { try { return sessionStorage.getItem(CONTINUED) === '1'; } catch { return false; } };
function Gate() {
  const [go, setGo] = useState(continued);
  const onContinue = () => { try { sessionStorage.setItem(CONTINUED, '1'); } catch { } setGo(true); };
  return chromium >= 158 || go ? <Site /> : <KnownBug version={chromium} onContinue={onContinue} />;
}
const chromium = Number((navigator as Navigator & {userAgentData?: {brands: {brand: string; version: string}[]}}).userAgentData?.brands.find((b) => b.brand === 'Chromium')?.version ?? 0);
const capable = glassSupported() && !!(await navigator.gpu?.requestAdapter?.().catch(() => null));
createRoot(document.getElementById('root')!).render(capable ? <Gate /> : <Unsupported />);
