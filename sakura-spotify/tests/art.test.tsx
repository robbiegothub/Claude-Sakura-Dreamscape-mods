import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, HttpResponse, HttpStreamChunk, RenderInput } from 'claude-code'

import {
  ART_BASE64_MAX,
  ART_CACHE_CAP,
  ArtCache,
  artCache,
  artNode,
  artSvgSource,
  base64OfBytes,
  bytesOfBase64,
  cellsOf,
  fetchUrlFor,
  isArtUrl,
  hasPngHeader,
  joinBase64,
  MISSED_CAP,
  mimeOf,
  missedArt,
  noteMissed,
  prefetchArt,
  prefetchMissed,
  resetArt,
  SVG_SOURCE_MAX,
} from '../hooks/art'

import type { On } from './kit'
import { CLIENT_ID, json, TRACK } from './kit'

// The side panel (another feature) is what calls artNode and prefetchArt in
// the mod. A test's own hooks may not call `$.state` or `$.http`, and the
// test's copy of art.tsx keeps a cache apart from the loaded mod's, so these
// tests hand art.tsx a stand-in `$`: the engine's real `ui` (so each surface's
// element table checks the tree), with `http.stream` answering fake pictures
// and `state` kept in a map, both recorded.

const PANE = {
  plugin: 'sakura-spotify',
  component: 'Pane',
  requestId: 'art-test',
  props: {
    title: 'Art',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const ART_URL = 'https://i.scdn.co/image/ab67616d00001e02fakealbum0001'
const ART_640 = 'https://i.scdn.co/image/ab67616d0000b273fakealbum0002'
const ART_300_OF_640 = 'https://i.scdn.co/image/ab67616d00001e02fakealbum0002'

/** A tiny fake JPEG: its magic bytes and a few more (not a picture, which nothing here decodes). */
const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9])
const FAKE_JPEG_64 = base64OfBytes(FAKE_JPEG)
/** A whole 1x1 PNG, since the engine checks a PNG's header before drawing it. */
const FAKE_PNG_64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** The PNG signature and nothing after it. */
const HEADLESS_PNG_64 = base64OfBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))

type Answer = { status?: number; type?: string; pieces: string[] }

/** What the stand-in fetched and wrote. */
type World = {
  asked: string[]
  writes: number
  state: Map<string, unknown>
  answer: (url: string) => Answer
  /** Every `$.state.get` key the drawing read. */
  reads: string[]
}

function world(answer: (url: string) => Answer = () => ({ pieces: [FAKE_JPEG_64] })): World {
  return { asked: [], writes: 0, state: new Map(), answer, reads: [] }
}

/** The byte pieces of a fetch, then its response, as `$.http.stream` gives them. */
function streamOf(answer: Answer): AsyncGenerator<HttpStreamChunk, HttpResponse> & { result: Promise<HttpResponse> } {
  const status = answer.status ?? 200
  const response: HttpResponse = {
    status,
    ok: status >= 200 && status < 300,
    headers: answer.type === undefined ? {} : { 'content-type': answer.type },
    text: '',
  }

  async function* pieces(): AsyncGenerator<HttpStreamChunk, HttpResponse> {
    for (const base64 of status === 200 ? answer.pieces : []) {
      yield { base64 }
    }

    return response
  }

  return Object.assign(pieces(), { result: Promise.resolve(response) })
}

/** A `$` for art.tsx: the real `ui` when given, a fake network and state. */
function standIn(w: World, ui?: EngineInterface['ui']): EngineInterface {
  return {
    ui,
    http: {
      stream: (url: string) => {
        w.asked.push(url)

        return streamOf(w.answer(url))
      },
    },
    state: {
      get: async (ref: { key: string }) => {
        w.reads.push(ref.key)

        return { value: w.state.get(ref.key), version: w.writes }
      },
      set: async (ref: { key: string }, value: unknown) => {
        w.writes += 1
        w.state.set(ref.key, value)

        return { isSet: true, version: w.writes }
      },
    },
  } as unknown as EngineInterface
}

