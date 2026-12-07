import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'
import { SOUND } from './sound'

// Hanami by day (washi paper, blush cards) and yozakura by night (blossoms
// under lanterns), both tinted from the same plum-pink hue.
export const PALETTE = {
  washi: '#FCEFF1',
  cream: '#FEF6F7',
  blush: '#FFFBFA',
  sakura: '#F7C6D0',
  deepRose: '#D9577A',
  lavender: '#C9B8E8',
  wisteria: '#9E86CF',
  hazeBlue: '#CFE6F5',
  duskBlue: '#8FB3D9',
  lanternGold: '#F2C46D',
  matcha: '#8DBF86',
  plumInk: '#4A3B4F',
  nightPlum: '#221B2A',
  yozakura: '#2A2233',
  moonPetal: '#F6EDF2',
} as const

export const { theme, problems } = makeColors({
  label: 'Sakura Hanami',
  roles: {
    accent: '#C86D74',
    danger: '#C2453A',
    success: '#6FA06A',
    warning: '#D2952F',
    pro: '#A08AC0',
  },
  // Warm washi paper by day; by night a dusky plum close to the dream sky, so
  // the frosted panels melt into the scene instead of meeting it as black.
  // Pink lives in the accent and the scene's blossoms, not in the surfaces.
  light: {
    gray: {
      anchors: {
        'surface-0': '#F5F0E9',
        'surface-1': '#FAF7F2',
        'surface-2': '#FDFBF8',
        'text-primary': '#3B3033',
        'text-secondary': '#55474A',
        'text-muted': '#68595B',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#1F1A23',
        'surface-1': '#25202A',
        'surface-2': '#2B2531',
        'surface-3': '#302A36',
        'text-primary': '#F3ECF0',
        'text-secondary': '#D9CCD6',
        'text-muted': '#B6A7B4',
      },
    },
  },
})

export const SCENE = 'hanami'

export const LOOK: ThemeSetArgs = {
  colors: theme,
  // The panels frost over the scene in the app's own panel color, so text
  // stays readable in either mode. A shorter blur keeps the soft edge close to
  // the panel, and a lighter veil lets the dream show through it.
  backdrop: { scene: SCENE, glass: { blur: 12, opacity: 0.7 } },
  style: {
    UserMessage: { radius: 18, paddingX: 14, paddingY: 10 },
    ToolUse: { radius: 10 },
  },
}

/** The look with its breeze, wind chimes and cues, for the `sound` setting. */
export const SOUND_LOOK: ThemeSetArgs = { ...LOOK, sound: SOUND }

/** The same look without `style`, for a build that refuses it. */
export const PLAIN_LOOK: ThemeSetArgs = { colors: theme, backdrop: LOOK.backdrop }
