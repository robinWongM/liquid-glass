
export type Scheme = 'light' | 'dark';
export type ByScheme<T> = T | {light: T; dark: T};
export type RGBA = readonly [number, number, number, number];

export type Size = {times: number; of?: 'largest' | 'min'; min?: number; max?: number};
export type Range = {at: readonly [number, number]; from: ByScheme<number>; to: ByScheme<number>; reverse?: boolean; extension?: {width: number; target: number}; wide?: boolean};
export type Px = {px: number; plus?: number};
export type Value = ByScheme<number | Size | Range | Px>;
export type Colour = ByScheme<RGBA | null>;

export type RecipeSpec = {
  shadow: {offset: readonly [Value, Value]; amount: Value; height: Value; distanceOffset: Value; blurRadius: Value; radius: Value;
    black: Value; white: Value; saturation: Value; fill: Colour; opacity: Value; vibrancy: Value};
  blur: {radius: Value; distances: readonly [Value, Value, Value, Value] | readonly [Value, Value, Value, Value, Value];
    weights: readonly [Value, Value, Value, Value] | readonly [Value, Value, Value, Value, Value]; opacity: Value};
  refraction: {innerHeight: Value; innerAmount: Value; outerHeight: Value; outerAmount: Value; distance0: Value; distance1: Value; opacity: Value};
  face: {opacity: Value; black: Value; white: Value; saturation: Value; fill: Colour};
  bleed: {amount: Value; height: Value; blurRadius: Value; opacity: Value; distance0: Value; distance1: Value; black: Value; white: Value; saturation: Value;
    fill: Colour; darken: ByScheme<boolean>};
  sdr: {maxHeadroom: Value; shadowOpacity: Value; holdingWhite: Value; gradient0: Value; gradient1: Value};
  ext?: {
    highlight: {amount: Value; angle: Value; colorBias: Value; offset: Value; height: Value; spread: Value; spreadSDR: Value};
    ring: {offset: Value; strokeWidth: Value; blurRadius: Value; opacity: Value; mask: Value};
    blurFill: {radius: Value; normal: Value; lighten: Value; darken: Value};
    maxLuma: {hdr: Value; sdr: Value};
  };
};

export type LuminanceSpec = {
  below: number;
  absent: ByScheme<number>;
  faceFillAlpha: ByScheme<Range>;
  faceBlack: {min: number; offset: number};
  faceWhite: {max: ByScheme<number>; offset: number};
  shadowFillAlpha: ByScheme<Range>;
  tracksUpTo: number;
  clipToScreen?: boolean;
  outputSpring: {own: number; pocket: number};
};

