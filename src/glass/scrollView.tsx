import type {CSSProperties, ReactNode, Ref} from 'react';
import {GlassLayer, TouchPan} from './react';

/** What content under a bar does: 'automatic' (default: what the iOS version does for that bar: 'soft' on 26.5), 'soft' (fades and blurs into the bar), 'hard' (a solid band behind the bar) or 'hidden' (nothing). */
export type ScrollEdgeEffect = 'automatic' | 'soft' | 'hard' | 'hidden';

/** A scroll view whose `bars` (a `<Toolbar>`, a `<TopBar>`) stay over its content, the content treated by `edgeEffect` where it passes under them. `scrollRef`: the scrolling element. `background`: a CSS background behind the content. */
export function ScrollView({children, bars, edgeEffect = 'automatic', scrollRef, pocketId, contentTop, lumaLead, background, className, style}: {children?: ReactNode; bars?: ReactNode; edgeEffect?: ScrollEdgeEffect;
  scrollRef?: Ref<HTMLDivElement>; pocketId?: string; contentTop?: number; lumaLead?: number; background?: string; className?: string; style?: CSSProperties}) {
  return (
    <div data-lg-pocket={edgeEffect} data-lg-pocket-id={pocketId} style={{position: 'absolute', inset: 0}}>
      { }
      {background ? <GlassLayer aria-hidden style={{position: 'absolute', inset: 0, background, pointerEvents: 'none'}} /> : null}
      { }
      {
}
      <GlassLayer plain={false} data-lg-scroll="" data-lg-content-top={contentTop} data-lg-luma-lead={lumaLead || undefined} ref={scrollRef} className={className}
        style={{position: 'absolute', inset: 0, overflowX: 'hidden', overflowY: 'auto', overscrollBehaviorX: 'auto', overscrollBehaviorY: 'contain', overflowAnchor: 'none', scrollbarWidth: 'none', ...style}}><TouchPan value="pan-y">{children}</TouchPan></GlassLayer>
      {bars}
    </div>
  );
}
