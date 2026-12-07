import { expect, mock, test } from 'claude-code/testing'

import { nameOf, parseQueue, smallestImage, trackOf, upNextLine } from '../hooks/queue'

import type { Engine, On } from './kit'
import { BAND, CLIENT_ID, json, looks, TRACK } from './kit'

// Up next on hover.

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

  on('command.register', () => ({ value: { command: 'spotify' } }))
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