type Patch<T> = {[K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? Patch<T[K]> | T[K] : T[K]};

export type Inputs = Record<string, number | boolean | string | {width: number; height: number} | {colorSpace: string; components: number[]} | null>;
export type VariantContext = {width: number; height: number; scheme: Scheme; lens: LensState | null};
export type LensState = {h: number; tint: string; shadow?: readonly number[] | null; large?: boolean; q?: number;
  p?: number; blur?: number};
export type VariantSpec = {
  inputs: (inputs: Inputs, c: VariantContext) => Inputs;
  rangeUpper?: number | ((c: VariantContext) => number);
  rangeFromInputs?: boolean;
  margin?: number | 'output' | ((c: VariantContext) => number | null);
  progress?: (c: VariantContext) => number | null;
};

export type PerScheme<T> = {light: T; dark: T};
export type PaneKind = 'tab' | 'split';
export type Matrix = readonly number[];

export type LabelLevel = 'label' | 'secondary-label' | 'tertiary-label' | 'quaternary-label' | 'quinary-label';
export type SystemColor = 'red' | 'orange' | 'yellow' | 'green' | 'mint' | 'teal' | 'cyan' | 'blue' | 'indigo' | 'purple' | 'pink' | 'brown' | 'gray';
export type PaletteSpec = {
  labels: Record<LabelLevel, PerScheme<number>>;
  labelOffsets?: Record<LabelLevel, PerScheme<number>>;
  barProminentLabel?: PerScheme<number>;
  systemColors: Record<SystemColor, PerScheme<readonly [number, number, number]>>;
  colourVibrancy: {diagonal: number; shift: PerScheme<number>; projection?: {mix: number; strength: PerScheme<number>}};
  tabSelection: PerScheme<Matrix>;
  vibrancy: {'menu-highlight': PerScheme<Matrix>; 'tab-label': PerScheme<Matrix>; 'tab-prompt'?: PerScheme<Matrix>; 'tab-selected'?: PerScheme<Matrix>; 'tab-selected-from'?: PerScheme<Matrix>; 'alert-preferred': PerScheme<Matrix>; 'alert-fill'?: PerScheme<Matrix>; 'sidebar-selection'?: PerScheme<Matrix>; 'notification-date': Matrix; 'popover-shadow': Matrix; 'sheet-shadow': Matrix};
  menu: {label: PerScheme<string>; header: PerScheme<string>; separator: PerScheme<string>; indicator: PerScheme<string>;
    headerTone?: 'secondary-label';
    chevron?: PerScheme<string>};
  tint: PerScheme<{saturation: number; lightness: number; black: number; white: number}> & {grey: {black: number; white: number}; luma: readonly [number, number, number]};
  disabled: {tint: readonly [number, number, number]; alpha: PerScheme<number>; labelOpacity: number; barAlpha: PerScheme<number>;
    fill?: {whiteCap: number; defaultAlpha: number; mix: number; ramp: number; gain: number};
    menuTone?: 'secondary-label' | 'tertiary-label'};
};

export type RimLight = {height: number; spread: number; curvature: number; amount: number; extra: number; opacity: number; controls: readonly [number, number, number]; fill: RGBA | null};
export type HighlightSpec = {
  rim: PerScheme<{key: RimLight; fill: RimLight}>;
  variants?: {clear?: PerScheme<{key: RimLight; fill: RimLight}>};
  angles: {key: number; fill: number};
  spread?: {from: number; to: number; range: readonly [number, number]};
  diffuse?: {height: number; amount: number; spread: number};
  text: {face: {matrix: Matrix}; rim: {matrix: Matrix; height: number; spread: number; amount: number; curvature: number; angles: {key: number; fill: number}}};
};

export type Lerp = number | readonly [number, number];
export type FlexBehavior = {trackingResponse: Lerp; trackingDamping: Lerp; releaseResponse: Lerp; releaseDamping: Lerp};
export type FlexSpec = {
  continuousInput?: boolean;
  buttonFluid?: {alongVelocity: boolean; drift: number};
  menuPulse?: {response: number; damping: number; inside: number; normalization: number; width: number; height: number; drift: number; impulse: number};
  regular: {edges: readonly [number, number]; ultraSmall: number; lift: {small: number; range: readonly [number, number]}; scaleDistance: {small: number; range: readonly [number, number]};
    movement: {points: number; min: number; max: number; normalization: number}; behavior: FlexBehavior;
    glow: {small: {big: number; little: number}; big: readonly [number, number]; little: readonly [number, number]}};
  menu: {lift: number; scaleDistance: number; movement: number; glow: {big: number; little: number}; behavior: FlexBehavior};
  lens: {edges: readonly [number, number]; movement: Lerp; movementMin: Lerp; movementMax: Lerp; normalization: Lerp; behavior: FlexBehavior;
    alongVelocity?: boolean;
    drift?: number};
  integrator: number;
  glow: {response: number; release: number; dissipation: {distance: number; little: number; scale: number; response: number}; releaseScale: number; scaleResponse: number;
    tracking: {first: number; response: number; smoothing: number}; side: {times: number; max: number};
    gone?: number};
};

export type LensSpringSpec = {response: number; damping: number; impulse: number};
export type LiquidLensSpec = {
  lift: LensSpringSpec; unlift: LensSpringSpec; hang: number;
  unliftProgress?: LensSpringSpec;
  toggleLiftCompletion?: number;
  restFills?: boolean;
  sampleDrawn?: boolean;
  sampleTarget?: boolean;
  sampleHeld?: boolean;
  concentric?: boolean;
  innerByProgress?: boolean;
  glassByProgress?: {landing: number};
  key: Record<string, Matrix>; fill: PerScheme<Matrix>;
  inner: {opacity: number; radius: number; offset: number};
  restShadow: {opacity: number; radius: number; offset: number};
  blur: number;
  curvature: {lifted: number; rest: number};
  aberration: number;
  contentLens: {height: number; amount: number; wrapper?: number};
  largeRest?: {aberration: number; edge: number; height?: number};
  highlight?: 'rim';
};

export type PocketAlphas = {darkening: number; lightening: number};
export type PocketWide = {min: number; max: number; mix: number};
export type PocketSpec = {
  levels: number; velocityGate: number;
  latch: {light: {off: number; on: number}; dark: {off: number; on: number}};
  alphas: {light: {replay: PocketAlphas; plain: PocketAlphas}; dark: {replay: PocketAlphas; plain: PocketAlphas; plainUnderLightGlass: PocketAlphas}; hard: number};
  luminance: {lightFloor: number; darkCeiling: number};
  springs: {alpha: number; visibility: number; floatingDelay: number};
  interval: number;
  captureScale?: number;
  automatic?: 'byTitle';
  titleColor?: 'label';
  hardBar?: {recipe: Patch<RecipeSpec>; captureScale: number};
  rebuilt?: {replay: {light: number; dark: number}; height: number; radius: number; palette?: {outset: number; radius: number; appear: {seconds: number; from: number}}; mask: number[]; wide: {radius: number; light: PocketWide; dark: PocketWide};
    hard?: {outset: number; radius: {at: readonly [number, number]; from: number; to: number}; least: number; reach: number; matrix: number[]; keyline: {light: number[]; dark: number[]; width: number}}};
};

export type DiffusionSpec = {increased: boolean; face: {black: ByScheme<number>; white: ByScheme<number>; saturation: ByScheme<number>; fillAlpha: ByScheme<number>}};

export type Platform = {
  build: string;
  withTintAmount?: (base: Platform, amount: number) => Platform;
  recipe: RecipeSpec;
  luminance: LuminanceSpec;
  backdropScale?: (inputs: Inputs, dpr: number) => number;
  tintMaskOffset?: (dpr: number, scheme: 'light' | 'dark') => number;
  clearTintMaterial?: 'light' | 'dark';
  freshMaterialPath?: boolean;
  circleButtonPadding?: 'vertical';
  barDisabledPlain?: boolean;
  sliderRestsOnStep?: boolean;
  sliderFillOnPixels?: boolean;
  sliderCoastLateMs?: number;
  pressedRecipeAtLayout?: boolean;
  tabPages: {phone: PageSwitch; pad: PageSwitch} | null;
  tabSelectionInside?: boolean;
  heightFromEdges?: boolean;
  tabAccessoryApart?: boolean;
  tabMinimizeUnselects?: boolean;
  tabSymbolsStack?: boolean;
  tabMinimizeKick?: boolean;
  contentsUnionReach?: number;
  contentsImageClip?: boolean;
  contentsGradientBlur?: boolean;
  contentsHalfPath?: boolean;
  materialExtent?: boolean;
  pressGate?: {hold: number; age: number; menu?: number; menuLayout?: number; menuCovered?: number};
  buttonFlexHit?: 'truncated';
  menuSourcePress?: boolean;
  menuOneGlass?: boolean;
  editMenuBackdropFades?: boolean;
  menuAnchorPress?: boolean;
  menuOutsideTapMaxMs?: number;
  cascadeOpen?: {geo: readonly [number, number]; fade: readonly [number, number]};
  menuProjectHold?: boolean;
  menuHighlightMove?: number;
  menuReentryOpacity?: number;
  menuClearHighlightOnDismiss?: boolean;
  menuContactGroups?: boolean;
  menuRootRequery?: boolean;
  menuScrubInside?: boolean;
  menuNestedTiming?: {fingerWaitMs: number; frameMs: number; postOffsetMs: number; phaseMs: number; listsMs: readonly [number, number]; deliveryMs: number};
  sheetGrabber?: {w: number; h: number; top: number};
  sheetInsetCorner?: boolean;
  sheetPresentationFromHeight?: boolean;
  padSafeBottom?: number;
  formSheet?: {below: number; attachedTop: number};
  contextDimNeutral?: boolean;
  contextOneMorph?: boolean;
  contextShadowScales?: boolean;
  noPopoverShadow?: boolean;
  popoverPixelOrigin?: boolean;
  confirmationHeader2x?: {titleTop: number; messageTop: number; bottom: number; singleHeight: number};
  popoverFullHeight?: boolean;
  popoverMargin?: number;
  backdropFromShapes?: boolean;
  searchPrompt?: {weight: number; tone: LabelLevel};
  searchField?: {lead: number; gap: {bar: number; field: number}; right: {bar: number; field: number}; keyboard: number};
  searchInlineInset?: number;
  searchInlineWait?: number;
  searchInlineCancelByBar?: boolean;
  paneInputs?: Record<PaneKind, PerScheme<Record<string, number>>>;
  splitSidebarFlush?: {button: number; over: number; covered: number; wait: [number, number]; blur: number; separator: number; line: PerScheme<string>; content: number; detail: number; tint: number};
  tabSidebarFlush?: {w: number; inset: number; insetEnd: number; button: number; buttonClosing: number; tint: number};
  tabAccessoryInlineGap?: number;
  tabEdgeFollows?: {stale: {collapse: {response: number; seconds: number}; expand: {response: number; seconds: number}}};
  searchDrawer?: {
    glassAtRest?: boolean;
    startsCollapsed?: boolean;
    height: number; y: number; top: number; focused: number;
    union?: number;
    glassUnder?: number;
    motion?: {damping: number; response: number; end: number; fadeOut: number; fadeIn: number; fadeInDelay: number}};
  morphCloseHop?: boolean;
  morphMaterializesApart?: boolean;
  navBackShares?: boolean;
  navSharedDelay?: number;
  navCrossesWithFrame?: boolean;
  navPlatterFades?: boolean;
  navBackTone?: 'tab-label';
  prominentLabelPress?: number;
  barTextWeight?: number;
  barProminentTextWeight?: number;
  barOverflow?: {fitOutset: number; gap: number; more: number};
  barFrames?: boolean;
  tabRound?: 'point' | 'pixel';
  searchTabUnified?: boolean;
  frost: Record<1 | 2, {recipe?: Patch<RecipeSpec>; luminance?: Patch<LuminanceSpec>}>;
  diffusion: DiffusionSpec;
  ovalization: number;
  variants: Record<string, VariantSpec>;
  toward: {one: RegExp; keep?: RegExp; maxHeadroom: number; split: Record<string, ReadonlySet<string>>;
    splitOne?: (key: string) => boolean};
  palette: PaletteSpec;
  highlight: HighlightSpec;
  flex: FlexSpec;
  lens: LiquidLensSpec;
  pocket: PocketSpec;
};

type OptionalFields<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
/** Earlier custom platforms can omit these settings. The root and derivePlatform supply the 26.5 defaults. */
export type PlatformInput = Omit<Platform, 'tabPages' | 'palette' | 'lens'> & {
  tabPages?: Platform['tabPages'];
  palette: OptionalFields<PaletteSpec, 'tabSelection'>;
  lens: OptionalFields<LiquidLensSpec, 'aberration' | 'contentLens'>;
};

export interface PageSwitch {
  inset: number;
  outgoing: {mesh: number};
  incoming: {delay: number; opacity: number; meshDelay: number; mesh: number};
}
