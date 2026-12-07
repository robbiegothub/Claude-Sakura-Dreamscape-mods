import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Playback } from '../types'

import type { BandContext, Outcome } from './core'
import { quickLine, send } from './core'
import { elapsedOf } from './spotify'

// Moving within the music: ⏮ back one song, before ⏸ in the band's hover
// controls, and `/sp prev`; a thin progress line above the controls whose
// every cell seeks to its part of the song, and `/sp seek`. Spotify's
// `POST /me/player/previous` and `PUT /me/player/seek?position_ms=…`
// (Premium, `user-modify-playback-state`).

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

// ------------------------------------------------------------------ seek

/** How many cells the progress line has in the terminal: each one a twentieth of the song. */
export const SEEK_CELLS = 20

/**
 * How many cells it has where a surface draws each Button natively (the
 * desktop app, and the editor and mobile apps): those draw wider than a cell,
 * so twenty ran past the band's edge. Ten keeps it about as wide as the
 * controls row beneath it.
 */
export const SEEK_CELLS_NATIVE = 10

/** The cell count for a surface: twenty in the terminal, ten where buttons draw wide. */
export function seekCellsFor(surface: string): number {
  return surface === 'terminal' ? SEEK_CELLS : SEEK_CELLS_NATIVE
}

/**
 * The line's glyphs: box-drawing lines, which the terminal and the desktop's
 * font both draw at an even height (the low block glyphs the desktop draws as
 * an underscore and a dot). Heavy and bright up to where the song is, light and
 * dim after, so it reads by brightness where the weights look alike.
 */
export const SEEK_PLAYED = '━'
export const SEEK_AHEAD = '─'

/** `1:02`, or `1:02:03` past an hour (a long episode): whole seconds, rounded down. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')

  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** Where cell `i` of `cells` seeks to: the start of its part of the song (cell 0, the top). */
export function cellPosition(i: number, durationMs: number, cells = SEEK_CELLS): number {
  return Math.round((i * durationMs) / cells)
}

/**
 * Whether cell `i` is lit: the song has reached the start of its part. The
 * cell the song is in and all before it light, so a pressed cell is the last lit.
 */
export function isCellLit(i: number, elapsedMs: number, durationMs: number, cells = SEEK_CELLS): boolean {
  return durationMs > 0 && elapsedMs >= cellPosition(i, durationMs, cells)
}

/** A place in the song as `/sp seek` takes it: a time, or a share of the song. */
export type SeekAsk = { ms: number } | { percent: number }

/**
 * Reads `/sp seek`'s place: `1:30` (or `1:02:03`), `90` (seconds), `50%`.
 * Null when it is none of these (a percent past 100 too).
 */
export function parseSeek(text: string): SeekAsk | null {
  const word = text.trim()
  const percent = /^(\d{1,3}(?:\.\d+)?)%$/.exec(word)

  if (percent !== null) {
    const value = Number(percent[1])

    return value <= 100 ? { percent: value } : null
  }

  if (/^\d+$/.test(word)) {
    return { ms: Number(word) * 1000 }
  }

  const clock = /^(?:(\d+):)?(\d+):([0-5]\d)$/.exec(word)

  if (clock === null) {
    return null
  }

  const [, hours = '0', minutes = '0', seconds = '0'] = clock

  // `1:75:00` is no time; minutes past 59 only without hours (`90:00`).
  if (clock[1] !== undefined && Number(minutes) > 59) {
    return null
  }

  return { ms: ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 }
}

/**
 * Where in a song of `durationMs` the ask lands, in ms; `past-end` beyond its
 * length (Spotify would skip to the next song), `unknown` for a share of a song
 * whose length isn't known. A time in a song of unknown length goes as asked.
 */
export function seekTarget(ask: SeekAsk, durationMs: number): number | 'past-end' | 'unknown' {
  if ('percent' in ask) {
    return durationMs > 0 ? Math.round((ask.percent / 100) * durationMs) : 'unknown'
  }

  return durationMs > 0 && ask.ms > durationMs ? 'past-end' : ask.ms
}

/** Moves to `ms` in the song. Toasts what went wrong unless `quiet` (`/sp` says it instead). */
export async function seekTo($: EngineInterface, ms: number, quiet = false): Promise<Outcome> {
  const { outcome } = await send($, 'PUT', `me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`, { quiet })

  return outcome
}

const SEEK_HELP = '♪ seek takes a place in the song: /sp seek 1:30, 90 (seconds) or 50%'

/** `/sp seek <m:ss | seconds | N%>`: one short line. */
export async function spSeek($: EngineInterface, words: string[]): Promise<string> {
  const ask = words.length === 1 ? parseSeek(words[0]!) : null

  if (ask === null) {
    return SEEK_HELP
  }

  const now = await read($, song)

  if (now === null || !(await hasSong($))) {
    return quickLine('nothing-playing', '')
  }

  const target = seekTarget(ask, now.durationMs)

  if (target === 'past-end') {
    return `♪ This one is only ${formatTime(now.durationMs)} long.`
  }

  if (target === 'unknown') {
    return '♪ This one’s length isn’t known: seek to a time, like /sp seek 1:30.'
  }

  return quickLine(await seekTo($, target, true), `♪ to ${formatTime(target)}`)
}

/**
 * The progress line, above the controls: a thin track, each cell seeking to
 * its part of the song, then `1:02 / 3:20`. Drawn where the song is when the
 * band draws (a new song, a pause, a seek): it doesn't tick, to keep the band
 * calm. Only where playback controls work and the song's length is known.
 */
export async function seekLine($: EngineInterface, ctx: BandContext) {
  const length = ctx.now.durationMs

  if (!ctx.canPlay || length <= 0) {
    return null
  }

  const { Box, Button, Text } = $.ui.resolve(ctx.e)
  const elapsed = elapsedOf(ctx.now, await $.clock.now())
  const count = seekCellsFor(ctx.e.surface)
  const cells = Array.from({ length: count }, (_, i) => i)

  return (
    <Box key="seek-line" flexDirection="row">
      <Text dimColor>{' '.repeat(ctx.lead.length)}</Text>
      {cells.map(i => {
        const isLit = isCellLit(i, elapsed, length, count)
        const at = cellPosition(i, length, count)

        return (
          <Button
            key={`seek-${i}`}
            plain
            label={isLit ? SEEK_PLAYED : SEEK_AHEAD}
            dimColor={!isLit}
            onPress={() => seekTo($, at)}
          />
        )
      })}
      <Text dimColor>{` ${formatTime(elapsed)} / ${formatTime(length)}`}</Text>
    </Box>
  )
}
