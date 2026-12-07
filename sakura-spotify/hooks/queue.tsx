import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Track, UpNext } from '../types'

import type { BandContext, PlayerLook } from './core'
import { dropAccess, quickLine, send } from './core'
import { API } from './spotify'

// Up next: what Spotify will play after the song, read once per song from
// `GET /me/player/queue`, shown as one dim line above the hover controls and
// kept in the `queue` state for the side panel. And `/sp queue <song>`, which
// searches Spotify and adds the best match to the queue.

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const queue = atom({ plugin: 'sakura-spotify', key: 'queue' } as const, null, { shape: 'queue-1' })

/** How many of the queue's items are kept: the queue answer can run to twenty or more. */
export const UP_NEXT_COUNT = 5

/** Search results asked for: all Spotify gives (0 to 10 since February 2026), to pick the best from. */
export const SEARCH_LIMIT = 10

/** How many `/sp queue` lists. */
export const LIST_COUNT = 5

/** The song the queue was last asked for (in this copy of the module), so each song asks once. */
let askedFor: string | undefined

// ------------------------------------------------------------- parsing

type Image = { url?: unknown; width?: unknown; height?: unknown }

/** The smallest picture's address among Spotify's images (widest first, sizes sometimes null). */
export function smallestImage(images: unknown): string | undefined {
  if (!Array.isArray(images)) {
    return undefined
  }

  let best: { url: string; size: number } | undefined

  for (const image of images as Image[]) {
    if (typeof image?.url !== 'string' || image.url === '') {
      continue
    }

    const size = typeof image.width === 'number' ? image.width : Number.POSITIVE_INFINITY

    // `<=`: among unknown sizes the last is taken, as Spotify lists the widest first.
    if (best === undefined || size <= best.size) {
      best = { url: image.url, size }
    }
  }

  return best?.url
}

type Item = {
  type?: unknown
  uri?: unknown
  name?: unknown
  duration_ms?: unknown
  artists?: { name?: unknown }[]
  album?: { images?: unknown }
  show?: { name?: unknown; images?: unknown }
  images?: unknown
}

/** A track or episode object from Spotify as a Track; null for what can't be named or played. */
export function trackOf(value: unknown): Track | null {
  if (value === null || typeof value !== 'object') {
    return null
  }

  const item = value as Item

  if (typeof item.uri !== 'string' || item.uri === '' || typeof item.name !== 'string') {
    return null
  }

  const isEpisode = item.type === 'episode' || item.uri.startsWith('spotify:episode:')
  const artist = isEpisode
    ? typeof item.show?.name === 'string'
      ? item.show.name
      : ''
    : (item.artists ?? [])
        .map(one => (typeof one?.name === 'string' ? one.name : ''))
        .filter(Boolean)
        .join(', ')
  const art = isEpisode ? (smallestImage(item.show?.images) ?? smallestImage(item.images)) : smallestImage(item.album?.images)

  return {
    uri: item.uri,
    title: item.name,
    artist,
    kind: isEpisode ? 'episode' : 'track',
    durationMs: typeof item.duration_ms === 'number' ? item.duration_ms : 0,
    ...(art === undefined ? {} : { art }),
  }
}

/**
 * The queue endpoint's answer as up next for `forSong`: the next `count`,
 * soonest first. Null where the answer holds no queue to read.
 */
export function parseQueue(text: string, forSong: string, at: number, count = UP_NEXT_COUNT): UpNext | null {
  let body: { queue?: unknown }

  try {
    body = JSON.parse(text) as typeof body
  } catch {
    return null
  }

  if (body === null || typeof body !== 'object' || !Array.isArray(body.queue)) {
    return null
  }

  const items: Track[] = []

  for (const value of body.queue) {
    const track = trackOf(value)

    if (track !== null) {
      items.push(track)
    }

    if (items.length >= count) {
      break
    }
  }

  return { forSong, items, at }
}

