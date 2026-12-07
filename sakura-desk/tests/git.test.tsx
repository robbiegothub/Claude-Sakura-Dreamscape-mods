import { expect, mock, test } from 'claude-code/testing'

import {
  checksGlance,
  checksText,
  CI_EVERY_MS,
  CI_GAP_MS,
  COMMIT_REQUEST,
  GIT_EVERY_MS,
  gitGlance,
  gitHoverText,
  parseChecks,
  parsePorcelain,
  TOOL_SETTLE_MS,
} from '../hooks/git'
import type { GitStatus, PrChecks } from '../hooks/git'

import type { Engine, On } from './kit'
import { BAND, NOW, runCommand, startSession } from './kit'

// The git glance: `git status` read at session start, on each prompt, at a
// turn's end, a few seconds after a tool that may change files, and once a
// minute, shown as `⎇ main ●3 ↑2`; beside it the open pull request's checks,
// from `gh pr view`. The commands are answered here.

/** gh's answer on a branch with no pull request. */
const NO_PR = { exitCode: 1, stderr: 'no pull requests found for branch "main"' }

type Check = { name: string; status?: string; conclusion?: string; startedAt?: string; workflowName?: string }

/** `gh pr view --json number,state,statusCheckRollup` of a made-up pull request. */
function prJson(checks: (Check | { context: string; state: string })[], state = 'OPEN', number = 12): string {
  return JSON.stringify({
    number,
    state,
    statusCheckRollup: checks.map(check =>
      'context' in check
        ? { __typename: 'StatusContext', ...check }
        : { __typename: 'CheckRun', workflowName: 'CI', startedAt: '2026-12-07T11:00:00Z', status: 'COMPLETED', conclusion: '', ...check },
    ),
  })
}

const PASSING: Check[] = [
  { name: 'build', conclusion: 'SUCCESS' },
  { name: 'unit tests', conclusion: 'SUCCESS' },
  { name: 'docs', conclusion: 'SKIPPED' },
]
const RUNNING: Check[] = [
  { name: 'build', conclusion: 'SUCCESS' },
  { name: 'unit tests', status: 'IN_PROGRESS' },
  { name: 'e2e', status: 'QUEUED' },
]
const FAILING: Check[] = [
  { name: 'build', conclusion: 'SUCCESS' },
  { name: 'lint', conclusion: 'FAILURE' },
  { name: 'unit tests', status: 'IN_PROGRESS' },
]

const SURFACES = ['terminal', 'desktop'] as const

/** `git status --porcelain=v2 --branch` of a made-up repository. */
function porcelain(options: { head?: string; oid?: string; upstream?: string; ab?: [number, number]; lines?: string[] }): string {
  return [
    `# branch.oid ${options.oid ?? '1f3a9c2d7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a'}`,
    `# branch.head ${options.head ?? 'main'}`,
    ...(options.upstream === undefined ? [] : [`# branch.upstream ${options.upstream}`]),
    ...(options.ab === undefined ? [] : [`# branch.ab +${options.ab[0]} -${options.ab[1]}`]),
    ...(options.lines ?? []),
    '',
  ].join('\n')
}

const CHANGED = [
  '1 .M N... 100644 100644 100644 aaaaaaa bbbbbbb src/app.ts',
  '2 R. N... 100644 100644 100644 aaaaaaa bbbbbbb R100 src/new.ts\tsrc/old.ts',
  '? notes.txt',
]

type Answer = { exitCode: number; stdout?: string; stderr?: string } | 'missing'

/** The commands' answers, by program; the test changes them as it goes. */
type Answers = { git?: Answer; gh?: Answer }

