// The colour/spacing tokens every surface reads (DESIGN.md rule 12 — nothing
// hardcodes a colour). Split out of config.ts as a self-contained 128 lines.

export const THEME_TOKENS = {
  // Surfaces — neutral glass (cool white base, less mocha)
  bg: 'rgba(246, 245, 243, 0.96)',
  surface1: 'rgba(255, 255, 255, 0.90)',
  // Fully opaque surface1. Modals on the transparent panel window must NOT let
  // the desktop bleed through the card (the glass tokens all carry alpha).
  surfaceSolid: 'rgba(255, 255, 255, 1.00)',
  surface2: 'rgba(239, 237, 234, 0.92)',
  surface3: 'rgba(231, 228, 224, 1.00)',
  accentWash: 'rgba(252, 239, 228, 1.00)',
  onSurface: 'rgba(28, 26, 24, 1.00)',
  muted: 'rgba(104, 99, 92, 1.00)',
  textMutedDark: 'rgba(85, 80, 74, 1.00)',
  textMutedMedium: 'rgba(104, 99, 92, 1.00)',
  textMutedLight: 'rgba(104, 99, 92, 1.00)',

  // accent = filled controls + selection only; accentText for orange text; accentBrand never as text
  accent: 'rgba(194, 80, 26, 1.00)',
  accentBgSubtle: 'rgba(252, 239, 228, 1.00)',
  accentBorderSubtle: 'rgba(194, 80, 26, 0.30)',
  accentRgb: '194, 80, 26',
  onAccent: 'rgba(255, 255, 255, 1.00)',
  accentText: 'rgba(169, 72, 22, 1.00)',
  accentBrand: 'rgba(242, 140, 63, 1.00)',
  accentBrandRgb: '242, 140, 63',
  // Smart-dictation accent (screen-aware, double-tap): blue/violet so the
  // waveform reads as clearly different from plain-dictation orange. Consumed
  // as the `--accent-rgb` CSS var by WaveformViz in the smartListen HUD branch.
  accentSmartRgb: '120, 130, 255',

  // Signal colors
  green: 'rgba(26, 120, 66, 1.00)',
  greenBgSubtle: 'rgba(231, 243, 236, 1.00)',
  greenBgSubtleAlt: 'rgba(218, 237, 226, 1.00)',
  greenBorderSubtle: 'rgba(26, 120, 66, 0.30)',
  greenLight: 'rgba(46, 158, 92, 1.00)',
  greenRgb: '26, 120, 66',

  red: 'rgba(192, 53, 43, 1.00)',
  redBgSubtle: 'rgba(251, 234, 232, 1.00)',
  redBgSubtleActive: 'rgba(247, 220, 217, 1.00)',
  redBgSubtleAlt: 'rgba(249, 227, 224, 1.00)',
  redBorderSubtle: 'rgba(192, 53, 43, 0.30)',
  redLight: 'rgba(214, 69, 58, 1.00)',
  redRgb: '192, 53, 43',

  violet: 'rgba(111, 76, 201, 1.00)',
  violetBgSubtle: 'rgba(240, 236, 252, 1.00)',
  violetBorderSubtle: 'rgba(111, 76, 201, 0.30)',

  cyan: 'rgba(14, 122, 110, 1.00)',
  cyanBgSubtle: 'rgba(226, 244, 241, 1.00)',
  cyanBorderSubtle: 'rgba(14, 122, 110, 0.30)',

  amber: 'rgba(154, 91, 0, 1.00)',
  amberBgSubtle: 'rgba(251, 241, 223, 1.00)',
  amberBorderSubtle: 'rgba(154, 91, 0, 0.30)',

  // Cool blue — the only true blue. Used by Switch (on), spinners, and the
  // `write` mode badge (distinct from the warm accent).
  blue: 'rgba(43, 102, 204, 1.00)',
  blueBgSubtle: 'rgba(230, 238, 251, 1.00)',
  blueBorderSubtle: 'rgba(43, 102, 204, 0.30)',
  blueRgb: '43, 102, 204',

  rose: 'rgba(190, 50, 110, 1.00)',
  roseBgSubtle: 'rgba(251, 232, 240, 1.00)',
  roseBorderSubtle: 'rgba(190, 50, 110, 0.30)',
  roseRgb: '190, 50, 110',

  yellow: 'rgba(224, 178, 40, 1.00)',

  // Error/destructive accent. Shares red's hue (errors read as red) but kept a
  // distinct token so error surfaces can diverge later without touching `red`.
  magenta: 'rgba(192, 53, 43, 1.00)',
  magentaBgSubtle: 'rgba(251, 234, 232, 1.00)',
  magentaBorderSubtle: 'rgba(192, 53, 43, 0.30)',
  grayMuted: 'rgba(104, 99, 92, 1.00)',

  // Explicit orange alias (playground swatches + direct future use)
  orange: 'rgba(242, 140, 63, 1.00)',
  orangeBgSubtle: 'rgba(252, 239, 228, 1.00)',
  orangeBorderSubtle: 'rgba(242, 140, 63, 0.40)',
  orangeRgb: '242, 140, 63',

  // Hideout: its own dark full-screen palette
  hideoutVoid: 'rgba(3, 6, 11, 1.00)',
  hideoutField: 'rgba(4, 8, 14, 1.00)',
  hideoutInk: 'rgba(238, 246, 250, 1.00)',
  hideoutInk2: 'rgba(222, 238, 246, 0.66)',
  hideoutInk3: 'rgba(200, 224, 238, 0.40)',
  hideoutHairRgb: '170, 215, 240',
  hideoutGlowRgb: '16, 48, 72',
  hideoutScrimRgb: '3, 7, 13',
  hideoutOnCyanRgb: '4, 16, 24',
  hideoutTileInk: 'rgba(233, 241, 247, 1.00)',
  hideoutTileBg: 'rgba(11, 22, 32, 1.00)',
  hideoutCyan: 'rgba(95, 212, 240, 1.00)',
  hideoutCyanRgb: '95, 212, 240',
  hideoutOrange: 'rgba(255, 160, 80, 1.00)',
  hideoutViolet: 'rgba(180, 150, 255, 1.00)',
  hideoutGreen: 'rgba(77, 187, 122, 1.00)',
  hideoutGreenRgb: '77, 187, 122',
  hideoutAmber: 'rgba(242, 178, 74, 1.00)',
  hideoutAmberRgb: '242, 178, 74',
  hideoutRed: 'rgba(255, 120, 110, 1.00)',
  hideoutRedRgb: '255, 120, 110',

  // Derived surfaces
  bgDark: 'rgba(231, 228, 224, 1.00)',
  curtainBlack: '#000000',
  windowBg: 'rgba(246, 245, 243, 1.00)',
  terminalBg: 'rgba(24, 24, 24, 1.00)',
  terminalFg: 'rgba(214, 214, 214, 1.00)',
  borderDark: 'rgba(218, 214, 209, 1.00)',
  borderSubtle: 'rgba(231, 228, 224, 1.00)',
  surface1Hover: 'rgba(246, 245, 243, 0.95)',
  surface1Alt: 'rgba(239, 237, 234, 0.92)',
  surfaceBorderAlt: 'rgba(218, 214, 209, 1.00)',
  bgHover: 'rgba(239, 237, 234, 0.97)',

  // RGB triplets
  bgRgb: '246, 245, 243',
  shadowRgb: '28, 26, 24', // near-black neutral
  whiteRgb: '255, 255, 255',

  // --space1 … --space8 (no dash before the digit)
  spaceXxs: '2px',
  spaceXs: '6px',
  space1: '4px',
  space2: '8px',
  space3: '12px',
  space4: '16px',
  space5: '20px',
  space6: '24px',
  space7: '32px',
  space8: '48px',

  radiusXs: '4px',
  radiusSm: '6px',
  radiusMd: '10px',
  radiusLg: '14px',
  radiusFull: '999px',

  fontMicro: '11px',
  fontXs: '11px',
  fontSm: '12px',
  fontMd: '13px',
  // fontMlg is the chat-body size: one notch above fontMd so the conversation
  // outweighs the chrome around it. Bumped 13→14 — 13/400 on the warm
  // surface read as the thinnest thing on screen despite being the content.
  fontMlg: '14px',
  fontLg: '16px',
  fontXlg: '16px',
  fontXl: '20px',
  fontDisplay: '28px',
  desktopFontMicro: '12px',
  desktopFontSecondary: '14px',
  desktopFontLabel: '15px',
  desktopFontBody: '16px',
  desktopGutter: '32px',
  desktopReadingWidth: '760px',

  shadowPopover: '0 4px 12px rgba(28, 26, 24, 0.08), 0 1px 3px rgba(28, 26, 24, 0.06)',
  shadowPanel: '0 24px 60px rgba(28, 26, 24, 0.18), 0 8px 20px rgba(28, 26, 24, 0.08)',
  shadowCard: '0 0 0 1px rgba(28, 26, 24, 0.06), 0 1px 2px rgba(28, 26, 24, 0.05)',
  shadowBubble: '0 1px 3px rgba(28, 26, 24, 0.06), 0 4px 12px rgba(28, 26, 24, 0.05)',
  shadowInset: 'inset 0 1px 2px rgba(28, 26, 24, 0.06)',
  focusRing: '0 0 0 2px rgba(246, 245, 243, 1.00), 0 0 0 4px rgba(194, 80, 26, 0.90)'
}

