import { expect, mock, test } from 'claude-code/testing'

import { matchScore, nameOf, parseQueue, parseSearch, queueList, searchPath, smallestImage, trackOf, upNextLine, wordsOf } from '../hooks/queue'

import type { Engine, On } from './kit'
import { BAND, CLIENT_ID, json, looks, runCommand, TRACK } from './kit'

// Up next on hover, and `/sp queue <song>`.

const IMAGES = [
  { url: 'https://i.scdn.co/image/big', width: 640, height: 640 },
  { url: 'https://i.scdn.co/image/mid', width: 300, height: 300 },
  { url: 'https://i.scdn.co/image/small', width: 64, height: 64 },
]

const trackItem = (id: string, name: string, artist = 'Aoi') => ({
  type: 'track',
  id,
  uri: `spotify:track:${id}`,
  name,
  duration_ms: 180_000,
  artists: [{ name: artist }],
  album: { images: IMAGES },
})

const QUEUE = {
  currently_playing: TRACK.item,
  queue: [
    trackItem('n1', 'Petal Rain'),
    {
      type: 'episode',
      id: 'e1',
      uri: 'spotify:episode:e1',
      name: 'Spring Talk',
      duration_ms: 1_800_000,
      images: [{ url: 'https://i.scdn.co/image/episode', width: 64, height: 64 }],
      show: { name: 'Garden Hour', images: [{ url: 'https://i.scdn.co/image/show-big', width: 640 }, { url: 'https://i.scdn.co/image/show-small', width: 64 }] },
    },
    trackItem('n3', 'Third'),
    trackItem('n4', 'Fourth'),
    trackItem('n5', 'Fifth'),
    trackItem('n6', 'Sixth'),
    trackItem('n7', 'Seventh'),
  ],
}

const SEARCH = { tracks: { items: [trackItem('s1', 'Moonlit Lanterns', 'Hoshi'), trackItem('s2', 'Other')] } }

// --------------------------------------------------------------- parsing

test('queue: parses Spotify’s answer, keeps the next five, with the smallest pictures', () => {
  const upNext = parseQueue(JSON.stringify(QUEUE), 'song-1', 42)

  expect(upNext?.forSong).toBe('song-1')
  expect(upNext?.at).toBe(42)
  expect(upNext?.items.length).toBe(5)
  expect(upNext?.items[0]).toEqual({
    uri: 'spotify:track:n1',
    title: 'Petal Rain',
    artist: 'Aoi',
    kind: 'track',
    durationMs: 180_000,
    art: 'https://i.scdn.co/image/small',
  })
  // An episode names its show, and takes the show's picture.
  expect(upNext?.items[1]).toEqual({
    uri: 'spotify:episode:e1',
    title: 'Spring Talk',
    artist: 'Garden Hour',
    kind: 'episode',
    durationMs: 1_800_000,
    art: 'https://i.scdn.co/image/show-small',
  })
  expect(upNext?.items.map(one => one.title)).toEqual(['Petal Rain', 'Spring Talk', 'Third', 'Fourth', 'Fifth'])

  expect(parseQueue('{"currently_playing":null,"queue":[]}', 'x', 0)).toEqual({ forSong: 'x', items: [], at: 0 })
  expect(parseQueue('not json', 'x', 0)).toBe(null)
  expect(parseQueue(JSON.stringify(TRACK), 'x', 0)).toBe(null)
})

test('queue: pictures, nameless items, and the lines it words', () => {
  expect(smallestImage(IMAGES)).toBe('https://i.scdn.co/image/small')
  // Sizes unknown: the last, as Spotify lists the widest first.
  expect(smallestImage([{ url: 'a', width: null }, { url: 'b', width: null }])).toBe('b')
  expect(smallestImage([])).toBe(undefined)
  expect(smallestImage(undefined)).toBe(undefined)
  expect(trackOf({ name: 'no uri' })).toBe(null)
  expect(trackOf({ ...trackItem('z', 'No Art'), album: {} })?.art).toBe(undefined)

  expect(nameOf({ title: 'Solo', artist: '' })).toBe('Solo')
  expect(upNextLine(trackOf(trackItem('n1', 'Petal Rain'))!)).toBe('up next: Petal Rain — Aoi')
  expect(queueList(null)).toBe('♪ Nothing is queued after this song.')
  expect(queueList(parseQueue(JSON.stringify(QUEUE), 'x', 0), 3)).toBe(
    ['♪ up next', '  1. Petal Rain — Aoi', '  2. Spring Talk — Garden Hour', '  3. Third — Aoi'].join('\n'),
  )
})

