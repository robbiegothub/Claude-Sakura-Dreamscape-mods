import type { EngineInterface } from 'claude-code'

import type { On } from './core'
import { setPart, settingsNow } from './core'

// How many helpers (subagents) are working: `⚘ 3 helpers` in the glance while
// any are, background ones included, which outlive the reply that started
// them. Counted from the app's own list of agents whenever one starts or ends,
// and on a slow timer while any run (one that's killed may say nothing).
// Part of "what Claude is doing", so the `activity` setting covers it.

/** The statuses of a helper still at work: started, working, or waiting on a permission. */
const AT_WORK = new Set(['pending', 'running', 'waiting'])

/** How often to count again while helpers work, in case one ends without a word. */
const RECOUNT_MS = 20_000

let timer: { cancel: () => void } | undefined

/** The glance's words for `count` helpers at work; null for none. */
export function helpersPiece(count: number): string | null {
  return count <= 0 ? null : `⚘ ${count} ${count === 1 ? 'helper' : 'helpers'}`
}

/** How many of the listed agents are at work. */
export function atWork(agents: readonly { status: string }[]): number {
  return agents.filter(agent => AT_WORK.has(agent.status)).length
}

/**
 * Counts the helpers at work and writes the piece; keeps a slow recount going
 * while any are. Never throws: it runs after a helper has started or ended,
 * and a failure there must not touch the helper.
 */
export async function recountHelpers($: EngineInterface): Promise<void> {
  try {
    await recount($)
  } catch {
    // The glance misses one count; the next start, end or tick catches up.
  }
}

async function recount($: EngineInterface): Promise<void> {
  if (!settingsNow().activity) {
    await setPart($, 'agents', null)

    return
  }

  let count = 0

  try {
    count = atWork(await $.agent.list())
  } catch {
    // No list here (an older app, or none to read): show nothing rather than guess.
  }

  await setPart($, 'agents', helpersPiece(count))
  timer?.cancel()
  timer = undefined

  if (count > 0) {
    timer = $.clock.after(RECOUNT_MS, () => {
      void recountHelpers($)
    })
  }
}

/** The hooks only this feature has: a helper starting, and a helper's run ending. */
export function registerHelpers(on: On): void {
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    await recountHelpers($)

    return started
  })

  on('agent.report', async ($, e, next) => {
    const reported = await next(e)
    await recountHelpers($)

    return reported
  })
}
