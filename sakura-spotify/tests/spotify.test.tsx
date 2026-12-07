import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { Song } from '../types'
import {
  base64url,
  challengeOf,
  elapsedOf,
  isClientId,
  isLikeable,
  isSongMoved,
  isStepLit,
  lineOf,
  parseContains,
  uriOf,
  VOLUME_STEPS,
  MOOD_COUNT,
  moodOf,
  nextDelay,
  parseCallback,
  parseNowPlaying,
  parseQuick,
  quickHelp,
  DEFAULT_SETTINGS,
  settingsOf,
} from '../hooks/spotify'
import { isTokenSafe, keychainAddLine, schemeFor } from '../hooks/vault'

const BAND = {
  plugin: 'sakura-spotify',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

const TRACK = {
  is_playing: true,
  progress_ms: 60_000,
  currently_playing_type: 'track',
  device: { volume_percent: 60, supports_volume: true },
  item: {
    id: '4uLU6hMCjMI75M1A2tKUQC',
    name: 'Hanami Dream',
    duration_ms: 200_000,
    artists: [{ name: 'Aoi' }, { name: 'Sora' }],
  },
}

/** How many times the player was looked at, among the requests made. */
const looks = (asked: readonly string[]) => asked.filter(url => url.includes('/me/player?')).length

const json = (status: number, body: unknown) => ({
  value: { status, ok: status >= 200 && status < 300, headers: {}, text: body === null ? '' : JSON.stringify(body) },
})

test('PKCE: the challenge is RFC 7636’s own example', async () => {
  expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  )
  expect(base64url(new Uint8Array([255, 254]))).toBe('__4')
})

test('a Client ID, and the address the browser lands on', () => {
  expect(isClientId('0123456789abcdef0123456789ABCDEF')).toBe(true)
  expect(isClientId('not-an-id')).toBe(false)
  expect(parseCallback('http://127.0.0.1:8763/callback?code=AQB&state=xyz')).toEqual({ code: 'AQB', state: 'xyz' })
  expect(parseCallback('http://127.0.0.1:8763/callback?error=access_denied&state=xyz')).toEqual({
    error: 'access_denied',
  })
  expect(parseCallback('hello')).toBe(null)
})

test('"currently playing": a track, an episode, nothing, an ad', () => {
  const track = parseNowPlaying(200, JSON.stringify(TRACK))
  expect(track.kind).toBe('playing')

  if (track.kind !== 'idle') {
    expect(track.song.artist).toBe('Aoi, Sora')
    expect(track.remainingMs).toBe(140_000)
  }

  const episode = parseNowPlaying(
    200,
    JSON.stringify({ is_playing: false, currently_playing_type: 'episode', item: { id: 'e1', name: 'Ep. 4', show: { name: 'Garden Talk' } } }),
  )
  expect(episode.kind === 'paused' && episode.song.artist === 'Garden Talk' && episode.song.kind === 'episode').toBe(true)
  expect(parseNowPlaying(204, '').kind).toBe('idle')
  expect(parseNowPlaying(200, JSON.stringify({ currently_playing_type: 'ad', item: null })).kind).toBe('idle')
})

test('each song keeps one tint', () => {
  expect(moodOf('abc')).toBe(moodOf('abc'))

  for (const id of ['a', 'b', 'c', 'd', 'track-42', '4uLU6hMCjMI75M1A2tKUQC']) {
    const mood = moodOf(id)
    expect(mood >= 0 && mood < MOOD_COUNT).toBe(true)
  }
})

test('polling is gentle and backs off', () => {
  expect(nextDelay({ kind: 'playing', remainingMs: 140_000 })).toBe(15_000)
  expect(nextDelay({ kind: 'playing', remainingMs: 2_000 })).toBe(4_000)
  expect(nextDelay({ kind: 'paused' })).toBe(30_000)
  expect(nextDelay({ kind: 'idle', streak: 1 })).toBe(60_000)
  expect(nextDelay({ kind: 'idle', streak: 9 })).toBe(120_000)
  expect(nextDelay({ kind: 'offline', streak: 1 })).toBe(30_000)
  expect(nextDelay({ kind: 'offline', streak: 3 })).toBe(120_000)
  expect(nextDelay({ kind: 'offline', streak: 12 })).toBe(300_000)
  expect(nextDelay({ kind: 'limited', retryAfterSeconds: 90 })).toBe(90_000)
})