export const THEME_APPEARANCE_PARAM = 'appearance'

// Dark glass: low-alpha surfaces so the window's macOS blur shows through.
export const DARK_THEME_TOKENS: Partial<Record<keyof typeof THEME_TOKENS, string>> = {
  bg: 'rgba(20, 20, 23, 0.62)',
  surface1: 'rgba(32, 32, 36, 0.94)',
  surfaceSolid: 'rgba(32, 32, 36, 1.00)',
  surface2: 'rgba(44, 44, 49, 0.94)',
  surface3: 'rgba(58, 58, 64, 1.00)',
  accentWash: 'rgba(242, 140, 63, 0.14)',
  onSurface: 'rgba(237, 237, 240, 1.00)',
  muted: 'rgba(158, 158, 166, 1.00)',
  textMutedDark: 'rgba(196, 196, 204, 1.00)',
  textMutedMedium: 'rgba(158, 158, 166, 1.00)',
  textMutedLight: 'rgba(158, 158, 166, 1.00)',

  accent: 'rgba(240, 118, 48, 1.00)',
  accentBgSubtle: 'rgba(242, 140, 63, 0.16)',
  accentBorderSubtle: 'rgba(242, 140, 63, 0.42)',
  accentRgb: '240, 118, 48',
  accentText: 'rgba(255, 164, 100, 1.00)',

  green: 'rgba(84, 204, 134, 1.00)',
  greenBgSubtle: 'rgba(84, 204, 134, 0.14)',
  greenBgSubtleAlt: 'rgba(84, 204, 134, 0.20)',
  greenBorderSubtle: 'rgba(84, 204, 134, 0.38)',
  greenLight: 'rgba(116, 224, 158, 1.00)',
  greenRgb: '84, 204, 134',

  red: 'rgba(255, 112, 102, 1.00)',
  redBgSubtle: 'rgba(255, 112, 102, 0.14)',
  redBgSubtleActive: 'rgba(255, 112, 102, 0.22)',
  redBgSubtleAlt: 'rgba(255, 112, 102, 0.18)',
  redBorderSubtle: 'rgba(255, 112, 102, 0.40)',
  redLight: 'rgba(255, 142, 132, 1.00)',
  redRgb: '255, 112, 102',

  violet: 'rgba(172, 144, 255, 1.00)',
  violetBgSubtle: 'rgba(172, 144, 255, 0.16)',
  violetBorderSubtle: 'rgba(172, 144, 255, 0.40)',

  cyan: 'rgba(84, 212, 196, 1.00)',
  cyanBgSubtle: 'rgba(84, 212, 196, 0.14)',
  cyanBorderSubtle: 'rgba(84, 212, 196, 0.38)',

  amber: 'rgba(242, 182, 72, 1.00)',
  amberBgSubtle: 'rgba(242, 182, 72, 0.14)',
  amberBorderSubtle: 'rgba(242, 182, 72, 0.38)',

  blue: 'rgba(104, 162, 255, 1.00)',
  blueBgSubtle: 'rgba(104, 162, 255, 0.15)',
  blueBorderSubtle: 'rgba(104, 162, 255, 0.40)',
  blueRgb: '104, 162, 255',

  rose: 'rgba(255, 112, 172, 1.00)',
  roseBgSubtle: 'rgba(255, 112, 172, 0.14)',
  roseBorderSubtle: 'rgba(255, 112, 172, 0.38)',
  roseRgb: '255, 112, 172',

  magenta: 'rgba(255, 112, 102, 1.00)',
  magentaBgSubtle: 'rgba(255, 112, 102, 0.14)',
  magentaBorderSubtle: 'rgba(255, 112, 102, 0.40)',
  grayMuted: 'rgba(158, 158, 166, 1.00)',
  orangeBgSubtle: 'rgba(242, 140, 63, 0.16)',

  bgDark: 'rgba(0, 0, 0, 0.30)',
  windowBg: 'rgba(16, 16, 18, 1.00)',
  terminalBg: 'rgba(11, 11, 13, 1.00)',
  terminalFg: 'rgba(222, 222, 226, 1.00)',
  borderDark: 'rgba(255, 255, 255, 0.12)',
  borderSubtle: 'rgba(255, 255, 255, 0.075)',
  surface1Hover: 'rgba(42, 42, 47, 0.95)',
  surface1Alt: 'rgba(40, 40, 45, 0.94)',
  surfaceBorderAlt: 'rgba(255, 255, 255, 0.12)',
  bgHover: 'rgba(255, 255, 255, 0.08)',

  bgRgb: '20, 20, 23',
  shadowRgb: '0, 0, 0',

  shadowPopover: '0 8px 24px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.08)',
  shadowPanel: '0 24px 60px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.08)',
  shadowCard: '0 0 0 1px rgba(255, 255, 255, 0.07), 0 1px 2px rgba(0, 0, 0, 0.30)',
  shadowBubble: '0 0 0 1px rgba(255, 255, 255, 0.06), 0 4px 12px rgba(0, 0, 0, 0.30)',
  shadowInset: 'inset 0 1px 2px rgba(0, 0, 0, 0.30)',
  focusRing: '0 0 0 2px rgba(20, 20, 23, 1.00), 0 0 0 4px rgba(240, 118, 48, 0.90)'
}

