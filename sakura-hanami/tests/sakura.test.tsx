import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On, ThemeSetArgs } from 'claude-code'

import { parseSakura } from '../hooks/command'
import { glideOf } from '../hooks/register'
import { sceneOf, stageOf, stripOf } from '../hooks/metrics'
import { boatLabel, GLIDE_MS, MOOD_COUNT, sceneSvg } from '../hooks/scene'
import type { Boat, SceneOptions } from '../hooks/scene'
import { LOOK, PLAIN_LOOK } from '../hooks/palette'
import { DEFAULTS, settingsOf } from '../hooks/settings'
import { SOUND } from '../hooks/sound'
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

// ------------------------------------------------------------------ settings

const SHIP: Boat = { label: 'x'.repeat(44), durationMs: 200_000, elapsedMs: 10_000, isPlaying: true }

/** SHIP just after a seek forward from near the start: the glide's markup too. */
const GLIDING: Boat = { ...SHIP, elapsedMs: 150_000, glideFromMs: 10_000, glideAgoMs: 400 }

const EVERY_SETTING: SceneOptions[] = [true, false].flatMap(grain =>
  [true, false].flatMap(bokeh =>
    [true, false].flatMap(boat =>
      (['gentle', 'still'] as const).map(motion => ({ grain, bokeh, boat, motion })),
    ),
  ),
)

