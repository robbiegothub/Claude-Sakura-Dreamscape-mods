import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode, Timer } from 'claude-code'

import type { InputOf } from './core'
import { setPart, settingsNow } from './core'

// The git glance: the branch, how many files are changed, and how far it is
// from its upstream (`⎇ main ●3 ↑2`), read with `git status` from the
// session's folder at session start, on each prompt, at a turn's end, a few
// seconds after a tool that may change files, and once a minute. Outside a
// repository, or without git, it shows nothing and says nothing.

/** One read of `git status --porcelain=v2 --branch`. */
export type GitStatus = {
  /** null when detached */
  branch: string | null
  /** null before the first commit */
  oid: string | null
  upstream: string | null
  ahead: number
  behind: number
  changed: number
}

/** The branch's open pull request and its checks, counted. */
export type PrChecks = {
  number: number
  passed: number
  running: number
  /** The failing checks' names. */
  failed: string[]
}

export type GitView = {
  isRepo: boolean
  status: GitStatus | null
  pr: PrChecks | null
}

const view = atom({ plugin: 'sakura-desk', key: 'git' } as const, null, { shape: 'git-1' })

/** How long a git read may take before it is given up. */
const GIT_TIMEOUT_MS = 5_000
/** After a tool that may change files, the read waits this long, gathering the tools that follow. */
export const TOOL_SETTLE_MS = 3_000
/** The gentle read while the session is open. */
export const GIT_EVERY_MS = 60_000
/** The glance cuts a longer branch name. */
const BRANCH_ROOM = 24

/** The tools that may change files, and so the status. */
const CHANGING_TOOLS = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit'])

let gitReading: Promise<void> | undefined
let gitAgain = false
let toolTimer: Timer | undefined
let minuteTimer: Timer | undefined

// ------------------------------------------------------------------ reading

/** Reads `git status --porcelain=v2 --branch`'s words. */
export function parsePorcelain(text: string): GitStatus {
  const status: GitStatus = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, changed: 0 }

  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length).trim()
      status.oid = oid === '(initial)' ? null : oid
    } else if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length).trim()
      status.branch = head === '(detached)' ? null : head
    } else if (line.startsWith('# branch.upstream ')) {
      status.upstream = line.slice('# branch.upstream '.length).trim()
    } else if (line.startsWith('# branch.ab ')) {
      const ab = /\+(\d+) -(\d+)/.exec(line)
      status.ahead = ab === null ? 0 : Number(ab[1])
      status.behind = ab === null ? 0 : Number(ab[2])
    } else if (/^[12u?] /.test(line)) {
      status.changed += 1
    }
  }

  return status
}

/** A long name cut to `room` characters, its end an ellipsis. */
function cut(text: string, room: number): string {
  return text.length <= room ? text : `${text.slice(0, room - 1)}…`
}

/** The branch as the glance names it; a detached head by its short commit, in brackets. */
function headName(status: GitStatus): string {
  return status.branch ?? `(${status.oid === null ? 'detached' : status.oid.slice(0, 7)})`
}

/** The glance's git piece: `⎇ main ●3 ↑2 ↓1`, each count only when there is one. */
export function gitGlance(status: GitStatus): string {
  return [
    `⎇ ${cut(headName(status), BRANCH_ROOM)}`,
    status.changed > 0 ? `●${status.changed}` : '',
    status.ahead > 0 ? `↑${status.ahead}` : '',
    status.behind > 0 ? `↓${status.behind}` : '',
  ]
    .filter(word => word !== '')
    .join(' ')
}

/** Writes the view only when it changed, so the strip redraws only then. */
async function setView($: EngineInterface, next: GitView | null): Promise<void> {
  const last = await read($, view)

  if (JSON.stringify(last) !== JSON.stringify(next)) {
    await update($, view, () => next)
  }
}

/** Asks git, from the session's folder; null outside a repository or without git. */
async function askGit($: EngineInterface): Promise<GitStatus | null> {
  try {
    const cwd = await $.session.cwd()
    const done = await $.process.run(['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch'], {
      cwd,
      timeoutMs: GIT_TIMEOUT_MS,
    })

    return done.exitCode === 0 ? parsePorcelain(done.stdout) : null
  } catch {
    return null
  }
}

async function readGitOnce($: EngineInterface): Promise<void> {
  if (!settingsNow().git) {
    await setPart($, 'git', null)
    await setView($, null)

    return
  }

  const status = await askGit($)

  // Turned off while git answered: the answer is dropped.
  if (!settingsNow().git) {
    return
  }

  await setView($, { isRepo: status !== null, status, pr: null })
  await setPart($, 'git', status === null ? null : gitGlance(status))
}

/**
 * Reads the status and shows it. Never two reads at once: asked while one
 * runs, it runs once more after it, and both callers wait for that.
 */
