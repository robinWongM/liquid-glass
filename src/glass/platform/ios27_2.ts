import type {Inputs, Platform, VariantContext} from './types.ts';
import {IOS26_5} from './ios26_5.ts';
import {perceptualBackdropScale} from '../material/backdrop.ts';
import {ringReach} from '../material/recipe.ts';
import {derivePlatform} from './derive.ts';

const f = Math.fround;
const color = (c: number[]) => ({colorSpace: 'extended-sRGB', components: c});
const RAMP = [64, 160] as const;
const RIM = {...IOS26_5.highlight.rim.light.key, curvature: 0.75, controls: [0.125, 0.9, 1] as const, fill: [0.15, 0.15, 0.15, 1] as const};
const CLEAR_RIM = {...RIM, controls: [0.15, 1.1, 1] as const, fill: [0.25, 0.25, 0.25, 1] as const};
const DEG = Math.PI / 180;
const LENS_REST = {inputInnerRefractionAmount: 0, inputInnerRefractionHeight: 0, inputRefractionDistance0: 0, inputFaceOpacity: 0, inputFaceColorMatrixBlack: 0,
  inputShadowAmount: 0, inputShadowRadius: 0, inputRingShadowOffset: 0, inputRingShadowStrokeWidth: 0, inputRingShadowBlurRadius: 1, inputRingShadowOpacity: 0,
  inputRingShadowMask: 1, inputKeyFillHighlightAmount: 0.4, inputKeyFillHighlightEffectOffset: 0, inputKeyFillHighlightHeight: 0,
  inputKeyFillHighlightSpread: 1.308996938995747, inputKeyFillHighlightSpreadSDR: 1.308996938995747};
const lensRing = (c: VariantContext) => c.lens!.large ? 0.1 : c.scheme === 'dark' ? 0.4 : 0.15;

const PANE_NONE = {inputKeyFillHighlightHeight: 0, inputRefractionOpacity: 0, inputRingShadowOpacity: 0, inputShadowOpacity: 0, inputShadowRadius: 0};
const PANE_LIGHT = {inputBleedColorMatrixBlack: 0.75, inputBleedColorMatrixSaturation: 1.5, inputBleedColorMatrixWhite: 0.9, ...PANE_NONE};
const PANE_DARK = {inputBleedColorMatrixBlack: 0.1, inputBleedColorMatrixSaturation: 1.5, inputClamp: 1, inputFaceColorMatrixBlack: 0.1, inputFaceColorMatrixSaturation: 0.6,
  inputFaceColorMatrixWhite: 0.5, inputFaceColorMatrixMaxLuma: 1, inputFaceColorMatrixMaxLumaSDR: 1, ...PANE_NONE};

