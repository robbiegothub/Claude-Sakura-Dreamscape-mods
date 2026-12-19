import { expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'

const SCENE = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"><rect width="100%" height="100%"/></svg>'

const BACKDROP = {
  plugin: 'sakura-clawd',
  component: 'Backdrop',
  requestId: 'backdrop',
  surface: 'desktop',
  props: { scene: 'hanami', plugin: 'sakura-hanami', glass: false },
} as const

test('the crabs join the sakura scene, with the pet shader over it', async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  // Stands in for sakura-hanami beneath: it draws a bare scene.
  on('ui.render', ($, e) => {
    if (e.surface !== 'desktop') {
      throw new Error('desktop only here')
    }

    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="A sakura dream." />
  })

  const ui = await $.ui.mount(BACKDROP)
  const shader = await ui.find({ type: 'Shader' })
  const svg = await ui.find({ type: 'Svg' })
  const source = String(svg?.props.source)

  expect(shader?.props.module).toBe('hooks/pet.ts')
  expect(source).toContain('id="cwshore0"')
  expect(source).toContain('begin="cwsky0.click"')
  expect(source.endsWith('</svg>')).toBe(true)
  expect(String(svg?.props.alt)).toContain('crabs')
  await ui.unmount()
})

test('another theme’s scene is left alone', async ($, on) => {
  on('ui.render', ($, e) => {
    if (e.surface !== 'desktop') {
      throw new Error('desktop only here')
    }

    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="Someone else's scene." />
  })

  const ui = await $.ui.mount({ ...BACKDROP, props: { ...BACKDROP.props, plugin: 'someone-else' } })

  expect(await ui.find({ type: 'Shader' })).toBeUndefined()
  expect((await ui.find({ type: 'Svg' }))?.props.source).toBe(SCENE)
  await ui.unmount()
})

// Stands in for sakura-hanami, loaded beside the mod: a scene that differs at
// every draw (as its clock-stamped one does), and its strip above the prompt box.
// It loads on its own, so it names nothing from this file.
const hanami: Plugin = {
  name: 'sakura-hanami',
  register: on => {
    let draws = 0
    on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
      if (e.surface !== 'desktop') {
        return next(e)
      }

      const { Svg } = $.ui.resolve(e)
      draws++

      return <Svg source={`<svg xmlns="http://www.w3.org/2000/svg"><rect data-draw="${draws}"/></svg>`} alt="A sakura dream." />
    })
    on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
      if (e.surface !== 'desktop' || e.plugin !== 'sakura-hanami') {
        return next(e)
      }

      const { Box, Text } = $.ui.resolve(e)

      // Its strip, and the Spotify song another mod joins to it.
      return (
        <Box key="engawa" flexDirection="row">
          <Box key="sill">
            <Text>sakura strip</Text>
          </Box>
          <Text>♪ a song</Text>
        </Box>
      )
    })
  },
}

