import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { HanamiScene, Limit, Preview, Readings, SceneKey, SceneSong, Stage } from '../types'

import { parseSakura, sakuraHelp } from './command'
import { blessingOf, dayOf, greetDay, headlineOf, watchMorning } from './greetings'

import {
  detailsOf,
  FORM_NAMES,
  isSameScene,
  kOf,
  limitOf,
  sceneOf,
  stageOf,
  STAGE_NAMES,
  stripOf,
  untilOf,
} from './metrics'
import { LOOK, PLAIN_LOOK, problems, SCENE, SOUND_LOOK } from './palette'
import { GLIDE_MS, sceneAlt, sceneSvg } from './scene'
import type { Boat } from './scene'
import { DEFAULTS, settingsOf } from './settings'
import type { Settings } from './settings'

const PLUGIN = 'sakura-hanami'
const FRESH: SceneKey = { stage: 0, sun: null, lanterns: null, form: 'other' }

const readings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})
const scene = atom({ plugin: 'sakura-hanami', key: 'scene' } as const, FRESH, {
  shape: 'scene-2',
})
const preview = atom({ plugin: 'sakura-hanami', key: 'preview' } as const, null, { shape: 'preview-1' })

/** How long `/sakura preview` shows its stage. */
const PREVIEW_MS = 3 * 60_000

// What became of the look's sound when the look was last set, for `/sakura`.
let soundStatus = 'not set yet'
let previewTimer: { cancel: () => void } | undefined
// The sakura-spotify mod's song, if that mod runs. It changes on a new song,
// a pause, a resume or a seek, so the backdrop redraws only then: with the
// song's tint, its paper boat, and one petal gust as a song begins.
const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })

const FORTUNES = [
  'Fresh buds. Plenty of room to wander.',
  'Buds. The path ahead is long and clear.',
  'Opening blossoms. Good fortune for steady work.',
  'Full bloom. Enjoy it, and tidy as you go.',
  'Petals falling. Finish the thought at hand.',
  'Nearly bare. A good time to /compact or start anew.',
] as const

// The scene as the backdrop last drew it, which `$.hanami.scene()` answers.
let drawing: HanamiScene | null = null

/** Whether a drawing holds an Svg: a scene a mod beneath drew, not the engine's empty backdrop. */
function hasSvg(node: unknown): boolean {
  const { type, children } = (node ?? {}) as { type?: unknown; children?: unknown }

  return type === 'Svg' || (Array.isArray(children) && children.some(hasSvg))
}

// Where auto-compaction lands, in tokens, for the model it was measured for.
let compactAt: { model: string; tokens: number } | undefined
let hasPetalToast = false
let hasSunsetToast = false
// The settings as they stand now, for a timer's callback (register's own,
// changed by `/sakura` as well).
let current: Settings = DEFAULTS
// The clock's look at the 5-hour limit when it resets: at what reset time.
let dawn: { resetsAt: string; timer: { cancel: () => void } } | undefined

async function compactionPoint($: EngineInterface, model: string, window: number): Promise<number> {
  if (compactAt?.model === model) {
    return compactAt.tokens
  }

  let tokens = window

  try {
    const { context } = await $.session.usage({ breakdown: 'summary' })
    const breakdown = context.breakdown

    if (breakdown !== undefined) {
      const buffer = breakdown.categories
        .filter(row => row.id === 'autocompact_buffer')
        .reduce((sum, row) => sum + row.tokens, 0)
      tokens = Math.max(1, breakdown.rawMaxTokens - buffer)
    }
  } catch {
    // No breakdown here: measure against the whole window.
  }

  compactAt = { model, tokens }

  return tokens
}