/** Answers `$.process.run` from `answers`, recording each argv. */
function mockRun(on: On, answers: Answers) {
  const calls: { argv: string[]; cwd?: string }[] = []

  on('process.run', (_, e) => {
    calls.push({ argv: [...e.argv], cwd: e.init?.cwd })
    const answer = answers[e.argv[0] as keyof Answers]

    if (answer === undefined || answer === 'missing') {
      return { deny: `${e.argv[0]}: not found` }
    }

    return {
      value: {
        exitCode: answer.exitCode,
        stdout: answer.stdout ?? '',
        stderr: answer.stderr ?? '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })

  return {
    calls,
    git: () => calls.filter(call => call.argv[0] === 'git').length,
    gh: () => calls.filter(call => call.argv[0] === 'gh').length,
  }
}

/** A session in a made-up project folder, its clock held, its commands answered. */
async function start($: Engine, on: On, answers: Answers) {
  // gh, unless the test says otherwise: signed in, no pull request for the branch.
  if (!('gh' in answers)) {
    answers.gh = NO_PR
  }

  const clock = mock.clock(on, { now: NOW })
  const run = mockRun(on, answers)
  on('session.cwd', () => ({ value: '/work/demo' }))
  on('tool.call', () => ({ deny: 'not run in a test' }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await startSession($, on)
  await clock.settle()

  return { clock, run }
}

/** The glance's line on a surface, or undefined with none. */
async function glanceOn($: Engine, surface: (typeof SURFACES)[number]) {
  const ui = await $.ui.mount({ ...BAND, surface })
  const line = await ui.find({ type: 'Text', text: /⎇/ })
  await ui.unmount()

  return line
}

const clean: GitStatus = { branch: 'main', oid: '1f3a9c2d7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a', upstream: 'origin/main', ahead: 0, behind: 0, changed: 0 }

test('porcelain v2: clean, changed, ahead and behind, detached, no upstream, a first commit', () => {
  expect(parsePorcelain(porcelain({ upstream: 'origin/main', ab: [0, 0] }))).toEqual(clean)
  expect(gitGlance(clean)).toBe('⎇ main')

  const busy = parsePorcelain(porcelain({ upstream: 'origin/main', ab: [2, 1], lines: CHANGED }))
  expect(busy).toEqual({ ...clean, ahead: 2, behind: 1, changed: 3 })
  expect(gitGlance(busy)).toBe('⎇ main ●3 ↑2 ↓1')

  const detached = parsePorcelain(porcelain({ head: '(detached)', lines: ['u UU N... 100644 100644 100644 100644 a b c conflicted.ts'] }))
  expect(detached).toEqual({ ...clean, branch: null, upstream: null, changed: 1 })
  expect(gitGlance(detached)).toBe('⎇ (1f3a9c2) ●1')

  const local = parsePorcelain(porcelain({ head: 'feature/sakura-petals-falling-gently-forever' }))
  expect(local.upstream).toBe(null)
  expect(gitGlance(local)).toBe('⎇ feature/sakura-petals-f…')

  const first = parsePorcelain(porcelain({ oid: '(initial)', head: 'main', lines: ['? README.md'] }))
  expect(first).toEqual({ ...clean, oid: null, upstream: null, changed: 1 })

  // Windows line ends read the same.
  expect(parsePorcelain(porcelain({ upstream: 'origin/main', ab: [2, 0], lines: CHANGED }).replace(/\n/g, '\r\n'))).toEqual({ ...clean, ahead: 2, changed: 3 })
})

test('the hover line says it in words', () => {
  expect(gitHoverText(null)).toBe('')
  expect(gitHoverText({ isRepo: true, status: { ...clean, changed: 3, ahead: 2 }, pr: null })).toBe('main · 3 changed, 2 to push')
  expect(gitHoverText({ isRepo: true, status: clean, pr: null })).toBe('main · clean')
  expect(gitHoverText({ isRepo: true, status: { ...clean, upstream: null, behind: 0 }, pr: null })).toBe('main · clean, no upstream')
  expect(gitHoverText({ isRepo: true, status: { ...clean, branch: null, upstream: null, changed: 1, behind: 4 }, pr: null })).toBe(
    'detached at 1f3a9c2 · 1 changed, 4 to pull',
  )
})

test('at session start the branch shows in the glance, dim, from git in the session folder', async ($, on) => {
  const { run } = await start($, on, { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [2, 0], lines: CHANGED }) } })

  expect(run.calls[0]).toEqual({ argv: ['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch'], cwd: '/work/demo' })

  for (const surface of SURFACES) {
    const line = await glanceOn($, surface)
    expect(line?.text).toBe('⎇ main ●3 ↑2')
    expect(line?.props.dimColor).toBe(true)
  }
})

test('outside a repository, or without git, nothing shows and nothing is said', async ($, on) => {
  const answers: Answers = { git: { exitCode: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git' } }
  const { clock, run } = await start($, on, answers)

  for (const surface of SURFACES) {
    expect(await glanceOn($, surface)).toBe(undefined)
  }

  answers.git = 'missing'
  await clock.advance(GIT_EVERY_MS)
  expect(run.git()).toBe(2)

  for (const surface of SURFACES) {
    expect(await glanceOn($, surface)).toBe(undefined)
  }

  expect((await runCommand($, 'desk', 'git')).text).toBe('🌸 git · this folder isn’t in a git repository (or git isn’t installed)')
})

test('tools that may change files read once, a few seconds after the last of a burst', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 0] }) } }
  const { clock, run } = await start($, on, answers)
  expect(run.git()).toBe(1)

  answers.git = { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [1, 0], lines: CHANGED.slice(0, 1) }) }
  await $.tool.call({ tool: 'Edit', file_path: '/work/demo/src/app.ts', old_string: 'a', new_string: 'b' })
  await $.tool.call({ tool: 'Bash', command: 'npm run build' })
  await clock.advance(1_000)
  await $.tool.call({ tool: 'Write', file_path: '/work/demo/notes.txt', content: 'hi' })
  // A tool that reads only asks for nothing.
  await $.tool.call({ tool: 'Read', file_path: '/work/demo/src/app.ts' })
  expect(run.git()).toBe(1)

  await clock.advance(TOOL_SETTLE_MS)
  expect(run.git()).toBe(2)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main ●1 ↑1')

  // Quiet again: nothing more until the minute's read.
  await clock.advance(TOOL_SETTLE_MS * 3)
  expect(run.git()).toBe(2)
  await clock.advance(GIT_EVERY_MS)
  expect(run.git()).toBe(3)
})