test('Clawd’s bar replaces the sakura strip, keeps the song, and shows him at work; the scene keeps still', { plugins: [hanami] }, async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  // Each stands for the engine beneath.
  on('prompt.edit', (_, e) => ({ text: e.text + e.inputText, cursor: e.cursor + 1 }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', () => ({ turnId: 't1' }))
  on('turn.complete', () => ({ text: 'done' }))
  // A timer fires when its dispatch resolves; here none ever does, so typing and
  // the dance stay on until the next change.
  on('clock.after', () => new Promise<never>(() => undefined))

  const backdrop = await $.ui.mount(BACKDROP)
  const strip = await $.ui.mount({
    plugin: 'sakura-hanami',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 80, scroll: { offset: 0, bodyRows: 4 }, view: {} },
  })
  const away = async () => ((await backdrop.find({ type: 'Shader' }))?.props.values as Record<string, number>).away
  const scene = async () => (await backdrop.find({ type: 'Svg' }))?.props.source
  const shows = async () => {
    await strip.redraw()
    const svg = await strip.find({ type: 'Svg' })

    return svg === undefined ? (await strip.find({ type: 'Text' }))?.text : String(svg.props.alt)
  }
  const first = await scene()

  expect(await away()).toBe(0)
  expect(await shows()).toMatch(/^Clawd, resting\./)
  expect((await strip.find({ type: 'Text', text: /a song/ }))?.text).toBe('♪ a song')
  expect(await strip.find({ type: 'Text', text: /sakura strip/ })).toBeUndefined()

  // The engine alone raises prompt.edit, so its call isn't typed for a plugin; the test engine takes it.
  const edit = ($.prompt as unknown as { edit: (input: unknown) => Promise<unknown> }).edit
  await edit({ origin: { kind: 'key' }, text: '', cursor: 0, start: 0, end: 0, inputText: 'h' })
  await backdrop.redraw()
  expect(await away()).toBe(1)
  expect(await shows()).toContain('keyboard')
  // Telling the crab doesn't reload the scene: nothing in it starts over.
  expect(await scene()).toBe(first)

  // A sent prompt, as the composer sends one (its full input isn't needed here).
  const submit = $.prompt.submit as unknown as (input: unknown) => Promise<unknown>
  await submit({ text: 'hi', origin: { kind: 'composer' }, wait: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  expect(await shows()).toContain('parcel')

  await $.turn.complete({ reason: 'answer', answer: 'done', durationMs: 1000, isAborted: false, turnId: 't1' })
  await backdrop.redraw()
  expect(await shows()).toContain('dances')
  expect(await away()).toBe(1)
  expect(await scene()).toBe(first)

  // A redraw of the scene's own still comes through.
  await backdrop.redraw()
  expect(await scene()).not.toBe(first)
  await backdrop.unmount()
  await strip.unmount()
})

// Stands in for sakura-spotify, playing a song from the start.
const spotify: Plugin = {
  name: 'sakura-spotify',
  register: on => {
    on('session.start', async ($, e, next) => {
      // As its atom keeps it: the value with its shape tag.
      await $.state.set(
        { plugin: 'sakura-spotify', key: 'song' },
        {
          shape: 'song-2',
          value: { id: 's1', title: 'A Song', artist: 'Someone', mood: 2, durationMs: 200_000, progressMs: 50_000, at: 1_000_000, isPlaying: true },
        },
      )
      await $.state.set(
        { plugin: 'sakura-spotify', key: 'playback' },
        { shape: 'playback-1', value: { status: 'playing', canControl: true, volume: 50, liked: false } },
      )

      return next(e)
    })
  },
}

test('with music on, Clawd puts on headphones and bops, the pet bops too, and his player runs Spotify', { plugins: [hanami, spotify] }, async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.after', () => new Promise<never>(() => undefined))
  on('session.start', (_, e) => e)
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'clawd' } }))
  // No Spotify connector in this session: the buttons fall back to sakura-spotify's /sp.
  on('tool.list', () => ({ value: [] }))
  // Stands for sakura-spotify's /sp, noting each word Clawd's player sends it.
  const ran: string[] = []
  on('command.run', { command: 'sp' }, (_, e) => {
    ran.push(e.args)

    return { text: '' }
  })
  // The session starts: the stand-in starts playing.
  const start = $.session.start as unknown as (input: unknown) => Promise<unknown>
  await start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })

  const strip = await $.ui.mount({
    plugin: 'sakura-hanami',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 80, scroll: { offset: 0, bodyRows: 4 }, view: {} },
  })
  const backdrop = await $.ui.mount(BACKDROP)
  // Clawd's corner, then the song line (its words in the app's own text, its progress a drawing) above the meters.
  // Its drawings in order: Clawd's corner, the song's note, its progress line.
  const [bar, , progress] = await strip.findAll({ type: 'Svg' })
  const meters = await strip.find({ key: 'meters' })

  expect(String(bar?.props.alt)).toContain('bops along to A Song')
  expect(String(bar?.props.source)).toContain('cs-bop')
  expect(((await backdrop.find({ type: 'Shader' }))?.props.values as Record<string, number>).music).toBe(1)

  // The player: the song a quarter through, and buttons that ask sakura-spotify's /sp.
  expect(String(progress?.props.alt)).toContain('Playing: A Song by Someone')
  expect(String(progress?.props.source)).toContain('scaleX(0.2500)')
  expect(JSON.stringify(await strip.find({ key: 'song-words' }))).toContain('A Song')
  expect(JSON.stringify(await strip.find({ key: 'song-words' }))).toContain(' · Someone')
  // The meters and the song line stretch with the app's layout: the progress line is drawn
  // wider than any window and stretched to the room, held to a thin height.
  expect(meters?.props.flexGrow).toBe(1)
  expect((await strip.find({ key: 'song-line' }))?.props.flexGrow).toBe(1)
  // Each row of the bar's right side spans its whole width, the song's row too.
  expect((await strip.find({ key: 'right' }))?.props.alignItems).toBe('stretch')
  expect(progress?.props.width).toBeUndefined()
  expect(progress?.props.height).toBe(6)
  expect(String(progress?.props.source)).toContain('preserveAspectRatio="none"')
  // The buttons share the song's row, above the meters, so they can't cover one.
  const songRow = await strip.find({ key: 'song-row' })
  expect(JSON.stringify(songRow)).toContain('"toggle"')
  expect(JSON.stringify(meters)).not.toContain('"toggle"')
  // Never hidden until hover, even where the window is narrow.
  expect(JSON.stringify(songRow)).not.toContain('"none"')
  // Wide: the band stretches, the session's length joins the meters, and the buttons stand beside it.
  const wide = await $.ui.mount({
    plugin: 'sakura-hanami',
    component: 'AbovePrompt',
    requestId: 'wide',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 160, scroll: { offset: 0, bodyRows: 4 }, view: {} },
  })
  const wideCorner = (await wide.findAll({ type: 'Svg' }))[0]
  expect((await wide.findAll({ type: 'Text' })).map(t => t.text)).toContain('This session')
  // ...and Clawd has a playground to stroll in.
  expect(String(wideCorner?.props.source)).toContain('cs-stroll')
  await wide.unmount()
  await strip.press({ key: 'toggle', plugin: 'sakura-clawd' })
  await strip.press({ key: 'louder', plugin: 'sakura-clawd' })
  expect(ran).toEqual(['pause', 'vol 60'])
  await strip.unmount()
  await backdrop.unmount()
})