export function readGit($: EngineInterface): Promise<void> {
  if (gitReading !== undefined) {
    gitAgain = true

    return gitReading
  }

  gitReading = (async () => {
    try {
      do {
        gitAgain = false
        await readGitOnce($)
      } while (gitAgain)
    } catch (error) {
      $.ui.log(`sakura-desk: git: ${String(error)}`, { to: 'debug' })
    } finally {
      gitReading = undefined
    }
  })()

  return gitReading
}

// ------------------------------------------------------------------- events

export async function gitSessionStart($: EngineInterface): Promise<void> {
  // The module's timers stop with a reload, which runs this again; a second
  // start in the same load starts them afresh.
  minuteTimer?.cancel()
  toolTimer?.cancel()
  toolTimer = undefined
  minuteTimer = $.clock.every(GIT_EVERY_MS, () => {
    void readGit($)
  })

  void readGit($)
}

export async function gitPromptSubmit($: EngineInterface): Promise<void> {
  void readGit($)
}

export async function gitTurnComplete($: EngineInterface, e: InputOf<'turn.complete'>): Promise<void> {
  // A subagent's turn: the main one's end reads it all.
  if (e.agentId !== undefined) {
    return
  }

  void readGit($)
}

/** After a tool that may change files: one read a few seconds on, for all the tools in between. */
export async function gitToolEnd($: EngineInterface, e: InputOf<'tool.call'>): Promise<void> {
  if (!CHANGING_TOOLS.has(String(e.tool)) || toolTimer !== undefined || !settingsNow().git) {
    return
  }

  toolTimer = $.clock.after(TOOL_SETTLE_MS, () => {
    toolTimer = undefined
    void readGit($)
  })
}

// -------------------------------------------------------------------- words

/** The hover line's words: `main · 3 changed, 2 to push`. Empty with nothing to say. */
export function gitHoverText(now: GitView | null): string {
  const status = now?.status ?? null

  if (status === null) {
    return ''
  }

  const head = status.branch ?? `detached at ${status.oid === null ? 'no commit' : status.oid.slice(0, 7)}`
  const counts = [
    status.changed > 0 ? `${status.changed} changed` : 'clean',
    status.ahead > 0 ? `${status.ahead} to push` : '',
    status.behind > 0 ? `${status.behind} to pull` : '',
    status.branch !== null && status.upstream === null ? 'no upstream' : '',
  ].filter(word => word !== '')

  return [head, counts.join(', ')].join(' · ')
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** `/desk git`: a few short lines with the whole status. */
export function gitDeskText(now: GitView | null, isOn: boolean): string {
  if (!isOn) {
    return '🌸 git is off: no git glance; /desk git on brings it back'
  }

  const status = now?.status ?? null

  if (now === null || !now.isRepo || status === null) {
    return '🌸 git · this folder isn’t in a git repository (or git isn’t installed)'
  }

  const head = status.branch ?? `detached at ${status.oid === null ? 'no commit' : status.oid.slice(0, 7)}`
  const lines = [
    `🌸 git · ${head}${status.upstream === null ? (status.branch === null ? '' : ' · no upstream') : ` → ${status.upstream}`}`,
    `   ${[
      status.changed > 0 ? `${plural(status.changed, 'file')} changed` : 'nothing changed',
      status.ahead > 0 ? `${plural(status.ahead, 'commit')} to push` : '',
      status.behind > 0 ? `${plural(status.behind, 'commit')} to pull` : '',
    ]
      .filter(word => word !== '')
      .join(' · ')}`,
  ]

  return lines.join('\n')
}

/** `/desk git`: reads the status afresh, then tells it. */
export async function gitDesk($: EngineInterface): Promise<string> {
  if (settingsNow().git) {
    await readGit($)
  }

  return gitDeskText(await read($, view), settingsNow().git)
}

// ------------------------------------------------------------------- hover

/** The dim details line above the glance; null with nothing to say. */
export async function gitHover($: EngineInterface, e: RenderInput<'AbovePrompt'>, lead: string): Promise<RenderNode | null> {
  const now = await read($, view)
  const text = gitHoverText(now)

  if (text === '') {
    return null
  }

  const { Box, Button, Text } = $.ui.resolve(e)
  const canCommit = (now?.status?.changed ?? 0) > 0

  return (
    <Box key="git-hover" flexDirection="row" justifyContent="flex-end">
      <Text dimColor wrap="truncate-end">{`${lead}${text}`}</Text>
      {canCommit ? (
        <Box key="git-commit" flexDirection="row">
          <Text dimColor>{'  '}</Text>
          <Button key="commit" plain dimColor label="commit" onPress={() => fillPrompt($, 'Commit these changes with a short, clear message.')} />
        </Box>
      ) : null}
    </Box>
  )
}

/** Drops a ready request into the prompt box, for the person to send or change. */
async function fillPrompt($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text, mode: 'replace' })
}
