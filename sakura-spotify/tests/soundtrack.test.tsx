import { expect, mock, test } from 'claude-code/testing'

import type { Track } from '../types'
import {
  batches,
  defaultPlaylistName,
  isHeardEnough,
  isPlaylistable,
  listenStep,
  parseCreated,
  PLAYLIST_DESCRIPTION,
  smallestArt,
  soundtrackLine,
  trackOfPlayer,
  withTrack,
} from '../hooks/soundtrack'

import type { Engine, On } from './kit'
import { CLIENT_ID, json, runCommand, TRACK } from './kit'

// The session soundtrack: songs heard this session, kept in order.

const T0 = Date.parse('2026-12-07T12:00:00Z')

type Playing = { id: string; name: string; artist: string; durationMs: number; startedAt: number; isLocal?: boolean }

const song = (id: string, name: string, artist: string, startedAt: number, durationMs = 200_000): Playing => ({
  id,
  name,
  artist,
  durationMs,
  startedAt,
})

/** What `/me/player` answers at `now` while `one` plays from its start. */
function playerOf(one: Playing, now: number) {
  return {
    is_playing: true,
    progress_ms: Math.max(0, Math.min(one.durationMs, now - one.startedAt)),
    currently_playing_type: 'track',
    device: { volume_percent: 60, supports_volume: true },
    item: {
      id: one.isLocal === true ? null : one.id,
      uri: one.isLocal === true ? `spotify:local:${one.artist}::${one.name}:200` : `spotify:track:${one.id}`,
      is_local: one.isLocal === true,
      name: one.name,
      duration_ms: one.durationMs,
      artists: [{ name: one.artist }],
      album: {
        images: [
          { url: 'https://i.scdn.co/image/big', width: 640 },
          { url: 'https://i.scdn.co/image/small', width: 64 },
          { url: 'https://i.scdn.co/image/mid', width: 300 },
        ],
      },
    },
  }
}

type Options = {
  /** What the soundtrack held before this load (an earlier load of the mod wrote it). */
  seeded?: Track[]
  /** The permissions the token answer says the sign-in holds. */
  scope?: string
  /** Spotify's answer to each POST, else 201 with an empty body. */
  answer?: (method: string, url: string, body: unknown) => ReturnType<typeof json> | undefined
}

