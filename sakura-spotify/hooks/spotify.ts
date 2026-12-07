import type { Playback, Song } from '../types'

// The Spotify Web API, as this mod uses it: sign-in by Authorization Code
// with PKCE (no client secret anywhere), "currently playing", and the three
// playback controls. Plain functions, so the tests can hold them.

/**
 * Playback while signed out. Here, not in core.ts: core loads the feature
 * modules through features.tsx, so a value a module reads as it loads must come
 * from a file outside that cycle.
 */
export const SIGNED_OUT: Playback = { status: 'signed-out', canControl: true }

export const REDIRECT_URI = 'http://127.0.0.1:8763/callback'
export const SCOPES =
  'user-read-currently-playing user-read-playback-state user-modify-playback-state user-library-read user-library-modify playlist-modify-private user-read-recently-played'

/** The permission liking a song needs; a sign-in from before the like button lacks it. */
export const LIKE_SCOPE = 'user-library-modify'
/** The permission the session soundtrack's private playlist needs. */
export const PLAYLIST_SCOPE = 'playlist-modify-private'
/** The permission the side panel's "recently played" needs. */
export const RECENT_SCOPE = 'user-read-recently-played'
export const ACCOUNTS = 'https://accounts.spotify.com'
export const API = 'https://api.spotify.com/v1'

/** How many light tints the sakura scene has for songs. */
export const MOOD_COUNT = 6

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** Base64url without padding, as PKCE spells the challenge. */
export function base64url(bytes: Uint8Array): string {
  let out = ''

  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!

    if (b !== undefined) {
      out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!
    }

    if (c !== undefined) {
      out += B64[c & 63]!
    }
  }

  return out
}

/** A random string of PKCE's unreserved characters. */
export function randomToken(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))

  return Array.from(bytes, byte => B64[byte & 63]!).join('')
}

export async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))

  return base64url(new Uint8Array(digest))
}

/** A Client ID from the dashboard: 32 hex characters. */
export function isClientId(text: string): boolean {
  return /^[0-9a-f]{32}$/i.test(text.trim())
}

export function authorizeUrl(clientId: string, challenge: string, state: string): string {
  const url = new URL(`${ACCOUNTS}/authorize`)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('scope', SCOPES)
  url.searchParams.set('redirect_uri', REDIRECT_URI)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('state', state)

  return url.toString()
}

export type Callback = { code: string; state: string } | { error: string }

/** Reads the address the browser landed on after sign-in, or null if it isn't one. */
export function parseCallback(text: string): Callback | null {
  const at = text.indexOf('?')

  if (at < 0) {
    return null
  }

  const params = new URLSearchParams(text.slice(at + 1).trim())
  const error = params.get('error')

  if (error !== null) {
    return { error }
  }

  const code = params.get('code')
  const state = params.get('state')

  return code === null || state === null ? null : { code, state }
}

export function form(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString()
}

export type Tokens = { access: string; expiresIn: number; refresh?: string; scope?: string }

export function parseTokens(text: string): Tokens | null {
  try {
    const body = JSON.parse(text) as Record<string, unknown>

    if (typeof body.access_token !== 'string') {
      return null
    }

    return {
      access: body.access_token,
      expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 3600,
      ...(typeof body.refresh_token === 'string' ? { refresh: body.refresh_token } : {}),
      ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
    }
  } catch {
    return null
  }
}

/** The `error` of a token endpoint's refusal (`invalid_grant`, ...), or the status. */
export function tokenError(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { error?: unknown; error_description?: unknown }

    if (typeof body.error === 'string') {
      return typeof body.error_description === 'string' ? `${body.error}: ${body.error_description}` : body.error
    }
  } catch {
    // not JSON
  }

  return `HTTP ${status}`
}

/** The `reason` (PREMIUM_REQUIRED, NO_ACTIVE_DEVICE, ...) or message of an API refusal. */
export function apiReason(text: string): { reason?: string; message?: string } {
  try {
    const body = JSON.parse(text) as { error?: { reason?: unknown; message?: unknown } }
    const reason = typeof body.error?.reason === 'string' ? body.error.reason : undefined
    const message = typeof body.error?.message === 'string' ? body.error.message : undefined

    return { ...(reason ? { reason } : {}), ...(message ? { message } : {}) }
  } catch {
    return {}
  }
}

/** A stable tint for a song: the same song always lights the scene the same. */
export function moodOf(id: string): number {
  let hash = 0x811c9dc5

  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0
  }

  return hash % MOOD_COUNT
}

export type NowPlaying =
  | { kind: 'idle' }
  | {
      kind: 'playing' | 'paused'
      song: Song
      remainingMs: number
      /** The active device's volume, or undefined where it can't be set. */
      volume: number | undefined
    }

type Named = { name?: unknown }

/**
 * What the player endpoint (`/me/player`) answered: 204 is no active device,
 * no item is nothing to name. `now` stamps the song's progress.
 */
