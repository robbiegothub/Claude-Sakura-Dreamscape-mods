import type { EngineInterface } from 'claude-code'

import type { Settings } from './core'
import { applySettings, settingsNow } from './core'

// `/desk git|ci|activity|chime|focus|join on|off` and `/desk settings`: the
// mod's settings from inside the app. The desktop app has no `/plugin` config
// menu, so this is where they change there; the terminal can use either. Each
// change is written to the app's settings (so it lasts) and applied at once.

const PLUGIN = 'sakura-desk'

/** Each `/desk` word for a setting, and the setting (plugin.json `userConfig`) it changes. */
export const SETTING_FIELDS = {
  git: 'git',
  ci: 'ci',
  activity: 'activity',
  chime: 'chime',
  focus: 'focus',
  join: 'joinStrip',
} as const satisfies Record<string, keyof Settings>

export type SettingWord = keyof typeof SETTING_FIELDS

const WORDS = Object.keys(SETTING_FIELDS) as SettingWord[]

/** The `/desk` words for settings. */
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

/** Reads `/desk <verb> <words…>` for a settings word; `verb` is lowercased already. */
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
  git: { on: 'the branch and its changes show in the strip', off: 'no git glance' },
  ci: { on: 'the pull request’s checks show beside the branch', off: 'no checks glance, and gh is never asked' },
  activity: { on: 'the tool at work shows while Claude replies', off: 'nothing shows while Claude replies' },
  chime: { on: 'a soft chime when a long reply is done', off: 'no chime' },
  focus: { on: 'a running /focus timer shows in the strip', off: 'the timer runs unseen; it still chimes' },
  join: { on: 'the glance joins the sakura strip when it’s up', off: 'the glance keeps a row of its own' },
}

/** The line once a setting is changed: what it means now, and how to undo it when off. */
export function settingLine(word: SettingWord, value: boolean): string {
  const undo = value ? '' : `; /desk ${word} on brings it back`

  return `🌸 ${word} ${onOff(value)}: ${value ? MEANS[word].on : MEANS[word].off}${undo}`
}

/** The line when the change holds for this session but the app didn’t keep it. */
export function notKeptLine(word: SettingWord, value: boolean, why: string): string {
  return `🌸 ${word} ${onOff(value)} for this session only: the app didn’t keep it (${why})`
}

/** `/desk <word>` alone: where the setting stands, and the word that flips it. */
export function settingShown(word: SettingWord, value: boolean): string {
  return `🌸 ${word} is ${onOff(value)}: ${value ? MEANS[word].on : MEANS[word].off}; /desk ${word} ${onOff(!value)} turns it ${onOff(!value)}`
}

/** `/desk settings`: the four, their values, and how to change them. */
export function settingsList(settings: Settings): string {
  const width = Math.max(...WORDS.map(word => word.length))

  return [
    '🌸 desk settings · change one with /desk <name> on|off',
    ...WORDS.map(word => {
      const value = settings[SETTING_FIELDS[word]]

      return `   ${word.padEnd(width)}  ${onOff(value).padEnd(3)}  ${value ? MEANS[word].on : MEANS[word].off}`
    }),
  ].join('\n')
}

export function settingsHelp(problem: string): string {
  return `🌸 ${problem}. /desk settings lists them; /desk ${WORDS.join(' | ')} on|off changes one`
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

/** Answers a `/desk` settings word with its one line (`/desk settings`: a short list). */
export async function deskSettings($: EngineInterface, verb: string, words: readonly string[]): Promise<string> {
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
        return `🌸 ${asked.word} is set by your organization, so it stays ${onOff(settingsNow()[field])}`
      }

      // Applied here at once too, should the app not load the module again, and
      // the strip redrawn.
      applySettings({ ...settingsNow(), [field]: asked.value })
      $.ui.invalidate('ui.render')

      return kept === 'kept' ? settingLine(asked.word, asked.value) : notKeptLine(asked.word, asked.value, kept.why)
    }
  }
}