/** The backdrop as the engine draws it, with a song from sakura-spotify playing. */
async function drawBackdrop($: Engine): Promise<string> {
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

const NOW = Date.parse('2026-12-07T12:00:00Z')
const PLAYING: SceneSong = {
  id: 'track-1',
  title: 'Hanami Dream',
  artist: 'Aoi',
  mood: 2,
  durationMs: 200_000,
  progressMs: 10_000,
  at: NOW,
  isPlaying: true,
}
const AT_REST = { stage: 0, sun: null, lanterns: null, form: 'other' } as const
const AS_DRAWN: Boat = { label: 'Hanami Dream — Aoi', durationMs: 200_000, elapsedMs: 10_000, isPlaying: true }

test('every scene stays under the size limit with every setting', () => {
  for (const options of EVERY_SETTING) {
    for (const stage of [0, 1, 2, 3, 4, 5] as const) {
      for (const form of ['haiku', 'sonnet', 'opus', 'fable', 'other'] as const) {
        for (const mood of [null, 0, MOOD_COUNT - 1]) {
          for (const ship of [null, SHIP, GLIDING]) {
            // A clock reading as long as it can print, for the longest --t.
            const svg = sceneSvg({ stage, sun: 4, lanterns: 3, form }, mood, ship, options, 86_399_900)
            expect(svg.length < 50_000).toBe(true)
            expect(svg.includes('<image')).toBe(false)
            expect(svg.includes('<filter')).toBe(false)
          }
        }
      }
    }
  }
})

test('the settings default to today’s look', () => {
  expect(settingsOf({})).toEqual(DEFAULTS)
  expect(settingsOf({ motion: 'restless', grain: 'yes' })).toEqual(DEFAULTS)
  expect(DEFAULTS).toEqual({ grain: true, bokeh: true, boat: true, motion: 'gentle', strip: true, sound: true, greetings: true })

  for (const stage of [0, 3, 5] as const) {
    const key = { stage, sun: 2, lanterns: 4, form: 'haiku' } as const
    expect(sceneSvg(key, 1, SHIP, DEFAULTS) === sceneSvg(key, 1, SHIP)).toBe(true)
    expect(sceneSvg(key, null, null, DEFAULTS) === sceneSvg(key)).toBe(true)
  }
})

for (const [name, options] of [
  ['with no settings stored', undefined],
  ['with the defaults stored', { grain: true, bokeh: true, boat: true, motion: 'gentle', strip: true }],
] as const) {
  test(`the backdrop ${name} draws the default scene`, options === undefined ? {} : { options }, async ($, on) => {
    on('clock.now', () => ({ value: NOW }))
    on('state.get', (_, e) =>
      e.plugin === 'sakura-spotify'
        ? { value: { value: { shape: 'song-2', value: PLAYING }, version: 1 } }
        : { value: { value: undefined, version: 0 } },
    )

    expect((await drawBackdrop($)) === sceneSvg(AT_REST, 2, AS_DRAWN, DEFAULTS, NOW)).toBe(true)
  })
}

test('each setting changes only its own part of the scene', () => {
  const key = { stage: 4, sun: 2, lanterns: 3, form: 'opus' } as const
  const all = sceneSvg(key, 2, SHIP)

  for (const part of ['id="grain"', 'class="grain"', 'class="bo"', 'class="sail"', 'class="fa"', ' gust"']) {
    expect(all.includes(part)).toBe(true)
  }

  const noGrain = sceneSvg(key, 2, SHIP, { ...DEFAULTS, grain: false })
  expect(noGrain.includes('id="grain"')).toBe(false)
  expect(noGrain.includes('class="grain"')).toBe(false)
  expect(noGrain.includes('class="bo"')).toBe(true)

  const noBokeh = sceneSvg(key, 2, SHIP, { ...DEFAULTS, bokeh: false })
  expect(noBokeh.includes('class="bo"')).toBe(false)
  expect(noBokeh.includes('class="grain"')).toBe(true)

  // No boat, but the song still tints the light and sends its gust.
  const noBoat = sceneSvg(key, 2, SHIP, { ...DEFAULTS, boat: false })
  expect(noBoat.includes('class="sail"')).toBe(false)
  expect(noBoat.includes(' gust"')).toBe(true)
  expect(noBoat.includes('#E3D4F4')).toBe(true)

  // Still: no petals fall and no gust comes; clouds, mist, bokeh, the wheel
  // and the shimmer stay drawn, at rest.
  const still = sceneSvg(key, 2, SHIP, { ...DEFAULTS, motion: 'still' })

  for (const petal of ['class="fa"', 'class="fb"', 'class="fc"', 'class="flip']) {
    expect(still.includes(petal)).toBe(false)
  }

  expect(still.includes(' gust"')).toBe(false)
  expect(still.includes('.drift,.mist,.spin,.bo,.shim{animation:none}')).toBe(true)

  for (const part of ['class="drift"', 'class="mist"', 'class="spin"', 'class="bo"', 'class="shim"', 'class="sail"']) {
    expect(still.includes(part)).toBe(true)
  }

  expect(all.includes('animation:none')).toBe(false)
})

test(
  'the settings reach the backdrop',
  { options: { grain: false, bokeh: false, boat: false, motion: 'still' } },
  async ($, on) => {
    on('clock.now', () => ({ value: NOW }))
    on('state.get', (_, e) =>
      e.plugin === 'sakura-spotify'
        ? { value: { value: { shape: 'song-2', value: PLAYING }, version: 1 } }
        : { value: { value: undefined, version: 0 } },
    )

    const svg = await drawBackdrop($)
    expect(svg === sceneSvg(AT_REST, 2, AS_DRAWN, { grain: false, bokeh: false, boat: false, motion: 'still' }, NOW)).toBe(true)
    expect(svg.includes('class="grain"')).toBe(false)
    expect(svg.includes('class="bo"')).toBe(false)
    expect(svg.includes('class="sail"')).toBe(false)
    expect(svg.includes('animation:none')).toBe(true)
  },
)

test('with the strip off, what joins its row still draws', { options: { strip: false } }, async ($, on) => {
  on('state.get', () => ({
    value: { value: { shape: 'readings-1', value: READINGS }, version: 1 },
  }))
  on('clock.now', () => ({ value: NOW }))
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text> │ ♪ drifting by: Hanami Dream</Text>
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /🎐/ })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe(' │ ♪ drifting by: Hanami Dream')
    await ui.unmount()
  }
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

// --------------------------------------------------------------------- sound

