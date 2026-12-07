import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { setAccess } from '../hooks/core'
import type { PlayerLook } from '../hooks/core'
import {
  forgetPanelData,
  isRecentWanted,
  nowPictureOf,
  panelDataOnIdle,
  panelDataOnPlayer,
  parseRecent,
  pickImage,
  pictureOf,
  playTrack,
  RECENT_AFTER_SONG_MS,
  refreshRecent,
} from '../hooks/panel-data'

import type { Engine, On } from './kit'
import { CLIENT_ID, json, playingSession, SONG, TRACK } from './kit'

// The side panel's data: recently played, the song's picture, playing a picked song.

const IMAGES = [
  { url: 'https://i.scdn.co/image/fake-640', width: 640, height: 640 },
  { url: 'https://i.scdn.co/image/fake-300', width: 300, height: 300 },
  { url: 'https://i.scdn.co/image/fake-64', width: 64, height: 64 },
]

/** The player's answer with a track whose album has `images`, under song id `id`. */
const withArt = (id: string, images: unknown) => ({
  ...TRACK,
  item: { ...TRACK.item, id, album: { name: 'Spring', images } },
})

const RECENT = {
  items: [
    {
      track: {
        uri: 'spotify:track:1111111111111111111111',
        name: 'Older Song',
        type: 'track',
        is_local: false,
        duration_ms: 180_000,
        artists: [{ name: 'Aoi' }],
        album: { images: IMAGES },
      },
      played_at: '2026-12-07T10:00:00.000Z',
    },
    {
      track: {
        uri: 'spotify:local:Artist:Album:Home+Tape:200',
        name: 'Home Tape',
        type: 'track',
        is_local: true,
        duration_ms: 200_000,
        artists: [{ name: 'Me' }],
        album: { images: [] },
      },
      played_at: '2026-12-07T11:00:00.000Z',
    },
    {
      track: {
        uri: 'spotify:track:2222222222222222222222',
        name: 'Newest Song',
        type: 'track',
        is_local: false,
        duration_ms: 210_000,
        artists: [{ name: 'Aoi' }, { name: 'Sora' }],
        album: { images: [{ url: 'https://i.scdn.co/image/no-size', width: null, height: null }] },
      },
      played_at: '2026-12-07T11:30:00.000Z',
    },
  ],
  cursors: { after: '1796643000000', before: '1796637600000' },
  limit: 10,
}

test('recently played: newest first, local files left out, the smallest picture', () => {
  const list = parseRecent(JSON.stringify(RECENT))

  expect(list).toEqual([
    {
      uri: 'spotify:track:2222222222222222222222',
      title: 'Newest Song',
      artist: 'Aoi, Sora',
      kind: 'track',
      durationMs: 210_000,
      art: 'https://i.scdn.co/image/no-size',
      playedAt: Date.parse('2026-12-07T11:30:00.000Z'),
    },
    {
      uri: 'spotify:track:1111111111111111111111',
      title: 'Older Song',
      artist: 'Aoi',
      kind: 'track',
      durationMs: 180_000,
      art: 'https://i.scdn.co/image/fake-64',
      playedAt: Date.parse('2026-12-07T10:00:00.000Z'),
    },
  ])
  expect(parseRecent(JSON.stringify({ items: [] }))).toEqual([])
  expect(parseRecent('not json')).toBe(null)
  expect(parseRecent(JSON.stringify({ error: { status: 401 } }))).toBe(null)
  // A track without a picture lists without `art`.
  const bare = parseRecent(
    JSON.stringify({ items: [{ track: { ...RECENT.items[0]?.track, album: { images: [] } }, played_at: '2026-12-07T10:00:00Z' }] }),
  )
  expect(bare?.[0]?.art).toBe(undefined)
})

