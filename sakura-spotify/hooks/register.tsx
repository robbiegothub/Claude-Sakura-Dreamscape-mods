import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type { Playback, PlaybackStatus, Song } from '../types'

import type { Settings } from './spotify'

import {
  ACCOUNTS,
  API,
  apiReason,
  authorizeUrl,
  challengeOf,
  form,
  isClientId,
  isLikeable,
  isSongMoved,
  isStepLit,
  LIKE_SCOPE,
  lineOf,
  nextDelay,
  parseContains,
  parseCallback,
  parseNowPlaying,
  parseQuick,
  parseTokens,
  quickHelp,
  randomToken,
  REDIRECT_URI,
  settingsOf,
  tokenError,
  uriOf,
  VOLUME_GLYPHS,
  VOLUME_STEPS,
} from './spotify'
import type { Sealed } from './vault'
import { isSealed, keyOf, seal, unseal, whereKept, wipe } from './vault'

const SIGNED_OUT: Playback = { status: 'signed-out', canControl: true }

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, SIGNED_OUT, {
  shape: 'playback-1',
})
// The sakura-hanami strip, when that mod runs: the song joins its row.
const sakuraReadings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})

/** A sign-in begun with /spotify-login, waiting for the browser's address. */
type Pending = { clientId: string; verifier: string; state: string; at: number }

const PENDING_FOR = 15 * 60_000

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
/** Whether the song has drawn in the sakura-hanami strip yet, this load. */
let hasJoined = false

// ------------------------------------------------------------------ state

async function setPlayback($: EngineInterface, next: Playback): Promise<void> {
  const last = await read($, playback)

  if (JSON.stringify(last) !== JSON.stringify(next)) {
    await update($, playback, () => next)
  }
}

/** Writes on a new song, a pause, a resume or a seek: never on a plain poll. */
async function setSong($: EngineInterface, next: Song | null): Promise<void> {
  const last = await read($, song)

  if (isSongMoved(last, next)) {
    await update($, song, () => next)
  }
}

