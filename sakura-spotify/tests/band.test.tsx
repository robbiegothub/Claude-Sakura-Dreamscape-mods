import { expect, test } from 'claude-code/testing'

import { deskColumns, fitWords, STRIP_COLUMNS } from '../hooks/spotify'

import { BAND, playingSession, TRACK } from './kit'

const TITLE = 'We Almost Drifted Apart Again Last Night Under the Lanterns (Slow Version)'
const LONG = { ...TRACK, item: { ...TRACK.item, name: TITLE } }

test('the band’s words are cut to the room the row has', () => {
  expect(fitWords('short', 40)).toBe('short')
  expect(fitWords('a'.repeat(50), 40)).toBe(`${'a'.repeat(39)}…`)
  expect(Array.from(fitWords(`drifting by: ${TITLE}`, 30)).length).toBe(30)
  // Never below a readable 16, however narrow.
  expect(fitWords('x'.repeat(30), 4)).toBe(`${'x'.repeat(15)}…`)
  expect(STRIP_COLUMNS > 0).toBe(true)
})

test('a long title is cut short, so the part stays in the window with its hover rows', async ($, on) => {
  await playingSession($, on, LONG)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 60 } })
    const line = (await ui.find({ type: 'Text', text: /drifting by/ }))?.text ?? ''

    // Its own row: 60 columns, less the lead `♪ `.
    expect(line.startsWith('♪ drifting by: We Almost Drifted')).toBe(true)
    expect(line.endsWith('…')).toBe(true)
    expect(Array.from(line).length).toBe(60)
    // The part keeps its plain layout: it grows to the row's end, nothing more.
    const part = await ui.find({ type: 'Box', key: 'spotify' })
    expect(part?.props.flexGrow).toBe(1)
    expect(part?.props.minWidth).toBe(undefined)
    await ui.unmount()
  }
})

test('the song leaves room for the sakura-desk glance in the same strip', () => {
  expect(deskColumns(null)).toBe(0)
  expect(deskColumns({ parts: {} })).toBe(0)
  expect(deskColumns('odd')).toBe(0)
  // ⎇ main ●3 (9) and ◷ 18m (5), two apart, three before: 19.
  expect(deskColumns({ parts: { git: '⎇ main ●3', focus: '◷ 18m' } })).toBe(19)
})
