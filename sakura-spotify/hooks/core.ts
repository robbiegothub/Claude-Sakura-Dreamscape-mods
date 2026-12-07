import { atom, read, update } from 'claude-code'
import type { EngineInterface, HttpResponse, Register, RenderInput, RenderNode } from 'claude-code'

import type { Playback, PlaybackStatus, Song } from '../types'

import type { NowPlaying, Settings } from './spotify'
import {
  ACCOUNTS,
  API,
  apiReason,
  DEFAULT_SETTINGS,
  SIGNED_OUT,
  form,
  isClientId,
  isSongMoved,
  nextDelay,
  parseNowPlaying,
  parseTokens,
  tokenError,
} from './spotify'
import { featuresOnIdle, featuresOnPlayer } from './features'
import type { Sealed } from './vault'
import { isSealed, keyOf, seal, unseal, wipe } from './vault'

// The mod's shared engine: its state, the Spotify sign-in's tokens, polling,
// and one way to send a request to the player. Each feature module (likes,
// /sp, the band's pieces, the side panel, ...) builds on what is here, and
// plugs in through the extension points at the end of this file.

export type On = Parameters<Register>[0]

export { SIGNED_OUT }

// Each file that reads or writes state declares its own atoms (the engine lists
// what a file touches from the atoms written in it): the same plugin, key and
// shape tag as here, so they are the same values.
const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, SIGNED_OUT, {
  shape: 'playback-1',
})

/** A sign-in begun with /spotify-login, waiting for the browser's address. */
export type Pending = { clientId: string; verifier: string; state: string; at: number }

export const PENDING_FOR = 15 * 60_000

// Memory only: the access token never reaches disk, and the refresh token is
// held here unsealed only while this copy of the module runs. `key` is the
// stored blob or marker stamp it was read under (null: kept in memory only).
let access: { token: string; expiresAt: number } | undefined
let refresh: { token: string; key: string | null } | undefined
let timer: { cancel: () => void } | undefined
let nextAt = 0
let isPolling = false
let idleStreak = 0
let offlineStreak = 0
let hasPremiumToast = false

// ------------------------------------------------------------------ state

export async function setPlayback($: EngineInterface, next: Playback): Promise<void> {
  const last = await read($, playback)

  if (JSON.stringify(last) !== JSON.stringify(next)) {
    await update($, playback, () => next)
  }
}

/** Writes on a new song, a pause, a resume or a seek: never on a plain poll. */
export async function setSong($: EngineInterface, next: Song | null): Promise<void> {
  const last = await read($, song)

  if (isSongMoved(last, next)) {
    await update($, song, () => next)
  }
}

export async function setStatus(
  $: EngineInterface,
  status: PlaybackStatus,
  detail?: string,
  volume?: number,
): Promise<void> {
  const last = await read($, playback)
  // The volume stays known while the song does; it goes with the device.
  const keep = status === 'offline' ? last.volume : volume
  // Whether the song is liked stays while there is a song; the like feature sets it.
  const liked = status === 'playing' || status === 'paused' || status === 'offline' ? last.liked : undefined

  await setPlayback($, {
    status,
    canControl: last.canControl,
    ...(detail === undefined ? {} : { detail }),
    ...(keep === undefined ? {} : { volume: keep }),
    ...(liked === undefined ? {} : { liked }),
  })
}

// ----------------------------------------------------------------- tokens

export async function clientIdOf($: EngineInterface): Promise<string | undefined> {
  const value = await $.store.get('clientId')

  return typeof value === 'string' && isClientId(value) ? value : undefined
}

/** The refresh token, read again from the store: another session may have turned it over. */
async function refreshToken($: EngineInterface): Promise<string | undefined> {
  const stored = await $.store.get('refresh')

  if (!isSealed(stored)) {
    // Nothing sealed on disk: a token kept in memory only, or none.
    return refresh?.key === null ? refresh.token : undefined
  }

  if (refresh?.key === keyOf(stored)) {
    return refresh.token
  }

  const token = await unseal($, stored)
  refresh = token === null ? undefined : { token, key: keyOf(stored) }

  return token ?? undefined
}