test('a prompt and the main turn’s end read it again; a subagent’s turn does not', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 0] }) } }
  const { clock, run } = await start($, on, answers)

  await $.prompt.submit({ text: 'tidy the notes', wait: true, origin: { kind: 'composer' } })
  await clock.settle()
  expect(run.git()).toBe(2)

  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't-sub', agentId: 'a1', reason: 'answer' })
  await clock.settle()
  expect(run.git()).toBe(2)

  answers.git = { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 3] }) }
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't-main', reason: 'answer' })
  await clock.settle()
  expect(run.git()).toBe(3)
  expect((await glanceOn($, 'desktop'))?.text).toBe('⎇ main ↓3')
})

test('with git off, git is never asked and nothing shows', { options: { git: false } }, async ($, on) => {
  const { clock, run } = await start($, on, { git: { exitCode: 0, stdout: porcelain({ lines: CHANGED }) } })

  await $.tool.call({ tool: 'Bash', command: 'touch a' })
  await $.prompt.submit({ text: 'hello', wait: true, origin: { kind: 'composer' } })
  await clock.advance(GIT_EVERY_MS * 2)

  expect(run.git()).toBe(0)
  expect(await glanceOn($, 'terminal')).toBe(undefined)
  expect((await runCommand($, 'desk', 'git')).text).toBe('🌸 git is off: no git glance; /desk git on brings it back')
})

test('/desk git off turns it off; the next read takes the piece away', async ($, on) => {
  const { clock, run } = await start($, on, { git: { exitCode: 0, stdout: porcelain({ lines: CHANGED }) } })
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main ●3')

  expect((await runCommand($, 'desk', 'git off')).text?.startsWith('🌸 git off')).toBe(true)
  await clock.advance(GIT_EVERY_MS)
  expect(run.git()).toBe(1)
  expect(await glanceOn($, 'terminal')).toBe(undefined)

  // On again: back at the next read.
  await runCommand($, 'desk', 'git on')
  await clock.advance(GIT_EVERY_MS)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main ●3')
})

