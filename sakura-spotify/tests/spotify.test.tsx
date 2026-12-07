import { expect, mock, test } from 'claude-code/testing'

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
} from '../hooks/spotify'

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