export function parseNowPlaying(status: number, text: string, now = 0): NowPlaying {
  if (status === 204 || text.trim() === '') {
    return { kind: 'idle' }
  }

  let body: {
    is_playing?: unknown
    progress_ms?: unknown
    currently_playing_type?: unknown
    device?: { volume_percent?: unknown; supports_volume?: unknown } | null
    item?: {
      id?: unknown
      uri?: unknown
      name?: unknown
      duration_ms?: unknown
      artists?: Named[]
      show?: Named
    } | null
  }

  try {
    body = JSON.parse(text) as typeof body
  } catch {
    return { kind: 'idle' }
  }

  const item = body.item

  // An ad, a private session or a local file with nothing to name: as idle.
  if (item === null || item === undefined || typeof item.name !== 'string') {
    return { kind: 'idle' }
  }

  const isEpisode = body.currently_playing_type === 'episode'
  const artist = isEpisode
    ? typeof item.show?.name === 'string'
      ? item.show.name
      : ''
    : (item.artists ?? []).map(one => (typeof one.name === 'string' ? one.name : '')).filter(Boolean).join(', ')
  const id = typeof item.id === 'string' ? item.id : typeof item.uri === 'string' ? item.uri : item.name
  const duration = typeof item.duration_ms === 'number' ? item.duration_ms : 0
  const progress = typeof body.progress_ms === 'number' ? body.progress_ms : 0
  const isPlaying = body.is_playing === true
  const device = body.device ?? undefined
  const volume =
    device?.supports_volume !== false && typeof device?.volume_percent === 'number' ? device.volume_percent : undefined

  return {
    kind: isPlaying ? 'playing' : 'paused',
    song: {
      id,
      title: item.name,
      artist,
      kind: isEpisode ? 'episode' : 'track',
      mood: moodOf(id),
      durationMs: duration,
      progressMs: progress,
      at: now,
      isPlaying,
    },
    remainingMs: Math.max(0, duration - progress),
    volume,
  }
}

/** The song's Spotify URI, as the library endpoints (`/me/library`) take it. */
export function uriOf(song: Song): string {
  return song.id.startsWith('spotify:') ? song.id : `spotify:${song.kind}:${song.id}`
}

/** Whether the song can go in the library: a Spotify track or episode, not a local file. */
export function isLikeable(song: Song): boolean {
  return /^spotify:(track|episode):[0-9A-Za-z]+$/.test(uriOf(song))
}

/** What "is it saved" answered: `[true]` or `[false]`, else unknown. */
export function parseContains(text: string): boolean | undefined {
  try {
    const body = JSON.parse(text) as unknown

    return Array.isArray(body) && typeof body[0] === 'boolean' ? body[0] : undefined
  } catch {
    return undefined
  }
}

/** Where the song stands at `now`: still while paused, running while playing. */
export function elapsedOf(song: Song, now: number): number {
  const ran = song.isPlaying ? song.progressMs + (now - song.at) : song.progressMs

  return Math.max(0, Math.min(song.durationMs, ran))
}

/**
 * Whether the scene needs the song again: a new song, a pause or resume, or a
 * seek (the song more than 3 s from where it should be). Never a plain poll.
 */
export function isSongMoved(last: Song | null, next: Song | null): boolean {
  if (last === null || next === null) {
    return last !== next
  }

  return (
    last.id !== next.id ||
    last.isPlaying !== next.isPlaying ||
    Math.abs(elapsedOf(last, next.at) - next.progressMs) > 3_000
  )
}

/**
 * The five volume steps the band offers, and which are lit for a volume. One
 * even glyph for every step: the app's font draws the low block glyphs as an
 * underscore and a dot, so the meter reads by brightness, not height.
 */
export const VOLUME_STEPS = [20, 40, 60, 80, 100] as const
export const VOLUME_GLYPHS = ['▮', '▮', '▮', '▮', '▮'] as const

export function isStepLit(step: number, volume: number): boolean {
  return volume >= step - 10
}

export type Outcome =
  | { kind: 'playing'; remainingMs: number }
  | { kind: 'paused' }
  | { kind: 'idle'; streak: number }
  | { kind: 'offline'; streak: number }
  | { kind: 'limited'; retryAfterSeconds: number }

/**
 * How long until the next look, gently: soon after a song should end, every
 * 15 s at most while one plays, and backing off when nothing plays, when
 * Spotify can't be reached, and as long as Spotify asks when it limits us.
 */
export function nextDelay(outcome: Outcome): number {
  switch (outcome.kind) {
    case 'playing':
      return Math.max(4_000, Math.min(15_000, outcome.remainingMs + 1_500))
    case 'paused':
      return 30_000
    case 'idle':
      return outcome.streak < 5 ? 60_000 : 120_000
    case 'offline':
      return Math.min(300_000, 30_000 * 2 ** Math.max(0, outcome.streak - 1))
    case 'limited':
      return Math.max(30_000, outcome.retryAfterSeconds * 1_000)
  }
}