test('hovering shows the details line, with a button that drops a commit request in the prompt', async ($, on) => {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  await start($, on, { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [2, 0], lines: CHANGED }) } })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const line = await ui.find({ type: 'Text', text: /changed/ })
    expect(line?.text).toBe('main · 3 changed, 2 to push')
    expect(line?.props.dimColor).toBe(true)
    await ui.press({ key: 'commit' })
    await ui.unmount()
  }

  expect(filled).toEqual(['Commit these changes with a short, clear message.', 'Commit these changes with a short, clear message.'])
})

test('a clean tree has no commit button', async ($, on) => {
  await start($, on, { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 0] }) } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /clean/ }))?.text).toBe('main · clean')
  expect(await ui.find({ key: 'commit' })).toBe(undefined)
  await ui.unmount()
})

test('/desk git tells the whole status in a few lines, read afresh', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 0] }) } }
  const { run } = await start($, on, answers)

  answers.git = { exitCode: 0, stdout: porcelain({ head: 'feature/petals', upstream: 'origin/feature/petals', ab: [1, 2], lines: CHANGED }) }
  expect((await runCommand($, 'desk', 'git')).text).toBe(
    ['🌸 git · feature/petals → origin/feature/petals', '   3 files changed · 1 commit to push · 2 commits to pull', '   no open pull request'].join('\n'),
  )
  expect(run.git()).toBe(2)

  answers.git = { exitCode: 0, stdout: porcelain({ head: 'spike' }) }
  expect((await runCommand($, 'desk', 'git')).text).toBe(['🌸 git · spike · no upstream', '   nothing changed', '   no open pull request'].join('\n'))
})

// ------------------------------------------------------------------- checks

const CLEAN_MAIN = porcelain({ upstream: 'origin/main', ab: [0, 0] })

test('the checks answer: passed, running, failing, a rerun, a closed or unreadable answer', () => {
  const passing = parseChecks(prJson(PASSING))
  expect(passing).toEqual({ number: 12, passed: 3, running: 0, failed: [] })
  expect(passing === null ? '' : checksGlance(passing)).toBe('✓')

  const running = parseChecks(prJson([...RUNNING, { context: 'deploy/preview', state: 'PENDING' }]))
  expect(running).toEqual({ number: 12, passed: 1, running: 3, failed: [] })
  expect(running === null ? '' : checksGlance(running)).toBe('◌')

  const failing = parseChecks(prJson([...FAILING, { name: 'e2e', conclusion: 'TIMED_OUT' }, { context: 'ci/legacy', state: 'ERROR' }]))
  expect(failing).toEqual({ number: 12, passed: 1, running: 1, failed: ['lint', 'e2e', 'ci/legacy'] })
  expect(failing === null ? '' : checksGlance(failing)).toBe('✗3')

  // A check run again counts once, as its latest run.
  const rerun = parseChecks(
    prJson([
      { name: 'lint', conclusion: 'FAILURE', startedAt: '2026-12-07T10:00:00Z' },
      { name: 'lint', conclusion: 'SUCCESS', startedAt: '2026-12-07T11:30:00Z' },
    ]),
  )
  expect(rerun).toEqual({ number: 12, passed: 1, running: 0, failed: [] })

  expect(parseChecks(prJson(PASSING, 'MERGED'))).toBe(null)
  expect(parseChecks(prJson(PASSING, 'CLOSED'))).toBe(null)
  expect(parseChecks('not json')).toBe(null)

  const none: PrChecks = { number: 7, passed: 0, running: 0, failed: [] }
  expect(parseChecks(prJson([], 'OPEN', 7))).toEqual(none)
  expect(checksGlance(none)).toBe('')
  expect(checksText(none)).toBe('PR #7: no checks')
  expect(checksText({ number: 7, passed: 1, running: 0, failed: [] })).toBe('PR #7: its check passed')
  expect(checksText({ number: 7, passed: 4, running: 0, failed: [] })).toBe('PR #7: all 4 checks passed')
  expect(checksText({ number: 7, passed: 1, running: 2, failed: [] })).toBe('PR #7: 2 checks running')
  expect(checksText({ number: 7, passed: 1, running: 2, failed: ['lint'] })).toBe('PR #7: 1 check failing')
})

