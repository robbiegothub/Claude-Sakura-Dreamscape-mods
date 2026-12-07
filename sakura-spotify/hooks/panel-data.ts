import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Played } from '../types'

import type { Outcome, PlayerLook } from './core'
import { hasScope, send } from './core'
import { RECENT_SCOPE } from './spotify'
import { prefetchArt } from './art'

// The side panel's data: recently played, the song's picture, and playing a
// song picked from a list. The panel (panel.tsx) draws from the `recent` and
// `nowArt` state keys; this file is the only one that writes them.
//
// Recently played is read when the panel asks (it opens), and from then on
// once per new song, a few seconds after the song changes: never with each
// poll. The song's picture comes from the player answer each look already
// fetches, so it costs no request of its own.

// Each file that reads or writes state declares its own atoms (same plugin, key and shape tag).
const recent = atom({ plugin: 'sakura-spotify', key: 'recent' } as const, null, { shape: 'recent-1' })
const nowArt = atom({ plugin: 'sakura-spotify', key: 'nowArt' } as const, null, { shape: 'now-art-1' })

/** How many recently played songs the panel lists. */
export const RECENT_LIMIT = 10
/** The smallest picture, in pixels, the panel's song picture is drawn from. */
export const NOW_ART_MIN_PX = 120
/**
 * How long after a new song to read recently played: Spotify adds the song
 * that just finished a moment after the next one starts.
 */
export const RECENT_AFTER_SONG_MS = 5_000

// Module memory (a reload starts it over; the state keys stay).
/** The panel has asked for recently played: from then on it follows the songs. */
let isWanted = false
/** The song recently played was last read for (or is planned to be read for). */
let recentFor: string | undefined
/** The song the last look saw. */
let seenSong: string | undefined
/** A read in flight, so two never overlap. */
let isReading = false
/** The planned read after a new song. */
let planned: { cancel: () => void } | undefined
/** The picture last handed to prefetchArt. */
let fetchedArt: string | null = null

// ---------------------------------------------------------------- parsers

type Image = { url?: unknown; width?: unknown; height?: unknown }
type Named = { name?: unknown }

/** A picture's size: its larger side, or undefined when Spotify gives none. */
function sizeOf(image: Image): number | undefined {
  const sides = [image.width, image.height].filter((side): side is number => typeof side === 'number' && side > 0)

  return sides.length === 0 ? undefined : Math.max(...sides)
}

/** The pictures in a Spotify `images` array that have an address. */
function imagesOf(images: unknown): { url: string; size: number | undefined }[] {
  if (!Array.isArray(images)) {
    return []
  }

  return (images as Image[])
    .filter(image => image !== null && typeof image === 'object' && typeof image.url === 'string' && image.url !== '')
    .map(image => ({ url: image.url as string, size: sizeOf(image) }))
}

/**
 * From an `images` array, the smallest picture at least `minPx` on its larger
 * side; else the largest there is. Without sizes, Spotify's order holds
 * (widest first): the first. `minPx` 0 takes the smallest of all.
 */
export function pickImage(images: unknown, minPx: number): string | undefined {
  const all = imagesOf(images)

  if (all.length === 0) {
    return undefined
  }

  const sized = all.filter((one): one is { url: string; size: number } => one.size !== undefined)

  if (sized.length === 0) {
    return minPx > 0 ? all[0]?.url : all[all.length - 1]?.url
  }

  const bigEnough = sized.filter(one => one.size >= minPx).sort((a, b) => a.size - b.size)

  if (bigEnough.length > 0) {
    return bigEnough[0]?.url
  }

  return [...sized].sort((a, b) => b.size - a.size)[0]?.url
}

/**
 * The picture for a player or recently-played item: a track's album
 * pictures, an episode's own (else its show's). The smallest at least
 * `minPx`, else the largest; null when it has none (a local file, an ad).
 */
export function pictureOf(item: unknown, minPx: number): string | null {
  if (item === null || typeof item !== 'object') {
    return null
  }

  const it = item as { album?: { images?: unknown } | null; images?: unknown; show?: { images?: unknown } | null }

  return pickImage(it.album?.images, minPx) ?? pickImage(it.images, minPx) ?? pickImage(it.show?.images, minPx) ?? null
}

/** The song's picture from the player endpoint's JSON (`/me/player`); null with nothing playing. */
export function nowPictureOf(text: string, minPx: number = NOW_ART_MIN_PX): string | null {
  try {
    const body = JSON.parse(text) as { item?: unknown } | null

    return pictureOf(body?.item, minPx)
  } catch {
    return null
  }
}

const PLAYABLE = /^spotify:(track|episode):[0-9A-Za-z]+$/

/**
 * What recently played (`/me/player/recently-played`) answered, as the panel
 * lists it: newest first, local files left out, each with its smallest
 * picture. Null when the answer can't be read.
 */
