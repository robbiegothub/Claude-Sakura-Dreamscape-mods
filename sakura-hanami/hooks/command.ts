import type { Stage } from '../types'

import type { Settings } from './settings'

// `/sakura`: the mod's settings and a preview, from inside the app. The
// desktop app's Code tab has no `/plugin` config menu, so this is where its
// options change there; the terminal can use either.

/** The on/off settings `/sakura <name> on|off` changes. */
export const SWITCHES = ['grain', 'bokeh', 'boat', 'strip', 'sound', 'greetings'] as const

export type Switch = (typeof SWITCHES)[number]

export type SakuraCommand =
  | { kind: 'status' }
  | { kind: 'set'; field: 'motion'; value: Settings['motion'] }
  | { kind: 'set'; field: Switch; value: boolean }
  | { kind: 'preview'; stage: Stage }
  | { kind: 'preview-off' }
  | { kind: 'help'; problem?: string }

/** The branch's stages by name, for `/sakura preview <name>`. */
export const STAGE_WORDS: Readonly<Record<string, Stage>> = {
  fresh: 0,
  buds: 1,
  opening: 2,
  bloom: 3,
  full: 3,
  falling: 4,
  bare: 5,
}

const ON = new Set(['on', 'true', 'yes'])
const OFF = new Set(['off', 'false', 'no'])

export function parseSakura(args: string): SakuraCommand {
  const [verb = '', value, ...rest] = args.trim().toLowerCase().split(/\s+/).filter(Boolean)

  if (rest.length > 0) {
    return { kind: 'help', problem: '/sakura takes one or two words' }
  }

  if (verb === '' || verb === 'status') {
    return value === undefined ? { kind: 'status' } : { kind: 'help', problem: `${verb} takes nothing after it` }
  }

  if (verb === 'still' || verb === 'gentle') {
    return value === undefined
      ? { kind: 'set', field: 'motion', value: verb }
      : { kind: 'help', problem: `${verb} takes nothing after it` }
  }

  if (verb === 'motion') {
    return value === 'still' || value === 'gentle'
      ? { kind: 'set', field: 'motion', value }
      : { kind: 'help', problem: 'motion is still or gentle' }
  }

  if ((SWITCHES as readonly string[]).includes(verb)) {
    const field = verb as Switch

    if (value !== undefined && ON.has(value)) {
      return { kind: 'set', field, value: true }
    }

    if (value !== undefined && OFF.has(value)) {
      return { kind: 'set', field, value: false }
    }

    return { kind: 'help', problem: `${verb} is on or off` }
  }

  if (verb === 'preview') {
    if (value === 'off' || value === 'stop' || value === 'end') {
      return { kind: 'preview-off' }
    }

    const stage = value === undefined ? undefined : /^[0-5]$/.test(value) ? (Number(value) as Stage) : STAGE_WORDS[value]

    return stage === undefined
      ? { kind: 'help', problem: 'preview takes fresh, buds, opening, bloom, falling, bare (or 0–5), or off' }
      : { kind: 'preview', stage }
  }

  return { kind: 'help', problem: `“${verb}” isn’t a /sakura command` }
}

export function sakuraHelp(problem?: string): string {
  return [
    `🌸 ${problem === undefined ? '' : `${problem}. `}/sakura shows the settings; change them with:`,
    '   /sakura still · gentle          motion',
    `   /sakura ${SWITCHES.join(' | ')} on|off`,
    '   /sakura preview bare            show the nearly-bare branch (and its 🧹 button) for 3 minutes; preview off ends it',
  ].join('\n')
}