test("the player buttons' /sp lines stay out of the chat; worded ones and problems stay", async ($, on) => {
  // Stands in for the engine's own rows beneath.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine row</Text>
  })

  const row = (component: string, props: object) =>
    $.ui.mount({ plugin: 'sakura-clawd', component, requestId: `${component}-${Math.random()}`, surface: 'desktop', props } as never)
  const shows = async (component: string, props: object) => {
    const ui = await row(component, props)
    const text = await ui.find({ type: 'Text' })
    await ui.unmount()
    return text !== undefined
  }
  // As the desktop app hands the rows over: a button's /sp has no words and no plugin's name on it.
  const fromApp = { kind: 'sdk' }

  expect(await shows('UserMessage', { text: '/sp', origin: fromApp, isExpanded: true })).toBe(false)
  expect(await shows('UserMessage', { text: '/sp next', origin: fromApp, isExpanded: true })).toBe(true)
  expect(await shows('UserMessage', { text: 'play some music', origin: fromApp, isExpanded: true })).toBe(true)
  expect(await shows('CommandOutput', { command: 'sp', args: '', text: 'sakura-spotify: ♪ volume 60%', isErrored: false })).toBe(false)
  expect(await shows('CommandOutput', { command: 'sp', args: 'next', text: '♪ volume 60%', isErrored: true })).toBe(true)
  expect(await shows('CommandOutput', { command: 'sp', args: '', text: '♪ Spotify could not be reached.', isErrored: false })).toBe(true)
})

