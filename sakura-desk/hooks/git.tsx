import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode, Timer } from 'claude-code'

import type { InputOf } from './core'
import { setPart, settingsNow } from './core'

// The git glance: the branch, how many files are changed, and how far it is
// from its upstream (`⎇ main ●3 ↑2`), read with `git status` from the
// session's folder at session start, on each prompt, at a turn's end, a few
// seconds after a tool that may change files, and once a minute. Outside a
// repository, or without git, it shows nothing and says nothing.
//
// Beside it, the checks of the branch's open pull request, read with the
// GitHub CLI: `✓` all passed, `◌` running, `✗2` two failing. Read when the
// branch changes, at a turn's end, and every three minutes while a pull
// request is open; no pull request, no gh, or gh signed out: nothing shows.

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

const EMPTY: GitView = { isRepo: false, status: null, pr: null }

/** How long a git read may take before it is given up. */
const GIT_TIMEOUT_MS = 5_000
/** After a tool that may change files, the read waits this long, gathering the tools that follow. */
export const TOOL_SETTLE_MS = 3_000
/** The gentle read while the session is open. */
export const GIT_EVERY_MS = 60_000
/** The glance cuts a longer branch name. */
const BRANCH_ROOM = 24

/** How long a gh read may take: it goes over the network. */
const CI_TIMEOUT_MS = 15_000
/** The checks' read while a pull request is open. */
export const CI_EVERY_MS = 180_000
/** A turn's end reads the checks no sooner than this after the last read. */
export const CI_GAP_MS = 20_000
/** The longest rest after gh fails, doubling from CI_EVERY_MS. */
export const CI_REST_MAX_MS = 30 * 60_000

/** The tools that may change files, and so the status. */
const CHANGING_TOOLS = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit'])

/** How the checks were last asked for. */
type CiNote = 'pr' | 'none' | 'unavailable'

let gitReading: Promise<void> | undefined
let gitAgain = false
let toolTimer: Timer | undefined
let minuteTimer: Timer | undefined
/** The last git read: undefined while git is off or unread, null outside a repository. */
let lastStatus: GitStatus | null | undefined

let isCiReading = false
let ciTimer: Timer | undefined
let ciFailures = 0
let ciRestUntil = 0
let lastCiAt = Number.NEGATIVE_INFINITY
/** The branch the checks were last read for; undefined before the first read. */
let ciBranch: string | null | undefined
let ciNote: CiNote | undefined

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

/** Changes part of the view, writing only when it changed so the strip redraws only then. */
async function patchView($: EngineInterface, patch: Partial<GitView>): Promise<void> {
  const last = (await read($, view)) ?? EMPTY

  if (JSON.stringify({ ...last, ...patch }) !== JSON.stringify(last)) {
    await update($, view, now => ({ ...(now ?? EMPTY), ...patch }))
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
  if (!settingsNow().ci) {
    await clearChecks($)
  }

  if (!settingsNow().git) {
    lastStatus = undefined
    await setPart($, 'git', null)
    await patchView($, { isRepo: false, status: null })

    return
  }

  const status = await askGit($)

  // Turned off while git answered: the answer is dropped.
  if (!settingsNow().git) {
    return
  }

  lastStatus = status
  await patchView($, { isRepo: status !== null, status })
  await setPart($, 'git', status === null ? null : gitGlance(status))

  // A new branch (or the first read): its pull request may be another.
  if (settingsNow().ci && (status?.branch ?? null) !== ciBranch) {
    void readChecks($, 'branch')
  }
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

// ------------------------------------------------------------------- checks

/** One entry of `statusCheckRollup`: a check run, or a commit status. */
type RollupEntry = {
  __typename?: string
  name?: string
  context?: string
  workflowName?: string
  status?: string
  conclusion?: string
  state?: string
  startedAt?: string
}

const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])

/** Where one check stands, as `gh pr checks` buckets it: done runs by their conclusion. */
export function checkState(entry: RollupEntry): 'passed' | 'running' | 'failed' {
  const word = (entry.status === undefined ? entry.state : entry.status === 'COMPLETED' ? entry.conclusion : entry.status) ?? ''

  return PASSED.has(word) ? 'passed' : FAILED.has(word) ? 'failed' : 'running'
}