type TokenOverrides = Partial<Record<keyof typeof THEME_TOKENS, string>>

const MIDNIGHT: TokenOverrides = {
  bg: 'rgba(0, 0, 0, 0.78)',
  surface1: 'rgba(14, 14, 16, 0.96)',
  surfaceSolid: 'rgba(20, 20, 24, 1.00)',
  surface2: 'rgba(26, 26, 29, 0.96)',
  surface3: 'rgba(40, 40, 44, 1.00)',
  surface1Hover: 'rgba(24, 24, 28, 0.96)',
  surface1Alt: 'rgba(22, 22, 26, 0.95)',
  windowBg: 'rgba(0, 0, 0, 1.00)',
  terminalBg: 'rgba(0, 0, 0, 1.00)',
  bgRgb: '0, 0, 0'
}

const OCEAN: TokenOverrides = {
  bg: 'rgba(10, 20, 34, 0.66)',
  surface1: 'rgba(18, 32, 50, 0.94)',
  surfaceSolid: 'rgba(22, 38, 58, 1.00)',
  surface2: 'rgba(27, 44, 66, 0.94)',
  surface3: 'rgba(40, 60, 86, 1.00)',
  surface1Hover: 'rgba(26, 44, 66, 0.95)',
  surface1Alt: 'rgba(24, 40, 60, 0.94)',
  accentWash: 'rgba(78, 160, 255, 0.14)',
  muted: 'rgba(146, 166, 190, 1.00)',
  textMutedDark: 'rgba(184, 204, 226, 1.00)',
  textMutedMedium: 'rgba(146, 166, 190, 1.00)',
  textMutedLight: 'rgba(146, 166, 190, 1.00)',
  grayMuted: 'rgba(146, 166, 190, 1.00)',
  accent: 'rgba(78, 160, 255, 1.00)',
  accentRgb: '78, 160, 255',
  accentText: 'rgba(130, 190, 255, 1.00)',
  accentBgSubtle: 'rgba(78, 160, 255, 0.16)',
  accentBorderSubtle: 'rgba(78, 160, 255, 0.42)',
  borderDark: 'rgba(160, 205, 255, 0.16)',
  borderSubtle: 'rgba(160, 205, 255, 0.09)',
  surfaceBorderAlt: 'rgba(160, 205, 255, 0.16)',
  bgHover: 'rgba(160, 205, 255, 0.09)',
  windowBg: 'rgba(10, 20, 34, 1.00)',
  terminalBg: 'rgba(8, 17, 28, 1.00)',
  bgRgb: '10, 20, 34',
  focusRing: '0 0 0 2px rgba(10, 20, 34, 1.00), 0 0 0 4px rgba(78, 160, 255, 0.90)'
}

