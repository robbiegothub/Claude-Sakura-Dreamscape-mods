import { expect, test } from 'claude-code/testing'

import { sceneOf, stageOf, stripOf } from '../hooks/metrics'
import { boatLabel, MOOD_COUNT, sceneSvg } from '../hooks/scene'
import type { Readings, SceneSong } from '../types'

const BAND = {
  plugin: 'sakura-hanami',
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

const READINGS: Readings = {
  model: 'claude-opus-5-5',
  window: 200_000,
  tokens: 84_000,
  percent: 42,
  fill: 0.5,
  fiveHour: { percent: 31 },
  week: { percent: 12 },
}

test('the bloom follows the way to compaction', () => {
  expect(stageOf(undefined)).toBe(0)
  expect(stageOf(0.1)).toBe(1)
  expect(stageOf(0.5)).toBe(3)
  expect(stageOf(0.8)).toBe(4)
  expect(stageOf(0.95)).toBe(5)
})

test('the scene steps: Opus is a scroll, the sun in fifths, the week in seven lanterns', () => {
  expect(sceneOf(READINGS)).toEqual({ stage: 3, sun: 1, lanterns: 7, form: 'opus' })
})

test('every scene stays well under the size limit', () => {
  for (const stage of [0, 1, 2, 3, 4, 5] as const) {
    for (const form of ['haiku', 'sonnet', 'opus', 'fable', 'other'] as const) {
      for (const mood of [null, 0, MOOD_COUNT - 1]) {
        const svg = sceneSvg({ stage, sun: 4, lanterns: 3, form }, mood)
        // The guide's bar for a scene of many short tags: about 55,000.
        expect(svg.length < 50_000).toBe(true)
        expect(svg.includes('<image')).toBe(false)
        // The dream is soft by gradients, not filters, so it stays cheap to draw.
        expect(svg.includes('<filter')).toBe(false)
      }
    }
  }
})

test('a song tints the light and sends one gust, and nothing else changes', () => {
  const key = { stage: 3, sun: 2, lanterns: 5, form: 'opus' } as const
  const still = sceneSvg(key)
  const song = sceneSvg(key, 2)
  expect(still.includes('gust')).toBe(true) // the class rule, in the style
  expect(still.includes('class="fa gust"')).toBe(false)
  expect((song.match(/ gust"/g) ?? []).length).toBe(5)
  expect(song === sceneSvg(key, 2)).toBe(true)
  expect(song === sceneSvg(key, 3)).toBe(false)
})

test('a song from sakura-spotify sails a boat and tints the light; without one it stays at rest', async ($, on) => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  let playing: SceneSong | null = {
    id: 'track-1',
    title: 'Hanami Dream',
    artist: 'Aoi & Sora',
    mood: 2,
    durationMs: 200_000,
    progressMs: 5_000,
    at: now - 5_000,
    isPlaying: true,
  }

  on('clock.now', () => ({ value: now }))
  on('state.get', (_, e) =>
    e.plugin === 'sakura-spotify' && playing !== null
      ? { value: { value: { shape: 'song-2', value: playing }, version: 1 } }
      : { value: { value: undefined, version: 0 } },
  )

  const draw = async () => {
    const ui = await $.ui.mount({
      plugin: 'sakura-hanami',
      component: 'Backdrop',
      requestId: 'backdrop',
      surface: 'desktop',
      props: { plugin: 'sakura-hanami', scene: 'hanami', glass: { blur: 20, opacity: 0.8 } },
    })
    const svg = await ui.find({ type: 'Svg' })
    await ui.unmount()

    return String(svg?.props.source ?? '')
  }

  // 10 s into the song: a gust, and the boat 5% across, the words escaped.
  const tinted = await draw()
  expect((tinted.match(/ gust"/g) ?? []).length).toBe(5)
  expect(tinted.includes('animation-delay:-10000ms')).toBe(true)
  expect(tinted.includes('Hanami Dream — Aoi &amp; Sora')).toBe(true)

  // Paused 2 minutes in: the boat holds still, and no gust replays.
  playing = { ...playing!, isPlaying: false, progressMs: 120_000, at: now }
  const paused = await draw()
  expect(paused.includes('animation-play-state:paused')).toBe(true)
  expect(paused.includes(' gust"')).toBe(false)

  playing = null
  const rest = await draw()
  expect(rest.includes(' gust"')).toBe(false)
  expect(rest.includes('class="sail"')).toBe(false)
  expect(rest.includes('<svg')).toBe(true)
})

test('a song title cannot break the scene', () => {
  expect(boatLabel('<b>"Loud" & clear</b>')).toBe('&lt;b&gt;&quot;Loud&quot; &amp; clear&lt;/b&gt;')
  expect(boatLabel('A href song')).toBe('A · song')
  expect(boatLabel('x'.repeat(80)).length).toBe(44)
})

test('the band leaves room for what joins its row', async ($, on) => {
  on('state.get', () => ({
    value: { value: { shape: 'readings-1', value: READINGS }, version: 1 },
  }))
  on('clock.now', () => ({ value: Date.parse('2026-12-06T12:00:00Z') }))
  // A hook beneath, as sakura-spotify's join is when it runs below this mod.
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text> │ ♪ drifting by: Hanami Dream</Text>
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /🎐/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe(' │ ♪ drifting by: Hanami Dream')
  await ui.unmount()
})

test('the strip shows chime, sill, cat and lanterns', () => {
  expect(stripOf(READINGS)).toBe('🎐作  ┈┈┈┈☼┈┈┈ 🐈  🌤️  🏮🏮🏮🏮🏮🏮🏮')
})

test('the band draws the strip and hides the figures until hover', async ($, on) => {
  on('state.get', () => ({
    value: { value: { shape: 'readings-1', value: READINGS }, version: 1 },
  }))
  on('clock.now', () => ({ value: Date.parse('2026-12-06T12:00:00Z') }))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const strip = await ui.find({ type: 'Text', text: /🎐/ })
    expect(strip?.text).toBe('🎐作  ┈┈┈┈☼┈┈┈ 🐈  🌤️  🏮🏮🏮🏮🏮🏮🏮')
    const figures = await ui.find({ type: 'Text', text: /context 42%/ })
    expect(figures?.text.includes('84k / 200k')).toBe(true)
    await ui.unmount()
  }
})
