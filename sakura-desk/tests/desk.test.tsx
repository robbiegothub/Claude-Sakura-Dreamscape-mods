import { expect, test } from 'claude-code/testing'

import { DEFAULTS, glanceText, PART_GAP, settingsOf, withPart } from '../hooks/core'
import { featuresDeskUsages } from '../hooks/features'
import { deskHelp } from '../hooks/register'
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