/** The test's own pane, standing for the side panel: the picture at `url`, or "no art". */
function testPane(on: On, w: World, url = ART_URL, sizePx = 120): void {
  on('ui.render', async ($, e, next) => {
    if (e.component !== 'Pane' || e.requestId !== 'art-test') {
      return next(e)
    }

    const pane = e as RenderInput<'Pane'>
    const { Box, Text } = $.ui.resolve(pane)
    const art = await artNode(standIn(w, $.ui as EngineInterface['ui']), pane, url, sizePx)

    return <Box>{art ?? <Text>no art</Text>}</Box>
  })
}

const fresh = resetArt

// ------------------------------------------------------------------ pure helpers

test('base64 helpers round-trip bytes and join pieces', () => {
  expect(FAKE_JPEG_64).toBe(btoa(String.fromCharCode(...FAKE_JPEG)))
  expect([...bytesOfBase64(FAKE_JPEG_64)]).toEqual([...FAKE_JPEG])
  expect(joinBase64([btoa('abcd'), btoa('ef')])).toBe(btoa('abcdef'))
  expect(joinBase64([btoa('one')])).toBe(btoa('one'))
})

test('only i.scdn.co addresses count, and 640 or 64 album and show pictures fetch at 300', () => {
  expect(isArtUrl(ART_URL)).toBe(true)
  expect(isArtUrl('https://example.com/a.jpg')).toBe(false)
  expect(isArtUrl('http://i.scdn.co/image/x')).toBe(false)
  expect(isArtUrl('https://i.scdn.co.example.com/image/x')).toBe(false)
  expect(isArtUrl('https://i.scdn.co/')).toBe(false)
  expect(isArtUrl(undefined)).toBe(false)

  expect(fetchUrlFor(ART_640)).toBe(ART_300_OF_640)
  expect(fetchUrlFor('https://i.scdn.co/image/ab67616d00004851fake')).toBe('https://i.scdn.co/image/ab67616d00001e02fake')
  expect(fetchUrlFor('https://i.scdn.co/image/ab6765630000ba8afake')).toBe('https://i.scdn.co/image/ab67656300005f1ffake')
  expect(fetchUrlFor(ART_URL)).toBe(ART_URL)
  expect(fetchUrlFor('https://i.scdn.co/image/somethingelse')).toBe('https://i.scdn.co/image/somethingelse')
})

test('the picture type comes from the header, else the first bytes', () => {
  expect(mimeOf('image/png', FAKE_JPEG_64)).toBe('image/png')
  expect(mimeOf('image/jpeg', FAKE_PNG_64)).toBe('image/jpeg')
  expect(mimeOf(undefined, FAKE_PNG_64)).toBe('image/png')
  expect(mimeOf(undefined, FAKE_JPEG_64)).toBe('image/jpeg')
  expect(hasPngHeader(FAKE_PNG_64)).toBe(true)
  expect(hasPngHeader(HEADLESS_PNG_64)).toBe(false)
  expect(hasPngHeader(FAKE_JPEG_64)).toBe(false)
})

test('the Svg source embeds the picture under a rounded clip, and gives up past the limit', () => {
  const source = artSvgSource('image/jpeg', FAKE_JPEG_64, 120)

  expect(source).toContain(`<image href="data:image/jpeg;base64,${FAKE_JPEG_64}"`)
  expect(source).toContain('width="120" height="120"')
  expect(source).toContain('<clipPath id="art-corner"><rect width="120" height="120" rx="12" ry="12"/>')
  expect(source).toContain('clip-path="url(#art-corner)"')
  expect(source?.startsWith('<svg ')).toBe(true)

  // The largest picture the cache keeps still fits; past the limit, none.
  expect(artSvgSource('image/jpeg', 'A'.repeat(ART_BASE64_MAX), 120)?.length).toBeLessThanOrEqual(SVG_SOURCE_MAX)
  expect(artSvgSource('image/jpeg', 'A'.repeat(SVG_SOURCE_MAX), 120)).toBe(null)
})