async function refresh(
  $: EngineInterface,
  settings: Settings,
  measured?: { context: SessionContextUsage; rateLimits: readonly SessionRateLimit[] },
): Promise<void> {
  const usage = measured ?? (await $.session.usage())
  const model = await $.session.model()
  const { context } = usage
  const point = await compactionPoint($, model, context.window)
  const next: Readings = { model, window: context.window }

  if (context.tokens !== undefined) {
    next.tokens = context.tokens
    next.fill = context.tokens / point
  }

  if (context.percent !== undefined) {
    next.percent = context.percent
  }

  const fiveHour = limitOf(usage.rateLimits, 'five_hour')
  const week = limitOf(usage.rateLimits, 'seven_day')

  if (fiveHour !== undefined) {
    next.fiveHour = fiveHour
  }

  if (week !== undefined) {
    next.week = week
  }

  // The session's own last reading, kept through a reload: none at a
  // session's first look, which greets no reset that came before it.
  const before = await read($, readings)
  await update($, readings, () => next)
  await greetMorning($, fiveHour, before !== null, settings).catch(error => logError($, error))

  const key = sceneOf(next)
  // A `/sakura preview` shows its stage on the branch for a few minutes; the
  // real stage still decides the toasts below.
  const preview = await activePreview($)
  const shown: SceneKey = preview === null ? key : { ...key, stage: preview.stage }

  // The backdrop redraws only when a step changes, never on every percent.
  if (!isSameScene(shown, await read($, scene))) {
    await update($, scene, () => shown)
  }

  if (key.stage === 5 && !hasPetalToast) {
    hasPetalToast = true
    $.ui.toast(
      settings.strip
        ? '🌸 Petals are falling fast: compaction is near. Press 🧹 compact on the strip to tidy up now.'
        : '🌸 Petals are falling fast: compaction is near. /compact tidies up now.',
    )
  }

  if ((fiveHour?.percent ?? 0) >= 90 && !hasSunsetToast) {
    hasSunsetToast = true
    const until = untilOf(fiveHour?.resetsAt, await $.clock.now())
    $.ui.toast(`🌇 The sun is setting: 5-hour limit ${fiveHour?.percent}%${until ? `, resets in ${until}` : ''}.`)
  }

  if ((fiveHour?.percent ?? 0) < 50) {
    hasSunsetToast = false
  }
}

/**
 * Keeps the 5-hour window in the store and greets its reset (see
 * `watchMorning`), and has the clock look again when the window resets, so a
 * quiet session greets the morning too.
 */
async function greetMorning(
  $: EngineInterface,
  fiveHour: Limit | undefined,
  witnessed: boolean,
  settings: Settings,
): Promise<void> {
  const resetsAt = await watchMorning($, fiveHour, witnessed, settings.greetings)

  if (resetsAt === dawn?.resetsAt) {
    return
  }

  dawn?.timer.cancel()
  dawn = undefined
  const wait = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt) - (await $.clock.now())

  if (resetsAt !== undefined && wait > 0) {
    // A second past the reset, so the window has surely passed.
    const timer = $.clock.after(wait + 1_000, () => {
      void atDawn($)
    })
    dawn = { resetsAt, timer }
  }
}

/** The clock's look when the window resets: the session was there to see it. */
async function atDawn($: EngineInterface): Promise<void> {
  dawn = undefined
  await watchMorning($, undefined, true, current.greetings).catch(error => logError($, error))
}

/** The paper boat for a song: its words, and where the song stands now. */
function boatOf(playing: SceneSong, now: number): Boat | null {
  if (typeof playing.durationMs !== 'number' || playing.durationMs <= 0) {
    return null
  }

  const ran = playing.isPlaying ? playing.progressMs + (now - playing.at) : playing.progressMs

  return {
    label: playing.artist === '' ? playing.title : `${playing.title} — ${playing.artist}`,
    durationMs: playing.durationMs,
    elapsedMs: Math.max(0, Math.min(playing.durationMs, ran)),
    isPlaying: playing.isPlaying,
  }
}

/** Where the boat was last drawn, and when: a seek glides from there. */
let drawnBoat: (Boat & { at: number }) | undefined
/** The glide under way after a seek: from where, and when it began. */
let gliding: { label: string; fromMs: number; at: number } | undefined

/**
 * The boat with its glide, after a seek: when the same song is drawn more than
 * three seconds from where the last drawing's boat would be by now, the boat
 * glides from there (a redraw during the glide carries it on); not when the
 * song had reached its end and plays again. Pure but for remembering the last
 * drawing.
 */
export function glideOf(ship: Boat | null, now: number): Boat | null {
  const last = drawnBoat

  if (ship === null) {
    drawnBoat = undefined
    gliding = undefined

    return null
  }

  drawnBoat = { ...ship, at: now }

  if (last === undefined || last.label !== ship.label || last.durationMs !== ship.durationMs) {
    gliding = undefined
  } else {
    const was = Math.min(ship.durationMs, last.isPlaying ? last.elapsedMs + (now - last.at) : last.elapsedMs)

    // A song played again from its end (repeat) starts afresh, with no glide back.
    if (Math.abs(was - ship.elapsedMs) > 3_000 && was < ship.durationMs - 3_000) {
      gliding = { label: ship.label, fromMs: was, at: now }
    }
  }

  if (gliding === undefined || gliding.label !== ship.label || now - gliding.at >= GLIDE_MS) {
    return ship
  }

  // A redraw during the glide: its distance stays the gap at the seek.
  const ran = ship.isPlaying ? now - gliding.at : 0

  return { ...ship, glideFromMs: gliding.fromMs + ran, glideAgoMs: now - gliding.at }
}

