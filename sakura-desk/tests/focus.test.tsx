import { expect, mock, test } from 'claude-code/testing'

import {
  clockTime,
  doneLine,
  focusHelp,
  leftShort,
  nextBoundary,
  NOTHING_RUNNING,
  NOTHING_TO_STOP,
  parseFocus,
  parseMinutes,
  pieceText,
  startLine,
} from '../hooks/focus'
import type { FocusTimer } from '../hooks/focus'

import type { Engine, On } from './kit'
import { BAND, NOW, runCommand, startSession } from './kit'

const MINUTE = 60_000

/**
 * What the mod writes of its glance and toasts: the focus piece as it stands,
 * each change, each toast. With `held`, the test stands for the engine's hold
 * of the timer's state, seeded with what an earlier copy of the module wrote:
 * a reload meets that value.
 */
function watch(on: On, held?: FocusTimer) {
  const seen = { piece: undefined as string | undefined, writes: [] as (string | undefined)[], toasts: [] as string[] }
  let timer: { value: unknown; version: number } = { value: { shape: 'focus-1', value: held }, version: 1 }

  if (held !== undefined) {
    on('state.get', (_, e, next) => (e.plugin === 'sakura-desk' && e.key === 'focus' ? { value: timer } : next(e)))
  }

  on('state.set', (_, e, next) => {
    if (held !== undefined && e.plugin === 'sakura-desk' && e.key === 'focus') {
      if (e.ifVersion !== undefined && e.ifVersion !== timer.version) {
        return { value: { isSet: false, version: timer.version } }
      }

      timer = { value: e.value, version: timer.version + 1 }

      return { value: { isSet: true, version: timer.version } }
    }

    if (e.plugin === 'sakura-desk' && e.key === 'glance') {
      const held = e.value as { value?: { parts?: Record<string, string> } } | null
      const piece = held?.value?.parts?.focus

      if (piece !== seen.piece) {
        seen.writes.push(piece)
      }

      seen.piece = piece
    }

    return next(e)
  })
  on('ui.toast', (_, e, next) => {
    seen.toasts.push(e.text)

    return next(e)
  })

  return seen
}

async function bandText($: Engine, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface })
  const line = await ui.find({ type: 'Text', text: /[◷☕] \d+[ms]/ })
  await ui.unmount()

  return line?.text
}

const timerAt = (kind: FocusTimer['kind'], minutes: number, startedAt = NOW): FocusTimer => ({
  kind,
  minutes,
  startedAt,
  endsAt: startedAt + minutes * MINUTE,
})

test('/timer reads minutes, hours, stop and break, and says when it is nonsense', () => {
  expect(parseFocus('')).toEqual({ kind: 'show' })
  expect(parseFocus('25')).toEqual({ kind: 'start', timer: 'focus', minutes: 25 })
  expect(parseFocus('50m')).toEqual({ kind: 'start', timer: 'focus', minutes: 50 })
  expect(parseFocus('50 min')).toEqual({ kind: 'start', timer: 'focus', minutes: 50 })
  expect(parseFocus('1h')).toEqual({ kind: 'start', timer: 'focus', minutes: 60 })
  expect(parseFocus('1h30m')).toEqual({ kind: 'start', timer: 'focus', minutes: 90 })
  expect(parseFocus('1.5h')).toEqual({ kind: 'start', timer: 'focus', minutes: 90 })
  expect(parseFocus('STOP')).toEqual({ kind: 'stop' })
  expect(parseFocus('break 5')).toEqual({ kind: 'start', timer: 'break', minutes: 5 })
  expect(parseFocus('break')).toEqual({ kind: 'start', timer: 'break', minutes: 5 })
  expect(parseFocus('break 10m')).toEqual({ kind: 'start', timer: 'break', minutes: 10 })
  expect(parseFocus('help')).toEqual({ kind: 'help' })

  expect(parseFocus('soon')).toEqual({ kind: 'help', problem: '“soon” isn’t a length of time' })
  expect(parseFocus('25 bananas')).toEqual({ kind: 'help', problem: '“25 bananas” isn’t a length of time' })
  expect(parseFocus('0')).toEqual({ kind: 'help', problem: 'A focus runs 1 to 240 minutes' })
  expect(parseFocus('5h')).toEqual({ kind: 'help', problem: 'A focus runs 1 to 240 minutes' })
  expect(parseFocus('break 2h')).toEqual({ kind: 'help', problem: 'A break runs 1 to 60 minutes' })
  expect(parseMinutes('-5')).toBe(undefined)
  expect(parseMinutes('')).toBe(undefined)
})

test('the piece shows minutes rounded up, then 45s, 30s, 15s, and wakes only when its words change', () => {
  expect(pieceText('focus', 18 * MINUTE)).toBe('◷ 18m')
  expect(pieceText('focus', 17 * MINUTE + 1)).toBe('◷ 18m')
  expect(pieceText('break', 4 * MINUTE)).toBe('☕ 4m')
  expect(leftShort(MINUTE)).toBe('1m')
  expect(leftShort(45_001)).toBe('1m')
  expect(leftShort(45_000)).toBe('45s')
  expect(leftShort(31_000)).toBe('45s')
  expect(leftShort(1)).toBe('15s')

  expect(nextBoundary(25 * MINUTE)).toBe(24 * MINUTE)
  expect(nextBoundary(2 * MINUTE + 1)).toBe(2 * MINUTE)
  expect(nextBoundary(MINUTE + 1)).toBe(MINUTE)
  expect(nextBoundary(MINUTE)).toBe(45_000)
  expect(nextBoundary(15_000)).toBe(0)
})

