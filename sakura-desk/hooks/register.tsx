import { atom, read } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import { applySettings, glanceText, settingsNow, settingsOf } from './core'
import {
  featuresDesk,
  featuresDeskUsages,
  featuresHover,
  featuresPromptSubmit,
  featuresRegister,
  featuresSessionStart,
  featuresToolEnd,
  featuresToolStart,
  featuresTurnComplete,
  featuresTurnStart,
  isFeatureDeskVerb,
} from './features'
import { deskSettings, SETTINGS_VERBS } from './settings-words'

// sakura-desk: a quiet glance at the work in the sakura strip (or a row of its
// own), from pieces its features write. This file owns the event hooks and the
// drawing; the features plug in through features.tsx.

const glance = atom({ plugin: 'sakura-desk', key: 'glance' } as const, null, { shape: 'glance-1' })
// The sakura-hanami strip, when that mod runs: the glance joins its row.
const sakuraReadings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})

// The sakura-spotify song, when that mod runs: while it shows in the strip,
// the glance takes a row of its own, so the song keeps its room.
const spotifySong = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const spotifyPlayback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, null, { shape: 'playback-1' })

/** Whether the glance has drawn in the sakura-hanami strip yet, this load. */
let hasJoined = false

/** The Spotify playback statuses in which its song shows in the strip. */
const SONG_SHOWS = new Set(['playing', 'paused', 'offline'])

/** Whether sakura-spotify's song shows in the strip, from its two values (read loosely). */
export function songShows(song: unknown, playback: unknown): boolean {
  const status = (playback as { status?: unknown } | null)?.status

  return song !== null && song !== undefined && typeof status === 'string' && SONG_SHOWS.has(status)
}

/**
 * Whether the glance joins the sakura strip: the strip is up and joining is
 * on, and no Spotify song shares the row. Strip, glance and song in one row
 * cut the song to a few letters and pushed its hover rows past the window's
 * edge, so with a song up the glance keeps a row of its own just above.
 */
async function joinsStrip($: EngineInterface): Promise<boolean> {
  if (!settingsNow().joinStrip || (await read($, sakuraReadings).catch(() => null)) === null) {
    return false
  }

  return !songShows(await read($, spotifySong).catch(() => null), await read($, spotifyPlayback).catch(() => null))
}

/**
 * The band's rows with the desk's own row moved to just above the sakura
 * strip's (when it sits below it), so a glance in a row of its own reads above
 * the strip, not under it. Unchanged when either row is missing.
 */
export function withDeskAbove<R extends { plugin: string }>(rows: readonly R[]): readonly R[] {
  const mine = rows.findIndex(row => row.plugin === 'sakura-desk')
  const strip = rows.findIndex(row => row.plugin === 'sakura-hanami')

  if (mine < 0 || strip < 0 || mine < strip) {
    return rows
  }

  const ordered = rows.filter((_, i) => i !== mine)
  ordered.splice(strip, 0, rows[mine]!)

  return ordered
}

/** `/desk` alone or with a word nobody claims: what it offers. */
export function deskHelp(problem?: string, more: readonly string[] = []): string {
  const words = ['settings', ...more].join(' · ')

  return `🌸 ${problem === undefined ? '' : `${problem}. `}Try /desk ${words}, or /desk <part> on|off`
}

async function desk($: EngineInterface, args: string): Promise<string> {
  const [first = '', ...words] = args.trim().split(/\s+/).filter(Boolean)
  const verb = first.toLowerCase()

  // A word that is both a setting and a feature's (`/desk git`): on|off after
  // it changes the setting; anything else is the feature's.
  const isSwitch = /^(on|off|true|false|yes|no)$/i.test(words[0] ?? '')

  if (SETTINGS_VERBS.includes(verb) && (isSwitch || !isFeatureDeskVerb(verb))) {
    return deskSettings($, verb, words)
  }

  if (isFeatureDeskVerb(verb)) {
    return (await featuresDesk($, verb, words)) ?? deskHelp(`“${verb}” isn’t a /desk word`, featuresDeskUsages())
  }

  return deskHelp(verb === '' || verb === 'help' ? undefined : `“${verb}” isn’t a /desk word`, featuresDeskUsages())
}

/**
 * The glance: its pieces in one dim line, with any feature's hover lines
 * opening above it. Null when there's nothing to show.
 */
async function part($: EngineInterface, e: RenderInput<'AbovePrompt'>, isJoined: boolean) {
  const now = await read($, glance)
  const text = glanceText(now?.parts)

  if (text === '') {
    return null
  }

  const { Box, Text } = $.ui.resolve(e)
  const lead = isJoined ? '   ' : ''
  const hover = await featuresHover($, e, lead)

  return (
    <Box key="desk" flexDirection="column" alignItems="flex-end">
      {hover.length === 0 ? null : (
        <Box display="none" hover={{ display: 'flex' }} flexDirection="column" alignItems="flex-end" paddingTop="md">
          {hover}
        </Box>
      )}
      <Text dimColor wrap="truncate-end">{`${lead}${text}`}</Text>
    </Box>
  )
}

export const register: Register = (on, options) => {
  applySettings(settingsOf(options))
  // Each feature's own hooks, from features.tsx.
  featuresRegister(on)

  on('session.start', async ($, e, next) => {
    const started = await next(e)

    await $.command.register({
      name: 'desk',
      description: 'The sakura desk: its settings, and its notes and words (/desk help)',
      argumentHint: 'settings | <part> on|off | help',
      immediate: true,
    })
    await featuresSessionStart($)

    return started
  })

  on('prompt.submit', async ($, e, next) => {
    await featuresPromptSubmit($, e)

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    await featuresTurnStart($, e)

    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await featuresTurnComplete($, e)

    return done
  })

  on('tool.call', async ($, e, next) => {
    await featuresToolStart($, e)
    const began = await $.clock.now()
    const ran = await next(e)
    await featuresToolEnd($, e, (await $.clock.now()) - began)

    return ran
  })

  // Its own row, until the glance has joined the sakura-hanami strip.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (hasJoined && (await joinsStrip($)))) {
      return next(e)
    }

    return (await part($, e, false)) ?? next(e)
  })

  // A glance in a row of its own sits above the sakura strip, not below it.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    const rows = withDeskAbove(e.props.rows)

    return rows === e.props.rows ? next(e) : next({ ...e, props: { ...e.props, rows } })
  })

  // Joined to the sakura-hanami strip: whatever that row is, then the glance.
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, async ($, e, next) => {
    const beneath = await next(e)

    if (e.props.hasSurvey || !(await joinsStrip($))) {
      return beneath
    }

    const joined = await part($, e, true)

    if (joined === null) {
      return beneath
    }

    // The first join: draw the own row again, so it steps aside now.
    if (!hasJoined) {
      hasJoined = true
      $.ui.invalidate('ui.render')
    }

    const { Box } = $.ui.resolve(e)

    return (
      <Box key="desk-join" flexDirection="row" flexGrow={1} alignItems="flex-end">
        {beneath}
        {joined}
      </Box>
    )
  })

  on('command.run', { command: 'desk' }, async ($, e) => ({ text: await desk($, e.args), isTextDisplayOnly: true }))
}