/** Whether a refresh token is held in this copy of the module (for /spotify). */
export function hasRefreshInMemory(): boolean {
  return refresh !== undefined
}

/**
 * Keeps a new refresh token: in the system's secret store, with the blob or a
 * marker in the mod's store; or in memory where no secret store works (null).
 */
export async function keepRefresh($: EngineInterface, token: string): Promise<Sealed | null> {
  const sealed = await seal($, token)

  if (sealed === null) {
    refresh = { token, key: null }
    await $.store.delete('refresh')

    return null
  }

  await $.store.set('refresh', sealed)
  refresh = { token, key: keyOf(sealed) }

  return sealed
}

/** Drops the sign-in: from memory, from the mod's store and from the Keychain or keyring. */
export async function forget($: EngineInterface): Promise<void> {
  const stored = await $.store.get('refresh')

  access = undefined
  refresh = undefined
  await $.store.delete('refresh')
  await wipe($, isSealed(stored) ? stored : undefined)
}

/** Takes a new access token (from a sign-in). */
export function setAccess(token: string, expiresAt: number): void {
  access = { token, expiresAt }
}

/** Forgets the access token, so the next request refreshes it (after a 401). */
export function dropAccess(): void {
  access = undefined
}

/** Keeps the permissions Spotify says the sign-in holds (it says so on each token). */
export async function keepScopes($: EngineInterface, scope: string | undefined): Promise<void> {
  if (scope !== undefined && (await $.store.get('scopes')) !== scope) {
    await $.store.set('scopes', scope)
  }
}

/**
 * Whether the sign-in holds a permission: true or false where Spotify has said
 * which it holds, else undefined. A sign-in from before a feature asked for
 * its permission answers false, and the feature asks for /spotify-login again.
 */
export async function hasScope($: EngineInterface, scope: string): Promise<boolean | undefined> {
  const scopes = await $.store.get('scopes')

  return typeof scopes === 'string' ? scopes.split(' ').includes(scope) : undefined
}

export type NoToken = { fail: 'signed-out' | 'offline' | 'refused'; detail?: string }