test("with the Spotify connector there, Clawd's buttons go straight to it: nothing through /sp", { plugins: [hanami, spotify] }, async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.after', () => new Promise<never>(() => undefined))
  on('session.start', (_, e) => e)
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'clawd' } }))
  on('tool.list', () => ({
    // As the real connector words them: the volume tool doesn't say "Spotify", its siblings do.
    value: [
      { name: 'mcp__other__set_volume', description: 'Set the speaker volume.', mcp: true },
      ...['set_volume', 'skip_to_next', 'skip_to_previous', 'pause_playback', 'resume_playback', 'save_to_library'].map(name => ({
        name: `mcp__abc__${name}`,
        description: name === 'set_volume' ? 'Set absolute volume from 0 to 100 inclusive.' : 'Skip or pause the current Spotify playback.',
        mcp: true,
      })),
    ],
  }))
  const asked: string[] = []
  on('tool.call', (_, e) => {
    const { tool, consent: _consent, tool_use_id: _id, ...input } = e as unknown as Record<string, unknown>
    asked.push(`${String(tool)} ${JSON.stringify(input)}`)

    return { result: { status: 'ACCEPTED' } } as never
  })
  const ran: string[] = []
  on('command.run', { command: 'sp' }, (_, e) => {
    ran.push(e.args)

    return { text: '' }
  })
  const start = $.session.start as unknown as (input: unknown) => Promise<unknown>
  await start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })

  const strip = await $.ui.mount({
    plugin: 'sakura-hanami',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: { offset: 0, bodyRows: 4 }, view: {} },
  })
  await strip.press({ key: 'louder', plugin: 'sakura-clawd' })
  await strip.press({ key: 'skip', plugin: 'sakura-clawd' })
  await strip.press({ key: 'like', plugin: 'sakura-clawd' })
  // The presses return at once; the calls finish just after.
  for (let i = 0; i < 20 && asked.length < 3; i++) await Promise.resolve()

  expect(asked).toEqual([
    'mcp__abc__set_volume {"volume_percent":60}',
    'mcp__abc__skip_to_next {}',
    'mcp__abc__save_to_library {"uri":"spotify:track:s1"}',
  ])
  expect(ran).toEqual([])
  // The bar shows the new volume straight away, before Spotify's own reading catches up.
  expect(await strip.find({ text: '60%' })).toBeDefined()
  // Once Spotify has answered, no button is left thinking.
  const labels = (await strip.findAll({ type: 'Button' })).map(b => String(b.props.label))
  expect(labels.includes('···')).toBe(false)
  // The bar's drawing stays the very same text across a redraw where nothing in it changed (no reload, no blink).
  const sources = async () => (await strip.findAll({ type: 'Svg' })).map(svg => String(svg.props.source))
  const before = await sources()
  await strip.press({ key: 'louder', plugin: 'sakura-clawd' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(await sources()).toEqual(before)
  await strip.unmount()
})

/** The bar as drawn for `bodyColumns` columns: the meters' row, and the widths it sets. */
async function bar($: Engine, bodyColumns: number) {
  const strip = await $.ui.mount({
    plugin: 'sakura-hanami',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns, scroll: { offset: 0, bodyRows: 4 }, view: {} },
  })
  const meters = await strip.find({ key: 'meters' })
  const texts = (await strip.findAll({ type: 'Text' })).map(t => t.text)
  const svgs = await strip.findAll({ type: 'Svg' })
  await strip.unmount()

  return { meters, texts, svgs }
}

test('the meters stretch with the app’s layout, at no fixed width, however wide the window', { plugins: [hanami] }, async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))

  for (const columns of [40, 71, 98, 200]) {
    const { meters, texts, svgs } = await bar($, columns)

    expect(meters?.props.flexGrow).toBe(1)
    expect(meters?.props.width).toBeUndefined()
    expect(texts).toContain('Chat full')
    expect(texts).toContain('This session')
    // Only Clawd's corner is a drawing (no song plays here).
    expect(svgs).toHaveLength(1)
  }
})

