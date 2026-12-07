import { expect, test } from 'claude-code/testing'

import { cellPosition, formatTime, isCellLit, parseSeek, SEEK_AHEAD, SEEK_CELLS, SEEK_CELLS_NATIVE, SEEK_PLAYED, seekCellsFor, seekTarget } from '../hooks/seek'

import { BAND, json, quickSession, TRACK } from './kit'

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

test('⏮ and the progress line hide where playback controls can’t work (no Premium)', async ($, on) => {
  const { sp } = await quickSession($, on, () => PREMIUM)

  // The first refusal turns the controls off.
  expect(await sp('prev')).toBe('♪ That needs Spotify Premium (liking doesn’t).')

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'prev' })).toBe(undefined)
  expect(await ui.find({ type: 'Button', key: 'seek-0' })).toBe(undefined)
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

// ------------------------------------------------------------ the words

test('times read as m:ss, and h:mm:ss past an hour', () => {
  expect(formatTime(0)).toBe('0:00')
  expect(formatTime(62_000)).toBe('1:02')
  expect(formatTime(59_999)).toBe('0:59')
  expect(formatTime(200_000)).toBe('3:20')
  expect(formatTime(3_723_000)).toBe('1:02:03')
  expect(formatTime(-5)).toBe('0:00')
})

test('/sp seek reads m:ss, seconds and a percent', () => {
  expect(parseSeek('1:30')).toEqual({ ms: 90_000 })
  expect(parseSeek(' 90 ')).toEqual({ ms: 90_000 })
  expect(parseSeek('0')).toEqual({ ms: 0 })
  expect(parseSeek('0:05')).toEqual({ ms: 5_000 })
  expect(parseSeek('90:00')).toEqual({ ms: 5_400_000 })
  expect(parseSeek('1:02:03')).toEqual({ ms: 3_723_000 })
  expect(parseSeek('50%')).toEqual({ percent: 50 })
  expect(parseSeek('12.5%')).toEqual({ percent: 12.5 })
  expect(parseSeek('100%')).toEqual({ percent: 100 })
  expect(parseSeek('101%')).toBe(null)
  expect(parseSeek('1:5')).toBe(null)
  expect(parseSeek('1:60')).toBe(null)
  expect(parseSeek('1:75:00')).toBe(null)
  expect(parseSeek('-5')).toBe(null)
  expect(parseSeek('soon')).toBe(null)
  expect(parseSeek('')).toBe(null)
})

test('a place lands in the song, or past its end', () => {
  expect(seekTarget({ percent: 50 }, 200_000)).toBe(100_000)
  expect(seekTarget({ percent: 0 }, 200_000)).toBe(0)
  expect(seekTarget({ ms: 90_000 }, 200_000)).toBe(90_000)
  expect(seekTarget({ ms: 200_000 }, 200_000)).toBe(200_000)
  expect(seekTarget({ ms: 200_001 }, 200_000)).toBe('past-end')
  expect(seekTarget({ percent: 50 }, 0)).toBe('unknown')
  expect(seekTarget({ ms: 5_000 }, 0)).toBe(5_000)
})

test('each cell seeks to the start of its part, and lights once the song is there', () => {
  expect(SEEK_CELLS).toBe(20)
  expect(seekCellsFor('terminal')).toBe(20)
  expect(seekCellsFor('desktop')).toBe(10)
  expect(seekCellsFor('vscode')).toBe(10)
  expect(cellPosition(0, 200_000)).toBe(0)
  expect(cellPosition(10, 200_000)).toBe(100_000)
  expect(cellPosition(19, 200_000)).toBe(190_000)

  const lit = (elapsed: number) => Array.from({ length: SEEK_CELLS }, (_, i) => isCellLit(i, elapsed, 200_000)).filter(Boolean).length

  expect(lit(0)).toBe(1)
  expect(lit(60_000)).toBe(7)
  expect(lit(69_999)).toBe(7)
  expect(lit(200_000)).toBe(20)
  expect(isCellLit(0, 0, 0)).toBe(false)
})

// ------------------------------------------------------- the progress line

test('the progress line shows where the song is, and a cell seeks there, on the terminal and the desktop', async ($, on) => {
  const { asked } = await quickSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const cells = ((await ui.findAll({ type: 'Button' })) ?? []).filter(one => String(one.props.key ?? '').startsWith('seek-'))

    // A minute in, of 3:20: the first seven of twenty cells lit in the
    // terminal; on the desktop, whose buttons draw wide, four of ten.
    const [lit, count, half] = surface === 'terminal' ? [7, SEEK_CELLS, 'seek-10'] : [4, SEEK_CELLS_NATIVE, 'seek-5']
    expect(cells.length).toBe(count)
    expect(cells.map(one => one.props.label).join('')).toBe(SEEK_PLAYED.repeat(lit) + SEEK_AHEAD.repeat(count - lit))
    expect(cells.filter(one => one.props.dimColor === true).length).toBe(count - lit)
    expect((await ui.find({ type: 'Text', text: /\/ 3:20/ }))?.text).toBe(' 1:00 / 3:20')

    await ui.press({ key: half })
    expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=100000')
    await ui.press({ key: 'seek-0' })
    expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=0')
    await ui.unmount()
  }
})

test('no progress line for a song of unknown length', async ($, on) => {
  await quickSession($, on, undefined, { ...TRACK, item: { ...TRACK.item, duration_ms: 0 } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'seek-0' })).toBe(undefined)
  expect(await ui.find({ type: 'Button', key: 'prev' }) !== undefined).toBe(true)
  await ui.unmount()
})

// ------------------------------------------------------------- /sp seek

test('/sp seek goes to a time, a second count or a percent, in one short line', async ($, on) => {
  const { asked, toasts, sp } = await quickSession($, on)

  expect(await sp('seek 1:30')).toBe('♪ to 1:30')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=90000')
  expect(await sp('seek 45')).toBe('♪ to 0:45')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=45000')
  expect(await sp('Seek 50%')).toBe('♪ to 1:40')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=100000')
  expect(await sp('seek 0')).toBe('♪ to 0:00')
  expect(asked.at(-1)).toBe('PUT https://api.spotify.com/v1/me/player/seek?position_ms=0')
  expect(toasts).toEqual([])

  const before = asked.length
  expect(await sp('seek 4:00')).toBe('♪ This one is only 3:20 long.')
  expect(await sp('seek 150%')).toBe('♪ seek takes a place in the song: /sp seek 1:30, 90 (seconds) or 50%')
  expect(await sp('seek')).toBe('♪ seek takes a place in the song: /sp seek 1:30, 90 (seconds) or 50%')
  expect(await sp('seek 1:30 please')).toBe('♪ seek takes a place in the song: /sp seek 1:30, 90 (seconds) or 50%')
  expect(asked.length).toBe(before)
})

test('/sp seek without Premium, and with no active device', async ($, on) => {
  let answer = PREMIUM
  const { sp } = await quickSession($, on, () => answer)

  expect(await sp('seek 1:00')).toBe('♪ That needs Spotify Premium (liking doesn’t).')
  answer = NO_DEVICE
  expect(await sp('seek 1:00')).toBe('♪ No active Spotify device: start playing in the Spotify app first.')
})

test('/sp seek with nothing playing sends nothing', async ($, on) => {
  const { asked, sp } = await quickSession($, on, () => NO_DEVICE, null)

  expect(await sp('seek 1:00')).toBe('♪ Nothing is playing right now.')
  expect(asked.length).toBe(0)
})
