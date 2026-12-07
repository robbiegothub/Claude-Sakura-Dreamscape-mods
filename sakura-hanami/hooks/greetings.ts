import type { EngineInterface } from 'claude-code'

import type { Limit } from '../types'

// The greetings: a calm toast when the 5-hour limit resets (a new morning).
// What they remember lives in `$.store`, which sessions share and a reload
// keeps, and each is claimed there with `ifVersion`, so one session alone
// greets, once.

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