export async function accessToken($: EngineInterface): Promise<string | NoToken> {
  const now = await $.clock.now()

  if (access !== undefined && access.expiresAt - 60_000 > now) {
    return access.token
  }

  const clientId = await clientIdOf($)

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await refreshToken($)

    if (clientId === undefined || token === undefined) {
      return { fail: 'signed-out' }
    }

    let res

    try {
      res = await $.http.fetch(`${ACCOUNTS}/api/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form({ grant_type: 'refresh_token', refresh_token: token, client_id: clientId }),
        timeoutMs: 15_000,
      })
    } catch {
      return { fail: 'offline' }
    }

    if (res.ok) {
      const tokens = parseTokens(res.text)

      if (tokens === null) {
        return { fail: 'refused', detail: 'Spotify sent a token this mod could not read' }
      }

      access = { token: tokens.access, expiresAt: now + tokens.expiresIn * 1000 }
      await keepScopes($, tokens.scope)

      if (tokens.refresh !== undefined && tokens.refresh !== token) {
        await keepRefresh($, tokens.refresh)
      }

      return tokens.access
    }

    if (res.status >= 500) {
      return { fail: 'offline' }
    }

    const why = tokenError(res.status, res.text)

    // A refresh token another session just turned over: take the new one and try once more.
    if (why.startsWith('invalid_grant') && attempt === 0) {
      const stored = await $.store.get('refresh')

      if (isSealed(stored) && keyOf(stored) !== refresh?.key) {
        continue
      }
    }

    if (why.startsWith('invalid_grant')) {
      await forget($)

      return { fail: 'signed-out', detail: 'Spotify sign-in expired: run /spotify-login' }
    }

    return { fail: 'refused', detail: why }
  }

  return { fail: 'signed-out' }
}

// --------------------------------------------------------------- polling

async function offline($: EngineInterface): Promise<number> {
  offlineStreak += 1
  await setStatus($, 'offline')

  return nextDelay({ kind: 'offline', streak: offlineStreak })
}

/** One look at the player; answers how long until the next, or null to stop. */
async function poll($: EngineInterface): Promise<number | null> {
  const token = await accessToken($)

  if (typeof token !== 'string') {
    if (token.fail === 'signed-out') {
      await setSong($, null)
      await setStatus($, 'signed-out', token.detail)
      await idleFeatures($)

      return null
    }

    if (token.fail === 'offline') {
      return offline($)
    }

    await setStatus($, 'problem', token.detail)

    return 300_000
  }

  let res

  try {
    // The player endpoint: the song, and the device's volume, in one look.
    res = await $.http.fetch(`${API}/me/player?additional_types=track,episode`, {
      headers: { authorization: `Bearer ${token}` },
      timeoutMs: 15_000,
    })
  } catch {
    return offline($)
  }

  if (res.status === 401) {
    access = undefined

    return 1_000
  }

  if (res.status === 429) {
    return nextDelay({ kind: 'limited', retryAfterSeconds: Number(res.headers['retry-after'] ?? '30') || 30 })
  }

  if (res.status >= 500) {
    return offline($)
  }

  if (!res.ok) {
    const { message } = apiReason(res.text)
    const detail =
      res.status === 403
        ? (message ?? 'refused: add your account under User Management in the Spotify dashboard')
        : (message ?? `HTTP ${res.status}`)
    await setStatus($, 'problem', detail)

    return 600_000
  }

  offlineStreak = 0
  const now = parseNowPlaying(res.status, res.text, await $.clock.now())

  if (now.kind === 'idle') {
    idleStreak += 1
    await setSong($, null)
    await setStatus($, 'idle')
    await idleFeatures($)

    return nextDelay({ kind: 'idle', streak: idleStreak })
  }

  idleStreak = 0
  await setSong($, now.song)
  await setStatus($, now.kind, undefined, now.volume)

  try {
    await featuresOnPlayer($, { now, token, text: res.text })
  } catch (error) {
    $.ui.log(`sakura-spotify: ${String(error)}`)
  }

  return nextDelay(now.kind === 'playing' ? { kind: 'playing', remainingMs: now.remainingMs } : { kind: 'paused' })
}

/** Tells the features nothing plays; one failing never stops the polling. */
async function idleFeatures($: EngineInterface): Promise<void> {
  try {
    await featuresOnIdle($)
  } catch (error) {
    $.ui.log(`sakura-spotify: ${String(error)}`)
  }
}

/** Looks at the player again in `ms`, in place of the look already planned. */
export function schedule($: EngineInterface, ms: number): void {
  timer?.cancel()
  void $.clock.now().then(now => {
    nextAt = now + ms
  })
  timer = $.clock.after(ms, () => {
    void tick($)
  })
}

export function stop(): void {
  timer?.cancel()
  timer = undefined
  nextAt = 0
}

async function tick($: EngineInterface): Promise<void> {
  if (isPolling) {
    return
  }

  isPolling = true
  timer = undefined
  let delay: number | null

  try {
    delay = await poll($)
  } catch (error) {
    $.ui.log(`sakura-spotify: ${String(error)}`)
    delay = 120_000
  } finally {
    isPolling = false
  }

  if (delay !== null) {
    schedule($, delay)
  } else {
    stop()
  }
}

/** Starts looking afresh, as after a sign-in. */
export function restartPolling($: EngineInterface, ms: number): void {
  idleStreak = 0
  offlineStreak = 0
  schedule($, ms)
}

/** Back at the keyboard after a quiet spell: look again soon, not in two minutes. */
export async function wake($: EngineInterface): Promise<void> {
  const { status } = await read($, playback)

  if (timer !== undefined && (status === 'idle' || status === 'offline' || status === 'paused')) {
    if (nextAt - (await $.clock.now()) > 20_000) {
      idleStreak = 0
      offlineStreak = Math.min(offlineStreak, 1)
      schedule($, 2_000)
    }
  }
}

/** When the next look is, for /spotify: undefined while none is planned. */
export function nextLookAt(): number | undefined {
  return timer === undefined ? undefined : nextAt
}

// ------------------------------------------------------------- requests

/** How a like, a playback control or another request came out; `/sp` words each one. */
export type Outcome =
  | 'ok'
  | 'liked'
  | 'unliked'
  | 'nothing-playing'
  | 'not-likeable'
  | 'relogin-to-like'
  | 'signed-out'
  | 'offline'
  | 'premium'
  | 'no-device'
  | 'no-volume'
  | { error: string }

/** What a missing access token means for a control. */
export function noTokenOutcome(token: NoToken): Outcome {
  return token.fail === 'refused' ? { error: token.detail ?? 'Spotify refused' } : token.fail
}

/** The one line `/sp` answers with, for how a command came out. */
export function quickLine(outcome: Outcome, done: string): string {
  if (typeof outcome !== 'string') {
    return `♪ Spotify: ${outcome.error}`
  }

  switch (outcome) {
    case 'ok':
      return done
    case 'liked':
      return '♥ added to your Liked Songs'
    case 'unliked':
      return '♡ removed from your Liked Songs'
    case 'nothing-playing':
      return '♪ Nothing is playing right now.'
    case 'not-likeable':
      return '♪ This one can’t be liked (a local file).'
    case 'relogin-to-like':
      return '♡ To like songs, run /spotify-login once more.'
    case 'signed-out':
      return '♪ Not signed in to Spotify: run /spotify-login first.'
    case 'offline':
      return '♪ Spotify could not be reached.'
    case 'premium':
      return '♪ That needs Spotify Premium (liking doesn’t).'
    case 'no-device':
      return '♪ No active Spotify device: start playing in the Spotify app first.'
    case 'no-volume':
      return '♪ This device doesn’t let its volume be set from outside.'
  }
}

export type SendOptions = {
  /** Say nothing on failure: `/sp` words the outcome itself. */
  quiet?: boolean
  /** A JSON body; absent, an empty one (Content-Length: 0, as Spotify asks). */
  json?: unknown
  /** Look at the player again this soon after it succeeds; absent, 900 ms. Null: don't. */
  lookAgainMs?: number | null
}

/**
 * Sends one request that changes the player (`PUT /me/player/pause`,
 * `POST /me/player/queue?uri=…`, ...): `path` is after `/v1/`. Refusals come
 * back as an Outcome, toasted unless `quiet`; on success, the response too.
 */
export async function send(
  $: EngineInterface,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: SendOptions = {},
): Promise<{ outcome: Outcome; res?: HttpResponse }> {
  const say = (text: string) => {
    if (options.quiet !== true) {
      $.ui.toast(text)
    }
  }
  const token = await accessToken($)

  if (typeof token !== 'string') {
    say('♪ Spotify is not connected right now.')

    return { outcome: noTokenOutcome(token) }
  }

  let res

  try {
    res = await $.http.fetch(`${API}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(options.json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(method === 'GET' ? {} : { body: options.json === undefined ? '' : JSON.stringify(options.json) }),
      timeoutMs: 10_000,
    })
  } catch {
    say('♪ Spotify could not be reached.')

    return { outcome: 'offline' }
  }

  if (res.ok) {
    if (options.lookAgainMs !== null) {
      schedule($, options.lookAgainMs ?? 900)
    }

    return { outcome: 'ok', res }
  }

  const { reason, message } = apiReason(res.text)

  if (res.status === 403 && (reason === 'PREMIUM_REQUIRED' || /premium/i.test(message ?? ''))) {
    const last = await read($, playback)
    await setPlayback($, { ...last, canControl: false })

    if (!hasPremiumToast && options.quiet !== true) {
      hasPremiumToast = true
      say('♪ Pause and skip need Spotify Premium. The band will keep showing what is playing.')
    }

    return { outcome: 'premium', res }
  }

  if (reason === 'VOLUME_CONTROL_DISALLOW') {
    const { volume: _gone, ...rest } = await read($, playback)
    await setPlayback($, rest)
    say('♪ This Spotify device does not let its volume be set from outside.')

    return { outcome: 'no-volume', res }
  }

  if (reason === 'NO_ACTIVE_DEVICE' || res.status === 404) {
    say('♪ No active Spotify device: start playing in the Spotify app first.')

    return { outcome: 'no-device', res }
  }

  if (res.status === 401) {
    access = undefined
  }

  say(`♪ Spotify: ${message ?? `HTTP ${res.status}`}`)

  return { outcome: { error: res.status === 401 ? 'try again in a moment' : (message ?? `HTTP ${res.status}`) }, res }
}