/** A signed-in session whose player plays `now.playing`, a clock to move, and the requests made. */
async function session($: Engine, on: On, first: Playing, options: Options = {}) {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const now = { playing: first }
  const sent: { method: string; url: string; body: unknown }[] = []
  const scope = options.scope ?? 'user-modify-playback-state user-library-modify playlist-modify-private'

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))

  if (options.seeded !== undefined) {
    const seeded = options.seeded

    on('state.get', (_, e, next) =>
      e.key === 'soundtrack' ? { value: { value: { shape: 'soundtrack-1', value: seeded }, version: 1 } } : next(e),
    )
  }
  on('process.run', () => ({
    value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (method === 'GET' && e.url.includes('/me/player?')) {
      return json(200, playerOf(now.playing, clock.now()))
    }

    // What other features read on their own (the queue, pictures): not the
    // soundtrack's to count, and answered as nothing there.
    if (!e.url.includes('/playlists')) {
      return json(404, null)
    }

    const body = typeof e.init?.body === 'string' && e.init.body !== '' ? (JSON.parse(e.init.body) as unknown) : null
    sent.push({ method, url: e.url, body })

    return options.answer?.(method, e.url, body) ?? json(201, {})
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return {
    now,
    sent,
    clock,
    /** Plays `one` from this moment. */
    play: (one: Omit<Playing, 'startedAt'>) => {
      now.playing = { ...one, startedAt: clock.now() }
    },
    sp: async (args: string) => (await runCommand($, 'sp', args)).text,
  }
}

const A = { id: 'aaaaaaaaaaaaaaaaaaaaaa', name: 'Petal Drift', artist: 'Aoi', durationMs: 200_000 }
const B = { id: 'bbbbbbbbbbbbbbbbbbbbbb', name: 'Lantern Walk', artist: 'Sora', durationMs: 200_000 }
const C = { id: 'cccccccccccccccccccccc', name: 'Night Ferry', artist: 'Ren', durationMs: 200_000 }

// ------------------------------------------------------------ pure parts

test('the player JSON as a Track: uri, words, the smallest picture; local files and nothing are none', () => {
  const track = trackOfPlayer(JSON.stringify(playerOf(song(A.id, A.name, A.artist, 0), 30_000)))

  expect(track).toEqual({
    uri: `spotify:track:${A.id}`,
    title: 'Petal Drift',
    artist: 'Aoi',
    kind: 'track',
    durationMs: 200_000,
    art: 'https://i.scdn.co/image/small',
  })

  // The kit's player answer has an id but no uri: the uri comes from the id.
  expect(trackOfPlayer(JSON.stringify(TRACK))?.uri).toBe(`spotify:track:${TRACK.item.id}`)
  expect(trackOfPlayer(JSON.stringify(TRACK))?.art).toBeUndefined()

  const episode = trackOfPlayer(
    JSON.stringify({
      currently_playing_type: 'episode',
      item: {
        uri: 'spotify:episode:eeeeeeeeeeeeeeeeeeeeee',
        name: 'Ep. 4',
        duration_ms: 1_800_000,
        show: { name: 'Quiet Hours', images: [{ url: 'https://i.scdn.co/image/show', width: 64 }] },
      },
    }),
  )
  expect(episode).toEqual({
    uri: 'spotify:episode:eeeeeeeeeeeeeeeeeeeeee',
    title: 'Ep. 4',
    artist: 'Quiet Hours',
    kind: 'episode',
    durationMs: 1_800_000,
    art: 'https://i.scdn.co/image/show',
  })

  expect(trackOfPlayer(JSON.stringify(playerOf({ ...song('x', 'Demo', 'Me', 0), isLocal: true }, 0)))).toBeNull()
  expect(trackOfPlayer(JSON.stringify({ item: null }))).toBeNull()
  expect(trackOfPlayer('not json')).toBeNull()
  expect(isPlaylistable('spotify:local:Me::Demo:200')).toBe(false)
  expect(smallestArt([{ url: 'a' }, { url: 'b', width: 10 }])).toBe('b')
  expect(smallestArt(undefined)).toBeUndefined()
})

test('listening: progress counts up to the time that passed; seeks and replays add nothing', () => {
  // First sight mid-song, with no earlier look: nothing heard yet.
  let at = listenStep(undefined, 'u:a', 50_000, 1_000)
  expect(at.heardMs).toBe(0)

  at = listenStep(at, 'u:a', 65_000, 16_000)
  expect(at.heardMs).toBe(15_000)

  // A seek forward of a minute in 15 s: counts 15 s (and a little slack), not 60.
  at = listenStep(at, 'u:a', 140_000, 31_000)
  expect(at.heardMs).toBe(32_000)

  // A seek back: nothing.
  at = listenStep(at, 'u:a', 10_000, 46_000)
  expect(at.heardMs).toBe(32_000)

  // A new song since the last look: what it played since then, at most.
  expect(listenStep(at, 'u:b', 9_000, 61_000).heardMs).toBe(9_000)
  expect(listenStep(at, 'u:b', 90_000, 61_000).heardMs).toBe(15_000)
  expect(listenStep(at, 'u:b', 9_000, 61_000).isKept).toBe(false)

  expect(isHeardEnough(29_999, 200_000)).toBe(false)
  expect(isHeardEnough(30_000, 200_000)).toBe(true)
  // A short song: half of it is enough.
  expect(isHeardEnough(20_000, 40_000)).toBe(true)
  expect(isHeardEnough(19_000, 40_000)).toBe(false)
  expect(isHeardEnough(30_000, 0)).toBe(true)
})

test('the soundtrack adds in order, never twice in a row, and keeps the last 200', () => {
  const t = (n: number): Track => ({ uri: `spotify:track:${n}`, title: `T${n}`, artist: 'A', kind: 'track', durationMs: 1 })

  expect(withTrack([t(1)], t(2)).map(one => one.title)).toEqual(['T1', 'T2'])
  expect(withTrack([t(1), t(2)], t(2)).map(one => one.title)).toEqual(['T1', 'T2'])
  expect(withTrack([t(1), t(2)], t(1)).map(one => one.title)).toEqual(['T1', 'T2', 'T1'])

  let list: Track[] = []

  for (let n = 0; n < 205; n++) {
    list = withTrack(list, t(n))
  }

  expect(list.length).toBe(200)
  expect(list[0]?.title).toBe('T5')
  expect(list.at(-1)?.title).toBe('T204')
})

test('the /sp soundtrack line: how many, the newest few first', () => {
  const t = (title: string, artist: string): Track => ({ uri: 'spotify:track:x', title, artist, kind: 'track', durationMs: 1 })

  expect(soundtrackLine([])).toContain('No songs')
  expect(soundtrackLine([t('One', 'A')])).toBe('♪ 1 song this session, lately: One — A')
  expect(soundtrackLine([t('One', 'A'), t('Two', 'B'), t('Three', 'C'), t('Four', 'D')])).toBe(
    '♪ 4 songs this session, lately: Four — D · Three — C · Two — B',
  )
  expect(soundtrackLine([t('A very long title that goes on and on and on', 'Someone')])).toContain('…')
})

// ------------------------------------------------------------ remembering

test('songs heard for 30 s join the soundtrack in order, as the clock moves across two songs', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0))

  expect(await s.sp('soundtrack')).toContain('No songs')

  await s.clock.advance(20_000)
  expect(await s.sp('soundtrack')).toContain('No songs')

  await s.clock.advance(25_000)
  expect(await s.sp('soundtrack')).toContain('♪ 1 song this session, lately: Petal Drift — Aoi')

  s.play(B)
  await s.clock.advance(50_000)
  expect(await s.sp('soundtrack')).toContain('♪ 2 songs this session, lately: Lantern Walk — Sora · Petal Drift — Aoi')
})