test('an open pull request’s checks show beside the branch, from gh in the session folder', async ($, on) => {
  const { run } = await start($, on, { git: { exitCode: 0, stdout: CLEAN_MAIN }, gh: { exitCode: 0, stdout: prJson(PASSING) } })

  expect(run.calls.find(call => call.argv[0] === 'gh')).toEqual({
    argv: ['gh', 'pr', 'view', '--json', 'number,state,statusCheckRollup'],
    cwd: '/work/demo',
  })
  expect(run.gh()).toBe(1)

  for (const surface of SURFACES) {
    expect((await glanceOn($, surface))?.text).toBe('⎇ main  ✓')
  }
})

test('while a pull request is open its checks are read every three minutes', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: CLEAN_MAIN }, gh: { exitCode: 0, stdout: prJson(RUNNING) } }
  const { clock, run } = await start($, on, answers)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main  ◌')

  answers.gh = { exitCode: 0, stdout: prJson(FAILING) }
  await clock.advance(CI_EVERY_MS - 1_000)
  expect(run.gh()).toBe(1)
  await clock.advance(1_000)
  expect(run.gh()).toBe(2)
  expect((await glanceOn($, 'desktop'))?.text).toBe('⎇ main  ✗1')

  // Merged: the mark goes, and the reads stop.
  answers.gh = { exitCode: 0, stdout: prJson(PASSING, 'MERGED') }
  await clock.advance(CI_EVERY_MS)
  expect(run.gh()).toBe(3)
  expect((await glanceOn($, 'desktop'))?.text).toBe('⎇ main')
  await clock.advance(CI_EVERY_MS * 3)
  expect(run.gh()).toBe(3)
})

test('with no pull request nothing shows, and only a turn’s end asks again, not too often', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: CLEAN_MAIN } }
  const { clock, run } = await start($, on, answers)
  expect(run.gh()).toBe(1)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main')

  await clock.advance(CI_EVERY_MS * 2)
  expect(run.gh()).toBe(1)

  answers.gh = { exitCode: 0, stdout: prJson(PASSING) }
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(2)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main  ✓')

  // Another turn's end right after: the last read stands.
  await clock.advance(CI_GAP_MS / 2)
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(2)
})

test('a new branch asks for its pull request at once', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: CLEAN_MAIN } }
  const { clock, run } = await start($, on, answers)
  expect(run.gh()).toBe(1)

  answers.git = { exitCode: 0, stdout: porcelain({ head: 'feature/petals', upstream: 'origin/feature/petals', ab: [0, 0] }) }
  answers.gh = { exitCode: 0, stdout: prJson(FAILING, 'OPEN', 31) }
  await $.prompt.submit({ text: 'what next', wait: true, origin: { kind: 'composer' } })
  await clock.settle()
  expect(run.gh()).toBe(2)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ feature/petals  ✗1')
})