// --------------------------------------------------------------- controls

export type Action = 'pause' | 'play' | 'next' | { volume: number }

// The last volume before a mute, so unmuting goes back to it.
let unmuteTo = 50

export function unmuteVolume(): number {
  return unmuteTo
}

/**
 * Pauses, plays, skips or sets the volume. Toasts what went wrong unless
 * `quiet` (`/sp` says it instead), and answers how it came out.
 */
export async function control($: EngineInterface, action: Action, quiet = false): Promise<Outcome> {
  const path =
    typeof action === 'string'
      ? action
      : `volume?volume_percent=${Math.max(0, Math.min(100, Math.round(action.volume)))}`

  // Show the new volume at once; the next look confirms it.
  if (typeof action !== 'string' && typeof (await accessToken($)) === 'string') {
    const last = await read($, playback)

    if ((last.volume ?? 0) > 0 && action.volume === 0) {
      unmuteTo = last.volume ?? 50
    }

    await setPlayback($, { ...last, volume: action.volume })
  }

  const { outcome } = await send($, action === 'next' ? 'POST' : 'PUT', `me/player/${path}`, { quiet })

  return outcome
}

// ---------------------------------------------------------------- settings

let settings: Settings = DEFAULT_SETTINGS

/** The settings now: from the app's config at load, changed in place by commands. */
export function settingsNow(): Settings {
  return settings
}

