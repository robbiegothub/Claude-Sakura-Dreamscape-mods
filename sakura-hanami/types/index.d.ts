/** 0 fresh buds, 1 buds, 2 opening, 3 full bloom, 4 petals falling, 5 nearly bare. */
export type Stage = 0 | 1 | 2 | 3 | 4 | 5

/** A stage shown in place of the real one until `until` (ms since the epoch). */
export type Preview = { stage: Stage; until: number }

export type Form = 'haiku' | 'sonnet' | 'opus' | 'fable' | 'other'

export type Limit = { percent: number; resetsAt?: string }

/** The exact figures, as the last measurement gave them. */
export type Readings = {
  model: string
  window: number
  tokens?: number
  /** Of the whole window, as the status line gives it. */
  percent?: number
  /** Of the way to auto-compaction, 0 to 1 and past it. */
  fill?: number
  fiveHour?: Limit
  week?: Limit
}

/** What the backdrop draws from: changes only in steps, so it redraws rarely. */
export type SceneKey = {
  stage: Stage
  /** The 5-hour window in five steps (the sun's place), or null with no reading. */
  sun: number | null
  /** Festival lanterns still lit for the week, 0 to 7, or null with no reading. */
  lanterns: number | null
  form: Form
}

/**
 * The part of the sakura-spotify mod's song this scene reads: which of six
 * light tints it takes, and what the paper boat carries and how far it has
 * come. Read only, and absent (null) whenever that mod is off, signed out or
 * nothing plays.
 */
export type SceneSong = {
  id: string
  title: string
  artist: string
  mood: number
  durationMs: number
  progressMs: number
  /** When `progressMs` was measured, ms since the epoch. */
  at: number
  isPlaying: boolean
}

/** The scene as sakura-hanami's backdrop is drawing it: its Svg source and words for it. */
export type HanamiScene = { source: string; alt: string }

/** `$.hanami`: what sakura-hanami offers other mods. */
export type Hanami = {
  /** The scene as the backdrop is drawing it now, or null before its first draw. */
  scene(e?: Record<string, never>): Promise<HanamiScene | null>
}

declare module 'claude-code' {
  interface EngineInterface {
    hanami: Hanami
  }

  interface PluginState {
    'sakura-hanami': {
      readings: Shaped<Readings | null>
      scene: Shaped<SceneKey>
      /** A bloom stage `/sakura preview` shows for a few minutes, or null. */
      preview: Shaped<Preview | null>
    }
    'sakura-spotify': {
      song: Shaped<SceneSong | null>
    }
  }
}
