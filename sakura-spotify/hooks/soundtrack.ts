import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Track } from '../types'

import type { PlayerLook } from './core'

// The session soundtrack: the songs listened to during this Claude Code
// session, in order, each kept once it has really been heard (see
// isHeardEnough), so a song skipped after a few seconds stays out.

const soundtrack = atom({ plugin: 'sakura-spotify', key: 'soundtrack' } as const, [], { shape: 'soundtrack-1' })

/** How many songs the soundtrack keeps; the oldest go first. */
export const SOUNDTRACK_CAP = 200

/** A song counts once this much of it was heard, or half of it if shorter. */
export const HEARD_MS = 30_000

// ------------------------------------------------------------ pure parts

type Named = { name?: unknown }
type Image = { url?: unknown; width?: unknown }

/** The smallest picture's address among Spotify's images, when there is one. */
export function smallestArt(images: unknown): string | undefined {
  if (!Array.isArray(images)) {
    return undefined
  }

  let best: { url: string; width: number } | undefined

  for (const one of images as Image[]) {
    if (typeof one?.url !== 'string') {
      continue
    }

    const width = typeof one.width === 'number' ? one.width : Number.MAX_SAFE_INTEGER

    if (best === undefined || width < best.width) {
      best = { url: one.url, width }
    }
  }

  return best?.url
}

/** Whether a URI can go in a playlist: a Spotify track or episode, not a local file. */
export function isPlaylistable(uri: string): boolean {
  return /^spotify:(track|episode):[0-9A-Za-z]+$/.test(uri)
}

/**
 * The song in the player endpoint's JSON (`/me/player`) as a Track, or null
 * for nothing, an ad, or a local file (which can't go in a playlist).
 */
export function trackOfPlayer(text: string): Track | null {
  let body: {
    currently_playing_type?: unknown
    item?: {
      id?: unknown
      uri?: unknown
      name?: unknown
      is_local?: unknown
      duration_ms?: unknown
      artists?: Named[]
      album?: { images?: unknown }
      images?: unknown
      show?: Named & { images?: unknown }
    } | null
  }

  try {
    body = JSON.parse(text) as typeof body
  } catch {
    return null
  }

  const item = body?.item

  if (item === null || item === undefined || typeof item.name !== 'string' || item.is_local === true) {
    return null
  }

  const kind = body.currently_playing_type === 'episode' ? 'episode' : 'track'
  const uri = typeof item.uri === 'string' ? item.uri : typeof item.id === 'string' ? `spotify:${kind}:${item.id}` : ''

  if (!isPlaylistable(uri)) {
    return null
  }

  const artist =
    kind === 'episode'
      ? typeof item.show?.name === 'string'
        ? item.show.name
        : ''
      : (item.artists ?? []).map(one => (typeof one?.name === 'string' ? one.name : '')).filter(Boolean).join(', ')
  const art = smallestArt(kind === 'episode' ? (item.images ?? item.show?.images) : item.album?.images)

  return {
    uri,
    title: item.name,
    artist,
    kind,
    durationMs: typeof item.duration_ms === 'number' ? item.duration_ms : 0,
    ...(art === undefined ? {} : { art }),
  }
}

/** The song being listened to now, and how much of it has been heard this session. */
export type Listening = {
  uri: string
  /** Heard so far, ms: the progress seen to move, never more than the time that passed. */
  heardMs: number
  /** Where it was, and when, at the last look. */
  progressMs: number
  at: number
  /** Already in the soundtrack: a replay of it right away doesn't add it again. */
  isKept: boolean
}

/**
 * One look's worth of listening. The same song: the progress it moved since
 * the last look, never more than the time that passed (a seek forward isn't
 * listening, a seek back or a repeat adds nothing). A new song: what it played
 * since the last look at the player, as it can only have started after it.
 */
export function listenStep(last: Listening | undefined, uri: string, progressMs: number, now: number): Listening {
  const since = last === undefined ? 0 : Math.max(0, now - last.at)

  if (last === undefined || last.uri !== uri) {
    return { uri, heardMs: Math.min(Math.max(0, progressMs), since), progressMs, at: now, isKept: false }
  }

  const moved = Math.max(0, Math.min(progressMs - last.progressMs, since + 2_000))

  return { ...last, heardMs: last.heardMs + moved, progressMs, at: now }
}

/** Heard enough to count: 30 s, or half the song if that comes first. */
export function isHeardEnough(heardMs: number, durationMs: number): boolean {
  const needed = durationMs > 0 ? Math.min(HEARD_MS, durationMs / 2) : HEARD_MS

  return heardMs >= needed
}

/** The soundtrack with `track` added last: not twice in a row, and at most `cap` songs. */
export function withTrack(list: readonly Track[], track: Track, cap = SOUNDTRACK_CAP): Track[] {
  if (list.at(-1)?.uri === track.uri) {
    return [...list]
  }

  return [...list, track].slice(-cap)
}

// ------------------------------------------------------------ remembering

let listening: Listening | undefined

/** Each look at the player: counts what was heard, and keeps the song once it was heard enough. */
export async function rememberSong($: EngineInterface, look: PlayerLook): Promise<void> {
  const track = trackOfPlayer(look.text)
  const now = await $.clock.now()

  if (track === null) {
    // A local file: never kept, but the song after it still counts from this look.
    listening = { uri: '', heardMs: 0, progressMs: 0, at: now, isKept: true }

    return
  }

  const next = listenStep(listening, track.uri, look.now.song.progressMs, now)
  listening = next

  if (!next.isKept && isHeardEnough(next.heardMs, track.durationMs)) {
    listening = { ...next, isKept: true }
    await update($, soundtrack, list => withTrack(list, track))
  }
}

// ---------------------------------------------------------------- /sp words

/** "Title — Artist", cut short for a line. */
export function shortName(track: Track, max = 40): string {
  const full = track.artist === '' ? track.title : `${track.title} — ${track.artist}`

  return full.length > max ? `${full.slice(0, max - 1).trimEnd()}…` : full
}

/** "1 song", "14 songs". */
export function songCount(n: number): string {
  return `${n} ${n === 1 ? 'song' : 'songs'}`
}

/** What `/sp soundtrack` says: how many songs, the last few (newest first). */
export function soundtrackLine(list: readonly Track[]): string {
  if (list.length === 0) {
    return '♪ No songs in this session’s soundtrack yet: a song joins it after 30 s of listening.'
  }

  const lately = list.slice(-3).reverse().map(one => shortName(one)).join(' · ')

  return `♪ ${songCount(list.length)} this session, lately: ${lately}`
}

/** `/sp soundtrack …`: the words after `soundtrack`. */
export async function soundtrackSp($: EngineInterface, words: string[]): Promise<string> {
  const list = await read($, soundtrack)

  if (words.length > 0) {
    return '♪ Try /sp soundtrack'
  }

  return soundtrackLine(list)
}
