import { mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { Song } from '../types'

// What the tests share: a band to mount, Spotify's answers, and signed-in
// sessions. Each feature's tests import from here.

export type Engine = Parameters<TestBody>[0]
export type On = Parameters<TestBody>[1]

export const BAND = {
  plugin: 'sakura-spotify',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

export const TRACK = {
  is_playing: true,
  progress_ms: 60_000,
  currently_playing_type: 'track',
  device: { volume_percent: 60, supports_volume: true },
  item: {
    id: '4uLU6hMCjMI75M1A2tKUQC',
    name: 'Hanami Dream',
    duration_ms: 200_000,
    artists: [{ name: 'Aoi' }, { name: 'Sora' }],
  },
}

/** How many times the player was looked at, among the requests made. */
export const looks = (asked: readonly string[]) => asked.filter(url => url.includes('/me/player?')).length

export const json = (status: number, body: unknown) => ({
  value: { status, ok: status >= 200 && status < 300, headers: {}, text: body === null ? '' : JSON.stringify(body) },
})

export const SONG: Song = {
  id: 'x',
  title: 'Hanami Dream',
  artist: 'Aoi',
  kind: 'track',
  mood: 1,
  durationMs: 200_000,
  progressMs: 60_000,
  at: 1_000_000,
  isPlaying: true,
}

/** The mod's store, in memory, readable by the test. */
export function memoryStore(on: On, entries: Record<string, unknown>): Map<string, unknown> {
  const kept = new Map(Object.entries(entries))

  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    kept.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...kept.keys()] }))

  return kept
}

export const CLIENT_ID = '0123456789abcdef0123456789abcdef'

/** Runs `/<command> <args>` as typed at the prompt. */
export function runCommand($: Engine, command: string, args = '') {
  return $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}
export const CALLBACK = 'http://127.0.0.1:8763/callback?code=fake-code&state=fake-state'

/** A signed-in session with a song loaded; Spotify answers each control with `answer`. */
export async function quickSession(
  $: Engine,
  on: On,
  answer: (method: string, url: string) => ReturnType<typeof json> | undefined = () => undefined,
  player: unknown = TRACK,
) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []
  const toasts: string[] = []
  const scope = 'user-modify-playback-state user-library-modify'

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (method === 'GET') {
      return player === null ? json(204, null) : json(200, player)
    }

    asked.push(`${method} ${e.url}`)

    return answer(method, e.url) ?? json(204, null)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return { asked, toasts, sp: async (args: string) => (await runCommand($, 'sp', args)).text }
}

/** A signed-in session with a song playing, and the requests it made. */
export async function playingSession($: Engine, on: On, player: unknown = TRACK) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const asked: string[] = []

  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    asked.push(e.url)

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600 })
    }

    return e.url.includes('/me/library/contains') ? json(200, [false]) : json(200, player)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return { asked }
}