const SONG: Song = {
  id: 'x',
  title: 'Hanami Dream',
  artist: 'Aoi',
  kind: 'track',
  mood: 1,
  durationMs: 200_000,
  progressMs: 60_000,
  at: 1_000_000,
  isPlaying: true,
}

test('the band words', () => {
  expect(lineOf(SONG, 'playing')).toBe('♪ drifting by: Hanami Dream — Aoi')
  expect(lineOf(SONG, 'paused')).toBe('♪ resting: Hanami Dream — Aoi')
  expect(lineOf(SONG, 'offline')).toBe('♪ last heard: Hanami Dream — Aoi · offline')
})

test('the scene hears of a new song, a pause or a seek, never a plain poll', () => {
  // 15 s later, 15 s further in: the same song as it should be.
  expect(isSongMoved(SONG, { ...SONG, progressMs: 75_000, at: 1_015_000 })).toBe(false)
  expect(isSongMoved(SONG, { ...SONG, id: 'y' })).toBe(true)
  expect(isSongMoved(SONG, { ...SONG, isPlaying: false, progressMs: 75_000, at: 1_015_000 })).toBe(true)
  expect(isSongMoved(SONG, { ...SONG, progressMs: 150_000, at: 1_015_000 })).toBe(true)
  expect(elapsedOf({ ...SONG, isPlaying: false }, 9_999_999)).toBe(60_000)
})

test('the volume bars light up to the volume', () => {
  expect(VOLUME_STEPS.map(step => isStepLit(step, 60))).toEqual([true, true, true, false, false])
  expect(VOLUME_STEPS.map(step => isStepLit(step, 0))).toEqual([false, false, false, false, false])
  expect(VOLUME_STEPS.map(step => isStepLit(step, 100))).toEqual([true, true, true, true, true])
})

test('a stored sign-in: refresh, look, and the band shows the song with controls', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: '0123456789abcdef0123456789abcdef', refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // DPAPI stands in: the sealed blob opens to a refresh token.
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'refresh-1\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(e.url)

    if (e.url.endsWith('/api/token')) {
      expect(String(e.init?.body).includes('grant_type=refresh_token')).toBe(true)

      return json(200, { access_token: 'access-1', expires_in: 3600 })
    }

    expect(e.init?.headers?.authorization).toBe('Bearer access-1')

    return e.url.includes('/me/library/contains') ? json(200, [false]) : json(200, TRACK)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  expect(looks(asked)).toBe(1)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora')
    expect((await ui.find({ type: 'Button', key: 'skip' })) !== undefined).toBe(true)
    // The hover area reaches the row's end, where the controls appear.
    expect((await ui.find({ type: 'Box', key: 'spotify' }))?.props.flexGrow).toBe(1)
    await ui.unmount()
  }

  // 140 s are left in the song, so the next look is in 15 s, not sooner.
  await clock.advance(14_000)
  expect(looks(asked)).toBe(1)
  await clock.advance(1_500)
  expect(looks(asked)).toBe(2)
})

test('a volume bar sets the volume, and the song joins the sakura strip', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: '0123456789abcdef0123456789abcdef', refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []
  let isSakuraUp = false

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'refresh-1', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(`${e.init?.method ?? 'GET'} ${e.url}`)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'access-1', expires_in: 3600 })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    return e.url.includes('/volume') ? json(204, null) : json(200, TRACK)
  })
  // The sakura-hanami strip: up once it has readings.
  on('state.get', (_, e, next) =>
    e.plugin === 'sakura-hanami'
      ? { value: isSakuraUp ? { value: { shape: 'readings-1', value: { model: 'x', window: 1 } }, version: 1 } : { value: undefined, version: 0 } }
      : next(e),
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(((await ui.findAll({ type: 'Button' })) ?? []).length).toBe(9) // pause, skip, like, mute, five bars
  await ui.press({ key: 'vol-80' })
  expect(asked.includes('PUT https://api.spotify.com/v1/me/player/volume?volume_percent=80')).toBe(true)
  await ui.unmount()

  // With the strip up but the song not yet drawn in it, the song keeps its
  // own row: it steps aside only once the join has drawn. (The kit runs this
  // mod alone, so sakura's row, where the join draws, is checked in a session.)
  isSakuraUp = true
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora')
  await ui.unmount()
})

