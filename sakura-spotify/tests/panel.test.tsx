import { expect, mock, test } from 'claude-code/testing'

import type { Played, Track, UpNext } from '../types'
import { clockText, cut, quietLine, rowText } from '../hooks/panel'

import type { On } from './kit'
import { CLIENT_ID, json, quickSession, runCommand, TRACK } from './kit'

const PANE = {
  plugin: 'sakura-spotify',
  component: 'Pane',
  requestId: 'spotify',
  props: {
    title: 'Now playing',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const track = (n: number): Track => ({
  uri: `spotify:track:fake${n}`,
  title: `Song ${n}`,
  artist: `Band ${n}`,
  kind: 'track',
  durationMs: 180_000,
})

const UP_NEXT: UpNext = { forSong: TRACK.item.id, items: [1, 2, 3, 4, 5, 6].map(track), at: 1 }
const RECENT: Played[] = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map(n => ({ ...track(n), playedAt: n }))

/** Seeds what the up-next and panel-data features would have stored. */
function seed(on: On, values: { queue?: UpNext | null; recent?: Played[] | null }): void {
  const shapes = { queue: 'queue-1', recent: 'recent-1' } as const

  on('state.get', (_, e, next) => {
    if (e.plugin === 'sakura-spotify' && (e.key === 'queue' || e.key === 'recent') && values[e.key] !== undefined) {
      return { value: { value: { shape: shapes[e.key], value: values[e.key] }, version: 1 } }
    }

    return next(e)
  })
}

test('the time, a cut title and the quiet lines', () => {
  expect(clockText(62_000)).toBe('1:02')
  expect(clockText(200_000)).toBe('3:20')
  expect(clockText(3_723_000)).toBe('1:02:03')
  expect(cut('A very long song title indeed', 12)).toBe('A very long…')
  expect(cut('Short', 12)).toBe('Short')
  expect(rowText(track(1))).toBe('Song 1 — Band 1')
  expect(quietLine('signed-out', undefined, false)).toMatch(/\/spotify-login/)
  expect(quietLine('idle', undefined, true)).toBe('♪ Nothing is playing.')
  expect(quietLine('playing', undefined, true)).toBe(undefined)
})

test('the docked panel: song, progress, controls, up next and recently played, on both surfaces', async ($, on) => {
  seed(on, { queue: UP_NEXT, recent: RECENT })
  await quickSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect((await ui.find({ type: 'Text', text: /^Hanami Dream$/ }))?.text).toBe('Hanami Dream')
    expect((await ui.find({ type: 'Text', text: /^Aoi, Sora$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: / \/ 3:20/ }))?.text).toMatch(/^1:0\d \/ 3:20$/)
    expect((await ui.find({ type: 'Button', key: 'toggle' }))?.props.label).toBe('⏸')
    expect((await ui.find({ type: 'Button', key: 'skip' }))?.props.label).toBe('⏭')
    expect((await ui.find({ type: 'Button', key: 'like' }))?.props.label).toBe('♡')

    expect((await ui.find({ type: 'Text', text: /^up next$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'next-0' }))?.props.label).toBe('Song 1 — Band 1')
    expect((await ui.find({ type: 'Button', key: 'next-4' }))?.props.label).toBe('Song 5 — Band 5')
    expect(await ui.find({ type: 'Button', key: 'next-5' })).toBe(undefined)

    expect((await ui.find({ type: 'Text', text: /^recently played$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'recent-7' }))?.props.label).toBe('Song 18 — Band 18')
    expect(await ui.find({ type: 'Button', key: 'recent-8' })).toBe(undefined)
    await ui.unmount()
  }
})

test('pressing a song plays it; the controls reach their endpoints', async ($, on) => {
  // quickSession, with each request's body kept too.
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const sent: string[] = []

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope: 'user-modify-playback-state user-library-modify' })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (method === 'GET') {
      return json(200, TRACK)
    }

    sent.push(`${method} ${e.url} ${String(e.init?.body ?? '')}`)

    return json(204, null)
  })
  seed(on, { queue: UP_NEXT, recent: RECENT })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'recent-2' })
  expect(sent).toEqual(['PUT https://api.spotify.com/v1/me/player/play {"uris":["spotify:track:fake13"]}'])

  await ui.press({ key: 'next-0' })
  expect(sent[1]).toBe('PUT https://api.spotify.com/v1/me/player/play {"uris":["spotify:track:fake1"]}')

  await ui.press({ key: 'skip' })
  expect(sent[2]).toBe('POST https://api.spotify.com/v1/me/player/next ')
  await ui.unmount()
})