/** Starts a session, and returns each look the mod set, in order. */
async function startSession($: Engine, on: On, refuse: (look: ThemeSetArgs) => boolean = () => false) {
  const looks: ThemeSetArgs[] = []
  // Beneath the mod: the host's own check runs above, so a sound out of range
  // or too costly never reaches here; `refuse` plays an older build.
  on('theme.set', (_, e) => {
    looks.push(e)

    if (refuse(e)) {
      throw new Error('this build does not take that attribute')
    }

    return { value: { isDrawn: true, requestId: 'backdrop' } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => {
    throw new Error('no usage in a test')
  })
  await $.session.start({ cwd: '/garden', surface: 'desktop', isInteractive: true })

  return looks
}

test('the look’s sound passes the host’s check and is set first', async ($, on) => {
  const looks = await startSession($, on)
  expect(looks.length).toBe(1)
  expect(looks[0]).toEqual({ ...LOOK, sound: SOUND })
})

test('the sound stays quiet and sparse', () => {
  const layers = SOUND.ambience?.layers ?? []
  let perSecond = 0

  for (const layer of layers) {
    expect((layer.gain ?? 0.5) <= 0.12).toBe(true)
    perSecond += 'scatter' in layer ? layer.scatter : 0
  }

  // About one chime in ten seconds, all told.
  expect(perSecond > 0 && perSecond <= 0.1).toBe(true)

  for (const cue of Object.values(SOUND.cues ?? {})) {
    for (const layer of cue.layers) {
      expect((layer.gain ?? 0.5) <= 0.3).toBe(true)
      expect((layer.release ?? 0.4) <= 3).toBe(true)
    }
  }

  // No cue for a tool call, which comes often, or a click.
  expect(Object.keys(SOUND.cues ?? {}).sort()).toEqual(['ask', 'compact', 'done', 'error', 'send'])
})

test('with the sound setting off, the look is set without sound', { options: { sound: false } }, async ($, on) => {
  const looks = await startSession($, on)
  expect(looks).toEqual([LOOK])
})

test('a build that refuses sound, then style, still gets the look', async ($, on) => {
  const looks = await startSession($, on, look => look.sound !== undefined || look.style !== undefined)
  expect(looks).toEqual([{ ...LOOK, sound: SOUND }, LOOK, PLAIN_LOOK])
})

// ------------------------------------------------------------- compact button

const NEARLY_BARE: Readings = { ...READINGS, tokens: 171_000, percent: 86, fill: 0.95 }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`on ${surface}, the strip offers 🧹 compact only when nearly bare, and it runs /compact`, async ($, on) => {
    let last: Readings = READINGS
    const runs: { command: string; args: string; origin: unknown }[] = []

    on('state.get', (_, e) =>
      e.plugin === 'sakura-hanami' && e.key === 'readings'
        ? { value: { value: { shape: 'readings-1', value: last }, version: 1 } }
        : { value: { value: undefined, version: 0 } },
    )
    on('clock.now', () => ({ value: NOW }))
    // Beneath the mod, where the engine's own /compact would run.
    on('command.run', { command: 'compact' }, (_, e) => {
      runs.push({ command: e.command, args: e.args, origin: e.origin })

      return { text: 'Compacted' }
    })
    on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text> │ ♪ drifting by: Hanami Dream</Text>
    })

    // Full bloom: no button.
    const bloom = await $.ui.mount({ ...BAND, surface })
    expect(await bloom.find({ key: 'compact' })).toBeUndefined()
    await bloom.unmount()

    // Nearly bare: the button, between the sill and what joins the row.
    last = NEARLY_BARE
    const bare = await $.ui.mount({ ...BAND, surface })
    const button = await bare.find({ type: 'Button', key: 'compact' })
    expect(button?.props.label).toBe('🧹 compact')
    const row = await bare.find({ key: 'engawa' })
    const parts = (row?.children ?? []).map(child => {
      const { type, props } = child as { type: string; props?: { key?: string } }

      return props?.key ?? type
    })
    expect(parts).toEqual(['sill', 'broom', 'Text'])
    expect((await bare.find({ type: 'Text', text: /drifting by/ }))?.text).toBe(' │ ♪ drifting by: Hanami Dream')

    expect(runs).toEqual([])
    await bare.press({ key: 'compact' })
    expect(runs).toEqual([{ command: 'compact', args: '', origin: { kind: 'plugin', name: 'sakura-hanami' } }])
    await bare.unmount()
  })
}

// ------------------------------------------------------------------ /sakura