test('a song skipped after a few seconds stays out, and a song is not kept twice in a row', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0))

  await s.clock.advance(45_000)
  // Skipped after 5 s.
  s.play(B)
  await s.clock.advance(5_000)
  s.play(C)
  await s.clock.advance(45_000)
  // A again, heard in full: it follows C, so it counts.
  s.play(A)
  await s.clock.advance(45_000)
  // A once more (a replay): not twice in a row.
  s.play(A)
  await s.clock.advance(45_000)

  expect(await s.sp('soundtrack')).toContain('♪ 3 songs this session, lately: Petal Drift — Aoi · Night Ferry — Ren · Petal Drift — Aoi')
})

test('a local file never joins the soundtrack', async ($, on) => {
  const s = await session($, on, { ...song('local', 'Home Demo', 'Me', T0), isLocal: true })

  await s.clock.advance(90_000)
  expect(await s.sp('soundtrack')).toContain('No songs')

  s.play(A)
  await s.clock.advance(45_000)
  expect(await s.sp('soundtrack')).toContain('♪ 1 song this session, lately: Petal Drift — Aoi')
})

// ------------------------------------------------------------------ saving

test('saving: a calm default name, batches of 100, and the playlist page', () => {
  expect(defaultPlaylistName(Date.parse('2026-12-07T12:00:00Z'))).toBe('claude session · 7 dec 2026')
  expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  expect(batches(Array.from({ length: 250 }, (_, i) => i)).map(one => one.length)).toEqual([100, 100, 50])
  expect(batches([])).toEqual([])
  expect(parseCreated(JSON.stringify({ id: 'PL1', external_urls: { spotify: 'https://open.spotify.com/playlist/PL1' } }))).toEqual({
    id: 'PL1',
    url: 'https://open.spotify.com/playlist/PL1',
  })
  expect(parseCreated(JSON.stringify({ id: 'PL1', external_urls: { spotify: 'https://elsewhere.example/PL1' } }))).toEqual({ id: 'PL1' })
  expect(parseCreated(JSON.stringify({ id: '../me' }))).toBeNull()
  expect(parseCreated('')).toBeNull()
})

const CREATED = { id: 'PL1', uri: 'spotify:playlist:PL1', external_urls: { spotify: 'https://open.spotify.com/playlist/PL1' } }

/** Answers "create playlist" with CREATED and each "add items" with a snapshot. */
const spotifyMakes = (method: string, url: string) =>
  method === 'POST' && url.endsWith('/me/playlists') ? json(201, CREATED) : json(201, { snapshot_id: 'snap' })

test('/sp soundtrack save makes a private playlist and adds the songs in order', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0), { answer: spotifyMakes })

  await s.clock.advance(45_000)
  s.play(B)
  await s.clock.advance(45_000)

  expect(await s.sp('soundtrack')).toContain('/sp soundtrack save')
  expect(await s.sp('soundtrack save')).toBe('♪ saved 2 songs to “claude session · 7 dec 2026” · https://open.spotify.com/playlist/PL1')

  expect(s.sent.map(one => `${one.method} ${one.url}`)).toEqual([
    'POST https://api.spotify.com/v1/me/playlists',
    'POST https://api.spotify.com/v1/playlists/PL1/items',
  ])
  expect(s.sent[0]?.body).toEqual({ name: 'claude session · 7 dec 2026', public: false, description: PLAYLIST_DESCRIPTION })
  expect(s.sent[1]?.body).toEqual({ uris: [`spotify:track:${A.id}`, `spotify:track:${B.id}`] })
})