/** A check's name: a run's own (with its workflow, to tell twins apart), a status's context. */
function checkName(entry: RollupEntry): string {
  return entry.name ?? entry.context ?? 'a check'
}

/**
 * Reads `gh pr view --json number,state,statusCheckRollup`: the pull request
 * and its checks counted, or null when it isn't open (or the words aren't
 * what gh writes). A check run again counts once, as its latest run.
 */
export function parseChecks(stdout: string): PrChecks | null {
  let data: unknown

  try {
    data = JSON.parse(stdout)
  } catch {
    return null
  }

  if (typeof data !== 'object' || data === null) {
    return null
  }

  const pr = data as { number?: unknown; state?: unknown; statusCheckRollup?: unknown }

  if (pr.state !== 'OPEN' || typeof pr.number !== 'number') {
    return null
  }

  const latest = new Map<string, RollupEntry>()

  for (const entry of Array.isArray(pr.statusCheckRollup) ? (pr.statusCheckRollup as RollupEntry[]) : []) {
    if (typeof entry !== 'object' || entry === null) {
      continue
    }

    const key = `${entry.__typename ?? ''}\u0000${entry.workflowName ?? ''}\u0000${checkName(entry)}`
    const seen = latest.get(key)

    if (seen === undefined || (entry.startedAt ?? '') >= (seen.startedAt ?? '')) {
      latest.set(key, entry)
    }
  }

  const checks: PrChecks = { number: pr.number, passed: 0, running: 0, failed: [] }

  for (const entry of latest.values()) {
    const state = checkState(entry)

    if (state === 'failed') {
      checks.failed.push(checkName(entry))
    } else {
      checks[state] += 1
    }
  }

  return checks
}

/** The glance's checks piece: `✗2` failing, `◌` running, `✓` all passed; '' with no checks. */
export function checksGlance(pr: PrChecks): string {
  if (pr.failed.length > 0) {
    return `✗${pr.failed.length}`
  }

  if (pr.running > 0) {
    return '◌'
  }

  return pr.passed > 0 ? '✓' : ''
}

async function showChecks($: EngineInterface, pr: PrChecks | null): Promise<void> {
  await patchView($, { pr })
  await setPart($, 'ci', pr === null ? null : checksGlance(pr))
}

async function clearChecks($: EngineInterface): Promise<void> {
  ciTimer?.cancel()
  ciTimer = undefined
  ciNote = undefined
  ciBranch = undefined
  await showChecks($, null)
}

/** The checks' next read, `ms` on, in place of one already planned. */
function planChecks($: EngineInterface, ms: number): void {
  ciTimer?.cancel()
  ciTimer = $.clock.after(ms, () => {
    ciTimer = undefined
    void readChecks($, 'timer')
  })
}

type CiReason = 'start' | 'branch' | 'turn' | 'timer'

async function readChecksOnce($: EngineInterface, reason: CiReason): Promise<void> {
  if (!settingsNow().ci) {
    await clearChecks($)

    return
  }

  const now = await $.clock.now()

  // A turn's end soon after a read, or anything but the planned read while gh rests, asks nothing.
  if ((reason === 'turn' && now - lastCiAt < CI_GAP_MS) || (reason !== 'timer' && now < ciRestUntil)) {
    return
  }

  // Outside a repository, or on a detached head, there's no branch to have a pull request.
  if (lastStatus === null || (lastStatus !== undefined && lastStatus.branch === null)) {
    ciBranch = lastStatus?.branch ?? null
    ciNote = 'none'
    ciTimer?.cancel()
    ciTimer = undefined
    await showChecks($, null)

    return
  }

  ciBranch = lastStatus?.branch
  lastCiAt = now
  const hadPr = (await read($, view))?.pr != null
  let done: { exitCode: number; stdout: string; stderr: string } | undefined

  try {
    done = await $.process.run(['gh', 'pr', 'view', '--json', 'number,state,statusCheckRollup'], {
      cwd: await $.session.cwd(),
      timeoutMs: CI_TIMEOUT_MS,
      env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    })
  } catch {
    done = undefined
  }

  // Turned off while gh answered: the answer is dropped.
  if (!settingsNow().ci) {
    return
  }

  // No pull request for the branch: nothing to show, and no reason to rest.
  if (done !== undefined && done.exitCode !== 0 && /no (open )?pull requests? found/i.test(done.stderr)) {
    ciFailures = 0
    ciNote = 'none'
    ciTimer?.cancel()
    ciTimer = undefined
    await showChecks($, null)

    return
  }

  // gh missing, signed out, offline: nothing shows, and gh rests, longer each time.
  if (done === undefined || done.exitCode !== 0) {
    ciFailures += 1
    const rest = Math.min(CI_EVERY_MS * 2 ** (ciFailures - 1), CI_REST_MAX_MS)
    ciRestUntil = now + rest
    ciNote = 'unavailable'
    await showChecks($, null)

    if (hadPr) {
      planChecks($, rest)
    }

    return
  }

  ciFailures = 0
  ciRestUntil = 0
  const pr = parseChecks(done.stdout)
  ciNote = pr === null ? 'none' : 'pr'
  await showChecks($, pr)

  if (pr === null) {
    ciTimer?.cancel()
    ciTimer = undefined
  } else {
    planChecks($, CI_EVERY_MS)
  }
}