const DUSK: TokenOverrides = {
  bg: 'rgba(30, 22, 18, 0.66)',
  surface1: 'rgba(42, 32, 26, 0.94)',
  surfaceSolid: 'rgba(48, 37, 30, 1.00)',
  surface2: 'rgba(56, 43, 35, 0.94)',
  surface3: 'rgba(74, 58, 47, 1.00)',
  surface1Hover: 'rgba(54, 42, 34, 0.95)',
  surface1Alt: 'rgba(50, 39, 32, 0.94)',
  onSurface: 'rgba(244, 234, 222, 1.00)',
  muted: 'rgba(184, 164, 146, 1.00)',
  textMutedDark: 'rgba(214, 196, 178, 1.00)',
  textMutedMedium: 'rgba(184, 164, 146, 1.00)',
  textMutedLight: 'rgba(184, 164, 146, 1.00)',
  grayMuted: 'rgba(184, 164, 146, 1.00)',
  borderDark: 'rgba(244, 222, 198, 0.14)',
  borderSubtle: 'rgba(244, 222, 198, 0.08)',
  surfaceBorderAlt: 'rgba(244, 222, 198, 0.14)',
  bgHover: 'rgba(244, 222, 198, 0.08)',
  windowBg: 'rgba(30, 22, 18, 1.00)',
  terminalBg: 'rgba(24, 18, 14, 1.00)',
  bgRgb: '30, 22, 18'
}