test('/timer 25 runs in the glance, a minute at a time, then toasts once and goes', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const seen = watch(on)
  await startSession($, on)

  expect((await runCommand($, 'timer', '25')).text).toBe(startLine(timerAt('focus', 25), true))
  expect(seen.piece).toBe('◷ 25m')

  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await bandText($, surface)).toBe('◷ 25m')
  }

  await clock.advance(7 * MINUTE)
  expect(seen.piece).toBe('◷ 18m')
  expect((await runCommand($, 'timer')).text).toBe(`◷ 18 minutes of focus left, until ${clockTime(NOW + 25 * MINUTE)}`)

  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await bandText($, surface)).toBe('◷ 18m')
  }

  await clock.advance(17 * MINUTE + 20_000)
  expect(seen.piece).toBe('◷ 45s')
  expect((await runCommand($, 'timer')).text).toBe(`◷ 40 seconds of focus left, until ${clockTime(NOW + 25 * MINUTE)}`)
  expect(seen.toasts).toEqual([])

  await clock.advance(40_000)
  expect(seen.piece).toBe(undefined)
  expect(seen.toasts).toEqual(['🌸 Focus done: 25 minutes. Take five.'])
  expect(await bandText($, 'desktop')).toBe(undefined)

  // 25m down to 1m, then 45s, 30s, 15s, then gone: each written once.
  expect(seen.writes.length).toBe(25 + 3 + 1)
  expect(new Set(seen.writes.filter(Boolean)).size).toBe(28)

  await clock.advance(10 * MINUTE)
  expect(seen.toasts.length).toBe(1)
  expect((await runCommand($, 'timer')).text).toBe(NOTHING_RUNNING)
})

test('/timer break 5 shows a cup, and ends with its own toast', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const seen = watch(on)
  await startSession($, on)

  expect((await runCommand($, 'timer', 'break 5')).text).toBe(startLine(timerAt('break', 5), true))
  expect(seen.piece).toBe('☕ 5m')
  await clock.advance(MINUTE + 1)
  expect(seen.piece).toBe('☕ 4m')
  expect(await bandText($, 'terminal')).toBe('☕ 4m')

  await clock.advance(4 * MINUTE)
  expect(seen.toasts).toEqual(['🌸 Break’s over.'])
  expect(seen.piece).toBe(undefined)
})

test('/timer stop ends it early, with no toast; stop with none running says so', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const seen = watch(on)
  await startSession($, on)

  expect((await runCommand($, 'timer', 'stop')).text).toBe(NOTHING_TO_STOP)
  await runCommand($, 'timer', '50m')
  await clock.advance(20 * MINUTE)
  expect((await runCommand($, 'timer', 'stop')).text).toBe('🌸 Focus stopped with 30 minutes to go.')
  expect(seen.piece).toBe(undefined)

  await clock.advance(60 * MINUTE)
  expect(seen.toasts).toEqual([])
  expect((await runCommand($, 'timer')).text).toBe(NOTHING_RUNNING)
  expect((await runCommand($, 'timer', 'soon')).text).toBe(focusHelp('“soon” isn’t a length of time'))
})

test('a reload picks the timer back up from the state, and still ends it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW + 15 * MINUTE })
  const timer = timerAt('focus', 25)
  mock.store(on, { focus: timer })
  const seen = watch(on, timer)

  // The session start a reload runs again.
  await startSession($, on)
  expect(seen.piece).toBe('◷ 10m')
  expect(await bandText($, 'terminal')).toBe('◷ 10m')

  await clock.advance(10 * MINUTE)
  expect(seen.toasts).toEqual([doneLine(timer)])
  expect(seen.piece).toBe(undefined)
})

test('a new session shows a timer another session started, and ends it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW + 5 * MINUTE })
  mock.store(on, { focus: timerAt('break', 10) })
  const seen = watch(on)

  await startSession($, on)
  expect(seen.piece).toBe('☕ 5m')
  expect(await bandText($, 'desktop')).toBe('☕ 5m')
  await clock.advance(5 * MINUTE)
  expect(seen.toasts).toEqual(['🌸 Break’s over.'])
})

test('a timer another session already ended toasts only there', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const timer = timerAt('focus', 25)
  mock.store(on, { focus: { ...timer, isDone: true } })
  const seen = watch(on, timer)

  await startSession($, on)
  await clock.advance(30 * MINUTE)
  expect(seen.piece).toBe(undefined)
  expect(seen.toasts).toEqual([])
})

test('with the focus setting off the timer runs unseen and still ends with its toast', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const seen = watch(on)
  await startSession($, on)
  await runCommand($, 'desk', 'focus off')

  try {
    expect((await runCommand($, 'timer', '25')).text).toBe(startLine(timerAt('focus', 25), false))
    expect(seen.piece).toBe(undefined)

    for (const surface of ['terminal', 'desktop'] as const) {
      expect(await bandText($, surface)).toBe(undefined)
    }

    await clock.advance(25 * MINUTE)
    expect(seen.toasts).toEqual(['🌸 Focus done: 25 minutes. Take five.'])
  } finally {
    await runCommand($, 'desk', 'focus on')
  }
})

test('hovering the glance shows when the timer ends and how to stop it', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  await startSession($, on)
  await runCommand($, 'timer', '25')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const hover = await ui.find({ type: 'Text', text: /until/ })
    expect(hover?.text).toBe(`◷ until ${clockTime(NOW + 25 * MINUTE)} · /timer stop`)
    expect(hover?.props.dimColor).toBe(true)
    await ui.unmount()
  }

  await runCommand($, 'timer', 'stop')
})