/** Runs `/sakura <args>` as typed at the prompt. */
function sakura($: Engine, args = '') {
  return $.command.run({ command: 'sakura', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}

test('/sakura reads its words', () => {
  expect(parseSakura('')).toEqual({ kind: 'status' })
  expect(parseSakura('still')).toEqual({ kind: 'set', field: 'motion', value: 'still' })
  expect(parseSakura('Gentle')).toEqual({ kind: 'set', field: 'motion', value: 'gentle' })
  expect(parseSakura('sound off')).toEqual({ kind: 'set', field: 'sound', value: false })
  expect(parseSakura('grain on')).toEqual({ kind: 'set', field: 'grain', value: true })
  expect(parseSakura('preview bare')).toEqual({ kind: 'preview', stage: 5 })
  expect(parseSakura('preview 3')).toEqual({ kind: 'preview', stage: 3 })
  expect(parseSakura('preview off')).toEqual({ kind: 'preview-off' })
  expect(parseSakura('sound loud').kind).toBe('help')
  expect(parseSakura('dance').kind).toBe('help')
})

test('/sakura still changes the motion setting through the app’s settings', async ($, on) => {
  const sets: { key: string; value: unknown }[] = []

  on('config.list', () => ({
    value: [
      { key: 'sakura-hanami.motion', label: 'Motion', kind: 'choice', value: 'gentle', options: ['gentle', 'still'], provider: { plugin: 'sakura-hanami', tier: 'user' }, isLocked: false },
      { key: 'sakura-hanami.sound', label: 'Sound', kind: 'boolean', value: true, provider: { plugin: 'sakura-hanami', tier: 'user' }, isLocked: false },
    ],
  }))
  on('config.set', (_, e) => {
    sets.push({ key: e.key, value: e.value })

    return { value: e.value }
  })

  expect((await sakura($, 'still')).text).toBe('🌸 motion is still.')
  expect(sets).toEqual([{ key: 'sakura-hanami.motion', value: 'still' }])

  // A setting the app has no row for is refused, and nothing is written.
  expect((await sakura($, 'grain off')).text).toBe('🌸 Couldn’t change grain: the grain setting isn’t in this app’s settings.')
  expect(sets.length).toBe(1)
})

test('/sakura preview bare puts the 🧹 button on the strip for three minutes', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })

  // Full bloom for real: no button until the preview.
  on('state.get', (_, e, next) =>
    e.plugin === 'sakura-hanami' && e.key === 'readings'
      ? { value: { value: { shape: 'readings-1', value: READINGS }, version: 1 } }
      : next(e),
  )

  const button = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const found = await ui.find({ type: 'Button', key: 'compact' })
    const note = await ui.find({ type: 'Text', text: /preview/ })
    await ui.unmount()

    return { found: found !== undefined, note: note?.text }
  }

  expect(await button()).toEqual({ found: false, note: undefined })
  expect((await sakura($, 'preview bare')).text).toContain('the 🧹 compact button is on the strip')
  expect(await button()).toEqual({ found: true, note: ' · preview: nearly bare' })

  // It ends by itself after three minutes.
  await clock.advance(3 * 60_000 + 1_000)
  expect(await button()).toEqual({ found: false, note: undefined })

  // And /sakura preview off ends one early.
  await sakura($, 'preview bare')
  expect((await button()).found).toBe(true)
  await sakura($, 'preview off')
  expect((await button()).found).toBe(false)
})

test('a redraw carries every loop on by the clock, instead of restarting them', () => {
  const key = { stage: 4, sun: 2, lanterns: 5, form: 'opus' } as const
  const early = sceneSvg(key, 1, SHIP, DEFAULTS, 1_000)
  const later = sceneSvg(key, 1, SHIP, DEFAULTS, 61_500)

  expect(early.includes('style="--t:1s"')).toBe(true)
  expect(later.includes('style="--t:61.5s"')).toBe(true)
  // The same scene but for the clock: each loop's own offset is kept as --d,
  // and one rule, last in the style, subtracts the clock from it.
  expect(later.replace('--t:61.5s', '--t:1s')).toBe(early)
  expect(early.includes(':root *{animation-delay:calc(var(--d,0s) - var(--t,0s))}</style>')).toBe(true)
  // Only a gust and the boat keep an inline delay of their own; they start when drawn.
  const inline = early.match(/animation-delay:/g) ?? []
  expect(inline.length).toBe(1 + 1 + 5) // the rule, the boat, five gust petals
  // A day's clock wraps, so --t stays short.
  expect(sceneSvg(key, null, null, DEFAULTS, 86_400_000 + 2_000).includes('style="--t:2s"')).toBe(true)
})