test('a redraw of the same scene keeps the crabs where they are; a new scene redraws them', async ($, on) => {
  let now = 1_000_000
  let sky = 'dawn'
  on('clock.now', () => ({ value: now }))
  // Stands in for sakura-hanami: its scene carries the time in --t, as hanami's does.
  on('ui.render', ($, e) => {
    const { Svg } = $.ui.resolve(e)

    return <Svg source={`<svg xmlns="http://www.w3.org/2000/svg" style="--t:${now / 1000}s"><rect class="${sky}"/></svg>`} alt="A sakura dream." />
  })

  const ui = await $.ui.mount(BACKDROP)
  const scene = async () => String((await ui.find({ type: 'Svg' }))?.props.source)
  const first = await scene()

  now += 7_000
  await ui.redraw()
  expect(await scene()).toBe(first)

  sky = 'noon'
  await ui.redraw()
  expect(await scene()).not.toBe(first)
  expect(await scene()).toContain('noon')
  await ui.unmount()
})

test('with the pet resting (/clawd pet off), the crabs stay in the scene and no pet plays over it', async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('session.start', (_, e) => e)
  on('store.get', (_, e) => ({ value: e.key === 'pet' ? false : undefined }))
  on('command.register', () => ({ value: { command: 'clawd' } }))
  on('ui.render', ($, e) => {
    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="A sakura dream." />
  })
  const start = $.session.start as unknown as (input: unknown) => Promise<unknown>
  await start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(BACKDROP)
  expect(await ui.find({ type: 'Shader' })).toBeUndefined()
  expect(String((await ui.find({ type: 'Svg' }))?.props.source)).toContain('id="cwshore0"')
  await ui.unmount()
})

test('lite (/clawd lite on): three shore crabs walk, the rest keep still, the sky crabs stay home', async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('session.start', (_, e) => e)
  on('store.get', (_, e) => ({ value: e.key === 'lite' ? true : undefined }))
  on('command.register', () => ({ value: { command: 'clawd' } }))
  on('ui.render', ($, e) => {
    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="A sakura dream." />
  })
  const start = $.session.start as unknown as (input: unknown) => Promise<unknown>
  await start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount(BACKDROP)
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(source.match(/cw-move cw-keep/g)).toHaveLength(3)
  expect(source).toContain('.cw-skies{display:none}')
  expect(source).toContain('id="cwshore6"')
  await ui.unmount()
})

// Stands in for sakura-hanami when Clawd is beneath it: the backdrop asks Clawd
// first, nothing has drawn yet, and the scene comes from `$.hanami.scene()`.
const hanamiAbove: Plugin = {
  name: 'sakura-hanami',
  register: on => {
    on('engine.create', async ($, e, next) => {
      const beneath = await next(e)
      return {
        ...beneath,
        hanami: {
          scene: async () => ({
            source: '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"><rect width="100%" height="100%"/></svg>',
            alt: 'A sakura dream.',
          }),
        },
      }
    })
  },
}

test('beneath sakura-hanami, the crabs join the scene it offers', { plugins: [hanamiAbove] }, async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  // The engine's backdrop: empty until a hook draws it.
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box />
  })

  const ui = await $.ui.mount(BACKDROP)
  const svg = await ui.find({ type: 'Svg' })

  expect((await ui.find({ type: 'Shader' }))?.props.module).toBe('hooks/pet.ts')
  expect(String(svg?.props.source)).toContain('id="cwshore0"')
  expect(String(svg?.props.alt)).toContain('crabs')
  await ui.unmount()
})

test('with an older sakura-hanami that offers no scene, the backdrop is left as it was', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box key="empty" />
  })

  const ui = await $.ui.mount(BACKDROP)

  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect(await ui.find({ type: 'Shader' })).toBeUndefined()
  await ui.unmount()
})