test('nothing playing hides the band; offline keeps the song, dimmed', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: '0123456789abcdef0123456789abcdef', refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  let mode: 'playing' | 'offline' | 'idle' = 'playing'

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'refresh-1', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'access-1', expires_in: 3600 })
    }

    if (mode === 'offline') {
      throw new Error('getaddrinfo ENOTFOUND api.spotify.com')
    }

    return mode === 'idle' ? json(204, null) : json(200, TRACK)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  mode = 'offline'
  await clock.advance(15_500)
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /offline/ }))?.text).toBe('♪ last heard: Hanami Dream — Aoi, Sora · offline')
  expect(await ui.find({ type: 'Button', key: 'skip' })).toBe(undefined)
  await ui.unmount()

  mode = 'idle'
  await clock.advance(30_500)
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /♪/ })).toBe(undefined)
  await ui.unmount()
})

test('signed out, the band offers /spotify-login', async ($, on) => {
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /spotify-login/ }))?.text).toBe(
    '♪ Spotify: /spotify-login to show what is playing',
  )
  await ui.unmount()
})

test('songs map to library URIs; local files cannot be liked', () => {
  expect(uriOf(SONG)).toBe('spotify:track:x')
  expect(uriOf({ ...SONG, kind: 'episode', id: 'e1' })).toBe('spotify:episode:e1')
  expect(isLikeable({ ...SONG, id: '4uLU6hMCjMI75M1A2tKUQC' })).toBe(true)
  expect(isLikeable({ ...SONG, id: 'spotify:local:Artist:Album:Song:180' })).toBe(false)
  expect(parseContains('[true]')).toBe(true)
  expect(parseContains('[false]')).toBe(false)
  expect(parseContains('{"error":{}}')).toBe(undefined)
})

test('the heart likes the song and shows ♥', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, {
    clientId: '0123456789abcdef0123456789abcdef',
    refresh: { scheme: 'dpapi', blob: 'abcdef' },
  })
  const asked: string[] = []
  const toasts: string[] = []
  const scope = 'user-read-playback-state user-modify-playback-state user-library-read user-library-modify'

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'refresh-1', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(`${e.init?.method ?? 'GET'} ${e.url}`)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'access-1', expires_in: 3600, scope })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    return e.url.includes('/me/library?') ? json(200, null) : json(200, TRACK)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  // Asked once whether the song is liked: not yet, so a hollow heart.
  expect(asked.filter(url => url.includes('/me/library/contains')).length).toBe(1)
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Button', key: 'like' }))?.props.label).toBe('♡')
  await ui.press({ key: 'like' })
  await ui.unmount()

  expect(asked.includes('PUT https://api.spotify.com/v1/me/library?uris=spotify%3Atrack%3A4uLU6hMCjMI75M1A2tKUQC')).toBe(true)
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora ♥')
  expect((await ui.find({ type: 'Button', key: 'like' }))?.props.label).toBe('♥')
  await ui.unmount()
  expect(toasts.some(text => text.includes('Added to your Liked Songs'))).toBe(true)
})

test('a sign-in from before the like button asks for /spotify-login again, sending nothing', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, {
    clientId: '0123456789abcdef0123456789abcdef',
    refresh: { scheme: 'dpapi', blob: 'abcdef' },
  })
  const asked: string[] = []
  const toasts: string[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'refresh-1', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(`${e.init?.method ?? 'GET'} ${e.url}`)

    if (e.url.endsWith('/api/token')) {
      // Spotify names the permissions on each token: no library ones here.
      return json(200, { access_token: 'access-1', expires_in: 3600, scope: 'user-read-playback-state user-modify-playback-state' })
    }

    return e.url.includes('/me/library/contains')
      ? json(403, { error: { status: 403, message: 'Insufficient client scope' } })
      : json(200, TRACK)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Button', key: 'like' }))?.props.label).toBe('♡')
  await ui.press({ key: 'like' })
  await ui.unmount()

  expect(asked.some(url => url.startsWith('PUT') && url.includes('/me/library'))).toBe(false)
  expect(toasts.some(text => text.includes('/spotify-login once more'))).toBe(true)
})

