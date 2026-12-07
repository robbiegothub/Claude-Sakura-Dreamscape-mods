import { expect, mock, test } from 'claude-code/testing'

import { DEFAULT_SETTINGS } from '../hooks/spotify'
import { notKeptLine, parseSettingWords, settingLine, settingShown, settingsList } from '../hooks/settings-words'

import { BAND, quickSession, runCommand } from './kit'
import type { Engine, On } from './kit'

// `/sp band|controls|join|hint on|off` and `/sp settings`.

/** The app's settings rows for this mod; each write is kept in `sets`. */
function appSettings(on: On, rows: Partial<Record<string, { isLocked?: boolean; deny?: string }>> = {}) {
  const sets: { key: string; value: unknown }[] = []
  const fields = ['band', 'controls', 'joinStrip', 'signInHint']

  on('config.list', () => ({
    value: fields.map(field => ({
      key: `sakura-spotify.${field}`,
      label: field,
      kind: 'boolean' as const,
      value: true,
      provider: { plugin: 'sakura-spotify', tier: 'user' as const },
      isLocked: rows[field]?.isLocked ?? false,
    })),
  }))
  on('config.set', (_, e) => {
    const deny = rows[e.key.replace('sakura-spotify.', '')]?.deny

    if (deny !== undefined) {
      return { deny }
    }

    sets.push({ key: e.key, value: e.value })

    return { value: e.value }
  })

  return sets
}

/** Whether the band shows the song, and its hover controls, on each surface. */
async function bandOn($: Engine) {
  const seen: { surface: string; song: boolean; controls: boolean }[] = []

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const song = (await ui.find({ type: 'Text', text: /drifting by/ })) !== undefined
    const controls = (await ui.find({ type: 'Button', key: 'skip' })) !== undefined
    seen.push({ surface, song, controls })
    await ui.unmount()
  }

  return seen
}

const everywhere = (song: boolean, controls: boolean) => [
  { surface: 'terminal', song, controls },
  { surface: 'desktop', song, controls },
]

test('/sp settings words: read', () => {
  expect(parseSettingWords('settings', [])).toEqual({ kind: 'list' })
  expect(parseSettingWords('band', ['off'])).toEqual({ kind: 'set', word: 'band', value: false })
  expect(parseSettingWords('controls', ['ON'])).toEqual({ kind: 'set', word: 'controls', value: true })
  expect(parseSettingWords('join', ['no'])).toEqual({ kind: 'set', word: 'join', value: false })
  expect(parseSettingWords('hint', ['yes'])).toEqual({ kind: 'set', word: 'hint', value: true })
  expect(parseSettingWords('hint', [])).toEqual({ kind: 'show', word: 'hint' })
  expect(parseSettingWords('band', ['loud']).kind).toBe('help')
  expect(parseSettingWords('band', ['off', 'now']).kind).toBe('help')
  expect(parseSettingWords('settings', ['band']).kind).toBe('help')
})

test('/sp settings words: worded', () => {
  expect(settingLine('band', false)).toBe('♪ band off: the song still sails in the sakura scene; /sp band on brings it back')
  expect(settingLine('band', true)).toBe('♪ band on: the song drifts by above the prompt')
  expect(settingShown('join', true)).toBe('♪ join is on: the song joins the sakura strip when it’s up; /sp join off turns it off')
  expect(notKeptLine('hint', false, 'refused')).toBe('♪ hint off for this session only: the app didn’t keep it (refused)')

  const list = settingsList({ ...DEFAULT_SETTINGS, controls: false })
  expect(list.split('\n')).toEqual([
    '♪ Spotify settings · change one with /sp <name> on|off',
    '   band      on   the song drifts by above the prompt',
    '   controls  off  the song shows without its hover row',
    '   join      on   the song joins the sakura strip when it’s up',
    '   hint      on   the band shows /spotify-login while signed out',
  ])
})

