import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode, Timer } from 'claude-code'

import { setPart, settingsNow } from './core'

// The focus timer: `/timer 25` starts one, `/timer break 5` a break, `/timer`
// alone says what's left and `/timer stop` ends it early. While it runs the
// glance carries its piece (`◷ 18m`, `☕ 4m`), written only when the words
// change: once a minute, then every 15 seconds in the last minute. At the end,
// one calm toast and the piece goes.
//
// The timer lives in `$.state`, so a reloaded module picks it back up at its
// session start, and in `$.store`, so a new session (or one already open, at
// its next prompt) shows a timer another session started. The store also
// marks a timer done or stopped, so of several open sessions only one toasts.

export type FocusKind = 'focus' | 'break'

/** A running timer: what kind, how long it was set for, and when it ends. */
export type FocusTimer = {
  kind: FocusKind
  minutes: number
  startedAt: number
  endsAt: number
}

/** The store's copy, shared by the sessions: done once it ended or was stopped. */
type SharedTimer = FocusTimer & { isDone?: boolean }

export type FocusAsk =
  | { kind: 'show' }
  | { kind: 'stop' }
  | { kind: 'help'; problem?: string }
  | { kind: 'start'; timer: FocusKind; minutes: number }

export const FOCUS_DEFAULT = 25
export const BREAK_DEFAULT = 5
export const FOCUS_MAX = 240
export const BREAK_MAX = 60

const MINUTE = 60_000
const STEP = 15_000
const STORE_KEY = 'focus'

const current = atom({ plugin: 'sakura-desk', key: 'focus' } as const, null, { shape: 'focus-1' })

/** The next wake-up of a running timer, this load. */
let tick: Timer | undefined

// ------------------------------------------------------------------ words

const STOP_WORDS = ['stop', 'end', 'cancel']

/** Minutes from `25`, `25m`, `50min`, `1h`, `1.5h`, `1h30m`; undefined when it's none. */
export function parseMinutes(text: string): number | undefined {
  const t = text.trim().toLowerCase()
  const minutes = /^(\d+(?:\.\d+)?)(?:m|min|mins|minutes?)?$/.exec(t)
  const hours = /^(\d+(?:\.\d+)?)(?:h|hr|hrs|hours?)$/.exec(t)
  const both = /^(\d+)(?:h|hr|hrs|hours?)(\d+)(?:m|min|mins|minutes?)?$/.exec(t)

  if (minutes !== null) {
    return Math.round(Number(minutes[1]))
  }

  if (hours !== null) {
    return Math.round(Number(hours[1]) * 60)
  }

  if (both !== null) {
    return Number(both[1]) * 60 + Number(both[2])
  }

  return undefined
}

function inRange(timer: FocusKind, minutes: number | undefined, typed: string): FocusAsk {
  const max = timer === 'focus' ? FOCUS_MAX : BREAK_MAX

  if (minutes === undefined) {
    return { kind: 'help', problem: `“${typed}” isn’t a length of time` }
  }

  if (minutes < 1 || minutes > max) {
    return { kind: 'help', problem: `A ${timer} runs 1 to ${max} minutes` }
  }

  return { kind: 'start', timer, minutes }
}

