import type { EngineInterface } from 'claude-code'

import type { Outcome } from './core'
import { send } from './core'

// The side panel's data: recently played, the song's picture, and playing a
// song picked from a list. A stub until the panel-data feature fills it in.

/** Plays one song now, as picked from a list in the panel (needs Premium). */
export async function playTrack($: EngineInterface, uri: string): Promise<Outcome> {
  const { outcome } = await send($, 'PUT', 'me/player/play', { json: { uris: [uri] } })

  return outcome
}

/** Reads "recently played" again, for the panel (when it opens, and on a new song while open). */
export async function refreshRecent($: EngineInterface): Promise<void> {
  void $
}