async function setStatus(
  $: EngineInterface,
  status: PlaybackStatus,
  detail?: string,
  volume?: number,
): Promise<void> {
  const last = await read($, playback)
  // The volume stays known while the song does; it goes with the device.
  const keep = status === 'offline' ? last.volume : volume
  // Whether the song is liked stays while there is a song; `checkLiked` sets it.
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

async function clientIdOf($: EngineInterface): Promise<string | undefined> {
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

/**
 * Keeps a new refresh token: in the system's secret store, with the blob or a
 * marker in the mod's store; or in memory where no secret store works (null).
 */
async function keepRefresh($: EngineInterface, token: string): Promise<Sealed | null> {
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
async function forget($: EngineInterface): Promise<void> {
  const stored = await $.store.get('refresh')

  access = undefined
  refresh = undefined
  await $.store.delete('refresh')
  await wipe($, isSealed(stored) ? stored : undefined)
}

type NoToken = { fail: 'signed-out' | 'offline' | 'refused'; detail?: string }

async function accessToken($: EngineInterface): Promise<string | NoToken> {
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

/** One look at "currently playing"; answers how long until the next, or null to stop. */
async function poll($: EngineInterface): Promise<number | null> {
  const token = await accessToken($)

  if (typeof token !== 'string') {
    if (token.fail === 'signed-out') {
      await setSong($, null)
      await setStatus($, 'signed-out', token.detail)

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

    return nextDelay({ kind: 'idle', streak: idleStreak })
  }

  idleStreak = 0
  await setSong($, now.song)
  await setStatus($, now.kind, undefined, now.volume)
  await checkLiked($, now.song, token)

  return nextDelay(now.kind === 'playing' ? { kind: 'playing', remainingMs: now.remainingMs } : { kind: 'paused' })
}

function schedule($: EngineInterface, ms: number): void {
  timer?.cancel()
  void $.clock.now().then(now => {
    nextAt = now + ms
  })
  timer = $.clock.after(ms, () => {
    void tick($)
  })
}

function stop(): void {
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

// --------------------------------------------------------------- sign-in

async function beginSignIn($: EngineInterface, clientId: string): Promise<string> {
  const verifier = randomToken(64)
  const state = randomToken(16)
  const url = authorizeUrl(clientId, await challengeOf(verifier), state)
  const pending: Pending = { clientId, verifier, state, at: await $.clock.now() }

  await $.store.set('clientId', clientId)
  await $.store.set('pending', pending)
  await setPlayback($, { status: 'signing-in', authUrl: url, canControl: true })

  return [
    '♪ Spotify sign-in',
    '',
    `1. Open this page and approve: ${url}`,
    `2. Your browser then goes to ${REDIRECT_URI}?code=… and shows that it can't connect. That is expected.`,
    '3. Copy that whole address from the address bar and run: /spotify-login <the address>',
    '',
    'The band above the prompt has the same link.',
  ].join('\n')
}

async function finishSignIn($: EngineInterface, args: string): Promise<string> {
  const callback = parseCallback(args)
  const stored = (await $.store.get('pending')) as Pending | undefined
  const now = await $.clock.now()

  if (callback === null) {
    return '♪ That address has no sign-in code in it. Copy the whole 127.0.0.1 address from the browser.'
  }

  if ('error' in callback) {
    await $.store.delete('pending')
    await setPlayback($, SIGNED_OUT)

    return `♪ Spotify did not sign in (${callback.error}). Run /spotify-login to try again.`
  }

  if (stored === undefined || stored.state !== callback.state || now - stored.at > PENDING_FOR) {
    return '♪ That address is from another or an older sign-in. Run /spotify-login to start again.'
  }

  let res

  try {
    res = await $.http.fetch(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        grant_type: 'authorization_code',
        code: callback.code,
        redirect_uri: REDIRECT_URI,
        client_id: stored.clientId,
        code_verifier: stored.verifier,
      }),
      timeoutMs: 15_000,
    })
  } catch {
    return '♪ Spotify could not be reached. Check the connection and paste the address again (it works for a few minutes).'
  }

  const tokens = res.ok ? parseTokens(res.text) : null

  if (tokens === null || tokens.refresh === undefined) {
    return `♪ Spotify refused the sign-in: ${tokenError(res.status, res.text)}. Check the redirect URI is exactly ${REDIRECT_URI}, then run /spotify-login again.`
  }

  await $.store.delete('pending')
  access = { token: tokens.access, expiresAt: now + tokens.expiresIn * 1000 }
  await keepScopes($, tokens.scope)
  likedFor = undefined
  const kept = await keepRefresh($, tokens.refresh)
  await setPlayback($, { status: 'idle', canControl: (tokens.scope ?? '').includes('user-modify-playback-state') })
  idleStreak = 0
  offlineStreak = 0
  schedule($, 200)

  return kept !== null
    ? `♪ Connected to Spotify. The sign-in is kept ${KEPT_FOR[kept.scheme]}; /spotify-logout removes it.`
    : '♪ Connected to Spotify for this session. The sign-in could not be encrypted here, so it is kept in memory only and you will sign in again next session.'
}

const KEPT_FOR: Record<Sealed['scheme'], string> = {
  dpapi: 'encrypted for your Windows account',
  keychain: 'in your macOS login Keychain',
  'secret-service': 'in your system keyring (libsecret)',
}

// ------------------------------------------------------------------- like

/** The song whose liked state was last asked for, so each song asks once. */
let likedFor: string | undefined

/** Keeps the permissions Spotify says the sign-in holds (it says so on each token). */
async function keepScopes($: EngineInterface, scope: string | undefined): Promise<void> {
  if (scope !== undefined && (await $.store.get('scopes')) !== scope) {
    await $.store.set('scopes', scope)
  }
}

/** True or false where the sign-in's permissions are known, else undefined. */
async function canLike($: EngineInterface): Promise<boolean | undefined> {
  const scopes = await $.store.get('scopes')

  return typeof scopes === 'string' ? scopes.split(' ').includes(LIKE_SCOPE) : undefined
}

const RELOGIN_TO_LIKE =
  '♡ To like songs, run /spotify-login once more: it asks Spotify for permission to save to your library.'

/** Asks Spotify once per song whether it is in your Liked Songs. */
async function checkLiked($: EngineInterface, now: Song, token: string): Promise<void> {
  if (likedFor === now.id) {
    return
  }

  likedFor = now.id
  const { liked: _was, ...rest } = await read($, playback)
  await setPlayback($, rest)

  if (!isLikeable(now)) {
    return
  }

  try {
    const res = await $.http.fetch(`${API}/me/library/contains?uris=${encodeURIComponent(uriOf(now))}`, {
      headers: { authorization: `Bearer ${token}` },
      timeoutMs: 10_000,
    })
    const liked = res.ok ? parseContains(res.text) : undefined

    if (liked !== undefined && (await read($, song))?.id === now.id) {
      await setPlayback($, { ...(await read($, playback)), liked })
    }
  } catch {
    // Offline: the heart stays hollow until the next song asks again.
    likedFor = undefined
  }
}

/** How a like, or a playback control, came out; `/sp` words each one. */
type Outcome =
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
function noTokenOutcome(token: NoToken): Outcome {
  return token.fail === 'refused' ? { error: token.detail ?? 'Spotify refused' } : token.fail
}

/**
 * Likes the song, or unlikes one already liked: shown at once, undone if
 * Spotify refuses. Toasts how it went unless `quiet` (`/sp` says it instead).
 */
async function toggleLike($: EngineInterface, quiet = false): Promise<Outcome> {
  const say = (text: string, timeoutMs?: number) => {
    if (!quiet) {
      $.ui.toast(text, timeoutMs === undefined ? undefined : { timeoutMs })
    }
  }
  const now = await read($, song)

  if (now === null) {
    return 'nothing-playing'
  }

  if (!isLikeable(now)) {
    return 'not-likeable'
  }

  if ((await canLike($)) === false) {
    say(RELOGIN_TO_LIKE, 8_000)

    return 'relogin-to-like'
  }

  const token = await accessToken($)

  if (typeof token !== 'string') {
    say('♪ Spotify is not connected right now.')

    return noTokenOutcome(token)
  }

  const before = await read($, playback)
  const isLiked = before.liked === true
  await setPlayback($, { ...before, liked: !isLiked })

  let res

  try {
    res = await $.http.fetch(`${API}/me/library?uris=${encodeURIComponent(uriOf(now))}`, {
      method: isLiked ? 'DELETE' : 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: '',
      timeoutMs: 10_000,
    })
  } catch {
    await setPlayback($, { ...(await read($, playback)), liked: isLiked })
    say('♪ Spotify could not be reached.')

    return 'offline'
  }

  if (res.ok) {
    say(isLiked ? '♡ Removed from your Liked Songs' : '♥ Added to your Liked Songs', 2_500)

    return isLiked ? 'unliked' : 'liked'
  }

  await setPlayback($, { ...(await read($, playback)), liked: isLiked })
  const { message } = apiReason(res.text)

  if (res.status === 401 || res.status === 403) {
    if (res.status === 401) {
      access = undefined
    }

    say(res.status === 403 ? RELOGIN_TO_LIKE : '♪ Spotify: try again in a moment.', 8_000)

    return res.status === 403 ? 'relogin-to-like' : { error: 'try again in a moment' }
  }

  say(`♪ Spotify: ${message ?? `HTTP ${res.status}`}`)

  return { error: message ?? `HTTP ${res.status}` }
}

// --------------------------------------------------------------- controls

type Action = 'pause' | 'play' | 'next' | { volume: number }

// The last volume before a mute, so unmuting goes back to it.
let unmuteTo = 50

/**
 * Pauses, plays, skips or sets the volume. Toasts what went wrong unless
 * `quiet` (`/sp` says it instead), and answers how it came out.
 */
async function control($: EngineInterface, action: Action, quiet = false): Promise<Outcome> {
  const say = (text: string) => {
    if (!quiet) {
      $.ui.toast(text)
    }
  }
  const token = await accessToken($)

  if (typeof token !== 'string') {
    say('♪ Spotify is not connected right now.')

    return noTokenOutcome(token)
  }

  const path =
    typeof action === 'string'
      ? action
      : `volume?volume_percent=${Math.max(0, Math.min(100, Math.round(action.volume)))}`

  // Show the new volume at once; the next look confirms it.
  if (typeof action !== 'string') {
    const last = await read($, playback)

    if ((last.volume ?? 0) > 0 && action.volume === 0) {
      unmuteTo = last.volume ?? 50
    }

    await setPlayback($, { ...last, volume: action.volume })
  }

  let res

  try {
    res = await $.http.fetch(`${API}/me/player/${path}`, {
      method: action === 'next' ? 'POST' : 'PUT',
      headers: { authorization: `Bearer ${token}` },
      // An empty body, so the request carries Content-Length: 0 as Spotify asks.
      body: '',
      timeoutMs: 10_000,
    })
  } catch {
    say('♪ Spotify could not be reached.')

    return 'offline'
  }

  if (res.ok) {
    schedule($, 900)

    return 'ok'
  }

  const { reason, message } = apiReason(res.text)

  if (res.status === 403 && (reason === 'PREMIUM_REQUIRED' || /premium/i.test(message ?? ''))) {
    const last = await read($, playback)
    await setPlayback($, { ...last, canControl: false })

    if (!hasPremiumToast && !quiet) {
      hasPremiumToast = true
      say('♪ Pause and skip need Spotify Premium. The band will keep showing what is playing.')
    }

    return 'premium'
  }

  if (reason === 'VOLUME_CONTROL_DISALLOW') {
    const { volume: _gone, ...rest } = await read($, playback)
    await setPlayback($, rest)
    say('♪ This Spotify device does not let its volume be set from outside.')

    return 'no-volume'
  }

  if (reason === 'NO_ACTIVE_DEVICE' || res.status === 404) {
    say('♪ No active Spotify device: start playing in the Spotify app first.')

    return 'no-device'
  }

  if (res.status === 401) {
    access = undefined
  }

  say(`♪ Spotify: ${message ?? `HTTP ${res.status}`}`)

  return { error: res.status === 401 ? 'try again in a moment' : (message ?? `HTTP ${res.status}`) }
}

// ------------------------------------------------------------- /sp quick

/** The one line `/sp` answers with, for how a command came out. */
function quickLine(outcome: Outcome, done: string): string {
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

async function quick($: EngineInterface, args: string): Promise<string> {
  const asked = parseQuick(args)

  if (asked.kind === 'help') {
    return quickHelp(asked.problem)
  }

  const pb = await read($, playback)

  if (pb.status === 'signed-out' || pb.status === 'signing-in') {
    return quickLine('signed-out', '')
  }

  const now = await read($, song)
  const hasSong = now !== null && (pb.status === 'playing' || pb.status === 'paused')

  switch (asked.kind) {
    case 'like':
      return quickLine(await toggleLike($, true), '')
    case 'pause':
      if (!hasSong) {
        return quickLine('nothing-playing', '')
      }

      return pb.status === 'paused' ? '♪ already paused' : quickLine(await control($, 'pause', true), '♪ paused')
    case 'play':
      return pb.status === 'playing' && hasSong ? '♪ already playing' : quickLine(await control($, 'play', true), '♪ playing')
    case 'next':
      return quickLine(await control($, 'next', true), '♪ skipped')
    case 'volume':
      return quickLine(await control($, { volume: asked.volume }, true), `♪ volume ${asked.volume}%`)
  }
}

// ------------------------------------------------------------------- band

/**
 * The Spotify part of the band, for its own row or for sakura's strip:
 * the song, and on hover pause, skip and five volume bars. Null for none.
 */
async function part(
  $: EngineInterface,
  e: RenderInput<'AbovePrompt'>,
  isJoined: boolean,
  settings: Settings,
) {
  const pb = await read($, playback)
  const now = await read($, song)
  const { Box, Button, Link, Text } = $.ui.resolve(e)
  const lead = isJoined ? ' │ ♪ ' : '♪ '

  if (pb.status === 'signing-in' && pb.authUrl !== undefined) {
    return (
      <Box key="spotify" flexDirection="row">
        <Text dimColor>{lead}</Text>
        <Link href={pb.authUrl} label="Open Spotify sign-in" />
        <Text dimColor wrap="truncate-end">
          {', then /spotify-login <the 127.0.0.1 address>'}
        </Text>
      </Box>
    )
  }

  // With the hint turned off, nothing shows until you sign in.
  if (pb.status === 'signed-out' && !settings.signInHint) {
    return null
  }

  if (pb.status === 'signed-out' || pb.status === 'problem') {
    const words =
      pb.status === 'problem'
        ? `Spotify: ${pb.detail ?? 'something went wrong'}`
        : (pb.detail ?? (isJoined ? '/spotify-login' : 'Spotify: /spotify-login to show what is playing'))

    return (
      <Box key="spotify">
        <Text dimColor wrap="truncate-end">{`${lead}${words}`}</Text>
      </Box>
    )
  }

  if (now === null || pb.status === 'idle') {
    return null
  }

  const shown = pb.status === 'playing' ? 'playing' : pb.status === 'paused' ? 'paused' : 'offline'
  const canPlay = pb.canControl && shown !== 'offline'
  // Liking needs no Premium, so the heart shows even where playback controls can't.
  const canHeart = shown !== 'offline' && isLikeable(now)
  const hasControls = settings.controls && (canPlay || canHeart)
  const volume = canPlay ? pb.volume : undefined
  const words = `${lineOf(now, shown).slice(2)}${pb.liked === true ? ' ♥' : ''}`

  // The part grows to the row's end, so hovering anywhere right of the song
  // counts. The controls open on a line of their own just above the song: the
  // desktop draws each Button natively, wider than the cells the band lays it
  // out in, so beside the song they would run off the edge. Above it, the song
  // stays under the pointer as the band grows upward.
  return (
    <Box key="spotify" flexDirection="column" flexGrow={1}>
      {hasControls ? (
        // Padding above the controls widens the hover area upward, so a pointer
        // drifting a little high while setting the volume keeps them open.
        <Box display="none" hover={{ display: 'flex' }} flexDirection="row" paddingTop="md">
          <Text dimColor>{' '.repeat(lead.length)}</Text>
          {canPlay ? (
            <Box flexDirection="row">
              <Button
                key="toggle"
                plain
                label={shown === 'playing' ? '⏸' : '▶'}
                onPress={() => control($, shown === 'playing' ? 'pause' : 'play')}
              />
              <Text> </Text>
              <Button key="skip" plain label="⏭" onPress={() => control($, 'next')} />
              <Text> </Text>
            </Box>
          ) : null}
          {canHeart ? (
            <Button key="like" plain label={pb.liked === true ? '♥' : '♡'} onPress={() => toggleLike($)} />
          ) : null}
          {volume === undefined ? null : (
            <Box flexDirection="row">
              <Text dimColor>{'  '}</Text>
              <Button
                key="mute"
                plain
                label={volume === 0 ? '🔇' : '🔈'}
                onPress={() => control($, { volume: volume === 0 ? unmuteTo : 0 })}
              />
              <Text> </Text>
              {VOLUME_STEPS.map((step, i) => (
                <Button
                  key={`vol-${step}`}
                  plain
                  label={VOLUME_GLYPHS[i]!}
                  dimColor={!isStepLit(step, volume)}
                  onPress={() => control($, { volume: step })}
                />
              ))}
            </Box>
          )}
        </Box>
      ) : null}
      <Text dimColor={shown !== 'playing'} wrap="truncate-end">
        {`${lead}${words}`}
      </Text>
    </Box>
  )
}

// ------------------------------------------------------------------ hooks

export const register: Register = (on, options) => {
  const settings = settingsOf(options)

  on('session.start', async ($, e, next) => {
    const started = await next(e)

    await $.command.register({
      name: 'spotify-login',
      description: 'Connect Spotify for the now-playing band: give your app’s Client ID, then the address the browser lands on',
      argumentHint: '<client-id> | <the 127.0.0.1 address>',
      immediate: true,
    })
    await $.command.register({
      name: 'spotify-logout',
      description: 'Disconnect Spotify and delete the stored sign-in',
      immediate: true,
    })
    await $.command.register({
      name: 'sp',
      description: 'Spotify at a word: next, pause, play, like, vol 0–100',
      argumentHint: 'next | pause | play | like | vol <0-100>',
      immediate: true,
    })
    await $.command.register({
      name: 'spotify',
      description: 'Show the Spotify band’s connection, song and polling',
      immediate: true,
    })

    const clientId = await clientIdOf($)
    const pending = (await $.store.get('pending')) as Pending | undefined
    const now = await $.clock.now()

    if (clientId !== undefined && isSealed(await $.store.get('refresh'))) {
      await setStatus($, 'idle')
      schedule($, 1_500)
    } else if (pending !== undefined && now - pending.at < PENDING_FOR) {
      const url = authorizeUrl(pending.clientId, await challengeOf(pending.verifier), pending.state)
      await setPlayback($, { status: 'signing-in', authUrl: url, canControl: true })
    } else {
      await setPlayback($, SIGNED_OUT)
    }

    return started
  })

  // Back at the keyboard after a quiet spell: look again soon, not in two minutes.
  on('prompt.submit', async ($, e, next) => {
    const { status } = await read($, playback)

    if (timer !== undefined && (status === 'idle' || status === 'offline' || status === 'paused')) {
      if (nextAt - (await $.clock.now()) > 20_000) {
        idleStreak = 0
        offlineStreak = Math.min(offlineStreak, 1)
        schedule($, 2_000)
      }
    }

    return next(e)
  })

  // Its own row, until the song has joined the sakura-hanami strip: it steps
  // aside only once the join has drawn, so the song is never lost between them.
  // With the band turned off it draws nothing, while polling goes on for the
  // sakura scene's boat and tint.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!settings.band || e.props.hasSurvey || (hasJoined && (await read($, sakuraReadings)) !== null)) {
      return next(e)
    }

    return (await part($, e, false, settings)) ?? next(e)
  })

  // Joined to the sakura-hanami strip: whatever that row is, then the song.
  // Both mods pass the row along, so it joins in either order. Turned off,
  // the song never joins and keeps its own row.
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, async ($, e, next) => {
    const beneath = await next(e)

    // Not joining, or no strip up (no readings yet, or a survey): the song keeps its own row.
    if (!settings.band || !settings.joinStrip || e.props.hasSurvey || (await read($, sakuraReadings)) === null) {
      return beneath
    }

    const joined = await part($, e, true, settings)

    if (joined === null) {
      return beneath
    }

    // The first join: draw the own row again, so it steps aside now.
    if (!hasJoined) {
      hasJoined = true
      $.ui.invalidate('ui.render')
    }

    const { Box } = $.ui.resolve(e)

    return (
      <Box key="spotify-join" flexDirection="row" flexGrow={1} alignItems="flex-end">
        {beneath}
        {joined}
      </Box>
    )
  })

  on('command.run', { command: 'spotify-login' }, async ($, e) => {
    const args = e.args.trim()

    if (args.includes('?')) {
      return { text: await finishSignIn($, args), isTextDisplayOnly: true }
    }

    if (isClientId(args)) {
      return { text: await beginSignIn($, args.toLowerCase()), isTextDisplayOnly: true }
    }

    const saved = await clientIdOf($)

    if (args === '' && saved !== undefined) {
      return { text: await beginSignIn($, saved), isTextDisplayOnly: true }
    }

    return {
      text: [
        '♪ Give your Spotify app’s Client ID: /spotify-login <client-id>',
        '',
        'From developer.spotify.com/dashboard → your app → Settings. The app needs the',
        `redirect URI ${REDIRECT_URI} and the Web API ticked. No client secret is used.`,
      ].join('\n'),
      isTextDisplayOnly: true,
    }
  })

  on('command.run', { command: 'spotify-logout' }, async $ => {
    stop()
    await forget($)
    await $.store.delete('pending')
    await $.store.delete('scopes')
    likedFor = undefined
    await setSong($, null)
    await setPlayback($, SIGNED_OUT)

    return {
      text: '♪ Disconnected from Spotify; the stored sign-in is deleted. Your Client ID is kept, so /spotify-login alone signs in again.',
      isTextDisplayOnly: true,
    }
  })

  on('command.run', { command: 'sp' }, async ($, e) => ({ text: await quick($, e.args), isTextDisplayOnly: true }))

  on('command.run', { command: 'spotify' }, async $ => {
    const pb = await read($, playback)
    const now = await read($, song)
    const clock = await $.clock.now()
    const stored = await $.store.get('refresh')
    const lines = ['♪ Spotify band', '', `status    ${pb.status}${pb.detail === undefined ? '' : `: ${pb.detail}`}`]

    if (now !== null) {
      lines.push(`song      ${now.title}${now.artist === '' ? '' : ` — ${now.artist}`} (${now.kind}, light tint ${now.mood})`)
      const like = await canLike($)
      lines.push(
        `liked     ${pb.liked === undefined ? 'unknown' : pb.liked ? 'yes ♥' : 'no'}${like === false ? ' (run /spotify-login once more to allow liking)' : ''}`,
      )
    }

    lines.push(
      `next look ${timer === undefined ? 'none scheduled' : `in ${Math.max(0, Math.round((nextAt - clock) / 1000))}s`}`,
      `controls  ${pb.canControl ? 'pause and skip on hover' : 'off (Premium or permission missing)'}`,
      `sign-in   ${isSealed(stored) ? `stored, ${whereKept(stored)}` : refresh !== undefined ? 'in memory for this session only' : 'none'}`,
      `client ID ${(await clientIdOf($)) === undefined ? 'not set' : 'set'}`,
    )

    return { text: lines.join('\n'), isTextDisplayOnly: true }
  })
}