const PAPER: TokenOverrides = {
  bg: 'rgba(242, 236, 224, 0.97)',
  surface1: 'rgba(250, 246, 238, 0.94)',
  surfaceSolid: 'rgba(250, 246, 238, 1.00)',
  surface2: 'rgba(236, 228, 214, 0.94)',
  surface3: 'rgba(224, 214, 198, 1.00)',
  onSurface: 'rgba(52, 42, 32, 1.00)',
  muted: 'rgba(120, 104, 86, 1.00)',
  windowBg: 'rgba(242, 236, 224, 1.00)',
  borderDark: 'rgba(214, 202, 184, 1.00)',
  borderSubtle: 'rgba(226, 216, 200, 1.00)',
  bgRgb: '242, 236, 224'
}

const MATRIX: TokenOverrides = {
  bg: 'rgba(4, 22, 10, 0.80)',
  surface1: 'rgba(10, 18, 13, 0.96)',
  surfaceSolid: 'rgba(14, 24, 18, 1.00)',
  surface2: 'rgba(20, 32, 25, 0.96)',
  surface3: 'rgba(34, 52, 40, 1.00)',
  surface1Hover: 'rgba(18, 30, 22, 0.96)',
  surface1Alt: 'rgba(16, 26, 20, 0.95)',
  accentWash: 'rgba(52, 214, 104, 0.14)',
  onSurface: 'rgba(232, 244, 235, 1.00)',
  muted: 'rgba(142, 168, 149, 1.00)',
  textMutedDark: 'rgba(182, 206, 188, 1.00)',
  textMutedMedium: 'rgba(142, 168, 149, 1.00)',
  textMutedLight: 'rgba(142, 168, 149, 1.00)',
  grayMuted: 'rgba(142, 168, 149, 1.00)',
  accent: 'rgba(52, 214, 104, 1.00)',
  accentRgb: '52, 214, 104',
  onAccent: 'rgba(0, 18, 6, 1.00)',
  accentText: 'rgba(110, 236, 146, 1.00)',
  accentBgSubtle: 'rgba(52, 214, 104, 0.15)',
  accentBorderSubtle: 'rgba(52, 214, 104, 0.40)',
  borderDark: 'rgba(110, 236, 146, 0.18)',
  borderSubtle: 'rgba(110, 236, 146, 0.10)',
  surfaceBorderAlt: 'rgba(110, 236, 146, 0.18)',
  bgHover: 'rgba(110, 236, 146, 0.09)',
  windowBg: 'rgba(4, 22, 10, 1.00)',
  terminalBg: 'rgba(0, 0, 0, 1.00)',
  bgRgb: '4, 22, 10',
  focusRing: '0 0 0 2px rgba(14, 24, 18, 1.00), 0 0 0 4px rgba(52, 214, 104, 0.90)'
}