test('without gh, or signed out, nothing shows, nothing is said, and gh rests', async ($, on) => {
  const answers: Answers = { git: { exitCode: 0, stdout: CLEAN_MAIN }, gh: 'missing' }
  const { clock, run } = await start($, on, answers)
  expect(run.gh()).toBe(1)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main')

  // Resting: a turn's end past the gap asks nothing.
  await clock.advance(CI_GAP_MS * 2)
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(1)

  // Rested: asked again; signed out now, so a longer rest.
  answers.gh = { exitCode: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' }
  await clock.advance(CI_EVERY_MS)
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(2)
  expect((await glanceOn($, 'desktop'))?.text).toBe('⎇ main')

  await clock.advance(CI_EVERY_MS + 1_000)
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't3', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(2)

  expect((await runCommand($, 'desk', 'git')).text).toBe(
    ['🌸 git · main → origin/main', '   nothing changed', '   checks: gh isn’t installed or signed in, or GitHub can’t be reached'].join('\n'),
  )
})

test('outside a repository, or on a detached head, gh is never asked', async ($, on) => {
  const answers: Answers = { git: { exitCode: 128, stderr: 'fatal: not a git repository' }, gh: { exitCode: 0, stdout: prJson(PASSING) } }
  const { clock, run } = await start($, on, answers)
  expect(run.gh()).toBe(0)

  answers.git = { exitCode: 0, stdout: porcelain({ head: '(detached)' }) }
  await clock.advance(GIT_EVERY_MS)
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(run.gh()).toBe(0)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ (1f3a9c2)')
})

test('with ci off, gh is never asked and only the branch shows', { options: { ci: false } }, async ($, on) => {
  const { clock, run } = await start($, on, { git: { exitCode: 0, stdout: CLEAN_MAIN }, gh: { exitCode: 0, stdout: prJson(FAILING) } })

  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(CI_EVERY_MS * 2)
  expect(run.gh()).toBe(0)
  expect((await glanceOn($, 'terminal'))?.text).toBe('⎇ main')
  expect((await runCommand($, 'desk', 'git')).text).toBe(['🌸 git · main → origin/main', '   nothing changed'].join('\n'))
})

test('with git off and ci on, the checks still show, alone', { options: { git: false } }, async ($, on) => {
  const { run } = await start($, on, { git: { exitCode: 0, stdout: CLEAN_MAIN }, gh: { exitCode: 0, stdout: prJson(PASSING) } })

  expect(run.git()).toBe(0)
  expect(run.gh()).toBe(1)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /✓/ }))?.text).toBe('✓')
  expect((await ui.find({ type: 'Text', text: /PR #12/ }))?.text).toBe('PR #12: all 3 checks passed')
  await ui.unmount()
})

test('hovering tells the checks too, with a button that asks to fix the failing one', async ($, on) => {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  await start($, on, {
    git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [2, 0], lines: CHANGED }) },
    gh: { exitCode: 0, stdout: prJson(FAILING) },
  })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /PR #12/ }))?.text).toBe('main · 3 changed, 2 to push · PR #12: 1 check failing')
    expect((await ui.find({ type: 'Text', text: /⎇/ }))?.text).toBe('⎇ main ●3 ↑2  ✗1')
    await ui.press({ key: 'fix-checks' })
    await ui.press({ key: 'commit' })
    await ui.unmount()
  }

  expect(filled).toEqual(['Fix the failing check on PR #12: lint.', COMMIT_REQUEST, 'Fix the failing check on PR #12: lint.', COMMIT_REQUEST])
})

test('/desk git names the pull request and each failing check', async ($, on) => {
  await start($, on, {
    git: { exitCode: 0, stdout: porcelain({ upstream: 'origin/main', ab: [0, 0], lines: CHANGED.slice(0, 1) }) },
    gh: { exitCode: 0, stdout: prJson([...FAILING, { name: 'e2e', conclusion: 'FAILURE' }]) },
  })

  expect((await runCommand($, 'desk', 'git')).text).toBe(
    ['🌸 git · main → origin/main', '   1 file changed', '   PR #12 · checks: 2 failing, 1 running, 1 passed', '   failing: lint, e2e'].join('\n'),
  )
})

test('the hover line reads the same with git and checks together', () => {
  expect(gitHoverText({ isRepo: true, status: { ...clean, changed: 3, ahead: 2 }, pr: { number: 12, passed: 3, running: 0, failed: ['lint'] } })).toBe(
    'main · 3 changed, 2 to push · PR #12: 1 check failing',
  )
  expect(gitHoverText({ isRepo: false, status: null, pr: { number: 12, passed: 0, running: 2, failed: [] } })).toBe('PR #12: 2 checks running')
})