/** Shorthand people type, read as the word it stands for, on both sides of a match. */
const SHORTHAND: Readonly<Record<string, string>> = {
  u: 'you',
  ya: 'you',
  ur: 'your',
  r: 'are',
  n: 'and',
  '&': 'and',
  luv: 'love',
  tho: 'though',
  cuz: 'because',
  coz: 'because',
  b4: 'before',
}

/**
 * The words of a title, an artist or what was typed, as a match compares
 * them: lowercase, accents and apostrophes gone (`I'm` is `im`, `Adéla` is
 * `adela`), other marks as spaces, shorthand read in full (`u` is `you`).
 */
export function wordsOf(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['`‘’]/g, '')
    .replace(/&/g, ' & ')
    .split(/[^\p{L}\p{N}&]+/u)
    .filter(Boolean)
    .map(word => SHORTHAND[word] ?? word)
}

/**
 * How well a track answers what was typed: mostly how many of the typed
 * words its title and artist hold, then how much of its title those words
 * cover, so `if you think im lovely` finds “if u think i'm lovely”, not a
 * song that only shares a word or two. An exact title counts most.
 */
export function matchScore(typed: readonly string[], track: Pick<Track, 'title' | 'artist'>): number {
  if (typed.length === 0) {
    return 0
  }

  const title = wordsOf(track.title)
  const named = new Set([...title, ...wordsOf(track.artist)])
  const found = typed.filter(word => named.has(word)).length
  const typedSet = new Set(typed)
  const covered = title.length === 0 ? 0 : title.filter(word => typedSet.has(word)).length / title.length
  const isExact = title.join(' ') === typed.join(' ')

  return (found / typed.length) * 2 + covered + (isExact ? 1 : 0)
}

/**
 * The best match from a track search: the track whose title and artist best
 * answer `typed` (Spotify's own order breaks ties), or Spotify's first where
 * nothing was typed to compare; null for none.
 */
export function parseSearch(text: string, typed = ''): Track | null {
  let items: unknown[]

  try {
    const body = JSON.parse(text) as { tracks?: { items?: unknown } }
    items = Array.isArray(body?.tracks?.items) ? (body.tracks.items as unknown[]) : []
  } catch {
    return null
  }

  const words = wordsOf(typed)
  let best: Track | null = null
  let bestScore = -1

  for (const value of items) {
    const track = trackOf(value)
    const score = track === null ? -1 : matchScore(words, track)

    // Strictly better only: an equal score keeps Spotify's earlier pick.
    if (track !== null && score > bestScore) {
      best = track
      bestScore = score
    }
  }

  return best
}

/** The search address for what was typed after `/sp queue`; null for nothing typed. */
export function searchPath(words: readonly string[]): string | null {
  const q = words.join(' ').trim()

  return q === '' ? null : `search?q=${encodeURIComponent(q)}&type=track&limit=${SEARCH_LIMIT}`
}

/** `Title — Artist`, or the title alone where there is no artist. */
export function nameOf(track: Pick<Track, 'title' | 'artist'>): string {
  return track.artist === '' ? track.title : `${track.title} — ${track.artist}`
}

/** The band's line for what plays next. */
export function upNextLine(next: Track): string {
  return `up next: ${nameOf(next)}`
}

/** What `/sp queue` alone answers: the next few, in short lines. */
export function queueList(upNext: UpNext | null, count = LIST_COUNT): string {
  if (upNext === null || upNext.items.length === 0) {
    return '♪ Nothing is queued after this song.'
  }

  return ['♪ up next', ...upNext.items.slice(0, count).map((track, i) => `  ${i + 1}. ${nameOf(track)}`)].join('\n')
}

// ---------------------------------------------------------------- state

/** Keeps the queue, writing only when it changed (the side panel redraws on a write). */
async function keepQueue($: EngineInterface, next: UpNext | null): Promise<void> {
  const last = await read($, queue)
  const same = (a: UpNext | null, b: UpNext | null) =>
    a === null || b === null ? a === b : a.forSong === b.forSong && JSON.stringify(a.items) === JSON.stringify(b.items)

  if (!same(last, next)) {
    await update($, queue, () => next)
  }
}

/**
 * Reads the queue for `forSong` with `token`, and keeps it. Answers whether
 * it may be asked again (offline, a stale token, Spotify busy): a refusal
 * isn't asked again for the same song.
 */
async function readQueue($: EngineInterface, forSong: string, token: string): Promise<boolean> {
  let res

  try {
    res = await $.http.fetch(`${API}/me/player/queue`, {
      headers: { authorization: `Bearer ${token}` },
      timeoutMs: 10_000,
    })
  } catch {
    return true
  }

  if (res.status === 401) {
    dropAccess()

    return true
  }

  if (res.status >= 500) {
    return true
  }

  const next = res.ok ? parseQueue(res.text, forSong, await $.clock.now()) : null
  const last = await read($, queue)

  // Unreadable or refused: drop a queue left from the song before, keep one already for this song.
  if (next !== null || (last !== null && last.forSong !== forSong)) {
    await keepQueue($, next)
  }

  return false
}

/** On each look at the player: reads the queue when the song is new to it (one request per song, never per poll). */
export async function readQueueOnce($: EngineInterface, look: PlayerLook): Promise<void> {
  const id = look.now.song.id
  const stored = await read($, queue)

  if (askedFor === id || stored?.forSong === id) {
    return
  }

  askedFor = id

  if (await readQueue($, id, look.token)) {
    // Not reached: a later look asks again.
    askedFor = undefined
  }
}

/** Reads the queue again now, for the song playing (after `/sp queue`). */
async function rereadQueue($: EngineInterface): Promise<void> {
  const now = await read($, song)

  if (now === null) {
    return
  }

  const { outcome, res } = await send($, 'GET', 'me/player/queue', { quiet: true, lookAgainMs: null })

  if (outcome === 'ok' && res !== undefined) {
    const next = parseQueue(res.text, now.id, await $.clock.now())

    if (next !== null) {
      askedFor = now.id
      await keepQueue($, next)
    }
  }
}

// ------------------------------------------------------------------ /sp

/** `/sp queue <song>`: searches, queues the best match. `/sp queue` alone lists the next few. */
export async function spQueue($: EngineInterface, words: readonly string[]): Promise<string> {
  const path = searchPath(words)

  if (path === null) {
    const found = await send($, 'GET', 'me/player/queue', { quiet: true, lookAgainMs: null })

    if (found.outcome !== 'ok' || found.res === undefined) {
      return quickLine(found.outcome, '')
    }

    const now = await read($, song)
    const listed = parseQueue(found.res.text, now?.id ?? '', await $.clock.now())

    if (now !== null && listed !== null) {
      askedFor = now.id
      await keepQueue($, listed)
    }

    return queueList(listed)
  }

  const search = await send($, 'GET', path, { quiet: true, lookAgainMs: null })

  if (search.outcome !== 'ok' || search.res === undefined) {
    return quickLine(search.outcome, '')
  }

  const best = parseSearch(search.res.text, words.join(' '))

  if (best === null) {
    return `♪ No song found for “${words.join(' ').trim()}”.`
  }

  const added = await send($, 'POST', `me/player/queue?uri=${encodeURIComponent(best.uri)}`, {
    quiet: true,
    lookAgainMs: null,
  })

  if (added.outcome === 'ok') {
    await rereadQueue($)
  }

  return quickLine(added.outcome, `♪ queued: ${nameOf(best)}`)
}

// ----------------------------------------------------------------- band

/** The hover line: what plays next, dim, under the song's words. Null when unknown or empty. */
export async function upNextPiece($: EngineInterface, ctx: BandContext): Promise<RenderNode | null> {
  const upNext = await read($, queue)
  const next = upNext !== null && upNext.forSong === ctx.now.id ? upNext.items[0] : undefined

  if (next === undefined) {
    return null
  }

  const { Box, Text } = $.ui.resolve(ctx.e)

  return (
    <Box key="up-next" flexDirection="row">
      <Text dimColor wrap="truncate-end">{`${' '.repeat(ctx.lead.length)}${upNextLine(next)}`}</Text>
    </Box>
  )
}