test('search: the first track is the best match; the address keeps Spotify’s limit', () => {
  expect(parseSearch(JSON.stringify(SEARCH))?.uri).toBe('spotify:track:s1')
  expect(parseSearch('{"tracks":{"items":[]}}')).toBe(null)
  expect(parseSearch('nope')).toBe(null)
  expect(searchPath([])).toBe(null)
  expect(searchPath(['  '])).toBe(null)
  expect(searchPath(['moonlit', 'lanterns&co'])).toBe('search?q=moonlit%20lanterns%26co&type=track&limit=10')
})

// -------------------------------------------------------------- sessions

type Answer = (method: string, url: string) => ReturnType<typeof json> | undefined

/** A signed-in session with a song playing; `answer` may answer any request first. */
async function queueSession($: Engine, on: On, answer: Answer = () => undefined, store: Record<string, unknown> | null = null) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, store ?? { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []
  const player = { current: TRACK as unknown }
  let queue: unknown = QUEUE

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    asked.push(`${method} ${e.url}`)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600 })
    }

    const answered = answer(method, e.url)

    if (answered !== undefined) {
      return answered
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (e.url.endsWith('/me/player/queue')) {
      return json(200, queue)
    }

    if (e.url.includes('/search?')) {
      return json(200, SEARCH)
    }

    return method === 'GET' ? json(200, player.current) : json(204, null)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return {
    asked,
    clock,
    player,
    setQueue: (next: unknown) => {
      queue = next
    },
    sp: async (args: string) => (await runCommand($, 'sp', args)).text,
  }
}

const queueReads = (asked: readonly string[]) => asked.filter(one => one === 'GET https://api.spotify.com/v1/me/player/queue').length

// ------------------------------------------------------------ up next

test('up next: the queue is read once per song, not on each look', async ($, on) => {
  const { asked, clock, player } = await queueSession($, on)

  expect(looks(asked)).toBe(1)
  expect(queueReads(asked)).toBe(1)

  // Three more looks at the same song: no more queue reads.
  await clock.advance(15_500)
  await clock.advance(15_500)
  await clock.advance(15_500)
  expect(looks(asked)).toBe(4)
  expect(queueReads(asked)).toBe(1)

  // A new song reads it once more.
  player.current = { ...TRACK, item: { ...TRACK.item, id: 'another-song', name: 'Petal Rain' } }
  await clock.advance(15_500)
  await clock.advance(15_500)
  expect(looks(asked)).toBe(6)
  expect(queueReads(asked)).toBe(2)
})

test('up next: one dim line above the hover controls, indented under the song', async ($, on) => {
  await queueSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const line = await ui.find({ type: 'Text', text: /up next/ })

    expect(line?.text).toBe('  up next: Petal Rain — Aoi')
    expect(line?.props.dimColor).toBe(true)
    expect(line?.props.wrap).toBe('truncate-end')
    // The song stays as it was, and the controls with it.
    expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♪ drifting by: Hanami Dream — Aoi, Sora')
    expect((await ui.find({ type: 'Button', key: 'skip' })) !== undefined).toBe(true)
    await ui.unmount()
  }
})

test('up next: nothing when the queue is empty or unknown', async ($, on) => {
  let isRefused = false
  const { clock, player, setQueue } = await queueSession($, on, (_, url) =>
    isRefused && url.endsWith('/me/player/queue') ? json(403, { error: { status: 403, message: 'Forbidden' } }) : undefined,
  )

  setQueue({ currently_playing: TRACK.item, queue: [] })
  player.current = { ...TRACK, item: { ...TRACK.item, id: 'quiet-song' } }
  await clock.advance(15_500)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /up next/ })).toBe(undefined)
  await desktop.unmount()

  // Refused for the next song: unknown, so nothing (and not the last song's queue).
  setQueue(QUEUE)
  isRefused = true
  player.current = { ...TRACK, item: { ...TRACK.item, id: 'refused-song' } }
  await clock.advance(15_500)

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /up next/ })).toBe(undefined)
  await terminal.unmount()
})

// ------------------------------------------------------------- /sp queue

test('/sp queue <song> searches, queues the best match, and reads the queue again', async ($, on) => {
  const { asked, sp } = await queueSession($, on)
  const before = queueReads(asked)

  expect(await sp('queue Moonlit Lanterns')).toBe('♪ queued: Moonlit Lanterns — Hoshi')

  const search = asked.findIndex(one => one.startsWith('GET https://api.spotify.com/v1/search?'))
  const add = asked.indexOf('POST https://api.spotify.com/v1/me/player/queue?uri=spotify%3Atrack%3As1')

  expect(asked[search]).toBe('GET https://api.spotify.com/v1/search?q=Moonlit%20Lanterns&type=track&limit=10')
  expect(add > search).toBe(true)
  expect(queueReads(asked)).toBe(before + 1)
})

