import { atom, read, update } from 'claude-code'
import type { EngineInterface, Events, Register } from 'claude-code'

// sakura-desk's shared pieces: its settings, and the glance each feature writes
// its short piece of. Features plug in through features.tsx.

export type On = Parameters<Register>[0]

/** What a hook on `E` is handed: `InputOf<'tool.call'>` has `tool`, its input, `tool_use_id`. */
export type InputOf<E extends keyof Events> = Parameters<Events[E]>[1]

/** The mod's settings (plugin.json `userConfig`), each on by default. */
export type Settings = {
  git: boolean
  ci: boolean
  activity: boolean
  chime: boolean
  focus: boolean
  joinStrip: boolean
}

export const DEFAULTS: Settings = { git: true, ci: true, activity: true, chime: true, focus: true, joinStrip: true }

/** The settings from `register`'s options: each a boolean, else its default. */
export function settingsOf(options: Readonly<Record<string, unknown>> | undefined): Settings {
  const pick = (key: keyof Settings) => (typeof options?.[key] === 'boolean' ? (options[key] as boolean) : DEFAULTS[key])

  return {
    git: pick('git'),
    ci: pick('ci'),
    activity: pick('activity'),
    chime: pick('chime'),
    focus: pick('focus'),
    joinStrip: pick('joinStrip'),
  }
}

let settings: Settings = DEFAULTS

/** The settings now: from the app's config at load, changed in place by `/desk`. */
export function settingsNow(): Settings {
  return settings
}

export function applySettings(next: Settings): void {
  settings = next
}

// ------------------------------------------------------------------ glance

/**
 * The glance's pieces, in the order the strip draws them: what Claude is doing
 * first (it comes and goes with a reply), then a focus timer, then the
 * repository. A feature's piece goes by one of these ids.
 */
export const PART_ORDER = ['activity', 'focus', 'git', 'ci'] as const
export type PartId = (typeof PART_ORDER)[number]

/** Between two pieces of the glance. */
export const PART_GAP = '  '

const glance = atom({ plugin: 'sakura-desk', key: 'glance' } as const, null, { shape: 'glance-1' })

/**
 * Sets a feature's piece of the glance (null or '' takes it away). Writes only
 * when it changes, so the strip redraws only then. Never from a drawing.
 */
export async function setPart($: EngineInterface, id: PartId, text: string | null): Promise<void> {
  const last = await read($, glance)
  const parts = { ...(last?.parts ?? {}) }

  if ((parts[id] ?? '') === (text ?? '')) {
    return
  }

  if (text === null || text === '') {
    delete parts[id]
  } else {
    parts[id] = text
  }

  await update($, glance, () => (Object.keys(parts).length === 0 ? null : { parts }))
}

/** The glance's words as the strip draws them: the pieces in order, apart. */
export function glanceText(parts: Readonly<Record<string, string>> | undefined): string {
  return PART_ORDER.map(id => parts?.[id])
    .filter((text): text is string => text !== undefined && text !== '')
    .join(PART_GAP)
}