// ------------------------------------------------- the sign-in at rest

/** The mod's store, in memory, readable by the test. */
function memoryStore(on: Parameters<TestBody>[1], entries: Record<string, unknown>): Map<string, unknown> {
  const kept = new Map(Object.entries(entries))

  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    kept.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...kept.keys()] }))

  return kept
}

type Ran = { argv: readonly string[]; stdin: string | undefined }

/**
 * A machine of the given kind with its secret store: `security` on Darwin,
 * `secret-tool` on Linux, each keeping one item in memory. Every run is logged.
 */
function fakeMachine(on: Parameters<TestBody>[1], sysname: 'Darwin' | 'Linux', hasTool = true) {
  const ran: Ran[] = []
  const item: { secret: string | undefined } = { secret: undefined }
  const ok = (stdout = '') => ({
    value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  const fail = { value: { exitCode: 44, stdout: '', stderr: 'not found', isStdoutTruncated: false, isStderrTruncated: false } }

  on('session.machine', () => ({
    value: { sysname, release: '1.0', machine: 'arm64', packageManagers: [], runtimes: [] },
  }))
  on('process.run', (_, e) => {
    ran.push({ argv: e.argv, stdin: e.init?.stdin })
    const [tool, verb] = e.argv

    if (!hasTool) {
      throw new Error(`spawn ${tool} ENOENT`)
    }

    if (tool === 'security' && verb === '-i') {
      const words = (e.init?.stdin ?? '').trim().split(/\s+/)
      item.secret = words[0] === 'add-generic-password' ? words[words.indexOf('-w') + 1] : item.secret

      return ok()
    }

    if ((tool === 'security' && verb === 'find-generic-password') || (tool === 'secret-tool' && verb === 'lookup')) {
      return item.secret === undefined ? fail : ok(`${item.secret}\n`)
    }

    if ((tool === 'security' && verb === 'delete-generic-password') || (tool === 'secret-tool' && verb === 'clear')) {
      const had = item.secret !== undefined
      item.secret = undefined

      return had ? ok() : fail
    }

    if (tool === 'secret-tool' && verb === 'store') {
      item.secret = e.init?.stdin

      return ok()
    }

    return fail
  })

  return { ran, item }
}

const CLIENT_ID = '0123456789abcdef0123456789abcdef'

/** Runs `/<command> <args>` as typed at the prompt. */
function runCommand($: Parameters<TestBody>[0], command: string, args = '') {
  return $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}
const CALLBACK = 'http://127.0.0.1:8763/callback?code=fake-code&state=fake-state'

/** Signs in through /spotify-login's second step, Spotify answering with `refresh`. */
async function signIn($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], refresh: string) {
  const now = Date.parse('2026-12-07T12:00:00Z')
  mock.clock(on, { now })
  const kept = memoryStore(on, {
    clientId: CLIENT_ID,
    pending: { clientId: CLIENT_ID, verifier: 'v'.repeat(64), state: 'fake-state', at: now },
  })

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', (_, e) =>
    e.url.endsWith('/api/token')
      ? json(200, { access_token: 'fake-access', refresh_token: refresh, expires_in: 3600, scope: 'user-library-modify' })
      : json(204, null),
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const { text } = await runCommand($, 'spotify-login', CALLBACK)

  return { kept, text: text ?? '' }
}

test('tokens are checked before any command text is built', () => {
  expect(isTokenSafe('AQDfake-refresh_token.~123')).toBe(true)
  expect(isTokenSafe('fake token')).toBe(false)
  expect(isTokenSafe('fake"token')).toBe(false)
  expect(isTokenSafe('fake\nadd-generic-password')).toBe(false)
  expect(isTokenSafe('')).toBe(false)
  expect(keychainAddLine('fake-refresh')).toBe(
    'add-generic-password -U -s claude-sakura-spotify -a refresh-token -w fake-refresh\n',
  )
  expect(keychainAddLine('fake; delete-generic-password')).toBe(null)
  expect(schemeFor('Windows_NT')).toBe('dpapi')
  expect(schemeFor('Darwin')).toBe('keychain')
  expect(schemeFor('Linux')).toBe('secret-service')
})

test('macOS: the sign-in goes to the login Keychain on stdin, never on the command line', async ($, on) => {
  const mac = fakeMachine(on, 'Darwin')
  const { kept, text } = await signIn($, on, 'fake-refresh-mac')

  expect(text.includes('macOS login Keychain')).toBe(true)
  expect(mac.item.secret).toBe('fake-refresh-mac')
  // Written through `security -i`, the token in its standard input alone.
  expect(mac.ran[0]?.argv).toEqual(['security', '-i'])
  expect(mac.ran[0]?.stdin).toBe('add-generic-password -U -s claude-sakura-spotify -a refresh-token -w fake-refresh-mac\n')
  // Then read back to check it landed.
  expect(mac.ran[1]?.argv).toEqual(['security', 'find-generic-password', '-s', 'claude-sakura-spotify', '-a', 'refresh-token', '-w'])
  expect(mac.ran.some(one => one.argv.some(arg => arg.includes('fake-refresh-mac')))).toBe(false)
  // The mod's store keeps a marker, not the token.
  const marker = kept.get('refresh') as { scheme?: string; stamp?: string }
  expect(marker.scheme).toBe('keychain')
  expect(JSON.stringify(marker).includes('fake-refresh-mac')).toBe(false)

  const status = await runCommand($, 'spotify')
  expect((status.text ?? '').includes('stored, encrypted in the macOS login Keychain')).toBe(true)

  // Sign-out deletes the Keychain item too.
  await runCommand($, 'spotify-logout')
  expect(mac.ran.at(-1)?.argv).toEqual(['security', 'delete-generic-password', '-s', 'claude-sakura-spotify', '-a', 'refresh-token'])
  expect(mac.item.secret).toBe(undefined)
  expect(kept.has('refresh')).toBe(false)
})

test('macOS: a later session reads the token back from the Keychain', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  const mac = fakeMachine(on, 'Darwin')
  mac.item.secret = 'fake-refresh-kept'
  memoryStore(on, { clientId: CLIENT_ID, refresh: { scheme: 'keychain', stamp: 'fake-stamp' } })
  const bodies: string[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', (_, e) => {
    bodies.push(String(e.init?.body ?? ''))

    return e.url.endsWith('/api/token') ? json(200, { access_token: 'fake-access', expires_in: 3600 }) : json(204, null)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)
  const status = await runCommand($, 'spotify')

  expect(mac.ran.some(one => one.argv[1] === 'find-generic-password')).toBe(true)
  expect(bodies.some(body => body.includes('refresh_token=fake-refresh-kept'))).toBe(true)
  expect((status.text ?? '').includes('Keychain')).toBe(true)
})