/** Experimental iOS 27.2 profile with the default glass tint amount of 0.5. Pass it to `GlassRoot` as `platform`. */
export const IOS27_2: Platform = derivePlatform(IOS26_5, {
  build: '24B8117',
  withTintAmount,
  recipe: {
    shadow: {amount: 0, height: 0, blurRadius: 0, vibrancy: 0, radius: {at: RAMP, from: 4, to: 24}, opacity: {at: RAMP, from: 0.04, to: {light: 0.4, dark: 0.6}, reverse: false},
      black: 0, white: 1, saturation: 1, fill: [0, 0, 0, 0.3]},
    blur: {radius: 5, distances: [{times: -0.5, of: 'min'}, -1, 0, 0], weights: [{at: RAMP, from: 0, to: 0.8, wide: true}, {at: RAMP, from: 0, to: 0.4, wide: true}, 0.5, 1], opacity: 1},
    refraction: {innerHeight: {times: 0.25, of: 'min', min: 0, max: 20}, innerAmount: {times: -0.5, of: 'min', min: -60, max: Infinity},
      outerHeight: {times: 0.2, min: 16}, outerAmount: {times: 0.25, min: 16}, distance0: -1, distance1: 0, opacity: 0.6},
    face: {opacity: 1, black: {light: 0.4, dark: 0.125}, white: {light: 1.03, dark: 1.125}, saturation: {light: 1.2, dark: 1.3}, fill: {light: [1, 1, 1, 0.2], dark: [0, 0, 0, 0]}},
    bleed: {amount: {times: 0.35}, height: {times: 0.35}, blurRadius: {times: 0.35}, opacity: {at: RAMP, from: 0, to: {light: 0.5, dark: 0.8}},
      black: {light: 0.9, dark: 0.125}, white: {light: 1, dark: 0.5}, saturation: {light: 1.2, dark: 1}},
    sdr: {shadowOpacity: 0, holdingWhite: 1, gradient0: 0, gradient1: 0},
    ext: {
      highlight: {amount: 0.4, angle: Math.PI / 2, colorBias: {px: 0.3, plus: -0.4}, offset: {px: 0.2, plus: -0.6}, height: {px: -0.2, plus: 0.6}, spread: {light: 96 * DEG, dark: 75 * DEG},
        spreadSDR: {light: 106 * DEG, dark: 75 * DEG}},
      ring: {offset: 8, strokeWidth: 4, blurRadius: 5, opacity: 0.06, mask: 1},
      blurFill: {radius: 8, normal: 0.5, lighten: {light: 0.9, dark: 0}, darken: {light: 0, dark: 0.9}},
      maxLuma: {hdr: {at: [64, 104], from: {light: 1, dark: 0.6}, to: {light: 1, dark: 0.35}}, sdr: {at: [64, 104], from: {light: 0.94, dark: 0.6}, to: {light: 0.94, dark: 0.35}}},
    },
  },
  backdropScale: (inputs, dpr) => perceptualBackdropScale(inputs, {epsilon: 0.05, buckets: dpr === 3 ? [0.125, 0.25, 1 / 3, 0.5] : [0.125, 0.25, 0.5]}),
  clearTintMaterial: 'light',
  tintMaskOffset: (dpr, scheme) => scheme === 'dark' ? 0 : dpr >= 2.5 ? -8 / 15 : -0.5,
  circleButtonPadding: 'vertical',
  freshMaterialPath: true,
  barDisabledPlain: true,
  sliderRestsOnStep: true,
  sliderFillOnPixels: true,
  sliderCoastLateMs: 2.5,
  prominentLabelPress: 1,
  pressedRecipeAtLayout: true,
  contentsUnionReach: 4,
  contentsImageClip: true,
  contentsGradientBlur: true,
  contentsHalfPath: true,
  materialExtent: true,
  menuProjectHold: true,
  menuHighlightMove: 0.12,
  menuReentryOpacity: .05,
  menuClearHighlightOnDismiss: true,
  menuContactGroups: true,
  menuRootRequery: true,
  menuScrubInside: true,
  menuNestedTiming: {fingerWaitMs: 80, frameMs: 1000 / 60, postOffsetMs: 3.3, phaseMs: .5, listsMs: [34, 46], deliveryMs: 25},
  cascadeOpen: {geo: [.2, .85], fade: [.15, 1]},
  pressGate: {hold: 0.093, age: 0.033, menu: 0.071, menuLayout: 0.0017, menuCovered: 3.5 / 60},
  buttonFlexHit: 'truncated',
  menuSourcePress: true,
  menuOneGlass: true,
  editMenuBackdropFades: true,
  menuAnchorPress: true,
  menuOutsideTapMaxMs: 1500,
  sheetGrabber: {w: 60, h: 4, top: 6},
  sheetInsetCorner: true,
  sheetPresentationFromHeight: true,
  searchPrompt: {weight: 500, tone: 'secondary-label'},
  searchField: {lead: 12, gap: {bar: 8, field: 7}, right: {bar: 40 / 3, field: 14.2}, keyboard: 8},
  searchInlineInset: 0,
  searchInlineWait: .21,
  searchInlineCancelByBar: true,
  formSheet: {below: 10, attachedTop: 32},
  noPopoverShadow: true,
  contextDimNeutral: true,
  contextShadowScales: true,
  contextOneMorph: true,
  popoverPixelOrigin: true,
  confirmationHeader2x: {titleTop: 22.5, messageTop: 49.5, bottom: 4.5, singleHeight: 44.5},
  popoverMargin: 10,
  popoverFullHeight: true,
  pocket: {...IOS26_5.pocket, automatic: 'byTitle', titleColor: 'label', hardBar: {recipe: {ext: {blurFill: {lighten: 0, darken: 0}}}, captureScale: 0.25}, springs: {...IOS26_5.pocket.springs, visibility: 0.35}, rebuilt: {replay: {light: 0.5, dark: 0.6}, height: 120, radius: 1.5, palette: {outset: 10, radius: 2, appear: {seconds: 0.2, from: 40}}, wide: {radius: 16, light: {min: 0.4, max: 0.6, mix: 0.25}, dark: {min: 0.6, max: 0.4, mix: 0}},
    hard: {outset: 10, radius: {at: [54, 98], from: 2, to: 2.5}, least: 0.25, reach: 64, matrix: [1.1969, -0.1789, -0.018, 0, 0.03, -0.0531, 1.0712, -0.0181, 0, 0.03, -0.0532, -0.1787, 1.232, 0, 0.03, 0, 0, 0, 1, 0],
      keyline: {light: [0, 0, 0, 0.1], dark: [1, 1, 1, 0.1], width: 1 / 3}},
    mask: [255,254,254,254,254,254,254,254,254,254,254,254,254,254,254,254,254,254,253,253,253,253,253,253,253,252,252,252,252,252,251,251,251,251,251,250,250,250,250,249,249,249,248,248,248,248,247,247,247,246,246,245,245,245,244,244,244,243,243,242,242,241,241,241,240,240,239,239,238,238,237,237,236,236,235,235,234,233,233,232,232,231,231,230,229,229,228,227,227,226,225,225,224,223,223,222,221,221,220,219,218,218,217,216,215,215,214,213,212,212,211,210,209,208,207,207,206,205,204,203,202,201,201,200,199,198,197,196,195,194,193,192,191,190,189,188,187,186,185,184,184,182,181,180,179,178,177,176,175,174,173,172,171,170,169,168,167,166,165,164,163,161,160,159,158,157,156,155,154,153,151,150,149,148,147,146,145,144,142,141,140,139,138,137,136,134,133,132,131,130,129,128,126,125,124,123,122,121,120,118,117,116,115,114,113,112,110,109,108,107,106,105,104,103,101,100,99,98,97,96,95,94,93,91,90,89,88,87,86,85,84,83,82,81,80,79,78,77,76,75,74,73,72,70,70,69,68,67,66,65,64,63,62,61,60,59,58,57,56,55,54,53,53,52,51,50,49,48,47,47,46,45,44,43,42,42,41,40,39,39,38,37,36,36,35,34,33,33,32,31,31,30,29,29,28,27,27,26,25,25,24,23,23,22,22,21,21,20,19,19,18,18,17,17,16,16,15,15,14,14,13,13,13,12,12,11,11,10,10,10,9,9,9,8,8,7,7,7,6,6,6,6,5,5,5,4,4,4,4,3,3,3,3,3,2,2,2,2,2,1,1,1,1,1,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}},
  backdropFromShapes: true,
  tabAccessoryApart: true,
  tabMinimizeUnselects: true,
  tabSymbolsStack: true,
  tabMinimizeKick: true,
  tabPages: null,
  tabSelectionInside: true,
  heightFromEdges: true,
  toward: {...IOS26_5.toward, one: /ColorMatrix(Saturation|White|MaxLuma|MaxLumaSDR)$|^inputClamp$|^inputSDRHoldingToneWhite$|^inputRingShadowMask$/,
    keep: /^inputKeyFillHighlight(Angle|Spread|SpreadSDR|ColorBias|Amount)$/,
    splitOne: k => !/^input(BleedAmount|BleedHeight|BlurDistance0|InnerRefraction(Amount|Height))$/.test(k)},
  paneInputs: {
    tab: {light: {...PANE_LIGHT, inputFaceColorMatrixMaxLumaSDR: 1}, dark: PANE_DARK},
    split: {light: {...PANE_LIGHT, inputFaceColorMatrixMaxLuma: 0.85, inputFaceColorMatrixMaxLumaSDR: 0.85}, dark: PANE_DARK},
  },
  splitSidebarFlush: {button: 10, over: 16, covered: 52.8, wait: [0.037, 0.024], blur: 12, separator: 1, line: {light: 'rgb(231 231 232)', dark: 'rgb(42 42 44)'}, content: 340, detail: 448, tint: 0.03},
  tabSidebarFlush: {w: 280, inset: 20, insetEnd: 16, button: 16, buttonClosing: 10, tint: 0.03},
  tabAccessoryInlineGap: 14,
  tabEdgeFollows: {stale: {collapse: {response: 0.3, seconds: 0.36}, expand: {response: 0.316, seconds: 0.325}}},
  searchDrawer: {glassUnder: 0.32, glassAtRest: true, startsCollapsed: true, height: 54, y: 0, top: 0, focused: 54, union: 11, motion: {damping: 0.8, response: 0.34, end: 0.42, fadeOut: 0.12, fadeIn: 0.25, fadeInDelay: 0.088}},
  padSafeBottom: 20,
  morphCloseHop: true,
  morphMaterializesApart: true,
  navBackShares: true,
  navSharedDelay: .02,
  navCrossesWithFrame: true,
  navPlatterFades: true,
  navBackTone: 'tab-label',
  barTextWeight: 500,
  barProminentTextWeight: 600,
  barOverflow: {fitOutset: 8, gap: 12, more: 48},
  barFrames: true,
  tabRound: 'pixel',
  searchTabUnified: true,
  palette: {
    barProminentLabel: {light: 255, dark: 255},
    disabled: {...IOS26_5.palette.disabled, labelOpacity: 1, fill: {whiteCap: 0.6, defaultAlpha: 0.8, mix: 0.75, ramp: 0.8, gain: 0.2}, menuTone: 'tertiary-label'},
    menu: {...IOS26_5.palette.menu, headerTone: 'secondary-label',
      chevron: {light: '#000', dark: '#fff'}},
    labels: {...IOS26_5.palette.labels, label: {light: 1, dark: 1}},
    labelOffsets: {label: {light: 1, dark: 0.95}, 'secondary-label': {light: 0.4, dark: 0.3}, 'tertiary-label': {light: 0.3, dark: 0.2},
      'quaternary-label': {light: 0.25, dark: 0.15}, 'quinary-label': {light: 0.25, dark: 0.15}},
    tabSelection: {
      light: [1.1851, -0.0502, -0.005, 0, -0.2, -0.0149, 1.1499, -0.0051, 0, -0.2, -0.0149, -0.05, 1.1949, 0, -0.2, 0, 0, 0, 1, 0],
      dark: [1.1298, -0.2361, -0.0237, 0, -0.07, -0.0701, 0.964, -0.0238, 0, -0.07, -0.0702, -0.236, 1.1762, 0, -0.07, 0, 0, 0, 1, 0],
    },
    colourVibrancy: {...IOS26_5.palette.colourVibrancy, projection: {mix: 0.5, strength: {light: 0.3, dark: 1}}},
    vibrancy: {
      'menu-highlight': {
        light: [1, 0, 0, 0, f(-0.12), 0, 1, 0, 0, f(-0.12), 0, 0, 1, 0, f(-0.12), 0, 0, 0, 1, 0],
        dark: [1, 0, 0, 0, f(0.11), 0, 1, 0, 0, f(0.11), 0, 0, 1, 0, f(0.11), 0, 0, 0, 1, 0],
      },
      'sidebar-selection': {
        light: [1, 0, 0, 0, f(-0.08), 0, 1, 0, 0, f(-0.08), 0, 0, 1, 0, f(-0.08), 0, 0, 0, 1, 0],
        dark: [1, 0, 0, 0, f(0.08), 0, 1, 0, 0, f(0.08), 0, 0, 1, 0, f(0.08), 0, 0, 0, 1, 0],
      },
      'alert-preferred': {
        light: [f(.123175189), f(.0574817508), 0, 0, f(-.180656955), f(.188868612), f(.0881386772), 0, 0, f(.25632605), f(.246350378), f(.114963502), 0, 0, f(.638686061), 0, 0, 0, 1, 0],
        dark: [0, f(.21484603), f(.377832651), 0, 0, 0, f(.21484603), f(.377832651), 0, f(.568627477), 0, f(.21484603), f(.377832651), 0, 1, 0, 0, 0, 1, 0],
      },
      'alert-fill': {
        light: [1, 0, 0, 0, f(-0.12), 0, 1, 0, 0, f(-0.12), 0, 0, 1, 0, f(-0.12), 0, 0, 0, 1, 0],
        dark: [1, 0, 0, 0, f(0.11), 0, 1, 0, 0, f(0.11), 0, 0, 1, 0, f(0.11), 0, 0, 0, 1, 0],
      },
      'tab-selected-from': {
        light: [.5, 0, 0, 0, -.4571, 0, .5, 0, 0, .0212, 0, 0, .5, 0, .5428, 0, 0, 0, 1, 0],
        dark: [.5, 0, 0, 0, .0139, 0, .5, 0, 0, .4923, 0, 0, .5, 0, .9746, 0, 0, 0, 1, 0],
      },
      'tab-label': {
        light: [0.3125, 0, 0, 0, -0.25, 0, 0.3125, 0, 0, -0.25, 0, 0, 0.3125, 0, -0.25, 0, 0, 0, 1, 0],
        dark: [0.3125, 0, 0, 0, 0.9375, 0, 0.3125, 0, 0, 0.9375, 0, 0, 0.3125, 0, 0.9375, 0, 0, 0, 1, 0],
      },
    },
  },
  luminance: {below: 0, tracksUpTo: 0, clipToScreen: true},
  variants: {
    ...IOS26_5.variants,
    sheet: {inputs: (inputs, c) => {
      return {...IOS26_5.variants.sheet.inputs(inputs, c), inputBlurRadius: 4, inputBlurOpacity0: 1, inputBlurOpacity1: f(0.5)};
    }},
    clear: {rangeFromInputs: true, margin: 'output', inputs: (inputs, {width, height}) => {
      const m = Math.min(width, height);
      return {...inputs,
        inputBleedAmount: 0, inputBleedHeight: 0, inputBleedBlurRadius: 0, inputBleedOpacity: 0,
        inputBleedColorMatrixBlack: f(0.75), inputBleedColorMatrixWhite: 1, inputBleedColorMatrixSaturation: f(1.2), inputBleedDarkenBlend: true,
        inputBlurRadius: 0.75, inputBlurOpacity0: 1, inputBlurOpacity1: 0.5, inputBlurOpacity2: 0.5, inputBlurOpacity3: 1,
        inputClamp: f(1.191748),
        inputFaceColorMatrixBlack: f(0.125), inputFaceColorMatrixWhite: f(1.08), inputFaceColorMatrixSaturation: f(1.06),
        inputFaceColorMatrixFillColor: color([1, 1, 1, 0]),
        inputInnerRefractionAmount: Math.max(-0.65 * m, -60), inputInnerRefractionHeight: Math.min((m * 36) / 100, 20),
        inputOuterRefractionAmount: 0.2 * m, inputOuterRefractionHeight: 0.125 * m, inputRefractionOpacity: 0,
        inputShadowAmount: Math.min(0.625 * m, 75), inputShadowHeight: 0.4 * m,
        inputShadowColorMatrixBlack: 0, inputShadowColorMatrixWhite: 1, inputShadowColorMatrixSaturation: f(1.2),
        inputShadowColorMatrixFillColor: color([0, 0, 0, f(0.1)]),
        inputShadowOpacity: 0, inputShadowRadius: 0, inputShadowBlurRadius: 0, inputShadowVibrancyContribution: 0,
        inputBlurFillBlurRadius: 0, inputBlurFillNormalOpacity: 0, inputBlurFillLightenOpacity: 0, inputBlurFillDarkenOpacity: 0,
        inputRingShadowOffset: 0, inputRingShadowStrokeWidth: 0, inputRingShadowBlurRadius: 0, inputRingShadowOpacity: 0, inputRingShadowMask: 0,
        inputKeyFillHighlightSpread: 75 * DEG, inputKeyFillHighlightSpreadSDR: 75 * DEG, inputFaceColorMatrixMaxLuma: 1, inputFaceColorMatrixMaxLumaSDR: 1,
      };
    }},
    lens: {
      rangeUpper: (c) => ringReach(3, 4, lensRing(c)), margin: () => null, progress: ({lens}) => lens!.large && !(lens!.q! > 0) ? 1e-4 : null,
      inputs: (inputs, c) => {
        const base = IOS26_5.variants.lens.inputs(inputs, c), large = !!c.lens!.large, h = c.lens!.h;
        const lifted: Inputs = {...base,
          inputInnerRefractionAmount: (large ? -0.15 : -0.3) * h, inputInnerRefractionHeight: (large ? 0.1 : 0.18) * h, inputRefractionDistance1: 0,
          inputBlurRadius: 0, inputBlurOpacity0: 0, inputBlurOpacity1: 0, inputBlurOpacity2: 0, inputBlurOpacity3: 0, inputBlurOpacity4: 0,
          inputShadowOpacity: f(large ? 0.001 : 0.0018),
          inputSDRHoldingToneEnabled: false, inputSDRHoldingToneWhite: 1, inputSDRGradientDistance0: 0, inputSDRGradientDistance1: 0, inputSDRShadowOpacity: 0,
          inputFaceColorMatrixFillColor: color([1, 1, 1, 0]),
          inputRingShadowOffset: 8, inputRingShadowStrokeWidth: 4, inputRingShadowBlurRadius: 3, inputRingShadowOpacity: f(lensRing(c)), inputRingShadowMask: 0,
          inputKeyFillHighlightAmount: f(0.5), inputKeyFillHighlightAngle: Math.PI / 2, inputKeyFillHighlightColorBias: f(-0.3), inputKeyFillHighlightEffectOffset: -2 / 3,
          inputKeyFillHighlightHeight: 1, inputKeyFillHighlightSpread: Math.PI / 2, inputKeyFillHighlightSpreadSDR: (2 * Math.PI) / 3,
          inputBlurFillBlurRadius: 0, inputBlurFillNormalOpacity: 0, inputBlurFillLightenOpacity: 0, inputBlurFillDarkenOpacity: 0,
          inputFaceColorMatrixMaxLuma: 1, inputFaceColorMatrixMaxLumaSDR: 1};
        const p = large ? Math.max(1e-4, c.lens!.q!) : c.lens!.p;
        if (p === undefined || p === 1) return lifted;
        const out: Record<string, unknown> = {...lifted};
        for (const [k, v] of Object.entries(LENS_REST)) out[k] = v + ((out[k] as number) - v) * (k === 'inputRingShadowBlurRadius' ? c.lens!.blur ?? p : p);
        return out as Inputs;
      }},
  },
  lens: {...IOS26_5.lens, inner: {...IOS26_5.lens.inner, opacity: 0.06}, aberration: 0, contentLens: {height: 0.16, amount: -0.2, wrapper: -17.5}, largeRest: {aberration: 0, edge: 1, height: 6.6}, highlight: 'rim',
    toggleLiftCompletion: 1.14,
    unliftProgress: {response: 0.4, damping: 1, impulse: 0}, sampleDrawn: true, sampleHeld: true, sampleTarget: true, restFills: true, concentric: true, innerByProgress: true, glassByProgress: {landing: 1.1}},
  flex: {continuousInput: true,
    menuPulse: {response: .574, damping: .548, inside: 40, normalization: 8000, width: 50, height: 32, drift: .7, impulse: .016},
    buttonFluid: {alongVelocity: true, drift: 0.5}, lens: {alongVelocity: true, drift: 0.5}, glow: {gone: 0.005}},
  highlight: {
    rim: {light: {key: RIM, fill: RIM}, dark: {key: RIM, fill: RIM}},
    variants: {clear: {light: {key: CLEAR_RIM, fill: CLEAR_RIM}, dark: {key: CLEAR_RIM, fill: CLEAR_RIM}}},
    angles: {key: 0, fill: Math.PI},
    spread: {from: 80 * DEG, to: Math.PI / 2, range: [96, 192]},
    diffuse: {height: 8, amount: 0.15, spread: 0.65},
  },
});

/** Experimental iOS 27.2 profile with tint clamped to 0–1. At 0.5 or NaN it returns `IOS27_2`. */
export function ios27_2TintAmount(t: number): Platform {
  return withTintAmount(IOS27_2, t);
}

function withTintAmount(base: Platform, t: number): Platform {
  t = Math.min(1, Math.max(0, t));
  if (t === base.recipe.ext?.blurFill.normal || Number.isNaN(t)) return base;
  const key = (a: number, b: number, c: number) => t <= 0.5 ? a + (b - a) * t / 0.5 : b + (c - b) * (t - 0.5) / 0.5;
  const rgba = (a: number[], b: number[], c: number[]) => a.map((v, i) => key(v, b[i], c[i]));
  const grey = key(0.125, 0, 0.125), G = grey <= 0.04045 ? grey / 12.92 : ((grey + 0.055) / 1.055) ** 2.4;
  const side = key(0.675, 0.9, 0.9);
  const clearFill = Math.max(0, 2 * t - 1), clearBlur = 0.75 * Math.min(1, 2 * t), clear = base.variants.clear!;
  return derivePlatform(base, {
    build: base.build,
    variants: {clear: {margin: clearFill > 0 ? 16 : 'output', inputs: (i: Parameters<NonNullable<typeof clear.inputs>>[0], c: VariantContext) => ({...clear.inputs!(i, c),
      inputBlurRadius: f(clearBlur), inputBlurOpacity0: clearBlur ? 1 : 0, inputBlurOpacity1: clearBlur ? 0.5 : 0,
      inputBlurOpacity2: clearBlur ? 0.5 : 0, inputBlurOpacity3: clearBlur ? 1 : 0,
      inputBlurFillBlurRadius: clearFill > 0 ? 8 : 0, inputBlurFillNormalOpacity: f(clearFill)})}},
    recipe: {
      face: {fill: {light: rgba([1, 1, 1, 0], [1, 1, 1, 0.2], [1, 1, 1, 0.5]), dark: [G, G, G, key(0, 0, 0.5)]}},
      ext: {blurFill: {normal: t, lighten: {light: side, dark: 0}, darken: {light: 0, dark: side}},
        maxLuma: {hdr: {to: {light: 1, dark: key(0.45, 0.35, 0.35)}}, sdr: {to: {light: 0.94, dark: key(0.45, 0.35, 0.35)}}}},
    },
  } as never);
}