test('/sp queue alone lists the next few', async ($, on) => {
  const { sp } = await queueSession($, on)

  expect(await sp('queue')).toBe(
    [
      '♪ up next',
      '  1. Petal Rain — Aoi',
      '  2. Spring Talk — Garden Hour',
      '  3. Third — Aoi',
      '  4. Fourth — Aoi',
      '  5. Fifth — Aoi',
    ].join('\n'),
  )
})

test('/sp queue: no result, Premium, no device', async ($, on) => {
  let mode: 'none' | 'premium' | 'no-device' = 'none'
  const { asked, sp } = await queueSession($, on, (method, url) => {
    if (mode === 'none' && url.includes('/search?')) {
      return json(200, { tracks: { items: [] } })
    }

    if (method === 'POST' && url.includes('/me/player/queue?')) {
      return mode === 'premium'
        ? json(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } })
        : json(404, { error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } })
    }

    return undefined
  })

  expect(await sp('queue no such song')).toBe('♪ No song found for “no such song”.')
  expect(asked.some(one => one.startsWith('POST https://api.spotify.com/v1/me/player/queue'))).toBe(false)

  mode = 'premium'
  expect(await sp('queue Moonlit Lanterns')).toBe('♪ That needs Spotify Premium (liking doesn’t).')

  mode = 'no-device'
  expect(await sp('queue Moonlit Lanterns')).toBe('♪ No active Spotify device: start playing in the Spotify app first.')
})

test('/sp queue signed out', async ($, on) => {
  const { asked, sp } = await queueSession($, on, () => undefined, {})

  expect(await sp('queue Moonlit Lanterns')).toBe('♪ Not signed in to Spotify: run /spotify-login first.')
  expect(await sp('queue')).toBe('♪ Not signed in to Spotify: run /spotify-login first.')
  expect(asked.length).toBe(0)
})

test('/sp help lists queue', async ($, on) => {
  const { sp } = await queueSession($, on)

  expect((await sp('help'))?.includes('queue <song>')).toBe(true)
})

/** A search answer with these titles and artists, in Spotify's order. */
const found = (...songs: [string, string][]) =>
  JSON.stringify({
    tracks: {
      items: songs.map(([name, artist], i) => ({
        type: 'track',
        id: `t${i}`,
        uri: `spotify:track:t${i}`,
        name,
        duration_ms: 180_000,
        artists: [{ name: artist }],
        album: { images: [] },
      })),
    },
  })

test('what was typed is read as words: case, accents, apostrophes and shorthand set aside', () => {
  expect(wordsOf("if u think i'm lovely")).toEqual(['if', 'you', 'think', 'im', 'lovely'])
  expect(wordsOf('If You Think I’m Lovely')).toEqual(['if', 'you', 'think', 'im', 'lovely'])
  expect(wordsOf('Adéla & the Lanterns')).toEqual(['adela', 'and', 'the', 'lanterns'])
  expect(wordsOf('  ')).toEqual([])
})

test('/sp queue picks the song that matches the words, not just Spotify’s first', () => {
  // Spotify ranks a song that shares one word first; the asked-for one is third.
  const answer = found(['Broken', 'Paper Lanterns'], ['Think Twice', 'Mossy Bank'], ["if u think i'm lovely", 'Hanami Duo'])

  expect(parseSearch(answer, 'if you think im lovely')?.uri).toBe('spotify:track:t2')
  // The artist's name counts too.
  expect(parseSearch(found(['Lovely', 'Aoi'], ['Lovely', 'Sora']), 'lovely sora')?.uri).toBe('spotify:track:t1')
  // A tie keeps Spotify's order.
  expect(parseSearch(found(['Lovely', 'Aoi'], ['Lovely', 'Sora']), 'lovely')?.uri).toBe('spotify:track:t0')
  // Nothing typed to compare, or nothing matching: Spotify's first.
  expect(parseSearch(answer)?.uri).toBe('spotify:track:t0')
  expect(parseSearch(answer, 'zzz')?.uri).toBe('spotify:track:t0')
  // An exact title beats one that only holds the words.
  expect(matchScore(['lovely'], { title: 'Lovely', artist: 'x' }) > matchScore(['lovely'], { title: 'Lovely Days Ahead', artist: 'x' })).toBe(true)
})