/**
 * Sets the look, with its sound when the setting is on. `$.theme.set` throws
 * on a sound out of range or too costly, and a build that doesn't take
 * `sound` or `style` refuses the whole set: each refusal sets it again with
 * one less, sound first, then the message styles.
 */
async function setLook($: EngineInterface, settings: Settings): Promise<void> {
  soundStatus = 'off (/sakura sound on)'

  if (settings.sound) {
    try {
      await $.theme.set(SOUND_LOOK)
      soundStatus = 'on: press the speaker in the session’s title bar to hear it'

      return
    } catch (error) {
      soundStatus = `refused by this app: ${String(error)}`
      $.ui.log(`sakura-hanami: ${String(error)}; setting the look without sound`)
    }
  }

  try {
    await $.theme.set(LOOK)
  } catch (error) {
    $.ui.log(`sakura-hanami: ${String(error)}; setting the look without message styles`)
    await $.theme.set(PLAIN_LOOK)
  }
}

/** The `/sakura preview` showing now, or null once it has run its time. */
async function activePreview($: EngineInterface): Promise<Preview | null> {
  const shown = await read($, preview)

  return shown !== null && shown.until > (await $.clock.now()) ? shown : null
}

/**
 * Changes one of this mod's settings as if the person had in the settings
 * menu: the row `<plugin>.<field>` that `$.config.list` names. Answers why
 * not, or null once it is written.
 */
async function setOption($: EngineInterface, field: keyof Settings, value: boolean | string): Promise<string | null> {
  const rows = await $.config.list()
  const row =
    rows.find(one => one.key === `${PLUGIN}.${field}`) ??
    rows.find(one => one.provider.plugin === PLUGIN && one.key.endsWith(`.${field}`))

  if (row === undefined) {
    return `the ${field} setting isn’t in this app’s settings`
  }

  if (row.isLocked) {
    return `the ${field} setting is set by your organization`
  }

  const done = await $.config.set({ key: row.key, value })

  return done.deny ?? null
}

/** Shows `stage` on the branch and the strip for a few minutes, then the real one again. */
async function startPreview($: EngineInterface, settings: Settings, stage: Stage): Promise<void> {
  const until = (await $.clock.now()) + PREVIEW_MS

  previewTimer?.cancel()
  await update($, preview, () => ({ stage, until }))
  await refresh($, settings).catch(error => logError($, error))
  previewTimer = $.clock.after(PREVIEW_MS, () => {
    void endPreview($, settings)
  })
}

async function endPreview($: EngineInterface, settings: Settings): Promise<void> {
  previewTimer?.cancel()
  previewTimer = undefined
  await update($, preview, () => null)
  await refresh($, settings).catch(error => logError($, error))
}

/** What `/sakura` alone answers: the settings, the sound, and any preview. */
async function statusOf($: EngineInterface, settings: Settings): Promise<string> {
  const onOff = (on: boolean): string => (on ? 'on' : 'off')
  const shown = await activePreview($)
  const last = await read($, readings)
  const branch = last === null ? 'no reading yet' : STAGE_NAMES[stageOf(last.fill)]
  const left = shown === null ? 0 : Math.max(1, Math.ceil((shown.until - (await $.clock.now())) / 60_000))

  return [
    '🌸 sakura-hanami',
    '',
    `motion    ${settings.motion}${settings.motion === 'gentle' ? ' (/sakura still for a calmer scene)' : ' (/sakura gentle to let it drift again)'}`,
    `scene     grain ${onOff(settings.grain)} · bokeh ${onOff(settings.bokeh)} · boat ${onOff(settings.boat)} · strip ${onOff(settings.strip)}`,
    `sound     ${soundStatus}`,
    `greetings ${onOff(settings.greetings)}${settings.greetings ? ' (🌅 a new morning when the 5-hour limit resets · 🌸 the day’s omikuji at its first session)' : ' (/sakura greetings on for the new morning and the day’s omikuji)'}`,
    `branch    ${branch}${shown === null ? '' : ` (previewing ${STAGE_NAMES[shown.stage]} for ${left} more min; /sakura preview off ends it)`}`,
    '',
    sakuraHelp().split('\n').slice(1).join('\n'),
  ].join('\n')
}

