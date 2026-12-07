import type { EngineInterface } from 'claude-code'

import { applySettings, settingsNow } from './core'
import type { Settings } from './spotify'

// `/sp band|controls|join|hint on|off` and `/sp settings`: the mod's four
// settings from inside the app. The desktop app has no `/plugin` config menu,
// so this is where they change there; the terminal can use either. Each change
// is written to the app's settings (so it lasts) and applied at once.

const PLUGIN = 'sakura-spotify'

/** Each `/sp` word for a setting, and the setting (plugin.json `userConfig`) it changes. */
export const SETTING_FIELDS = {
  band: 'band',
  controls: 'controls',
  join: 'joinStrip',
  hint: 'signInHint',
} as const satisfies Record<string, keyof Settings>

export type SettingWord = keyof typeof SETTING_FIELDS

const WORDS = Object.keys(SETTING_FIELDS) as SettingWord[]

/** The `/sp` words this feature answers, all of which work while signed out. */
export const SETTINGS_VERBS: readonly string[] = [...WORDS, 'settings']

export type SettingsAsk =
  | { kind: 'list' }
  | { kind: 'show'; word: SettingWord }
  | { kind: 'set'; word: SettingWord; value: boolean }
  | { kind: 'help'; problem: string }

const ON = new Set(['on', 'true', 'yes'])
const OFF = new Set(['off', 'false', 'no'])

function isSettingWord(verb: string): verb is SettingWord {
  return (WORDS as string[]).includes(verb)
}

/** Reads `/sp <verb> <words…>` for a settings word; `verb` is lowercased already. */
export function parseSettingWords(verb: string, words: readonly string[]): SettingsAsk {
  const [value, ...rest] = words.map(word => word.toLowerCase())

  if (verb === 'settings') {
    return value === undefined ? { kind: 'list' } : { kind: 'help', problem: 'settings takes nothing after it' }
  }

  if (!isSettingWord(verb)) {
    return { kind: 'help', problem: `“${verb}” isn’t a setting` }
  }

  if (value === undefined) {
    return { kind: 'show', word: verb }
  }

  if (rest.length === 0 && ON.has(value)) {
    return { kind: 'set', word: verb, value: true }
  }

  if (rest.length === 0 && OFF.has(value)) {
    return { kind: 'set', word: verb, value: false }
  }

  return { kind: 'help', problem: `${verb} is on or off` }
}

const onOff = (value: boolean) => (value ? 'on' : 'off')

/** What each setting does, on and off, in the mod's voice. */
const MEANS: Record<SettingWord, { on: string; off: string }> = {
  band: {
    on: 'the song drifts by above the prompt',
    off: 'the song still sails in the sakura scene',
  },
  controls: {
    on: 'pause, skip, like and volume open on hover',
    off: 'the song shows without its hover row',
  },
  join: {
    on: 'the song joins the sakura strip when it’s up',
    off: 'the song keeps a row of its own',
  },
  hint: {
    on: 'the band shows /spotify-login while signed out',
    off: 'nothing shows until you sign in',
  },
}

/** The line once a setting is changed: what it means now, and how to undo it when off. */
export function settingLine(word: SettingWord, value: boolean): string {
  const undo = value ? '' : `; /sp ${word} on brings it back`

  return `♪ ${word} ${onOff(value)}: ${value ? MEANS[word].on : MEANS[word].off}${undo}`
}

/** The line when the change holds for this session but the app didn’t keep it. */
export function notKeptLine(word: SettingWord, value: boolean, why: string): string {
  return `♪ ${word} ${onOff(value)} for this session only: the app didn’t keep it (${why})`
}

/** `/sp <word>` alone: where the setting stands, and the word that flips it. */
export function settingShown(word: SettingWord, value: boolean): string {
  return `♪ ${word} is ${onOff(value)}: ${value ? MEANS[word].on : MEANS[word].off}; /sp ${word} ${onOff(!value)} turns it ${onOff(!value)}`
}

/** `/sp settings`: the four, their values, and how to change them. */
export function settingsList(settings: Settings): string {
  const width = Math.max(...WORDS.map(word => word.length))

  return [
    '♪ Spotify settings · change one with /sp <name> on|off',
    ...WORDS.map(word => {
      const value = settings[SETTING_FIELDS[word]]

      return `   ${word.padEnd(width)}  ${onOff(value).padEnd(3)}  ${value ? MEANS[word].on : MEANS[word].off}`
    }),
  ].join('\n')
}

export function settingsHelp(problem: string): string {
  return `♪ ${problem}. /sp settings lists them; /sp ${WORDS.join(' | ')} on|off changes one`
}

/**
 * Writes one setting to the app's settings, as if changed in the config menu.
 * Answers 'kept', 'locked' (the organization set it), or why the app refused.
 */
async function keep($: EngineInterface, field: keyof Settings, value: boolean): Promise<'kept' | 'locked' | { why: string }> {
  try {
    const rows = await $.config.list()
    const row =
      rows.find(one => one.key === `${PLUGIN}.${field}`) ??
      rows.find(one => one.provider.plugin === PLUGIN && one.key.endsWith(`.${field}`))

    if (row === undefined) {
      return { why: 'it has no row for this setting' }
    }

    if (row.isLocked) {
      return 'locked'
    }

    const done = await $.config.set({ key: row.key, value })

    return done.deny === undefined ? 'kept' : { why: done.deny }
  } catch (error) {
    return { why: error instanceof Error ? error.message : String(error) }
  }
}

/** Answers a `/sp` settings word with its one line (`/sp settings`: a short list). */
export async function spSettings($: EngineInterface, verb: string, words: readonly string[]): Promise<string> {
  const asked = parseSettingWords(verb, words)

  switch (asked.kind) {
    case 'list':
      return settingsList(settingsNow())
    case 'help':
      return settingsHelp(asked.problem)
    case 'show':
      return settingShown(asked.word, settingsNow()[SETTING_FIELDS[asked.word]])
    case 'set': {
      const field = SETTING_FIELDS[asked.word]
      const kept = await keep($, field, asked.value)

      // A setting the organization set stays as it is.
      if (kept === 'locked') {
        return `♪ ${asked.word} is set by your organization, so it stays ${onOff(settingsNow()[field])}`
      }

      // Applied here at once too, should the app not load the module again, and
      // the band redrawn. (Redrawn here, not through applySettings' optional `$`:
      // the engine refuses `$?.` at a call site once a `$` reaches it.)
      applySettings({ ...settingsNow(), [field]: asked.value })
      $.ui.invalidate('ui.render')

      return kept === 'kept' ? settingLine(asked.word, asked.value) : notKeptLine(asked.word, asked.value, kept.why)
    }
  }
}