const AMBER: TokenOverrides = {
  bg: 'rgba(30, 18, 2, 0.80)',
  surface1: 'rgba(20, 16, 11, 0.96)',
  surfaceSolid: 'rgba(26, 21, 15, 1.00)',
  surface2: 'rgba(36, 29, 21, 0.96)',
  surface3: 'rgba(54, 44, 32, 1.00)',
  surface1Hover: 'rgba(32, 26, 18, 0.96)',
  surface1Alt: 'rgba(28, 23, 16, 0.95)',
  accentWash: 'rgba(255, 170, 50, 0.14)',
  onSurface: 'rgba(244, 236, 224, 1.00)',
  muted: 'rgba(176, 158, 134, 1.00)',
  textMutedDark: 'rgba(212, 194, 168, 1.00)',
  textMutedMedium: 'rgba(176, 158, 134, 1.00)',
  textMutedLight: 'rgba(176, 158, 134, 1.00)',
  grayMuted: 'rgba(176, 158, 134, 1.00)',
  accent: 'rgba(255, 170, 50, 1.00)',
  accentRgb: '255, 170, 50',
  onAccent: 'rgba(24, 14, 0, 1.00)',
  accentText: 'rgba(255, 196, 110, 1.00)',
  accentBgSubtle: 'rgba(255, 170, 50, 0.15)',
  accentBorderSubtle: 'rgba(255, 170, 50, 0.40)',
  borderDark: 'rgba(255, 196, 110, 0.18)',
  borderSubtle: 'rgba(255, 196, 110, 0.10)',
  surfaceBorderAlt: 'rgba(255, 196, 110, 0.18)',
  bgHover: 'rgba(255, 196, 110, 0.09)',
  windowBg: 'rgba(30, 18, 2, 1.00)',
  terminalBg: 'rgba(0, 0, 0, 1.00)',
  bgRgb: '30, 18, 2',
  focusRing: '0 0 0 2px rgba(26, 21, 15, 1.00), 0 0 0 4px rgba(255, 170, 50, 0.90)'
}

export const APP_THEMES = {
  light: { label: 'Light', dark: false, tokens: {} as TokenOverrides, swatch: ['rgb(246,245,243)', 'rgb(255,255,255)', 'rgb(194,80,26)'] },
  paper: { label: 'Paper', dark: false, tokens: PAPER, swatch: ['rgb(242,236,224)', 'rgb(250,246,238)', 'rgb(194,80,26)'] },
  dark: { label: 'Dark', dark: true, tokens: DARK_THEME_TOKENS, swatch: ['rgb(20,20,23)', 'rgb(32,32,36)', 'rgb(240,118,48)'] },
  midnight: { label: 'Midnight', dark: true, tokens: { ...DARK_THEME_TOKENS, ...MIDNIGHT }, swatch: ['rgb(0,0,0)', 'rgb(14,14,16)', 'rgb(240,118,48)'] },
  ocean: { label: 'Ocean', dark: true, tokens: { ...DARK_THEME_TOKENS, ...OCEAN }, swatch: ['rgb(10,20,34)', 'rgb(18,32,50)', 'rgb(78,160,255)'] },
  dusk: { label: 'Dusk', dark: true, tokens: { ...DARK_THEME_TOKENS, ...DUSK }, swatch: ['rgb(30,22,18)', 'rgb(42,32,26)', 'rgb(240,118,48)'] },
  matrix: { label: 'Matrix', dark: true, tokens: { ...DARK_THEME_TOKENS, ...MATRIX }, swatch: ['rgb(4,22,10)', 'rgb(14,16,15)', 'rgb(52,214,104)'] },
  amber: { label: 'Amber', dark: true, tokens: { ...DARK_THEME_TOKENS, ...AMBER }, swatch: ['rgb(30,18,2)', 'rgb(18,16,14)', 'rgb(255,170,50)'] }
}

export type AppThemeId = keyof typeof APP_THEMES
export const DEFAULT_APP_THEME: AppThemeId = 'dark'
export const isAppThemeId = (v: unknown): v is AppThemeId => typeof v === 'string' && Object.hasOwn(APP_THEMES, v)