function logError($: EngineInterface, error: unknown): void {
  $.ui.log(`sakura-hanami: ${String(error)}`)
}

/**
 * The strip's 🧹 button: `/compact`, run as if typed, through
 * `$.command.run`. The engine queues it until the session is idle, so a press
 * mid-turn compacts once the turn ends.
 */
async function compactNow($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: 'compact' })
  } catch (error) {
    logError($, error)
    $.ui.toast('🧹 Could not compact from the strip; type /compact instead.')
  }
}

export const register: Register = (on, options) => {
  // From the `/plugin` config menu; a change there loads the module again.
  // `/sakura` changes them too, here at once as well as in the settings, in
  // case this app doesn't load the module again for the change.
  let settings = settingsOf(options)
  current = settings

  // `$.hanami.scene()`: the scene as the backdrop is drawing it right now, for
  // a mod beneath this one that draws the scene its own way (sakura-clawd adds
  // its crabs). With it, the two work in either load order: a mod that calls
  // `$.hanami` sits above this one, and if it's beneath after all, it draws
  // from this and the backdrop takes its drawing.
  on('engine.create', async ($, e, next) => {
    const beneath = await next(e)
    return { ...beneath, hanami: { scene: async () => drawing } }
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))

    if (unpainted !== undefined) {
      $.ui.log(unpainted)
    }

    await setLook($, settings)

    await $.command.register({
      name: 'omikuji',
      description: 'Draw a fortune slip with the exact context, model and usage figures',
    })
    await $.command.register({
      name: 'sakura',
      description: 'Show or change the dreamscape’s settings (still, gentle, sound, grain…), or preview a bloom stage',
      argumentHint: '[still | gentle | grain|bokeh|boat|strip|sound|greetings on|off | preview bare|off]',
      immediate: true,
    })
    await refresh($, settings).catch(error => logError($, error))

    // The day's omikuji, at the first session of the local day; not for a
    // `-p` run or the SDK, where nobody reads it.
    if (settings.greetings && e.isInteractive) {
      await greetDay($).catch(error => logError($, error))
    }

    return started
  })

  // Pushed after each turn, and when a usage window moves a whole point.
  on('session.measure', async ($, e, next) => {
    await refresh($, settings, e).catch(error => logError($, error))

    return next(e)
  })

  // No event marks a /model switch, so look again whenever a prompt goes out.
  on('prompt.submit', async ($, e, next) => {
    const model = await $.session.model()
    const last = await read($, readings)

    if (last !== null && last.model !== model) {
      await refresh($, settings).catch(error => logError($, error))
    }

    return next(e)
  })

  // Compaction: new buds on the branch, and the petal toast may come again.
  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    hasPetalToast = false
    await refresh($, settings).catch(error => logError($, error))

    return done
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (
      (e.surface !== 'desktop' && e.surface !== 'mobile') ||
      e.props.plugin !== PLUGIN ||
      e.props.scene !== SCENE
    ) {
      return next(e)
    }

    const { Svg } = $.ui.resolve(e)
    const key = await read($, scene)
    const playing = await read($, song).catch(() => null)
    const mood = typeof playing?.mood === 'number' ? playing.mood : null
    const now = await $.clock.now()
    const ship = glideOf(playing === null ? null : boatOf(playing, now), now)
    const own = { source: sceneSvg(key, mood, ship, settings, now), alt: sceneAlt(key, mood, ship, settings) }

    // A mod beneath may draw this scene its own way, from `$.hanami.scene()`
    // (sakura-clawd and its crabs); its drawing wins. Nothing beneath: ours.
    drawing = own
    const below = await next(e)

    if (hasSvg(below)) {
      return below
    }

    return <Svg source={own.source} alt={own.alt} />
  })

  // The Engawa strip above the prompt; its exact figures show on hover. Hidden
  // or with no readings yet, what joins its row (sakura-spotify) still draws.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!settings.strip) {
      return next(e)
    }

    const last = await read($, readings)

    if (e.props.hasSurvey || last === null) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    // Nearly bare, close to auto-compaction: one press compacts now.
    const shown = await activePreview($)
    const isNearlyBare = (shown?.stage ?? stageOf(last.fill)) === 5
    // What the hooks beneath add to this row: the sakura-spotify song, when
    // that mod joins it. Its own keyed Box keeps its hover apart from the sill's.
    const joined = await next(e)

    return (
      // Bottom-aligned: what joins the row may open a line above itself (the
      // Spotify controls), and the strip stays on the song's line.
      <Box key="engawa" flexDirection="row" alignItems="flex-end">
        <Box key="sill" flexDirection="row">
          <Text wrap="truncate-end">{stripOf(last)}</Text>
          {shown === null ? null : <Text dimColor>{` · preview: ${STAGE_NAMES[shown.stage]}`}</Text>}
          <Box display="none" hover={{ display: 'flex' }}>
            <Text dimColor wrap="truncate-end">
              {'   '}
              {detailsOf(last, now)}
            </Text>
          </Box>
        </Box>
        {isNearlyBare ? (
          <Box key="broom" marginLeft={2}>
            <Button key="compact" label="🧹 compact" dimColor onPress={() => compactNow($)} />
          </Box>
        ) : null}
        {joined}
      </Box>
    )
  })

  on('command.run', { command: 'sakura' }, async ($, e) => {
    const asked = parseSakura(e.args)
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

    switch (asked.kind) {
      case 'status':
        return say(await statusOf($, settings))
      case 'help':
        return say(sakuraHelp(asked.problem))
      case 'preview':
        await startPreview($, settings, asked.stage)

        return say(
          `🌸 Previewing ${STAGE_NAMES[asked.stage]} for 3 minutes${asked.stage === 5 && settings.strip ? ': the 🧹 compact button is on the strip' : ''}. /sakura preview off ends it.`,
        )
      case 'preview-off':
        await endPreview($, settings)

        return say('🌸 Preview ended: the branch shows your real context again.')
      case 'set': {
        const why = await setOption($, asked.field, asked.value)

        if (why !== null) {
          return say(`🌸 Couldn’t change ${asked.field}: ${why}.`)
        }

        // Applied here too, at once, should the app not load the module again.
        settings = { ...settings, [asked.field]: asked.value }
        current = settings

        if (asked.field === 'sound') {
          await setLook($, settings)
        }

        $.ui.invalidate('ui.render')
        const shown = typeof asked.value === 'boolean' ? (asked.value ? 'on' : 'off') : asked.value
        const tip =
          asked.field === 'sound' && asked.value === true
            ? soundStatus.startsWith('on')
              ? ' Press the speaker in the session’s title bar to hear it.'
              : ` The app didn’t take it: ${soundStatus}.`
            : ''

        return say(`🌸 ${asked.field} is ${shown}.${tip}`)
      }
    }
  })

  on('command.run', { command: 'omikuji' }, async $ => {
    await refresh($, settings).catch(() => undefined)
    const last = await read($, readings)
    const now = await $.clock.now()

    if (last === null) {
      return { text: '🌸 The shrine is quiet: no readings yet.', isTextDisplayOnly: true }
    }

    const stage = stageOf(last.fill)
    const lines = ['🌸 御神籤 · omikuji', '']

    if (last.tokens !== undefined && last.percent !== undefined) {
      const toCompact = last.fill === undefined ? '' : `, ${Math.round(last.fill * 100)}% of the way to auto-compaction`
      lines.push(
        `context   ${last.percent}% (${last.tokens.toLocaleString('en-US')} / ${last.window.toLocaleString('en-US')} tokens)${toCompact}`,
        `          the branch: ${STAGE_NAMES[stage]}`,
      )
    } else {
      lines.push(`context   no reading yet (window ${kOf(last.window)}); the branch: ${STAGE_NAMES[stage]}`)
    }

    lines.push(`model     ${last.model}: ${FORM_NAMES[sceneOf(last).form]}`)

    for (const [label, limit] of [
      ['5-hour', last.fiveHour],
      ['weekly', last.week],
    ] as const) {
      if (limit === undefined) {
        lines.push(`${label.padEnd(9)} no reading (shown only on a subscription, after a reply)`)
      } else {
        const until = untilOf(limit.resetsAt, now)
        lines.push(`${label.padEnd(9)} ${limit.percent}% used${until === undefined ? '' : `, resets in ${until}`}`)
      }
    }

    lines.push('', `today     ${headlineOf(blessingOf(dayOf(now)))}`, `fortune   ${FORTUNES[stage]}`)

    return { text: lines.join('\n'), isTextDisplayOnly: true }
  })
}
