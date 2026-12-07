import { expect, test } from 'claude-code/testing'

import { DEFAULTS, glanceText, PART_GAP, settingsOf, withPart } from '../hooks/core'
import { featuresDeskUsages } from '../hooks/features'
import { deskHelp, songShows, withDeskAbove } from '../hooks/register'
import { parseSettingWords, settingsList } from '../hooks/settings-words'

import { BAND, runCommand, seedState, startSession } from './kit'

test('the glance draws its pieces in a fixed order, whatever order they were written in', () => {
  expect(glanceText({ git: '⎇ main', activity: '· reading files', focus: '◷ 18m' })).toBe(
    ['· reading files', '◷ 18m', '⎇ main'].join(PART_GAP),
  )
  expect(glanceText({})).toBe('')
  expect(glanceText(undefined)).toBe('')
})

test('settings: on by default; /desk words read on and off', () => {
  expect(settingsOf({})).toEqual(DEFAULTS)
  expect(settingsOf({ ci: false, git: 'nope' })).toEqual({ ...DEFAULTS, ci: false })
  expect(parseSettingWords('ci', ['off'])).toEqual({ kind: 'set', word: 'ci', value: false })
  expect(parseSettingWords('join', [])).toEqual({ kind: 'show', word: 'join' })
  expect(parseSettingWords('settings', [])).toEqual({ kind: 'list' })
  expect(settingsList(DEFAULTS).split('\n').length).toBe(7)
})

test('/desk alone or help offers its words; an unknown word says so', async ($, on) => {
  await startSession($, on)

  expect((await runCommand($, 'desk')).text).toBe(deskHelp(undefined, featuresDeskUsages()))
  expect((await runCommand($, 'desk', 'help')).text).toBe(deskHelp(undefined, featuresDeskUsages()))
  expect((await runCommand($, 'desk', 'nonsense')).text?.startsWith('🌸 “nonsense” isn’t a /desk word.')).toBe(true)
  expect((await runCommand($, 'desk', 'settings')).text?.startsWith('🌸 desk settings')).toBe(true)
})

test('the glance shows in a row of its own, dim, and nothing shows with no pieces', async ($, on) => {
  seedState(on, { glance: { shape: 'glance-1', value: { parts: { git: '⎇ main', focus: '◷ 18m' } } } })
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const line = await ui.find({ type: 'Text', text: /⎇ main/ })
    expect(line?.text).toBe(['◷ 18m', '⎇ main'].join(PART_GAP))
    expect(line?.props.dimColor).toBe(true)
    await ui.unmount()
  }
})

test('with no pieces, the desk draws nothing of its own', async ($, on) => {
  await startSession($, on)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Box', key: 'desk' })).toBe(undefined)
  await ui.unmount()
})

test('setting one piece keeps the others, and the last piece gone leaves no glance', () => {
  expect(withPart({ git: '⎇ main' }, 'focus', '◷ 18m')).toEqual({ parts: { git: '⎇ main', focus: '◷ 18m' } })
  expect(withPart({ git: '⎇ main', focus: '◷ 18m' }, 'focus', null)).toEqual({ parts: { git: '⎇ main' } })
  expect(withPart({ git: '⎇ main' }, 'git', '')).toBe(null)
  expect(withPart(undefined, 'activity', '· thinking')).toEqual({ parts: { activity: '· thinking' } })
})

/** The state a session with the sakura strip up holds, with a Spotify song or none. */
function stripState(on: Parameters<typeof seedState>[0], withSong: boolean) {
  const values: Record<string, Record<string, { shape: string; value: unknown }>> = {
    'sakura-desk': { glance: { shape: 'glance-1', value: { parts: { git: '⎇ main ↑2' } } } },
    'sakura-hanami': { readings: { shape: 'readings-1', value: { fill: 0.2 } } },
    'sakura-spotify': withSong
      ? {
          song: { shape: 'song-2', value: { id: 's1', title: 'Hanami Dream', artist: 'Aoi', kind: 'track', mood: 1, durationMs: 200_000, progressMs: 1_000, at: 0, isPlaying: true } },
          playback: { shape: 'playback-1', value: { status: 'playing', canControl: true } },
        }
      : {},
  }

  on('state.get', (_, e, next) => {
    const value = values[e.plugin]?.[e.key]

    return value === undefined ? next(e) : { value: { value, version: 1 } }
  })
}

test('the glance joins the strip only while no Spotify song shows there', () => {
  const song = { id: 's1' }

  expect(songShows(song, { status: 'playing' })).toBe(true)
  expect(songShows(song, { status: 'paused' })).toBe(true)
  expect(songShows(song, { status: 'idle' })).toBe(false)
  expect(songShows(null, { status: 'playing' })).toBe(false)
  expect(songShows(song, null)).toBe(false)
  expect(songShows(song, 'odd')).toBe(false)
})

test('with a Spotify song in the strip, the glance keeps a row of its own', async ($, on) => {
  stripState(on, true)
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const own = await $.ui.mount({ ...BAND, surface })
    expect((await own.find({ type: 'Text', text: /⎇ main/ }))?.text).toBe('⎇ main ↑2')
    await own.unmount()
  }
})

test('a glance in a row of its own is moved above the sakura strip', () => {
  const row = (plugin: string) => ({ plugin })
  const below = [row('sakura-hanami'), row('other'), row('sakura-desk')]

  expect(withDeskAbove(below).map(one => one.plugin)).toEqual(['sakura-desk', 'sakura-hanami', 'other'])
  // Already above, or either missing: left as it is.
  const above = [row('sakura-desk'), row('sakura-hanami')]
  expect(withDeskAbove(above)).toBe(above)
  const alone = [row('sakura-desk'), row('other')]
  expect(withDeskAbove(alone)).toBe(alone)
})
