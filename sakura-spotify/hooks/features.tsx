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
// - featuresSp: its `/sp` words; answer the line `/sp` shows, or undefined if not its word
// - featuresSpUsages: how `/sp help` lists its words
// - featuresSpSignedOut: its words that also work while signed out (settings)
// - featuresBand: its pieces for the band's hover controls (see BandSlot in core.ts)

// [import: settings]

// [import: queue]

// [import: seek]
import { prevPiece, seekLine, spPrev, spSeek } from './seek'

// [import: soundtrack]

// [import: devices]

// [import: panel-view]

// [import: panel-data]

// [import: panel-art]

// [import: more]

export function featuresRegister(on: On): void {
  void on

  // [register: settings]

  // [register: queue]

  // [register: seek]

  // [register: soundtrack]

  // [register: devices]

  // [register: panel-view]

  // [register: panel-data]

  // [register: panel-art]

  // [register: more]
}

export async function featuresOnPlayer($: EngineInterface, look: PlayerLook): Promise<void> {
  // Whether the song is liked, asked once per song.
  await checkLiked($, look.now.song, look.token)

  // [player: settings]

  // [player: queue]

  // [player: seek]

  // [player: soundtrack]

  // [player: devices]

  // [player: panel-view]

  // [player: panel-data]

  // [player: panel-art]

  // [player: more]
}

/** A feature's `/sp` word, `verb` lowercased; undefined when none claims it. */
export async function featuresSp($: EngineInterface, verb: string, words: string[]): Promise<string | undefined> {
  void $
  void words

  switch (verb) {
    // [sp: settings]

    // [sp: queue]

    // [sp: seek]
    case 'prev':
    case 'back':
    case 'previous':
      return spPrev($, verb, words)
    case 'seek':
      return spSeek($, words)

    // [sp: soundtrack]

    // [sp: devices]

    // [sp: panel-view]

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
  ]

  return words.includes(verb)
}

/** Whether `verb` is a feature's word, so /sp hands it on. */
export function isFeatureVerb(verb: string): boolean {
  const words: string[] = [
    // [verbs: settings]

    // [verbs: queue]

    // [verbs: seek]
    'prev',
    'back',
    'previous',
    'seek',

    // [verbs: soundtrack]

    // [verbs: devices]

    // [verbs: panel-view]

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

    // [usage: queue]

    // [usage: seek]
    'prev',
    'seek m:ss',

    // [usage: soundtrack]

    // [usage: devices]

    // [usage: panel-view]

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
    // [controls-end: more]
  }

  if (slot === 'hover-line') {
    // [hover-line: queue]

    // [hover-line: seek]
    drawn.push(await seekLine($, ctx))

    // [hover-line: more]
  }

  return drawn.filter((node): node is RenderNode => node !== null)
}
