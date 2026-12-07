import type { TestBody } from 'claude-code/testing'

// What sakura-desk's tests share: a band to mount, commands to run, and a way
// to seed the mod's state. Each feature's tests import from here.

export type Engine = Parameters<TestBody>[0]
export type On = Parameters<TestBody>[1]

export const NOW = Date.parse('2026-12-07T12:00:00Z')

export const BAND = {
  plugin: 'sakura-desk',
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

/** Runs `/<command> <args>` as typed at the prompt. */
export function runCommand($: Engine, command: string, args = '') {
  return $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
}

/**
 * Answers the mod's reads of its own state with `values` (by key, each with its
 * shape tag), as a session that had already written them would.
 */
export function seedState(on: On, values: Record<string, { shape: string; value: unknown }>): void {
  on('state.get', (_, e, next) =>
    e.plugin === 'sakura-desk' && values[e.key] !== undefined
      ? { value: { value: values[e.key], version: 1 } }
      : next(e),
  )
}

/** Starts a session on a surface, with commands accepted. */
export async function startSession($: Engine, on: On) {
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}