/** "drifting by: Title — Artist", the band's words for a song. */
export function lineOf(song: Song, status: 'playing' | 'paused' | 'offline'): string {
  const who = song.artist === '' ? '' : ` — ${song.artist}`
  const lead = status === 'playing' ? 'drifting by' : status === 'paused' ? 'resting' : 'last heard'

  return `♪ ${lead}: ${song.title}${who}${status === 'offline' ? ' · offline' : ''}`
}

/** About how many columns the sakura-hanami strip takes before the song joins its row. */
export const STRIP_COLUMNS = 44

/**
 * How many columns the sakura-desk glance takes in the same strip: its pieces
 * (each a short text, by id), two spaces apart, and three more before them;
 * 0 when there's no glance. Read loosely: any other shape counts as none.
 */
export function deskColumns(glance: unknown): number {
  const parts = (glance as { parts?: unknown } | null)?.parts
  const texts =
    parts !== null && typeof parts === 'object'
      ? Object.values(parts as Record<string, unknown>).filter((one): one is string => typeof one === 'string' && one !== '')
      : []

  return texts.length === 0 ? 0 : 3 + texts.reduce((sum, one) => sum + Array.from(one).length, 0) + 2 * (texts.length - 1)
}

/**
 * The band's words cut to `columns`, with … where cut: never wider than the
 * row has room for, and never cut below a readable 16.
 */
export function fitWords(words: string, columns: number): string {
  const room = Math.max(16, Math.floor(columns))
  const chars = Array.from(words)

  return chars.length <= room ? words : `${chars.slice(0, room - 1).join('').trimEnd()}…`
}

/** What `/sp` was asked to do. */
export type QuickCommand =
  | { kind: 'next' | 'pause' | 'play' | 'like' }
  | { kind: 'volume'; volume: number }
  | { kind: 'help'; problem?: string }

/**
 * Reads `/sp`'s arguments: `next`, `pause`, `play` (or `resume`), `like`,
 * `vol 40` (or `volume 40`, `vol 40%`). Anything else asks for the help.
 */
export function parseQuick(args: string): QuickCommand {
  const [verb = '', value, ...rest] = args.trim().toLowerCase().split(/\s+/).filter(Boolean)

  if (rest.length > 0) {
    return { kind: 'help', problem: '/sp takes one word, or vol and a number' }
  }

  switch (verb) {
    case 'next':
    case 'skip':
    case 'pause':
    case 'like':
      return value === undefined ? { kind: verb === 'skip' ? 'next' : verb } : { kind: 'help', problem: `${verb} takes nothing after it` }
    case 'play':
    case 'resume':
      return value === undefined ? { kind: 'play' } : { kind: 'help', problem: `${verb} takes nothing after it` }
    case 'vol':
    case 'volume': {
      const match = /^(\d{1,3})%?$/.exec(value ?? '')
      const volume = match === null ? NaN : Number(match[1])

      return volume >= 0 && volume <= 100 ? { kind: 'volume', volume } : { kind: 'help', problem: 'the volume is a number from 0 to 100' }
    }
    case '':
    case 'help':
      return value === undefined ? { kind: 'help' } : { kind: 'help', problem: `${verb} takes nothing after it` }
    default:
      return { kind: 'help', problem: `“${verb}” isn’t a /sp command` }
  }
}

/** `/sp`'s short help, after what was wrong, if anything; `more` are the words features added. */
export function quickHelp(problem?: string, more: readonly string[] = []): string {
  const words = ['next', 'pause', 'play', 'like', 'vol 0–100', ...more].join(' · ')

  return `♪ ${problem === undefined ? '' : `${problem}. `}Try /sp ${words}`
}

/** The mod's settings, from the `/plugin` config menu (plugin.json `userConfig`). */
export type Settings = {
  /** Draw the now-playing band; off, the mod still polls for the sakura scene. */
  band: boolean
  /** The pause, skip, like and volume row on hover. */
  controls: boolean
  /** Join the sakura-hanami strip's row; off, the song keeps a row of its own. */
  joinStrip: boolean
  /** The `/spotify-login` hint in the band while signed out. */
  signInHint: boolean
}

export const DEFAULT_SETTINGS: Settings = { band: true, controls: true, joinStrip: true, signInHint: true }

/** The settings from `register`'s options: each one a boolean, else its default. */
export function settingsOf(options: Readonly<Record<string, unknown>> | undefined): Settings {
  const pick = (key: keyof Settings) => (typeof options?.[key] === 'boolean' ? (options[key] as boolean) : DEFAULT_SETTINGS[key])

  return { band: pick('band'), controls: pick('controls'), joinStrip: pick('joinStrip'), signInHint: pick('signInHint') }
}