/** Reads the pull request's checks and shows them; one read at a time, a second skipped. */
export async function readChecks($: EngineInterface, reason: CiReason): Promise<void> {
  if (isCiReading) {
    return
  }

  isCiReading = true

  try {
    await readChecksOnce($, reason)
  } catch (error) {
    $.ui.log(`sakura-desk: ci: ${String(error)}`, { to: 'debug' })
  } finally {
    isCiReading = false
  }
}

/** The status first (it may find a new branch), then the checks. */
async function readBoth($: EngineInterface, reason: CiReason): Promise<void> {
  await readGit($)
  await readChecks($, reason)
}

// ------------------------------------------------------------------- events

export async function gitSessionStart($: EngineInterface): Promise<void> {
  // The module's timers stop with a reload, which runs this again; a second
  // start in the same load starts them afresh.
  minuteTimer?.cancel()
  toolTimer?.cancel()
  ciTimer?.cancel()
  toolTimer = undefined
  ciTimer = undefined
  minuteTimer = $.clock.every(GIT_EVERY_MS, () => {
    void readGit($)
  })

  void readBoth($, 'start')
}

export async function gitPromptSubmit($: EngineInterface): Promise<void> {
  void readGit($)
}

export async function gitTurnComplete($: EngineInterface, e: InputOf<'turn.complete'>): Promise<void> {
  // A subagent's turn: the main one's end reads it all.
  if (e.agentId !== undefined) {
    return
  }

  void readBoth($, 'turn')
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

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

function headWords(status: GitStatus): string {
  return status.branch ?? `detached at ${status.oid === null ? 'no commit' : status.oid.slice(0, 7)}`
}

/** The checks in words: `PR #12: 1 check failing`. */
export function checksText(pr: PrChecks): string {
  const total = pr.passed + pr.running + pr.failed.length

  if (pr.failed.length > 0) {
    return `PR #${pr.number}: ${plural(pr.failed.length, 'check')} failing`
  }

  if (pr.running > 0) {
    return `PR #${pr.number}: ${plural(pr.running, 'check')} running`
  }

  return total === 0 ? `PR #${pr.number}: no checks` : `PR #${pr.number}: ${total === 1 ? 'its check' : `all ${total} checks`} passed`
}

/** The hover line's words: `main · 3 changed, 2 to push · PR #12: 1 check failing`. Empty with nothing to say. */
export function gitHoverText(now: GitView | null): string {
  const status = now?.status ?? null
  const pr = now?.pr ?? null
  const words: string[] = []

  if (status !== null) {
    const counts = [
      status.changed > 0 ? `${status.changed} changed` : 'clean',
      status.ahead > 0 ? `${status.ahead} to push` : '',
      status.behind > 0 ? `${status.behind} to pull` : '',
      status.branch !== null && status.upstream === null ? 'no upstream' : '',
    ].filter(word => word !== '')

    words.push(headWords(status), counts.join(', '))
  }

  if (pr !== null) {
    words.push(checksText(pr))
  }

  return words.join(' · ')
}

/** `/desk git`: a few short lines with the whole status, and the checks when on. */
export function gitDeskText(now: GitView | null, settings: { git: boolean; ci: boolean }, note?: CiNote): string {
  if (!settings.git) {
    return '🌸 git is off: no git glance; /desk git on brings it back'
  }

  const status = now?.status ?? null

  if (now === null || !now.isRepo || status === null) {
    return '🌸 git · this folder isn’t in a git repository (or git isn’t installed)'
  }

  const tracking = status.upstream === null ? (status.branch === null ? '' : ' · no upstream') : ` → ${status.upstream}`
  const lines = [
    `🌸 git · ${headWords(status)}${tracking}`,
    `   ${[
      status.changed > 0 ? `${plural(status.changed, 'file')} changed` : 'nothing changed',
      status.ahead > 0 ? `${plural(status.ahead, 'commit')} to push` : '',
      status.behind > 0 ? `${plural(status.behind, 'commit')} to pull` : '',
    ]
      .filter(word => word !== '')
      .join(' · ')}`,
  ]
  const pr = now.pr

  if (!settings.ci || status.branch === null) {
    return lines.join('\n')
  }

  if (pr !== null) {
    const counts = [
      pr.failed.length > 0 ? `${pr.failed.length} failing` : '',
      pr.running > 0 ? `${pr.running} running` : '',
      pr.passed > 0 ? `${pr.passed} passed` : '',
    ].filter(word => word !== '')

    lines.push(`   PR #${pr.number} · ${counts.length === 0 ? 'no checks' : `checks: ${counts.join(', ')}`}`)

    if (pr.failed.length > 0) {
      lines.push(`   failing: ${pr.failed.join(', ')}`)
    }
  } else if (note === 'none') {
    lines.push('   no open pull request')
  } else if (note === 'unavailable') {
    lines.push('   checks: gh isn’t installed or signed in, or GitHub can’t be reached')
  }

  return lines.join('\n')
}

/** `/desk git`: reads the status afresh, then tells it (the checks as last read). */
export async function gitDesk($: EngineInterface): Promise<string> {
  if (settingsNow().git) {
    await readGit($)
  }

  return gitDeskText(await read($, view), settingsNow(), ciNote)
}

// ------------------------------------------------------------------- hover

/** The request the "fix checks" button drops in the prompt box. */
export function fixRequest(pr: PrChecks): string {
  return `Fix the failing ${pr.failed.length === 1 ? 'check' : 'checks'} on PR #${pr.number}: ${pr.failed.join(', ')}.`
}

export const COMMIT_REQUEST = 'Commit these changes with a short, clear message.'

/** The dim details line above the glance, with its buttons; null with nothing to say. */
export async function gitHover($: EngineInterface, e: RenderInput<'AbovePrompt'>, lead: string): Promise<RenderNode | null> {
  const now = await read($, view)
  const text = gitHoverText(now)

  if (text === '') {
    return null
  }

  const { Box, Button, Text } = $.ui.resolve(e)
  const canCommit = (now?.status?.changed ?? 0) > 0
  const pr = now?.pr ?? null
  const canFix = pr !== null && pr.failed.length > 0

  return (
    <Box key="git-hover" flexDirection="row" justifyContent="flex-end">
      <Text dimColor wrap="truncate-end">{`${lead}${text}`}</Text>
      {canCommit ? (
        <Box key="git-commit" flexDirection="row">
          <Text dimColor>{'  '}</Text>
          <Button key="commit" plain dimColor label="commit" onPress={() => fillPrompt($, COMMIT_REQUEST)} />
        </Box>
      ) : null}
      {canFix ? (
        <Box key="git-fix" flexDirection="row">
          <Text dimColor>{'  '}</Text>
          <Button key="fix-checks" plain dimColor label="fix checks" onPress={() => fillPrompt($, fixRequest(pr))} />
        </Box>
      ) : null}
    </Box>
  )
}

/** Drops a ready request into the prompt box, for the person to send or change. */
async function fillPrompt($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text, mode: 'replace' })
}
