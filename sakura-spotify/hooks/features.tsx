import type { EngineInterface, RenderNode } from 'claude-code'

import type { BandContext, BandSlot, On, PlayerLook } from './core'
import { checkLiked } from './like'

// The hub where each feature module plugs in. The engine follows `$` only into
// functions it can see in the source, so features are called here by name, not
// from lists of callbacks: each feature adds one line by its own marker at each
// point it uses, and nothing else in this file changes.
//
// The points:
// - featuresRegister: its hooks (`on(...)`), once per load
// - featuresOnPlayer: each look at the player that found a song (playing or paused)
// - featuresOnIdle: each look that found nothing playing (or the sign-in gone)
// - featuresSp: its `/sp` words; answer the line `/sp` shows, or undefined if not its word
// - featuresSpUsages: how `/sp help` lists its words
// - featuresSpSignedOut: its words that also work while signed out (settings)
// - featuresBand: its pieces for the band's hover controls (see BandSlot in core.ts)

// [import: settings]
import { SETTINGS_VERBS, spSettings } from './settings-words'

// [import: queue]
import { readQueueOnce, spQueue, upNextPiece } from './queue'

// [import: seek]
import { prevPiece, seekLine, spPrev, spSeek } from './seek'

// [import: soundtrack]
import { rememberSong, soundtrackSp } from './soundtrack'

// [import: devices]
import { devicePiece, deviceWords, noteDevice } from './devices'

// [import: panel-view]
import { panelCommand, registerPanel } from './panel'

// [import: panel-data]
import { panelDataOnIdle, panelDataOnPlayer } from './panel-data'

// [import: panel-art]
import { prefetchMissed } from './art'

// [import: more]

export function featuresRegister(on: On): void {
  void on

  // [register: settings]

  // [register: queue]

  // [register: seek]

  // [register: soundtrack]

  // [register: devices]

  // [register: panel-view]
  registerPanel(on)

  // [register: panel-data]

  // [register: panel-art]

  // [register: more]
}

export async function featuresOnPlayer($: EngineInterface, look: PlayerLook): Promise<void> {
  // Whether the song is liked, asked once per song.
  await checkLiked($, look.now.song, look.token)

  // [player: settings]

  // [player: queue]
  // What plays next, read once per song.
  await readQueueOnce($, look)

  // [player: seek]

  // [player: soundtrack]
  await rememberSong($, look)

  // [player: devices]
  await noteDevice($, look)

  // [player: panel-view]

  // [player: panel-data]
  await panelDataOnPlayer($, look)

  // [player: panel-art]
  // Pictures the side panel asked for and lacked (after a reload, a failed fetch).
  await prefetchMissed($)

  // [player: more]
}

/** Each look at the player that found nothing playing, or found the sign-in gone. */
export async function featuresOnIdle($: EngineInterface): Promise<void> {
  // The side panel's picture goes with the song.
  await panelDataOnIdle($)

  // [idle: more]
}

/** A feature's `/sp` word, `verb` lowercased; undefined when none claims it. */
export async function featuresSp($: EngineInterface, verb: string, words: string[]): Promise<string | undefined> {
  void $
  void words

  switch (verb) {
    // [sp: settings]
    case 'band':
    case 'controls':
    case 'join':
    case 'hint':
    case 'settings':
      return spSettings($, verb, words)

    // [sp: queue]
    case 'queue':
      return spQueue($, words)

    // [sp: seek]
    case 'prev':
    case 'back':
    case 'previous':
      return spPrev($, verb, words)
    case 'seek':
      return spSeek($, words)

    // [sp: soundtrack]
    case 'soundtrack':
      return soundtrackSp($, words)

    // [sp: devices]
    case 'device':
    case 'devices':
      return deviceWords($, words)

    // [sp: panel-view]
    case 'panel':
      return panelCommand($)

    // [sp: panel-data]

    // [sp: panel-art]

    // [sp: more]

    default:
      return undefined
  }
}

/** Whether a feature's word works while signed out (settings do). */
export function featuresSpSignedOut(verb: string): boolean {
  const words: string[] = [
    // [signed-out: settings]
    ...SETTINGS_VERBS,
  ]

  return words.includes(verb)
}

/** Whether `verb` is a feature's word, so /sp hands it on. */
export function isFeatureVerb(verb: string): boolean {
  const words: string[] = [
    // [verbs: settings]
    ...SETTINGS_VERBS,

    // [verbs: queue]
    'queue',

    // [verbs: seek]
    'prev',
    'back',
    'previous',
    'seek',

    // [verbs: soundtrack]
    'soundtrack',

    // [verbs: devices]
    'device',
    'devices',

    // [verbs: panel-view]
    'panel',

    // [verbs: panel-data]

    // [verbs: panel-art]

    // [verbs: more]
  ]

  return words.includes(verb)
}

/** How `/sp help` lists the features' words, after the core ones. */
export function featuresSpUsages(): string[] {
  return [
    // [usage: settings]
    'settings',

    // [usage: queue]
    'queue <song>',

    // [usage: seek]
    'prev',
    'seek m:ss',

    // [usage: soundtrack]
    'soundtrack (save [name])',

    // [usage: devices]
    'device [name]',

    // [usage: panel-view]
    'panel',

    // [usage: panel-data]

    // [usage: panel-art]

    // [usage: more]
  ]
}

/** The features' pieces for one slot of the band's hover controls, in order. */
export async function featuresBand($: EngineInterface, slot: BandSlot, ctx: BandContext): Promise<RenderNode[]> {
  const drawn: (RenderNode | null)[] = []

  void $
  void ctx

  if (slot === 'controls-start') {
    // [controls-start: seek]
    drawn.push(await prevPiece($, ctx))
    // [controls-start: more]
  }

  if (slot === 'controls-end') {
    // [controls-end: devices]
    drawn.push(await devicePiece($, ctx))
    // [controls-end: more]
  }

  if (slot === 'hover-line') {
    // [hover-line: queue]
    drawn.push(await upNextPiece($, ctx))

    // [hover-line: seek]
    drawn.push(await seekLine($, ctx))

    // [hover-line: more]
  }

  return drawn.filter((node): node is RenderNode => node !== null)
}