test('with no queue read yet, or one for another song, up next is left out', async ($, on) => {
  let queue: UpNext | null = null

  on('state.get', (_, e, next) =>
    e.plugin === 'sakura-spotify' && e.key === 'queue'
      ? { value: { value: { shape: 'queue-1', value: queue }, version: 1 } }
      : next(e),
  )
  await quickSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    let ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /up next/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /recently played/ })).toBe(undefined)
    expect((await ui.find({ type: 'Text', text: /^Hanami Dream$/ }))?.text).toBe('Hanami Dream')
    await ui.unmount()

    queue = { ...UP_NEXT, forSong: 'another-song' }
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /up next/ })).toBe(undefined)
    await ui.unmount()
    queue = null
  }
})

test('a long title is cut to the panel', async ($, on) => {
  seed(on, { recent: [{ ...track(1), title: 'An exceedingly long title that runs on and on', playedAt: 1 }] })
  await quickSession($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 24 } })
  const label = String((await ui.find({ type: 'Button', key: 'recent-0' }))?.props.label)

  expect(label.endsWith('…')).toBe(true)
  expect([...label].length <= 22).toBe(true)
  await ui.unmount()
})

test('as a widget: a glance of one line, no buttons', async ($, on) => {
  seed(on, { queue: UP_NEXT, recent: RECENT })
  await quickSession($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget', anchoredEdges: ['bottom', 'right'] } })

  expect((await ui.find({ type: 'Text', text: /Hanami/ }))?.text).toBe('Hanami Dream — Aoi, Sora')
  expect(await ui.find({ type: 'Button' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /up next/ })).toBe(undefined)
  await ui.unmount()
})

test('signed out, idle and offline each show one dim line', async ($, on) => {
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'sp' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    for (const placement of ['dock', 'widget'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, placement } })
      const lines = await ui.findAll({ type: 'Text' })

      expect(lines.length).toBe(1)
      expect(lines[0]?.text).toMatch(/\/spotify-login/)
      expect(lines[0]?.props.dimColor).toBe(true)
      expect(await ui.find({ type: 'Button' })).toBe(undefined)
      await ui.unmount()
    }
  }
})

test('nothing playing: one dim line', async ($, on) => {
  await quickSession($, on, undefined, null)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = await ui.findAll({ type: 'Text' })

  expect(lines.map(line => line.text)).toEqual(['♪ Nothing is playing.'])
  await ui.unmount()
})

test('/sp panel opens the pane and reads recently played; again, closes it', async ($, on) => {
  const opened: unknown[] = []
  const closed: string[] = []
  let isOpen = false

  on('ui.open', (_, e) => {
    opened.push(e)
    isOpen = true

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({
    value: isOpen ? [{ id: 'spotify', title: 'Now playing', isShown: true, isFocused: false, isPlaced: true }] : [],
  }))
  on('ui.close', (_, e) => {
    closed.push(e.id)
    isOpen = false

    return { value: undefined }
  })
  const { sp } = await quickSession($, on, (method, url) => (url.includes('recently') ? json(200, { items: [] }) : undefined))

  expect(await sp('panel')).toBe('♪ Panel open beside the chat (/sp panel again closes it).')
  expect(opened).toEqual([{ id: 'spotify', title: 'Now playing' }])
  expect(await sp('panel')).toBe('♪ Panel closed.')
  expect(closed).toEqual(['spotify'])
  expect((await runCommand($, 'sp', 'help')).text).toMatch(/· panel/)
})
