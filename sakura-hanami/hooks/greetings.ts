import type { EngineInterface } from 'claude-code'

import type { Limit } from '../types'

// The greetings: a calm toast when the 5-hour limit resets (a new morning),
// and the day's omikuji at the first session of the day. What they remember
// lives in `$.store`, which sessions share and a reload keeps, and each is
// claimed there with `ifVersion`, so one session alone greets, once.

/** Used this far (percent), a window's reset is worth a greeting. */
export const MEANINGFUL = 30
/** Under this (percent), a window that was meaningfully used has reset. */
export const NEAR_ZERO = 5

export const MORNING_TOAST = '🌅 A new morning: the 5-hour limit has reset.'

/** The store key of the 5-hour window the sessions last saw. */
const WINDOW_KEY = 'five-hour-window'

/** The 5-hour window as the sessions last saw it: when it resets, and the most of it used. */
export type SeenWindow = { resetsAt?: string; peak: number }

/** A stored window, or undefined for anything else (nothing stored, or an older shape). */
export function seenWindowOf(value: unknown): SeenWindow | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }

  const { resetsAt, peak } = value as { resetsAt?: unknown; peak?: unknown }

  if (typeof peak !== 'number' || (resetsAt !== undefined && typeof resetsAt !== 'string')) {
    return undefined
  }

  return resetsAt === undefined ? { peak } : { resetsAt, peak }
}

/** When `resetsAt` lies at or before `now`: a reading of a window already gone. */
function hasPassed(resetsAt: string | undefined, now: number): boolean {
  const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt)

  return !Number.isNaN(at) && at <= now
}

/**
 * What one look at the 5-hour limit makes of the window last seen: whether
 * that window, meaningfully used, has reset (its `resetsAt` passed, or the
 * limit fell back near 0), and the window to keep, or undefined to keep what
 * stands. A reading of a window already gone (one the last response gave
 * before the reset) is no reading. Pure.
 */
export function stepWindow(
  seen: SeenWindow | undefined,
  reading: Limit | undefined,
  now: number,
): { hasReset: boolean; next: SeenWindow | undefined } {
  const fresh = reading !== undefined && !hasPassed(reading.resetsAt, now) ? reading : undefined
  const isOver = seen !== undefined && (hasPassed(seen.resetsAt, now) || (fresh !== undefined && fresh.percent < NEAR_ZERO))
  const hasReset = isOver && seen.peak >= MEANINGFUL

  if (fresh === undefined) {
    return { hasReset, next: isOver ? { peak: 0 } : undefined }
  }

  const peak = isOver || seen === undefined ? fresh.percent : Math.max(seen.peak, fresh.percent)
  const next: SeenWindow = fresh.resetsAt === undefined ? { peak } : { resetsAt: fresh.resetsAt, peak }

  return { hasReset, next: seen?.peak === peak && seen.resetsAt === next.resetsAt ? undefined : next }
}

/**
 * Looks at the 5-hour limit (a reading, or none when the reset time came on
 * the clock), keeps the window in the store, and greets a reset: only the
 * session whose write rolls the window over (`ifVersion`), only when this
 * session saw the old window itself (`witnessed`: never at the start of a
 * session for a window that reset before it), and only with `greet` on.
 * Answers when the kept window resets, for the clock to look again then.
 */
export async function watchMorning(
  $: EngineInterface,
  reading: Limit | undefined,
  witnessed: boolean,
  greet: boolean,
): Promise<string | undefined> {
  const now = await $.clock.now()
  const held = await $.store.get(WINDOW_KEY, { isVersioned: true })
  const seen = seenWindowOf(held.value)
  const { hasReset, next } = stepWindow(seen, reading, now)
  const kept = next ?? seen

  if (next !== undefined) {
    const { isSet } = await $.store.set(WINDOW_KEY, next, { ifVersion: held.version })

    // Missed: another session wrote first, and greets the reset if there was one.
    if (isSet && hasReset && witnessed && greet) {
      $.ui.toast(MORNING_TOAST)
    }
  }

  return kept !== undefined && kept.peak >= MEANINGFUL ? kept.resetsAt : undefined
}

// ------------------------------------------------------------ the day's omikuji

/** The store key of the last local day whose omikuji was offered, as `YYYY-MM-DD`. */
const DAY_KEY = 'omikuji-day'

/** A fortune slip's blessing: its grade, in kanji and in English, and its saying. */
export type Blessing = { grade: string; meaning: string; saying: string }

/** The day's blessings, one drawn for each local day. Gentle ones only: no 凶 at this shrine. */
export const BLESSINGS: readonly Blessing[] = [
  { grade: '大吉', meaning: 'great blessing', saying: 'Full bloom on every branch: begin the thing you have been saving.' },
  { grade: '中吉', meaning: 'middle blessing', saying: 'A steady breeze: an even pace carries the work far.' },
  { grade: '小吉', meaning: 'small blessing', saying: 'Small buds open by noon: small changes land cleanly today.' },
  { grade: '吉', meaning: 'blessing', saying: 'Clear water under the bridge: read twice, then write once.' },
  { grade: '半吉', meaning: 'half blessing', saying: 'Half the lanterns lit is light enough to find the path.' },
  { grade: '末吉', meaning: 'future blessing', saying: 'Buds now, blossoms later: be patient with the slow test.' },
  { grade: '末小吉', meaning: 'small future blessing', saying: 'A quiet morning: the answer comes after tea.' },
  { grade: '吉', meaning: 'blessing', saying: 'Lanterns on the river: let finished work drift off, and travel light.' },
]

/**
 * The local day `now` falls on, as `YYYY-MM-DD`: the calendar of the time
 * zone the hooks run in (`Date`'s local fields; `$` names no zone of its own).
 */
export function dayOf(now: number): string {
  const date = new Date(now)
  const two = (n: number): string => String(n).padStart(2, '0')

  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The blessing drawn for a day: the same all day, in every session. */
export function blessingOf(day: string): Blessing {
  // FNV-1a over the date's characters.
  let hash = 0x811c9dc5

  for (let i = 0; i < day.length; i++) {
    hash = Math.imul(hash ^ day.charCodeAt(i), 0x01000193) >>> 0
  }

  return BLESSINGS[hash % BLESSINGS.length]!
}

/** The blessing's headline, as the slip and the toast both give it. */
export function headlineOf(blessing: Blessing): string {
  return `${blessing.grade} ${blessing.meaning}. ${blessing.saying}`
}

export function dayToast(blessing: Blessing): string {
  return `🌸 Today’s omikuji: ${headlineOf(blessing)} /omikuji shows the whole slip.`
}

/**
 * At a session's start, offers the day's omikuji once per local day: the
 * session whose write claims the day in the store (`ifVersion`) shows it, so
 * a reload, or a second session that morning, does not.
 */
export async function greetDay($: EngineInterface): Promise<void> {
  const day = dayOf(await $.clock.now())
  const held = await $.store.get(DAY_KEY, { isVersioned: true })

  if (held.value === day) {
    return
  }

  const { isSet } = await $.store.set(DAY_KEY, day, { ifVersion: held.version })

  if (isSet) {
    $.ui.toast(dayToast(blessingOf(day)), { timeoutMs: 8_000 })
  }
}
