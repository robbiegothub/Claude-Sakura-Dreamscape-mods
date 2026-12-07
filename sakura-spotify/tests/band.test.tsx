import { expect, test } from 'claude-code/testing'

import type { Engine, On } from './kit'
import { BAND, playingSession, TRACK } from './kit'

const LONG = {
  ...TRACK,
  item: { ...TRACK.item, name: 'We Almost Drifted Apart Again Last Night Under the Lanterns (Slow Version)' },
}

async function longSession($: Engine, on: On) {
  await playingSession($, on, LONG)
}

test('a long title shrinks the song part to the row, so the hover rows stay in sight', async ($, on) => {
  await longSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const part = await ui.find({ type: 'Box', key: 'spotify' })

    // It grows to the row's end, and gives way when the title is longer than the row.
    expect(part?.props.flexGrow).toBe(1)
    expect(part?.props.flexShrink).toBe(1)
    expect(part?.props.minWidth).toBe(0)
    expect((await ui.find({ type: 'Box', key: 'controls' }))?.props.minWidth).toBe(0)
    expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.props.wrap).toBe('truncate-end')
    await ui.unmount()
  }
})