test('Linux: libsecret stores from stdin, reads back, and sign-out clears it', async ($, on) => {
  const linux = fakeMachine(on, 'Linux')
  const { kept, text } = await signIn($, on, 'fake-refresh-linux')

  expect(text.includes('libsecret')).toBe(true)
  expect(linux.ran[0]?.argv).toEqual([
    'secret-tool',
    'store',
    '--label=Claude sakura-spotify sign-in',
    'service',
    'claude-sakura-spotify',
    'account',
    'refresh-token',
  ])
  expect(linux.ran[0]?.stdin).toBe('fake-refresh-linux')
  expect(linux.ran[1]?.argv).toEqual(['secret-tool', 'lookup', 'service', 'claude-sakura-spotify', 'account', 'refresh-token'])
  expect(linux.ran.some(one => one.argv.some(arg => arg.includes('fake-refresh-linux')))).toBe(false)
  expect((kept.get('refresh') as { scheme?: string }).scheme).toBe('secret-service')

  await runCommand($, 'spotify-logout')
  expect(linux.ran.at(-1)?.argv).toEqual(['secret-tool', 'clear', 'service', 'claude-sakura-spotify', 'account', 'refresh-token'])
  expect(linux.item.secret).toBe(undefined)
})

test('no secret store, or an odd token: memory only, as before', async ($, on) => {
  const mac = fakeMachine(on, 'Darwin', false)
  const { kept, text } = await signIn($, on, 'fake-refresh-mac')

  expect(text.includes('kept in memory only')).toBe(true)
  expect(kept.has('refresh')).toBe(false)
  expect(mac.ran.length > 0).toBe(true)
})