/** Reads what follows `/timer`. */
export function parseFocus(args: string): FocusAsk {
  const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const [first, ...rest] = words

  if (first === undefined) {
    return { kind: 'show' }
  }

  if (STOP_WORDS.includes(first) && rest.length === 0) {
    return { kind: 'stop' }
  }

  if (first === 'help' && rest.length === 0) {
    return { kind: 'help' }
  }

  if (first === 'break') {
    return rest.length === 0
      ? { kind: 'start', timer: 'break', minutes: BREAK_DEFAULT }
      : inRange('break', parseMinutes(rest.join('')), rest.join(' '))
  }

  return inRange('focus', parseMinutes(words.join('')), words.join(' '))
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The glance's short form of what's left: minutes rounded up, then 45s, 30s, 15s. */
export function leftShort(left: number): string {
  return left > 45_000 ? `${Math.ceil(left / MINUTE)}m` : `${Math.ceil(left / STEP) * 15}s`
}

/** The timer's piece of the glance. */
export function pieceText(kind: FocusKind, left: number): string {
  return `${kind === 'focus' ? '◷' : '☕'} ${leftShort(left)}`
}

/**
 * Where the piece's words change next, below `left`: each whole minute, then
 * each 15 seconds in the last minute, then 0.
 */
export function nextBoundary(left: number): number {
  return left > MINUTE ? (Math.ceil(left / MINUTE) - 1) * MINUTE : Math.max(0, (Math.ceil(left / STEP) - 1) * STEP)
}

/** `14:05`: the hour and minute of a time, on this machine's clock. */
export function clockTime(at: number): string {
  const date = new Date(at)

  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function leftLong(left: number): string {
  return left > MINUTE ? plural(Math.ceil(left / MINUTE), 'minute') : plural(Math.max(1, Math.ceil(left / 1000)), 'second')
}

export function focusHelp(problem?: string): string {
  const lead = problem === undefined ? '🌸 ' : `🌸 ${problem}. `

  return `${lead}Try /timer 25 (50m, 1h), /timer break 5, /timer stop, or /timer alone for what’s left`
}

export function startLine(timer: FocusTimer, isShown: boolean): string {
  const until = clockTime(timer.endsAt)
  const unseen = isShown ? '' : ' (unseen while /desk focus is off)'

  return timer.kind === 'focus'
    ? `◷ Focus for ${plural(timer.minutes, 'minute')}, until ${until}${unseen}. /timer stop ends it early`
    : `🌸 Break for ${plural(timer.minutes, 'minute')}, until ${until}${unseen}`
}

export function leftLine(timer: FocusTimer, left: number): string {
  const until = clockTime(timer.endsAt)

  return timer.kind === 'focus'
    ? `◷ ${leftLong(left)} of focus left, until ${until}`
    : `🌸 ${leftLong(left)} of break left, until ${until}`
}

export const NOTHING_RUNNING = '🌸 No timer running. /timer 25 starts one, /timer break 5 a break'
export const NOTHING_TO_STOP = '🌸 No timer to stop.'

export function stopLine(timer: FocusTimer, left: number): string {
  return timer.kind === 'focus' ? `🌸 Focus stopped with ${leftLong(left)} to go.` : '🌸 Break ended early.'
}

/** The toast at the end. */
export function doneLine(timer: FocusTimer): string {
  return timer.kind === 'focus' ? `🌸 Focus done: ${plural(timer.minutes, 'minute')}. Take five.` : '🌸 Break’s over.'
}

// ------------------------------------------------------------------ the timer

function isTimer(value: unknown): value is SharedTimer {
  const it = value as Partial<SharedTimer> | null | undefined

  return (
    typeof it === 'object' &&
    it !== null &&
    (it.kind === 'focus' || it.kind === 'break') &&
    typeof it.minutes === 'number' &&
    typeof it.startedAt === 'number' &&
    typeof it.endsAt === 'number'
  )
}

function isSame(one: FocusTimer, other: FocusTimer): boolean {
  return one.kind === other.kind && one.startedAt === other.startedAt && one.endsAt === other.endsAt
}

function plain(timer: SharedTimer): FocusTimer {
  return { kind: timer.kind, minutes: timer.minutes, startedAt: timer.startedAt, endsAt: timer.endsAt }
}

/** The store's timer and its version; undefined when the store can't be read. */
async function readShared($: EngineInterface): Promise<{ value: SharedTimer | undefined; version: number } | undefined> {
  try {
    const held = await $.store.get(STORE_KEY, { isVersioned: true })

    return { value: isTimer(held.value) ? held.value : undefined, version: held.version }
  } catch {
    return undefined
  }
}

/** Marks the store's copy of `timer` done (ended or stopped); whether this call marked it. */
async function markDone($: EngineInterface, timer: FocusTimer): Promise<boolean> {
  const held = await readShared($)

  // No store, or it holds no copy of this timer: this session's own to end.
  if (held?.value === undefined || !isSame(held.value, timer)) {
    return true
  }

  if (held.value.isDone === true) {
    return false
  }

  try {
    const marked = await $.store.set(STORE_KEY, { ...plain(timer), isDone: true }, { ifVersion: held.version })

    return marked.isSet
  } catch {
    return true
  }
}

/** Takes `timer` out of the session's state, if it's still the one there; whether it was. */
async function take($: EngineInterface, timer: FocusTimer): Promise<boolean> {
  let took = false

  await update($, current, now => {
    took = now !== null && isSame(now, timer)

    return took ? null : now
  })

  return took
}

function stopTicking(): void {
  tick?.cancel()
  tick = undefined
}

async function finish($: EngineInterface, timer: FocusTimer): Promise<void> {
  stopTicking()
  const took = await take($, timer)
  await setPart($, 'focus', null)

  // Once: another copy of this module, or another session, may have ended it.
  if (took && (await markDone($, timer))) {
    $.ui.toast(doneLine(timer), { timeoutMs: 10_000 })
  }
}

/**
 * Brings the timer up to date: takes a newer one another session started, lets
 * go of one another session ended, ends one whose time is up, writes the
 * piece, and sleeps until its words change.
 */
export async function focusTick($: EngineInterface): Promise<void> {
  stopTicking()
  const mine = await read($, current)
  const shared = await readShared($)
  const theirs = shared?.value

  if (mine === null && theirs === undefined) {
    await setPart($, 'focus', null)

    return
  }

  const now = await $.clock.now()
  let timer = mine

  if (theirs !== undefined && mine !== null && isSame(theirs, mine) && theirs.isDone === true) {
    // Ended or stopped in another session: let it go quietly.
    await take($, mine)
    await setPart($, 'focus', null)

    return
  }

  if (theirs !== undefined && theirs.isDone !== true && theirs.endsAt > now && (mine === null || theirs.startedAt > mine.startedAt)) {
    const adopted = plain(theirs)
    await update($, current, () => adopted)
    timer = adopted
  }

  if (timer === null) {
    await setPart($, 'focus', null)

    return
  }

  const left = timer.endsAt - now

  if (left <= 0) {
    await finish($, timer)

    return
  }

  await setPart($, 'focus', settingsNow().focus ? pieceText(timer.kind, left) : null)
  tick = $.clock.after(Math.max(1, left - nextBoundary(left)), () => void focusTick($).catch(() => undefined))
}

/** At a session start (a reload's too) and each prompt: the timer picked up again. */
export async function focusResume($: EngineInterface): Promise<void> {
  try {
    await focusTick($)
  } catch {
    // The glance waits for the next prompt.
  }
}

async function start($: EngineInterface, kind: FocusKind, minutes: number): Promise<string> {
  const now = await $.clock.now()
  const timer: FocusTimer = { kind, minutes, startedAt: now, endsAt: now + minutes * MINUTE }

  await update($, current, () => timer)

  try {
    await $.store.set(STORE_KEY, timer)
  } catch {
    // This session keeps it all the same.
  }

  await focusTick($)

  return startLine(timer, settingsNow().focus)
}

async function stop($: EngineInterface): Promise<string> {
  await focusTick($)
  const mine = await read($, current)

  if (mine === null) {
    return NOTHING_TO_STOP
  }

  const left = mine.endsAt - (await $.clock.now())
  stopTicking()
  await take($, mine)
  await markDone($, mine)
  await setPart($, 'focus', null)

  return stopLine(mine, left)
}

async function show($: EngineInterface): Promise<string> {
  await focusTick($)
  const mine = await read($, current)

  return mine === null ? NOTHING_RUNNING : leftLine(mine, mine.endsAt - (await $.clock.now()))
}

/** Answers `/timer <args>` with its one line. */
export async function focusCommand($: EngineInterface, args: string): Promise<string> {
  const asked = parseFocus(args)

  switch (asked.kind) {
    case 'show':
      return show($)
    case 'stop':
      return stop($)
    case 'help':
      return focusHelp(asked.problem)
    case 'start':
      return start($, asked.timer, asked.minutes)
  }
}

/** The hover line over the glance: when the timer ends, and how to stop it. */
export async function focusHover($: EngineInterface, e: RenderInput<'AbovePrompt'>, lead: string): Promise<RenderNode | null> {
  const mine = await read($, current)

  if (mine === null || !settingsNow().focus) {
    return null
  }

  const { Text } = $.ui.resolve(e)
  const mark = mine.kind === 'focus' ? '◷' : '☕'

  return <Text dimColor wrap="truncate-end">{`${lead}${mark} until ${clockTime(mine.endsAt)} · /timer stop`}</Text>
}
