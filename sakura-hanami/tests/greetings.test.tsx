import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionRateLimit } from 'claude-code'

import { parseSakura } from '../hooks/command'
import { BLESSINGS, blessingOf, dayOf, dayToast, headlineOf, MORNING_TOAST, stepWindow } from '../hooks/greetings'

const T0 = Date.parse('2026-12-07T10:00:00Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const iso = (ms: number): string => new Date(ms).toISOString()

/** The 5-hour limit as a response reports it. */
const fiveHour = (percentUsed: number, resetsAt?: number): SessionRateLimit[] =>
  resetsAt === undefined
    ? [{ kind: 'five_hour', percentUsed }]
    : [{ kind: 'five_hour', percentUsed, resetsAt: iso(resetsAt) }]

type Held = { value: unknown; version: number }

/**
 * The engine beneath the mod for a session: a clock that moves when the test
 * moves it, the usage the test sets, the toasts shown, and a store shared the
 * way sessions share it. `rival`, when set, is another session writing first:
 * it runs once, just before the mod's next conditional write.
 */
function world(on: On, entries: Record<string, unknown> = {}, now = T0) {
  const clock = mock.clock(on, { now })
  const store = new Map<string, Held>(Object.entries(entries).map(([key, value]) => [key, { value, version: 1 }]))
  const shown: string[] = []
  const w = {
    clock,
    store,
    shown,
    limits: [] as SessionRateLimit[],
    rival: undefined as (() => void) | undefined,
    /** The new-morning toasts shown so far. */
    mornings: () => shown.filter(text => text === MORNING_TOAST).length,
    /** The day's omikuji toasts shown so far. */
    omikujis: () => shown.filter(text => text.startsWith('🌸 Today’s omikuji')),
    /** Writes `value` under `key` as another session would. */
    write(key: string, value: unknown) {
      store.set(key, { value, version: (store.get(key)?.version ?? 0) + 1 })
    },
  }

  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'backdrop' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: { startedAt: T0, context: { window: 200_000 }, rateLimits: w.limits },
  }))
  on('ui.toast', (_, e) => {
    shown.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('store.get', (_, e) => {
    const held = store.get(e.key)

    return e.isVersioned ? { value: held?.value, version: held?.version ?? 0 } : { value: held?.value }
  })
  on('store.set', (_, e) => {
    if (e.ifVersion === undefined) {
      w.write(e.key, e.value)

      return { value: undefined }
    }

    const rival = w.rival
    w.rival = undefined
    rival?.()
    const version = store.get(e.key)?.version ?? 0

    if (version !== e.ifVersion) {
      return { value: { isSet: false, version } }
    }

    w.write(e.key, e.value)

    return { value: { isSet: true, version: version + 1 } }
  })

  return w
}

function start($: Engine, isInteractive = true) {
  return $.session.start({ cwd: '/garden', surface: isInteractive ? 'desktop' : null, isInteractive })
}

function measure($: Engine, rateLimits: SessionRateLimit[]) {
  return $.session.measure({ context: { window: 200_000 }, rateLimits, changed: ['rateLimits'] })
}

function sakura($: Engine, args = '') {
  return $.command.run({ command: 'sakura', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}

// ------------------------------------------------------------- a new morning

test('a window steps on: a reset needs real use, and a stale reading is no reading', () => {
  const at = T0 + HOUR
  const used = { resetsAt: iso(T0 + 30 * MINUTE), peak: 80 }

  // First sight, then a higher peak, then the same: nothing to write.
  expect(stepWindow(undefined, { percent: 10, resetsAt: iso(at) }, T0)).toEqual({
    hasReset: false,
    next: { resetsAt: iso(at), peak: 10 },
  })
  expect(stepWindow({ resetsAt: iso(at), peak: 10 }, { percent: 40, resetsAt: iso(at) }, T0).next?.peak).toBe(40)
  expect(stepWindow({ resetsAt: iso(at), peak: 40 }, { percent: 40, resetsAt: iso(at) }, T0)).toEqual({ hasReset: false, next: undefined })
  // Its reset time passed: a reset, the old reading ignored.
  expect(stepWindow(used, { percent: 80, resetsAt: used.resetsAt }, at)).toEqual({ hasReset: true, next: { peak: 0 } })
  // Back near 0 with no reset time: a reset too.
  expect(stepWindow({ peak: 60 }, { percent: 2 }, at)).toEqual({ hasReset: true, next: { peak: 2 } })
  // A window barely used resets quietly.
  expect(stepWindow({ ...used, peak: 12 }, undefined, at)).toEqual({ hasReset: false, next: { peak: 0 } })
})

test('a reset greets a new morning once, in a quiet session too, and a reload does not repeat it', async ($, on) => {
  const w = world(on)
  w.limits = fiveHour(95, T0 + 30 * MINUTE)
  await start($)
  expect(w.mornings()).toBe(0)

  // Nobody types: the clock looks when the window resets.
  await w.clock.advance(31 * MINUTE)
  expect(w.mornings()).toBe(1)
  expect(w.shown.includes(MORNING_TOAST)).toBe(true)

  // The last response's reading of the old window, then the new window's.
  await measure($, fiveHour(95, T0 + 30 * MINUTE))
  await measure($, fiveHour(1, T0 + 5 * HOUR + 30 * MINUTE))
  await measure($, fiveHour(4, T0 + 5 * HOUR + 30 * MINUTE))
  // A reload runs session.start again; what it remembers is in the store.
  await start($)
  await w.clock.advance(HOUR)
  expect(w.mornings()).toBe(1)
})

test('the limit falling back near 0 greets a new morning, once', async ($, on) => {
  const w = world(on)
  w.limits = fiveHour(60)
  await start($)
  await measure($, fiveHour(62))
  expect(w.mornings()).toBe(0)

  await measure($, fiveHour(2))
  await measure($, fiveHour(3))
  expect(w.mornings()).toBe(1)
})

test('a fresh window at the start of a session is not greeted', async ($, on) => {
  // A window used yesterday that reset while no session was open.
  const w = world(on, { 'five-hour-window': { resetsAt: iso(T0 - HOUR), peak: 80 } })
  // The stale reading first, as a response before the reset left it.
  w.limits = fiveHour(80, T0 - HOUR)
  await start($)
  w.limits = fiveHour(2, T0 + 4 * HOUR)
  await measure($, w.limits)
  await w.clock.advance(5 * HOUR)
  expect(w.mornings()).toBe(0)
  expect(w.store.get('five-hour-window')?.value).toEqual({ resetsAt: iso(T0 + 4 * HOUR), peak: 2 })
})

test('a window fresh from the start resets with no greeting', async ($, on) => {
  const w = world(on)
  w.limits = fiveHour(3, T0 + HOUR)
  await start($)
  await w.clock.advance(2 * HOUR)
  await measure($, fiveHour(1, T0 + 6 * HOUR))
  expect(w.mornings()).toBe(0)
})

test('of two sessions, only the one that claims the reset greets it', async ($, on) => {
  const w = world(on)
  w.limits = fiveHour(70, T0 + 10 * MINUTE)
  await start($)

  // Another session sees the reset first and rolls the window over.
  w.rival = () => w.write('five-hour-window', { resetsAt: iso(T0 + 5 * HOUR + 10 * MINUTE), peak: 1 })
  await w.clock.advance(11 * MINUTE)
  await measure($, fiveHour(1, T0 + 5 * HOUR + 10 * MINUTE))
  expect(w.mornings()).toBe(0)
})

test('with greetings off, a reset passes quietly', { options: { greetings: false } }, async ($, on) => {
  const w = world(on)
  w.limits = fiveHour(95, T0 + 30 * MINUTE)
  await start($)
  await w.clock.advance(31 * MINUTE)
  await measure($, fiveHour(1, T0 + 5 * HOUR + 30 * MINUTE))
  expect(w.mornings()).toBe(0)
  expect(w.omikujis()).toEqual([])
  expect(w.store.has('omikuji-day')).toBe(false)
  // The window is still kept, so turning greetings on later greets no old reset.
  expect(w.store.get('five-hour-window')?.value).toEqual({ resetsAt: iso(T0 + 5 * HOUR + 30 * MINUTE), peak: 1 })
})

test('/sakura greetings off turns the greetings off at once', async ($, on) => {
  const w = world(on)
  const sets: { key: string; value: unknown }[] = []

  on('config.list', () => ({
    value: [
      { key: 'sakura-hanami.greetings', label: 'Greetings', kind: 'boolean', value: true, provider: { plugin: 'sakura-hanami', tier: 'user' }, isLocked: false },
    ],
  }))
  on('config.set', (_, e) => {
    sets.push({ key: e.key, value: e.value })

    return { value: e.value }
  })

  expect(parseSakura('greetings off')).toEqual({ kind: 'set', field: 'greetings', value: false })

  w.limits = fiveHour(95, T0 + 30 * MINUTE)
  await start($)
  expect((await sakura($)).text).toContain('greetings on')
  expect((await sakura($, 'greetings off')).text).toBe('🌸 greetings is off.')
  expect(sets).toEqual([{ key: 'sakura-hanami.greetings', value: false }])
  expect((await sakura($)).text).toContain('greetings off')

  await w.clock.advance(31 * MINUTE)
  expect(w.mornings()).toBe(0)

  // The next day's first session offers no omikuji either.
  const shownBefore = w.omikujis().length
  await w.clock.advance(DAY)
  await start($)
  expect(w.omikujis().length).toBe(shownBefore)
})

// --------------------------------------------------------- the day's omikuji

// Local times: the day turns at local midnight, wherever the tests run.
const MORNING = new Date(2026, 11, 7, 8, 30).getTime()
const DAY = 24 * HOUR

test('the day is the local calendar day, and keeps one blessing', () => {
  expect(dayOf(new Date(2026, 11, 7, 0, 0).getTime())).toBe('2026-12-07')
  expect(dayOf(new Date(2026, 11, 7, 23, 59).getTime())).toBe('2026-12-07')
  expect(dayOf(new Date(2026, 11, 8, 0, 1).getTime())).toBe('2026-12-08')
  expect(blessingOf('2026-12-07')).toEqual(blessingOf('2026-12-07'))

  // Over a month the days draw more than one blessing, every one from the list.
  const month = Array.from({ length: 31 }, (_, i) => blessingOf(`2026-12-${String(i + 1).padStart(2, '0')}`))
  expect(new Set(month.map(one => one.saying)).size > 3).toBe(true)
  expect(month.every(one => BLESSINGS.includes(one))).toBe(true)
  expect(dayToast(BLESSINGS[1]!)).toBe(
    '🌸 Today’s omikuji: 中吉 middle blessing. A steady breeze: an even pace carries the work far. /omikuji shows the whole slip.',
  )
})

test('the day’s omikuji shows at its first session, once, and again the next day', async ($, on) => {
  const w = world(on, {}, MORNING)
  w.limits = fiveHour(10, MORNING + 2 * HOUR)
  await start($)
  const today = dayToast(blessingOf(dayOf(MORNING)))
  expect(w.omikujis()).toEqual([today])

  // The slip names the same blessing.
  const slip = await $.command.run({ command: 'omikuji', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  expect(slip.text).toContain(`today     ${headlineOf(blessingOf(dayOf(MORNING)))}`)

  // A reload, and a session opened late that evening: nothing more.
  await start($)
  await w.clock.set(new Date(2026, 11, 7, 23, 30).getTime())
  await start($)
  expect(w.omikujis()).toEqual([today])

  // The next morning, a new day's slip.
  const tomorrow = new Date(2026, 11, 8, 7, 45).getTime()
  await w.clock.set(tomorrow)
  await start($)
  expect(w.omikujis()).toEqual([today, dayToast(blessingOf(dayOf(tomorrow)))])
})

test('of two sessions opened the same morning, only one offers the omikuji', async ($, on) => {
  const w = world(on, { 'omikuji-day': '2026-12-06' }, MORNING)

  // Another session claims today just before this one writes.
  w.rival = () => w.write('omikuji-day', dayOf(MORNING))
  await start($)
  expect(w.omikujis()).toEqual([])
  expect(w.store.get('omikuji-day')?.value).toBe(dayOf(MORNING))
})

test('a run with nobody at the prompt keeps the omikuji for a session someone reads', async ($, on) => {
  const w = world(on, {}, MORNING)
  await start($, false)
  expect(w.omikujis()).toEqual([])
  await start($)
  expect(w.omikujis().length).toBe(1)
})