test('after a seek the boat glides to its place, and only then', () => {
  const at = 1_000_000
  const song: Boat = { label: 'Hanami Dream — Aoi', durationMs: 200_000, elapsedMs: 60_000, isPlaying: true }

  expect(glideOf(song, at)).toEqual(song)
  // 1 s later, as it should be: no glide.
  expect(glideOf({ ...song, elapsedMs: 61_000 }, at + 1_000)).toEqual({ ...song, elapsedMs: 61_000 })
  // Then a seek forward to 2:30: it glides from where it was (1:02).
  const sought = { ...song, elapsedMs: 150_000 }
  expect(glideOf(sought, at + 2_000)).toEqual({ ...sought, glideFromMs: 62_000, glideAgoMs: 0 })
  // A redraw a second into the glide carries it on, the same gap.
  expect(glideOf({ ...song, elapsedMs: 151_000 }, at + 3_000)).toEqual({
    ...song,
    elapsedMs: 151_000,
    glideFromMs: 63_000,
    glideAgoMs: 1_000,
  })
  // Once the glide is done, a redraw draws the boat where it is.
  expect(glideOf({ ...song, elapsedMs: 153_000 }, at + 2_000 + GLIDE_MS + 1_000)).toEqual({ ...song, elapsedMs: 153_000 })
  // A song played again from its end, and a new song, start afresh.
  expect(glideOf({ ...song, elapsedMs: 199_500 }, at + 60_000)?.glideFromMs).toBe(undefined)
  expect(glideOf({ ...song, elapsedMs: 0 }, at + 61_000)?.glideFromMs).toBe(undefined)
  expect(glideOf({ ...song, label: 'Another', elapsedMs: 90_000 }, at + 62_000)?.glideFromMs).toBe(undefined)
  expect(glideOf(null, at + 63_000)).toBe(null)
})

test('the glide draws as one eased move, and not when motion is still', () => {
  const key = { stage: 2, sun: 1, lanterns: 7, form: 'sonnet' } as const
  const glide = sceneSvg(key, 1, GLIDING, DEFAULTS, 0)

  // From 10 s to 150 s of 200 s: 1,800 × (10 − 150) / 200 = −1,260 px, 0.4 s along.
  expect(glide.includes('@keyframes gl{0%{transform:translate(-1260px,0px)}100%{transform:translate(0px,0px)}}')).toBe(true)
  expect(glide.includes('style="animation:gl 2400ms ease-in-out -400ms both"')).toBe(true)
  expect(sceneSvg(key, 1, SHIP, DEFAULTS, 0).includes('animation:gl')).toBe(false)
  expect(sceneSvg(key, 1, { ...GLIDING, glideAgoMs: GLIDE_MS }, DEFAULTS, 0).includes('animation:gl')).toBe(false)
  expect(sceneSvg(key, 1, GLIDING, { ...DEFAULTS, motion: 'still' }, 0).includes('animation:gl')).toBe(false)
})

// Stands in for sakura-clawd, in whichever load order: above, it adds its mark
// to the scene that comes from beneath; beneath, nothing has drawn yet, and it
// takes the scene from `$.hanami.scene()`. Either way the backdrop shows its
// drawing. It loads on its own, so it names nothing from this file.
const clawd: Plugin = {
  name: 'sakura-clawd',
  register: on => {
    on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
      const beneath = await next(e)
      const base = beneath.type === 'Svg' ? beneath.props : await $.hanami.scene({})

      if (base === null) {
        return beneath
      }

      const { Svg } = $.ui.resolve(e)
      const close = base.source.lastIndexOf('</svg>')

      return <Svg source={`${base.source.slice(0, close)}<g id="crab"/></svg>`} alt={`${base.alt} A crab.`} />
    })
  },
}

test('a mod that draws the scene its own way gets its drawing shown, in either load order', { plugins: [clawd] }, async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))

  const svg = await drawBackdrop($)

  expect(svg.includes('<g id="crab"/></svg>')).toBe(true)
  expect(svg.startsWith(sceneSvg(AT_REST, null, null, DEFAULTS, NOW).replace(/<\/svg>$/, ''))).toBe(true)
})