test('a token with characters outside the URL-safe set never reaches security', async ($, on) => {
  const mac = fakeMachine(on, 'Darwin')
  const { kept, text } = await signIn($, on, 'fake refresh; rm')

  expect(text.includes('kept in memory only')).toBe(true)
  expect(kept.has('refresh')).toBe(false)
  expect(mac.ran.some(one => one.argv[0] === 'security' && one.argv[1] === '-i')).toBe(false)
})

// ------------------------------------------------------------- /sp quick

test('/sp reads its words', () => {
  expect(parseQuick('next')).toEqual({ kind: 'next' })
  expect(parseQuick('  Pause ')).toEqual({ kind: 'pause' })
  expect(parseQuick('play')).toEqual({ kind: 'play' })
  expect(parseQuick('resume')).toEqual({ kind: 'play' })
  expect(parseQuick('like')).toEqual({ kind: 'like' })
  expect(parseQuick('vol 40')).toEqual({ kind: 'volume', volume: 40 })
  expect(parseQuick('volume 0')).toEqual({ kind: 'volume', volume: 0 })
  expect(parseQuick('vol 100%')).toEqual({ kind: 'volume', volume: 100 })
  expect(parseQuick('vol 101').kind).toBe('help')
  expect(parseQuick('vol -5').kind).toBe('help')
  expect(parseQuick('vol loud').kind).toBe('help')
  expect(parseQuick('vol').kind).toBe('help')
  expect(parseQuick('')).toEqual({ kind: 'help' })
  expect(parseQuick('dance').kind).toBe('help')
  expect(parseQuick('next please').kind).toBe('help')
  expect(quickHelp()).toBe('♪ Try /sp next · pause · play · like · vol 0–100')
})

/** A signed-in session with a song loaded; Spotify answers each control with `answer`. */
async function quickSession(
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  answer: (method: string, url: string) => ReturnType<typeof json> | undefined = () => undefined,
  player: unknown = TRACK,
) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []
  const toasts: string[] = []
  const scope = 'user-modify-playback-state user-library-modify'

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (method === 'GET') {
      return player === null ? json(204, null) : json(200, player)
    }

    asked.push(`${method} ${e.url}`)

    return answer(method, e.url) ?? json(204, null)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return { asked, toasts, sp: async (args: string) => (await runCommand($, 'sp', args)).text }
}

test('/sp next, pause, vol and like each reach their endpoint, in one short line', async ($, on) => {
  const { asked, toasts, sp } = await quickSession($, on)
  const result = await runCommand($, 'sp', 'next')

  expect(result.text).toBe('♪ skipped')
  expect(result.isTextDisplayOnly).toBe(true)
  expect(asked.at(-1)).toBe('POST https://api.spotify.com/v1/me/player/next')

  expect(await sp('pause')).toBe('♪ paused')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/pause')

  expect(await sp('vol 40')).toBe('♪ volume 40%')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/volume?volume_percent=40')

  expect(await sp('volume 0')).toBe('♪ volume 0%')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/volume?volume_percent=0')

  expect(await sp('like')).toBe('♥ added to your Liked Songs')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/library?uris=spotify%3Atrack%3A4uLU6hMCjMI75M1A2tKUQC')
  expect(await sp('like')).toBe('♡ removed from your Liked Songs')
  expect(asked.at(-1)).toBe('DELETE https://api.spotify.com/v1/me/library?uris=spotify%3Atrack%3A4uLU6hMCjMI75M1A2tKUQC')

  // The line says it all: no toast on top.
  expect(toasts).toEqual([])

  const before = asked.length
  expect(await sp('')).toBe('♪ Try /sp next · pause · play · like · vol 0–100')
  expect(await sp('vol 400')).toBe('♪ the volume is a number from 0 to 100. Try /sp next · pause · play · like · vol 0–100')
  expect(asked.length).toBe(before)
})

