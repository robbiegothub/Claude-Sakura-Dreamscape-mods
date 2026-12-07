import { expect, test } from 'claude-code/testing'

import { BAND, json, quickSession } from './kit'

const PREMIUM = json(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } })
const NO_DEVICE = json(404, { error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } })

// ------------------------------------------------------------------- ⏮

test('⏮ sits before ⏸ and goes back one song, on the terminal and the desktop', async ($, on) => {
  const { asked } = await quickSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const buttons = (await ui.findAll({ type: 'Button' })) ?? []
    const labels = buttons.map(one => one.props.label)

    expect(labels.indexOf('⏮')).toBe(labels.indexOf('⏸') - 1)
    await ui.press({ key: 'prev' })
    expect(asked.at(-1)).toBe('POST https://api.spotify.com/v1/me/player/previous')
    await ui.unmount()
  }
})

test('⏮ hides where playback controls can’t work (no Premium)', async ($, on) => {
  const { sp } = await quickSession($, on, () => PREMIUM)

  // The first refusal turns the controls off.
  expect(await sp('prev')).toBe('♪ That needs Spotify Premium (liking doesn’t).')

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'prev' })).toBe(undefined)
  expect(await ui.find({ type: 'Button', key: 'like' }) !== undefined).toBe(true)
  await ui.unmount()
})

// ------------------------------------------------------------- /sp prev

test('/sp prev, back and previous go back one song, in one short line', async ($, on) => {
  const { asked, toasts, sp } = await quickSession($, on)

  for (const word of ['prev', 'back', 'previous', 'PREV']) {
    expect(await sp(word)).toBe('♪ back one song')
    expect(asked.at(-1)).toBe('POST https://api.spotify.com/v1/me/player/previous')
  }

  expect(toasts).toEqual([])

  const before = asked.length
  expect(await sp('prev twice')).toBe('♪ prev takes nothing after it: /sp prev')
  expect(asked.length).toBe(before)
})

test('/sp prev with no active device', async ($, on) => {
  const { sp } = await quickSession($, on, () => NO_DEVICE)

  expect(await sp('prev')).toBe('♪ No active Spotify device: start playing in the Spotify app first.')
})

test('/sp prev with nothing playing sends nothing', async ($, on) => {
  const { asked, sp } = await quickSession($, on, () => NO_DEVICE, null)

  expect(await sp('back')).toBe('♪ Nothing is playing right now.')
  expect(asked.length).toBe(0)
})