test('terminal cells stay within the Image bounds', () => {
  expect(cellsOf(120)).toEqual({ columns: 15, rows: 8 })
  expect(cellsOf(4)).toEqual({ columns: 2, rows: 1 })
  expect(cellsOf(10_000)).toEqual({ columns: 255, rows: 128 })
})

test('the cache holds 24 and lets the oldest go', () => {
  const cache = new ArtCache()

  for (let i = 0; i < 30; i++) {
    cache.set(`https://i.scdn.co/image/${i}`, { mime: 'image/jpeg', base64: 'x' })
  }

  expect(cache.size).toBe(ART_CACHE_CAP)
  expect(cache.has('https://i.scdn.co/image/5')).toBe(false)
  expect(cache.has('https://i.scdn.co/image/6')).toBe(true)
  expect(cache.keys().at(-1)).toBe('https://i.scdn.co/image/29')
})

test('missed pictures keep the newest few', () => {
  fresh()

  for (let i = 0; i < MISSED_CAP + 3; i++) {
    noteMissed(`https://i.scdn.co/image/m${i}`)
  }

  expect(missedArt()).toHaveLength(MISSED_CAP)
  expect(missedArt()[0]).toBe('https://i.scdn.co/image/m3')
  fresh()
})

// ------------------------------------------------------------------ fetching

test('a picture is fetched once, its pieces joined, and the pane told', async () => {
  fresh()
  const half = FAKE_JPEG.length >> 1
  const w = world(() => ({
    type: 'image/jpeg',
    pieces: [base64OfBytes(FAKE_JPEG.subarray(0, half)), base64OfBytes(FAKE_JPEG.subarray(half))],
  }))

  await prefetchArt(standIn(w), ART_URL)

  expect(w.asked).toEqual([ART_URL])
  expect(artCache.get(ART_URL)).toEqual({ mime: 'image/jpeg', base64: FAKE_JPEG_64 })
  expect(w.writes).toBe(1)

  await prefetchArt(standIn(w), ART_URL)

  expect(w.asked).toEqual([ART_URL])
  expect(w.writes).toBe(1)
})

test('an address not from i.scdn.co is never fetched', async () => {
  fresh()
  const w = world()

  await prefetchArt(standIn(w), 'https://example.com/cover.jpg')
  await prefetchArt(standIn(w), 'http://i.scdn.co/image/plain-http')
  await prefetchArt(standIn(w), undefined)

  expect(w.asked).toEqual([])
  expect(artCache.size).toBe(0)
  expect(w.writes).toBe(0)
})

test('a 640 picture is fetched at 300, falling back to the address given', async () => {
  fresh()
  const w = world(url => (url === ART_300_OF_640 ? { status: 404, pieces: [] } : { pieces: [FAKE_JPEG_64] }))

  await prefetchArt(standIn(w), ART_640)

  expect(w.asked).toEqual([ART_300_OF_640, ART_640])
  expect(artCache.get(ART_640)?.base64).toBe(FAKE_JPEG_64)
})

test('a failed fetch keeps nothing, so a later ask tries again', async () => {
  fresh()
  const w = world(() => ({ status: 500, pieces: [] }))

  await prefetchArt(standIn(w), ART_URL)
  await prefetchArt(standIn(w), ART_URL)

  expect(w.asked).toEqual([ART_URL, ART_URL])
  expect(artCache.size).toBe(0)
  expect(w.writes).toBe(0)
})

test('prefetching past the cap keeps the newest 24', async () => {
  fresh()
  const w = world()

  for (let i = 0; i < ART_CACHE_CAP + 2; i++) {
    await prefetchArt(standIn(w), `${ART_URL}-${i}`)
  }

  expect(artCache.size).toBe(ART_CACHE_CAP)
  expect(artCache.has(`${ART_URL}-0`)).toBe(false)
  expect(artCache.has(`${ART_URL}-1`)).toBe(false)
  expect(artCache.has(`${ART_URL}-2`)).toBe(true)
  expect(artCache.has(`${ART_URL}-${ART_CACHE_CAP + 1}`)).toBe(true)
})

// ------------------------------------------------------------------ in a pane