test('/sp play and resume reach play from a pause', async ($, on) => {
  const { asked, sp } = await quickSession($, on, undefined, { ...TRACK, is_playing: false })

  expect(await sp('play')).toBe('♪ playing')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/play')
  expect(await sp('resume')).toBe('♪ playing')
  expect(asked.filter(one => one.endsWith('/me/player/play')).length).toBe(2)
  expect(await sp('pause')).toBe('♪ already paused')
})

test('/sp without Premium, and with no active device', async ($, on) => {
  const { sp } = await quickSession($, on, (_, url) =>
    url.endsWith('/next')
      ? json(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } })
      : json(404, { error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } }),
  )

  expect(await sp('next')).toBe('♪ That needs Spotify Premium (liking doesn’t).')
  expect(await sp('vol 30')).toBe('♪ No active Spotify device: start playing in the Spotify app first.')
})

test('/sp with nothing playing', async ($, on) => {
  const { asked, sp } = await quickSession($, on, () => json(404, { error: { status: 404, reason: 'NO_ACTIVE_DEVICE' } }), null)

  expect(await sp('pause')).toBe('♪ Nothing is playing right now.')
  expect(await sp('like')).toBe('♪ Nothing is playing right now.')
  expect(asked.length).toBe(0)
  expect(await sp('play')).toBe('♪ No active Spotify device: start playing in the Spotify app first.')
})

test('/sp signed out', async ($, on) => {
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await runCommand($, 'sp', 'next')).text).toBe('♪ Not signed in to Spotify: run /spotify-login first.')
})

// -------------------------------------------------------------- settings

test('settings: the defaults are today’s behavior, and odd values fall back to them', () => {
  expect(DEFAULT_SETTINGS).toEqual({ band: true, controls: true, joinStrip: true, signInHint: true })
  expect(settingsOf({})).toEqual(DEFAULT_SETTINGS)
  expect(settingsOf(undefined)).toEqual(DEFAULT_SETTINGS)
  expect(settingsOf({ band: false, controls: 'no' })).toEqual({ ...DEFAULT_SETTINGS, band: false })
})

/** A signed-in session with a song playing, and the requests it made. */
async function playingSession($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(e.url)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600 })
    }

    return e.url.includes('/me/library/contains') ? json(200, [false]) : json(200, TRACK)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return { asked }
}

test('settings: the defaults draw the band with its controls', { options: DEFAULT_SETTINGS }, async ($, on) => {
  await playingSession($, on)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora')
  expect(((await ui.findAll({ type: 'Button' })) ?? []).length).toBe(9)
  await ui.unmount()
})

test('settings: band off draws nothing but still follows Spotify', { options: { band: false } }, async ($, on) => {
  const { asked } = await playingSession($, on)

  expect(looks(asked)).toBe(1)
  expect((await runCommand($, 'spotify')).text?.includes('Hanami Dream')).toBe(true)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /♪/ })).toBe(undefined)
    await ui.unmount()
  }
})

test('settings: controls off keeps the song, without the hover row', { options: { controls: false } }, async ($, on) => {
  await playingSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora')
    expect(await ui.find({ type: 'Button' })).toBe(undefined)
    await ui.unmount()
  }
})

test('settings: sign-in hint off shows nothing while signed out', { options: { signInHint: false } }, async ($, on) => {
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /spotify-login/ })).toBe(undefined)
  await ui.unmount()
})

// joinStrip is read by the hook on sakura-hanami's own row, which the kit does
// not draw (it runs this mod alone), so that join is checked in a session; its
// value and default are checked above with the others.