test('the song’s picture: the smallest at least 120 px, else the largest', () => {
  expect(pickImage(IMAGES, 120)).toBe('https://i.scdn.co/image/fake-300')
  expect(pickImage(IMAGES, 0)).toBe('https://i.scdn.co/image/fake-64')
  expect(pickImage(IMAGES, 1000)).toBe('https://i.scdn.co/image/fake-640')
  expect(pickImage([{ url: 'https://i.scdn.co/image/a', width: 64, height: 64 }, { url: 'https://i.scdn.co/image/b', width: 100, height: 100 }], 120)).toBe(
    'https://i.scdn.co/image/b',
  )
  expect(pickImage([], 120)).toBe(undefined)
  expect(pickImage(undefined, 120)).toBe(undefined)

  // A track: its album's pictures.
  expect(pictureOf(withArt('t1', IMAGES).item, 120)).toBe('https://i.scdn.co/image/fake-300')
  // An episode: its own pictures, else its show's.
  expect(pictureOf({ type: 'episode', images: IMAGES, show: { images: [] } }, 120)).toBe('https://i.scdn.co/image/fake-300')
  expect(pictureOf({ type: 'episode', images: [], show: { images: IMAGES } }, 120)).toBe('https://i.scdn.co/image/fake-300')
  // A local file or an ad: none.
  expect(pictureOf({ album: { images: [] } }, 120)).toBe(null)
  expect(pictureOf(null, 120)).toBe(null)

  expect(nowPictureOf(JSON.stringify(withArt('t1', IMAGES)))).toBe('https://i.scdn.co/image/fake-300')
  expect(nowPictureOf(JSON.stringify({ ...TRACK, item: null }))).toBe(null)
  expect(nowPictureOf('')).toBe(null)
})

// ------------------------------------------------- the song's picture, live

/**
 * A signed-in session whose player answer the test changes as it goes
 * (`player.body`, null for nothing playing), with every request and every
 * state write the mod made.
 */
async function artSession($: Engine, on: On, first: unknown) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const player = { body: first }
  const asked: string[] = []
  const written: { key: string; value: unknown }[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('state.set', (_, e, next) => {
    written.push({ key: e.key, value: (e.value as { value?: unknown } | undefined)?.value })

    return next(e)
  })
  on('http.fetch', (_, e) => {
    asked.push(e.url)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope: 'user-read-playback-state user-read-recently-played' })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    return player.body === null ? json(204, null) : json(200, player.body)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return {
    clock,
    player,
    asked,
    art: () => written.filter(one => one.key === 'nowArt').map(one => one.value),
  }
}

test('nowArt changes with the song, never with a plain poll, and goes when nothing plays', async ($, on) => {
  const s = await artSession($, on, withArt('song-a', IMAGES))

  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300'])

  // The same song, looked at again (140 s left: the next look is in 15 s): nothing new.
  await s.clock.advance(16_000)
  expect(s.asked.filter(url => url.includes('/me/player?')).length).toBe(2)
  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300'])

  // A new song with its own picture.
  s.player.body = withArt('song-b', [{ url: 'https://i.scdn.co/image/fake-b', width: 300, height: 300 }])
  await s.clock.advance(16_000)
  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300', 'https://i.scdn.co/image/fake-b'])

  // Nothing plays: the picture goes. Then the same song again: it comes back.
  s.player.body = null
  await s.clock.advance(16_000)
  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300', 'https://i.scdn.co/image/fake-b', null])
  s.player.body = withArt('song-b', [{ url: 'https://i.scdn.co/image/fake-b', width: 300, height: 300 }])
  await s.clock.advance(120_000)
  expect(s.asked.filter(url => url.includes('/me/player?')).length).toBeGreaterThan(4)
  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300', 'https://i.scdn.co/image/fake-b', null, 'https://i.scdn.co/image/fake-b'])

  // Never asked for, recently played is never read: polling stays as it was.
  expect(s.asked.some(url => url.includes('recently-played'))).toBe(false)
})

test('an episode shows its own picture, and a song without one shows none', async ($, on) => {
  const s = await artSession($, on, {
    ...TRACK,
    currently_playing_type: 'episode',
    item: { id: 'ep-1', name: 'Garden Talk 4', duration_ms: 200_000, images: IMAGES, show: { name: 'Garden Talk', images: [] } },
  })

  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300'])

  s.player.body = withArt('local-1', [])
  await s.clock.advance(16_000)
  expect(s.art()).toEqual(['https://i.scdn.co/image/fake-300', null])
})