export function parseRecent(text: string): Played[] | null {
  let body: { items?: unknown } | null

  try {
    body = JSON.parse(text) as typeof body
  } catch {
    return null
  }

  if (body === null || typeof body !== 'object' || !Array.isArray(body.items)) {
    return null
  }

  const played: Played[] = []

  for (const entry of body.items as { track?: unknown; played_at?: unknown }[]) {
    const track = (entry?.track ?? null) as {
      uri?: unknown
      name?: unknown
      type?: unknown
      is_local?: unknown
      duration_ms?: unknown
      artists?: Named[]
      show?: Named | null
    } | null
    const playedAt = typeof entry?.played_at === 'string' ? Date.parse(entry.played_at) : NaN

    if (track === null || typeof track !== 'object' || track.is_local === true || Number.isNaN(playedAt)) {
      continue
    }

    if (typeof track.uri !== 'string' || !PLAYABLE.test(track.uri) || typeof track.name !== 'string') {
      continue
    }

    const kind = track.uri.startsWith('spotify:episode:') ? 'episode' : 'track'
    const artist =
      kind === 'episode'
        ? typeof track.show?.name === 'string'
          ? track.show.name
          : ''
        : (Array.isArray(track.artists) ? track.artists : [])
            .map(one => (typeof one?.name === 'string' ? one.name : ''))
            .filter(Boolean)
            .join(', ')
    const art = pictureOf(track, 0)

    played.push({
      uri: track.uri,
      title: track.name,
      artist,
      kind,
      durationMs: typeof track.duration_ms === 'number' ? track.duration_ms : 0,
      ...(art === null ? {} : { art }),
      playedAt,
    })
  }

  return played.sort((a, b) => b.playedAt - a.playedAt)
}

// ----------------------------------------------------------------- actions

/** Plays one song now, as picked from a list in the panel (needs Premium). */
export async function playTrack($: EngineInterface, uri: string): Promise<Outcome> {
  if (!PLAYABLE.test(uri)) {
    $.ui.toast('♪ That one can’t be played from here (a local file).')

    return { error: 'not a Spotify track or episode' }
  }

  const { outcome } = await send($, 'PUT', 'me/player/play', { json: { uris: [uri] } })

  return outcome
}

/**
 * Reads recently played again, for the panel: when it opens, and (once it
 * has) a few seconds after each new song. Leaves `recent` as it is when the
 * sign-in lacks the permission (from before the panel; /spotify-login asks
 * for it), or when Spotify can't be reached or refuses.
 */
export async function refreshRecent($: EngineInterface): Promise<void> {
  isWanted = true
  recentFor = seenSong
  // Read now in place of one planned for a new song.
  planned?.cancel()
  planned = undefined

  if (isReading || (await hasScope($, RECENT_SCOPE)) === false) {
    return
  }

  isReading = true

  try {
    const { outcome, res } = await send($, 'GET', `me/player/recently-played?limit=${RECENT_LIMIT}`, {
      quiet: true,
      lookAgainMs: null,
    })
    const list = outcome === 'ok' && res !== undefined ? parseRecent(res.text) : null

    if (list !== null && JSON.stringify(await read($, recent)) !== JSON.stringify(list)) {
      await update($, recent, () => list)
    }
  } finally {
    isReading = false
  }
}

/** Whether the panel has asked for recently played (it follows the songs from then on). */
export function isRecentWanted(): boolean {
  return isWanted
}

/** Starts over, as after a reload: the panel not yet asked, no read planned. */
export function forgetPanelData(): void {
  planned?.cancel()
  planned = undefined
  isWanted = false
  isReading = false
  recentFor = undefined
  seenSong = undefined
  fetchedArt = null
}

/** Writes the song's picture when it changed, and starts fetching it. */
export async function setNowArt($: EngineInterface, url: string | null): Promise<void> {
  if ((await read($, nowArt)) !== url) {
    await update($, nowArt, () => url)
  }

  if (url !== fetchedArt) {
    fetchedArt = url

    // Fetched alongside, so a slow picture never holds up the look at the player.
    if (url !== null) {
      void prefetchArt($, url).catch((error: unknown) => {
        $.ui.log(`sakura-spotify: ${String(error)}`)
      })
    }
  }
}

/**
 * Each look at the player: the song's picture, from the answer already in
 * hand; and, once the panel has asked, recently played again for a new song.
 */
export async function panelDataOnPlayer($: EngineInterface, look: PlayerLook): Promise<void> {
  await setNowArt($, nowPictureOf(look.text))

  const id = look.now.song.id
  seenSong = id

  if (isWanted && id !== recentFor) {
    recentFor = id
    planned?.cancel()
    planned = $.clock.after(RECENT_AFTER_SONG_MS, () => {
      planned = undefined
      void refreshRecent($).catch((error: unknown) => {
        $.ui.log(`sakura-spotify: ${String(error)}`)
      })
    })
  }
}

/**
 * Nothing plays any more (idle, signed out): the song's picture goes.
 *
 * The hub calls features only on a look that found a song, and a plugin does
 * not hear its own `state.set`, so nothing calls this yet: it is for a hub
 * point on a look that found nothing. Until then `nowArt` keeps the last
 * picture while `song` is null, and a drawing shows no picture without a song.
 */
export async function panelDataOnIdle($: EngineInterface): Promise<void> {
  await setNowArt($, null)
}