test('/sp soundtrack save takes a name, as typed', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0), { answer: spotifyMakes })
  await s.clock.advance(45_000)

  expect(await s.sp('soundtrack save Late Night Mix')).toBe('♪ saved 1 song to “Late Night Mix” · https://open.spotify.com/playlist/PL1')
  expect((s.sent[0]?.body as { name?: string }).name).toBe('Late Night Mix')
})

test('without the playlist permission, saving asks for /spotify-login once more and sends nothing', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0), {
    scope: 'user-modify-playback-state user-library-modify',
    answer: spotifyMakes,
  })
  await s.clock.advance(45_000)

  const line = (await s.sp('soundtrack save')) ?? ''

  expect(line).toContain('/spotify-login once more')
  expect(line.split('\n').length).toBe(1)
  expect(s.sent).toEqual([])
})

test('nothing heard yet: nothing to save, and nothing sent', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0), { answer: spotifyMakes })

  expect(await s.sp('soundtrack save')).toContain('Nothing to save yet')
  expect(await s.sp('soundtrack dance')).toBe('♪ Try /sp soundtrack, or /sp soundtrack save [name]')
  expect(s.sent).toEqual([])
})

test('more songs than one request takes go in batches of 100', async ($, on) => {
  const seeded: Track[] = Array.from({ length: 140 }, (_, i) => ({
    uri: `spotify:track:t${i}`,
    title: `Song ${i}`,
    artist: 'Aoi',
    kind: 'track',
    durationMs: 200_000,
  }))
  const s = await session($, on, song(A.id, A.name, A.artist, T0), { answer: spotifyMakes, seeded })

  expect(await s.sp('soundtrack save')).toBe('♪ saved 140 songs to “claude session · 7 dec 2026” · https://open.spotify.com/playlist/PL1')

  const adds = s.sent.filter(one => one.url.endsWith('/playlists/PL1/items'))

  expect(adds.map(one => (one.body as { uris: string[] }).uris.length)).toEqual([100, 40])
  expect((adds[0]?.body as { uris: string[] }).uris[0]).toBe('spotify:track:t0')
  expect((adds[1]?.body as { uris: string[] }).uris.at(-1)).toBe('spotify:track:t139')
})

test('failures: Spotify refusing the playlist, refusing the songs, or out of reach', async ($, on) => {
  let refuse: 'create' | 'items' | 'offline' | 'none' = 'create'
  const s = await session($, on, song(A.id, A.name, A.artist, T0), {
    answer: (method, url) => {
      if (refuse === 'create' && url.endsWith('/me/playlists')) {
        return json(403, { error: { status: 403, message: 'Forbidden' } })
      }

      if (refuse === 'items' && url.endsWith('/items')) {
        return json(400, { error: { status: 400, message: 'Invalid base62 id' } })
      }

      if (refuse === 'offline') {
        throw new Error('offline')
      }

      return spotifyMakes(method, url)
    },
  })
  await s.clock.advance(45_000)

  const refused = await s.sp('soundtrack save')
  expect(refused).toContain('Spotify refused the playlist')
  expect(refused).toContain('/spotify-login')
  expect(s.sent.length).toBe(1)

  refuse = 'items'
  expect(await s.sp('soundtrack save')).toBe(
    '♪ made “claude session · 7 dec 2026” but saved 0 of 1 song: Spotify: Invalid base62 id · https://open.spotify.com/playlist/PL1',
  )

  refuse = 'offline'
  expect(await s.sp('soundtrack save')).toBe('♪ Spotify could not be reached.')

  refuse = 'none'
  expect(await s.sp('soundtrack save')).toContain('♪ saved 1 song')
})

test('a playlist answer without a page still saves, and says so without a link', async ($, on) => {
  const s = await session($, on, song(A.id, A.name, A.artist, T0), {
    answer: (method, url) => (url.endsWith('/me/playlists') ? json(201, { id: 'PL2' }) : spotifyMakes(method, url)),
  })
  await s.clock.advance(45_000)

  expect(await s.sp('soundtrack save')).toBe('♪ saved 1 song to “claude session · 7 dec 2026”')
  expect(s.sent.at(-1)?.url).toBe('https://api.spotify.com/v1/playlists/PL2/items')
})