test('the band still plays as before with the panel data in', async ($, on) => {
  const { asked } = await playingSession($, on)

  expect(asked.some(url => url.includes('recently-played'))).toBe(false)
})

// ------------------------------------------------ recently played, by hand
//
// The panel asks for recently played when it opens. A test's import of the
// module is its own copy, apart from the copy the engine loaded, so these
// drive that copy with a small stand-in for `$`.

type Fake = {
  $: EngineInterface
  asked: string[]
  /** Each value written to `recent`. */
  recentWrites: unknown[]
  /** Moves the stand-in clock on, running what falls due. */
  advance: (ms: number) => Promise<void>
}

/** Lets the work a call started without awaiting settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await Promise.resolve()
  }
}

function fakeEngine(scopes: string | undefined, answer: (url: string) => { status: number; text: string }): Fake {
  let now = Date.parse('2026-12-07T12:00:00Z')
  const timers: { at: number; run: () => void; isCancelled: boolean }[] = []
  const state = new Map<string, { value: unknown; version: number }>()
  const asked: string[] = []
  const recentWrites: unknown[] = []

  const fake = {
    clock: {
      now: async () => now,
      after: (ms: number, run: () => void) => {
        const timer = { at: now + ms, run, isCancelled: false }
        timers.push(timer)

        return {
          cancel: () => {
            timer.isCancelled = true
          },
        }
      },
    },
    store: {
      get: async (key: string) => (key === 'scopes' ? scopes : undefined),
      set: async () => undefined,
      delete: async () => undefined,
    },
    http: {
      fetch: async (url: string, init?: { method?: string }) => {
        asked.push(`${init?.method ?? 'GET'} ${url}`)
        const { status, text } = answer(url)

        return { status, ok: status >= 200 && status < 300, headers: {}, text }
      },
    },
    state: {
      get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
      set: async (ref: { key: string }, value: unknown, options?: { ifVersion?: number }) => {
        const was = state.get(ref.key) ?? { value: undefined, version: 0 }

        if (options?.ifVersion !== undefined && options.ifVersion !== was.version) {
          return { isSet: false, version: was.version }
        }

        state.set(ref.key, { value, version: was.version + 1 })

        if (ref.key === 'recent') {
          recentWrites.push((value as { value?: unknown } | undefined)?.value)
        }

        return { isSet: true, version: was.version + 1 }
      },
    },
    ui: { toast: () => undefined, log: () => undefined, invalidate: () => undefined },
  }

  return {
    $: fake as unknown as EngineInterface,
    asked,
    recentWrites,
    advance: async (ms: number) => {
      now += ms

      for (const timer of timers.filter(one => !one.isCancelled && one.at <= now)) {
        timer.isCancelled = true
        timer.run()
      }

      await settle()
    },
  }
}

const lookAt = (id: string): PlayerLook => ({
  now: { kind: 'playing', song: { ...SONG, id }, remainingMs: 100_000, volume: 50 },
  token: 'fake-access',
  text: JSON.stringify(withArt(id, IMAGES)),
})

const recentAnswer = (url: string) =>
  url.includes('recently-played') ? { status: 200, text: JSON.stringify(RECENT) } : { status: 404, text: '' }

const recentReads = (asked: readonly string[]) => asked.filter(one => one.includes('recently-played')).length

test('recently played: read when the panel asks, then once per new song, never per poll', async () => {
  forgetPanelData()
  setAccess('fake-access', Date.parse('2026-12-08T00:00:00Z'))
  const fake = fakeEngine('user-read-playback-state user-read-recently-played', recentAnswer)

  // Before the panel asks, songs come and go without a read.
  await panelDataOnPlayer(fake.$, lookAt('song-a'))
  await panelDataOnPlayer(fake.$, lookAt('song-b'))
  await fake.advance(RECENT_AFTER_SONG_MS)
  expect(recentReads(fake.asked)).toBe(0)
  expect(isRecentWanted()).toBe(false)

  // The panel opens: one read, at the endpoint the docs give.
  await refreshRecent(fake.$)
  expect(isRecentWanted()).toBe(true)
  expect(fake.asked).toEqual(['GET https://api.spotify.com/v1/me/player/recently-played?limit=10'])
  expect((fake.recentWrites[0] as { title: string }[]).map(one => one.title)).toEqual(['Newest Song', 'Older Song'])

  // The same song, looked at again and again: nothing more.
  await panelDataOnPlayer(fake.$, lookAt('song-b'))
  await panelDataOnPlayer(fake.$, lookAt('song-b'))
  await fake.advance(60_000)
  expect(recentReads(fake.asked)).toBe(1)

  // A new song: one read, a few seconds on, however many looks see it.
  await panelDataOnPlayer(fake.$, lookAt('song-c'))
  await panelDataOnPlayer(fake.$, lookAt('song-c'))
  expect(recentReads(fake.asked)).toBe(1)
  await fake.advance(RECENT_AFTER_SONG_MS)
  expect(recentReads(fake.asked)).toBe(2)
  await panelDataOnPlayer(fake.$, lookAt('song-c'))
  await fake.advance(60_000)
  expect(recentReads(fake.asked)).toBe(2)

  // The same list again is not written again.
  expect(fake.recentWrites.length).toBe(1)
})

test('recently played without its permission: nothing sent, the list left as it was', async () => {
  forgetPanelData()
  setAccess('fake-access', Date.parse('2026-12-08T00:00:00Z'))
  // A sign-in from before the panel: Spotify named its permissions, without this one.
  const fake = fakeEngine('user-read-playback-state user-modify-playback-state', recentAnswer)

  await refreshRecent(fake.$)
  await panelDataOnPlayer(fake.$, lookAt('song-a'))
  await panelDataOnPlayer(fake.$, lookAt('song-b'))
  await fake.advance(RECENT_AFTER_SONG_MS)

  expect(fake.asked).toEqual([])
  expect(fake.recentWrites).toEqual([])
})

test('recently played refused or unreachable: the list stays as it was', async () => {
  forgetPanelData()
  setAccess('fake-access', Date.parse('2026-12-08T00:00:00Z'))
  let status = 200
  const fake = fakeEngine(undefined, url => (status === 200 ? recentAnswer(url) : { status, text: '{"error":{"status":403,"message":"Forbidden"}}' }))

  await refreshRecent(fake.$)
  expect(fake.recentWrites.length).toBe(1)

  status = 403
  await refreshRecent(fake.$)
  expect(recentReads(fake.asked)).toBe(2)
  expect(fake.recentWrites.length).toBe(1)
})

test('nowArt by hand: written only when it changes, and cleared when nothing plays', async () => {
  forgetPanelData()
  const fake = fakeEngine(undefined, () => ({ status: 404, text: '' }))
  const art: unknown[] = []
  const state = fake.$.state as unknown as { set: (ref: { key: string }, value: unknown, o?: unknown) => Promise<unknown> }
  const set = state.set.bind(state)
  state.set = async (ref, value, o) => {
    if (ref.key === 'nowArt') {
      art.push((value as { value?: unknown }).value)
    }

    return set(ref, value, o)
  }

  await panelDataOnPlayer(fake.$, lookAt('song-a'))
  await panelDataOnPlayer(fake.$, lookAt('song-a'))
  expect(art).toEqual(['https://i.scdn.co/image/fake-300'])

  await panelDataOnIdle(fake.$)
  await panelDataOnIdle(fake.$)
  expect(art).toEqual(['https://i.scdn.co/image/fake-300', null])
})

test('a song picked in the panel plays; a local file is refused without a request', async () => {
  forgetPanelData()
  setAccess('fake-access', Date.parse('2026-12-08T00:00:00Z'))
  const fake = fakeEngine(undefined, () => ({ status: 204, text: '' }))

  expect(await playTrack(fake.$, 'spotify:track:2222222222222222222222')).toBe('ok')
  expect(fake.asked).toEqual(['PUT https://api.spotify.com/v1/me/player/play'])
  expect(await playTrack(fake.$, 'spotify:local:Artist:Album:Home+Tape:200')).toEqual({ error: 'not a Spotify track or episode' })
  expect(fake.asked.length).toBe(1)
})