/** Takes new settings; with `$`, redraws the band so they show at once. */
export function applySettings(next: Settings, $?: EngineInterface): void {
  settings = next
  $?.ui.invalidate('ui.render')
}

// -------------------------------------------------------- extension points

/** What each look at the player found, for a feature to act on: the song, the token, the raw answer. */
export type PlayerLook = {
  now: Extract<NowPlaying, { kind: 'playing' | 'paused' }>
  token: string
  /** The player endpoint's JSON, for what NowPlaying leaves out (album art, the device, ...). */
  text: string
}

/** What a band piece knows of the moment it draws in. */
export type BandContext = {
  e: RenderInput<'AbovePrompt'>
  now: Song
  pb: Playback
  shown: 'playing' | 'paused' | 'offline'
  /** Playback controls work here (Premium, online). */
  canPlay: boolean
  isJoined: boolean
  /** The lead before the song's words (`♪ ` or ` │ ♪ `), to indent under it. */
  lead: string
}

/**
 * Where a feature's piece goes in the band's hover controls:
 * - `controls-start`: in the controls row, before ⏸ (⏮ goes here)
 * - `controls-end`: in the controls row, after the volume
 * - `hover-line`: a line of its own above the controls row (up next, a progress line)
 * Pieces draw only while the band shows a song and its controls are on.
 */
export type BandSlot = 'controls-start' | 'controls-end' | 'hover-line'