test('the pane shows nothing until the picture lands, then an Svg of it', async ($, on) => {
  fresh()
  const w = world(() => ({ type: 'image/jpeg', pieces: [FAKE_JPEG_64] }))
  testPane(on, w)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // Drawing fetched nothing, read the redraw counter, and noted the miss.
  expect(await ui.find({ type: 'Svg' })).toBe(undefined)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('no art')
  expect(w.asked).toEqual([])
  expect(w.reads).toEqual(['artReady'])
  expect(missedArt()).toEqual([ART_URL])

  // The next player look fetches what the pane missed, once.
  await prefetchMissed(standIn(w))

  expect(w.asked).toEqual([ART_URL])
  expect(missedArt()).toEqual([])
  expect(w.writes).toBe(1)

  await ui.redraw()
  const svg = await ui.find({ type: 'Svg' })

  expect(svg?.props.alt).toBe('album art')
  expect(svg?.props.width).toBe(120)
  expect(svg?.props.height).toBe(120)
  expect(String(svg?.props.source)).toContain(`<image href="data:image/jpeg;base64,${FAKE_JPEG_64}"`)
  expect(missedArt()).toEqual([])
  await ui.unmount()
})

test('VS Code and mobile draw the Svg too', async ($, on) => {
  fresh()
  const w = world()
  testPane(on, w, ART_URL, 48)
  await prefetchArt(standIn(w), ART_URL)

  for (const surface of ['vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const svg = await ui.find({ type: 'Svg' })

    expect(svg?.props.alt).toBe('album art')
    expect(svg?.props.width).toBe(48)
    await ui.unmount()
  }
})

test('the terminal draws no JPEG', async ($, on) => {
  fresh()
  const w = world()
  testPane(on, w)
  await prefetchArt(standIn(w), ART_URL)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Image' })).toBe(undefined)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('no art')
  await ui.unmount()
})

test('a PNG picture draws as an Image on the terminal, and an Svg elsewhere', async ($, on) => {
  fresh()
  const w = world(() => ({ pieces: [FAKE_PNG_64] }))
  testPane(on, w)
  await prefetchArt(standIn(w), ART_URL)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const image = await ui.find({ type: 'Image' })

  expect(image?.props.source).toEqual({ png: FAKE_PNG_64 })
  expect(image?.props.columns).toBe(15)
  expect(image?.props.rows).toBe(8)
  expect(image?.props.alt).toBe('album art')
  await ui.unmount()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(String((await desktop.find({ type: 'Svg' }))?.props.source)).toContain('data:image/png;base64,')
  await desktop.unmount()
})

test('a PNG without its header draws nothing on the terminal, so the pane stands', async ($, on) => {
  fresh()
  const w = world(() => ({ type: 'image/png', pieces: [HEADLESS_PNG_64] }))
  testPane(on, w)
  await prefetchArt(standIn(w), ART_URL)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Image' })).toBe(undefined)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('no art')
  await ui.unmount()
})

test('an address not from i.scdn.co draws nothing and is not noted', async ($, on) => {
  fresh()
  const w = world()
  testPane(on, w, 'https://example.com/cover.jpg')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Svg' })).toBe(undefined)
  expect(missedArt()).toEqual([])
  await ui.unmount()
})

test('a picture too big for an Svg is kept as too big, and draws nothing', async ($, on) => {
  fresh()
  const w = world(() => ({ pieces: [btoa('J'.repeat(100_000))] }))
  testPane(on, w)

  await prefetchArt(standIn(w), ART_URL)

  expect(artCache.get(ART_URL)).toEqual({ mime: 'image/jpeg', base64: null })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Svg' })).toBe(undefined)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('no art')
  expect(missedArt()).toEqual([])
  await ui.unmount()
})

// ------------------------------------------------------------------ in the mod

test('the mod looks at the player with the art line in place, fetching no picture it was not asked for', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []

  on('command.register', () => ({ value: { command: 'sp' } }))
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
  await clock.advance(20_000)

  expect(asked.filter(url => url.includes('/me/player?')).length).toBeGreaterThanOrEqual(2)
  expect(asked.some(url => url.startsWith('https://i.scdn.co/'))).toBe(false)
})
