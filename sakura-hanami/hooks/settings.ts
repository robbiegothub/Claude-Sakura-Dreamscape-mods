import type { PluginOptions } from 'claude-code'

/**
 * The mod's settings, from the manifest's `userConfig` (the `/plugin` config
 * menu). A change there reloads the module with the new values.
 */
export type Settings = {
  /** The faint film grain over the scene. */
  grain: boolean
  /** The soft out-of-focus lights rising through the scene. */
  bokeh: boolean
  /** The paper boat that carries the sakura-spotify song across the water. */
  boat: boolean
  /** `gentle`, or `still`: no falling petals, drifting clouds or mist, rising bokeh, turning wheel or shimmer. */
  motion: 'gentle' | 'still'
  /** The Engawa strip above the prompt. */
  strip: boolean
  /** The look's quiet breeze, wind chimes and cues, once the speaker in the title bar is on. */
  sound: boolean
  /** A toast when the 5-hour limit resets, and the day's omikuji at its first session. */
  greetings: boolean
}

export const DEFAULTS: Settings = {
  grain: true,
  bokeh: true,
  boat: true,
  motion: 'gentle',
  strip: true,
  sound: true,
  greetings: true,
}

const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback)

/** The settings from `register`'s options, each one missing or malformed taking its default. */
export function settingsOf(options: PluginOptions | undefined): Settings {
  const o = options ?? {}

  return {
    grain: flag(o.grain, DEFAULTS.grain),
    bokeh: flag(o.bokeh, DEFAULTS.bokeh),
    boat: flag(o.boat, DEFAULTS.boat),
    motion: o.motion === 'still' ? 'still' : 'gentle',
    strip: flag(o.strip, DEFAULTS.strip),
    sound: flag(o.sound, DEFAULTS.sound),
    greetings: flag(o.greetings, DEFAULTS.greetings),
  }
}
