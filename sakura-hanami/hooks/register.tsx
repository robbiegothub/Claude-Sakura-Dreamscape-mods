import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { Readings, SceneKey, SceneSong } from '../types'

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
import { sceneAlt, sceneSvg } from './scene'
import type { Boat } from './scene'
import { settingsOf } from './settings'
import type { Settings } from './settings'

const PLUGIN = 'sakura-hanami'
const FRESH: SceneKey = { stage: 0, sun: null, lanterns: null, form: 'other' }

const readings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})
const scene = atom({ plugin: 'sakura-hanami', key: 'scene' } as const, FRESH, {
  shape: 'scene-2',
})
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

// Where auto-compaction lands, in tokens, for the model it was measured for.
let compactAt: { model: string; tokens: number } | undefined
let hasPetalToast = false
let hasSunsetToast = false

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

  await update($, readings, () => next)

  const key = sceneOf(next)

  // The backdrop redraws only when a step changes, never on every percent.
  if (!isSameScene(key, await read($, scene))) {
    await update($, scene, () => key)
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

/**
 * Sets the look, with its sound when the setting is on. `$.theme.set` throws
 * on a sound out of range or too costly, and a build that doesn't take
 * `sound` or `style` refuses the whole set: each refusal sets it again with
 * one less, sound first, then the message styles.
 */
async function setLook($: EngineInterface, settings: Settings): Promise<void> {
  if (settings.sound) {
    try {
      await $.theme.set(SOUND_LOOK)

      return
    } catch (error) {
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
  const settings = settingsOf(options)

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
    await refresh($, settings).catch(error => logError($, error))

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
    const ship = playing === null ? null : boatOf(playing, await $.clock.now())

    return <Svg source={sceneSvg(key, mood, ship, settings)} alt={sceneAlt(key, mood, ship, settings)} />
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
    const isNearlyBare = stageOf(last.fill) === 5
    // What the hooks beneath add to this row: the sakura-spotify song, when
    // that mod joins it. Its own keyed Box keeps its hover apart from the sill's.
    const joined = await next(e)

    return (
      // Bottom-aligned: what joins the row may open a line above itself (the
      // Spotify controls), and the strip stays on the song's line.
      <Box key="engawa" flexDirection="row" alignItems="flex-end">
        <Box key="sill" flexDirection="row">
          <Text wrap="truncate-end">{stripOf(last)}</Text>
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

    lines.push('', `fortune   ${FORTUNES[stage]}`)

    return { text: lines.join('\n'), isTextDisplayOnly: true }
  })
}
