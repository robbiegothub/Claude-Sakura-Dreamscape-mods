import type { EngineInterface } from 'claude-code'

import type { InputOf } from './core'
import { settingsNow } from './core'

// The done chime: one soft chime when a reply of the main conversation that
// ran over a minute completes, so a person who looked away knows to come
// back. Not on every reply: the sakura-hanami theme's sound (once the person
// turns it on in the desktop app) already rings its "done" cue each time, and
// the mod is never told whether that sound is on. So the chime keeps to the
// long replies, is its own sound (two small high glass bells, B5 then E6, at
// about -15 dBFS) rather than a second temple bell, and comes a moment after
// the end, so where the theme's low E4 bell also rings, the chime follows it
// as one phrase in the same key instead of striking on top of it.

/** The chime, a PCM WAV of the mod's own (made by sounds/make-chime.mjs). */
export const CHIME_ASSET = 'sounds/done-chime.wav'
/** A reply must run at least this long for the chime. */
export const CHIME_AFTER_MS = 60_000
/** How long after the end it rings: past the strike of the theme's done bell. */
export const CHIME_DELAY_MS = 1_200

/** Whether a turn's end earns the chime: the main loop's, answered, over a minute. */
export function isChimeTurn(e: InputOf<'turn.complete'>): boolean {
  return e.agentId === undefined && e.reason === 'answer' && e.durationMs >= CHIME_AFTER_MS
}

export function chimeTurnComplete($: EngineInterface, e: InputOf<'turn.complete'>): void {
  if (!settingsNow().chime || !isChimeTurn(e)) {
    return
  }

  $.clock.after(CHIME_DELAY_MS, () => {
    void playChime($)
  })
}

async function playChime($: EngineInterface): Promise<void> {
  // Turned off in the moment between: no sound.
  if (!settingsNow().chime) {
    return
  }

  try {
    await $.audio.play({ asset: CHIME_ASSET })
  } catch {
    // No player here (a Windows or Linux terminal): the chime is skipped.
  }
}
