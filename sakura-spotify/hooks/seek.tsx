import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Playback } from '../types'

import type { BandContext, Outcome } from './core'
import { quickLine, send } from './core'

// Moving within the music: ⏮ back one song, before ⏸ in the band's hover
// controls, and `/sp prev`. Spotify's `POST /me/player/previous` (Premium,
// `user-modify-playback-state`).

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
// core.ts's SIGNED_OUT, spelled out: core loads this module through
// features.tsx, so its consts are not yet set while this file's atoms are made.
const playback = atom(
  { plugin: 'sakura-spotify', key: 'playback' } as const,
  { status: 'signed-out', canControl: true } as Playback,
  { shape: 'playback-1' },
)

/** Back one song. Toasts what went wrong unless `quiet` (`/sp` says it instead). */
export async function previous($: EngineInterface, quiet = false): Promise<Outcome> {
  const { outcome } = await send($, 'POST', 'me/player/previous', { quiet })

  return outcome
}

/** Whether a song is loaded (playing or paused), for `/sp`. */
async function hasSong($: EngineInterface): Promise<boolean> {
  const pb = await read($, playback)

  return (await read($, song)) !== null && (pb.status === 'playing' || pb.status === 'paused')
}

/** `/sp prev` (or `back`, `previous`): one short line. */
export async function spPrev($: EngineInterface, verb: string, words: string[]): Promise<string> {
  if (words.length > 0) {
    return `♪ ${verb} takes nothing after it: /sp ${verb}`
  }

  if (!(await hasSong($))) {
    return quickLine('nothing-playing', '')
  }

  return quickLine(await previous($, true), '♪ back one song')
}

/** ⏮ for the controls row, before ⏸: only where playback controls work. */
export async function prevPiece($: EngineInterface, ctx: BandContext) {
  if (!ctx.canPlay) {
    return null
  }

  const { Box, Button, Text } = $.ui.resolve(ctx.e)

  return (
    <Box key="prev-piece" flexDirection="row">
      <Button key="prev" plain label="⏮" onPress={() => previous($)} />
      <Text> </Text>
    </Box>
  )
}