test('/sp band off writes the setting and takes the band away at once', async ($, on) => {
  const sets = appSettings(on)
  const { sp } = await quickSession($, on)

  expect(await bandOn($)).toEqual(everywhere(true, true))

  expect(await sp('band off')).toBe('♪ band off: the song still sails in the sakura scene; /sp band on brings it back')
  expect(sets).toEqual([{ key: 'sakura-spotify.band', value: false }])
  expect(await bandOn($)).toEqual(everywhere(false, false))
  expect((await sp('settings'))?.includes('band      off')).toBe(true)

  expect(await sp('band on')).toBe('♪ band on: the song drifts by above the prompt')
  expect(await bandOn($)).toEqual(everywhere(true, true))
})

test('/sp controls off keeps the song without its hover row', async ($, on) => {
  const sets = appSettings(on)
  const { sp } = await quickSession($, on)

  expect(await sp('controls off')).toBe('♪ controls off: the song shows without its hover row; /sp controls on brings it back')
  expect(sets).toEqual([{ key: 'sakura-spotify.controls', value: false }])
  expect(await bandOn($)).toEqual(everywhere(true, false))
  expect(await sp('controls')).toBe('♪ controls is off: the song shows without its hover row; /sp controls on turns it on')
})

test('/sp join and hint write their own settings', async ($, on) => {
  const sets = appSettings(on)
  const { sp } = await quickSession($, on)

  await sp('join off')
  await sp('hint off')
  expect(sets).toEqual([
    { key: 'sakura-spotify.joinStrip', value: false },
    { key: 'sakura-spotify.signInHint', value: false },
  ])
  expect((await sp('settings'))?.split('\n').slice(3)).toEqual([
    '   join      off  the song keeps a row of its own',
    '   hint      off  nothing shows until you sign in',
  ])
})

test('/sp settings words work signed out: hint off hides the sign-in hint at once', async ($, on) => {
  appSettings(on)
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const hint = async () => {
    const shown: boolean[] = []

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...BAND, surface })
      shown.push((await ui.find({ type: 'Text', text: /spotify-login/ })) !== undefined)
      await ui.unmount()
    }

    return shown
  }

  expect(await hint()).toEqual([true, true])
  expect((await runCommand($, 'sp', 'hint off')).text).toBe('♪ hint off: nothing shows until you sign in; /sp hint on brings it back')
  expect(await hint()).toEqual([false, false])
  expect((await runCommand($, 'sp', 'settings')).text?.startsWith('♪ Spotify settings')).toBe(true)
  // Other words still ask for a sign-in.
  expect((await runCommand($, 'sp', 'next')).text).toBe('♪ Not signed in to Spotify: run /spotify-login first.')
})

test('/sp band off the app refuses to keep still holds for the session, and says so', async ($, on) => {
  appSettings(on, { band: { deny: 'settings are read-only here' } })
  const { sp } = await quickSession($, on)

  expect(await sp('band off')).toBe('♪ band off for this session only: the app didn’t keep it (settings are read-only here)')
  expect(await bandOn($)).toEqual(everywhere(false, false))
})

test('/sp with no settings row for it still holds for the session', async ($, on) => {
  on('config.list', () => ({ value: [] }))
  const { sp } = await quickSession($, on)

  expect(await sp('controls off')).toBe('♪ controls off for this session only: the app didn’t keep it (it has no row for this setting)')
  expect(await bandOn($)).toEqual(everywhere(true, false))
})

test('/sp leaves a setting the organization locked as it is', async ($, on) => {
  const sets = appSettings(on, { band: { isLocked: true } })
  const { sp } = await quickSession($, on)

  expect(await sp('band off')).toBe('♪ band is set by your organization, so it stays on')
  expect(sets).toEqual([])
  expect(await bandOn($)).toEqual(everywhere(true, true))
})

test('/sp band on brings back a band the config turned off', { options: { band: false } }, async ($, on) => {
  appSettings(on)
  const { sp } = await quickSession($, on)

  expect(await bandOn($)).toEqual(everywhere(false, false))
  expect(await sp('band')).toBe('♪ band is off: the song still sails in the sakura scene; /sp band on turns it on')
  expect(await sp('band on')).toBe('♪ band on: the song drifts by above the prompt')
  expect(await bandOn($)).toEqual(everywhere(true, true))
})

test('/sp help lists settings among the words', async ($, on) => {
  const { sp } = await quickSession($, on)

  expect((await sp('help'))?.includes('settings')).toBe(true)
})
