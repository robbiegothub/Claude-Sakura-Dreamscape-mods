import { expect, mock, test } from 'claude-code/testing'

import {
  commandWord,
  describeCommand,
  formatElapsed,
  pieceText,
  serverName,
  toolLabel,
} from '../hooks/activity'
import { CHIME_ASSET, CHIME_DELAY_MS } from '../hooks/chime'

import type { Engine, On } from './kit'
import { BAND, NOW, startSession } from './kit'

// What Claude is doing: the piece's words per tool, its time, how often it is
// written, and that it goes when the reply completes; and the done chime.

/** A session with a mocked clock, turns answered, sounds heard, and each tool call held until let go. */
async function desk($: Engine, on: On) {
  const clock = mock.clock(on, { now: NOW })
  const held: (() => void)[] = []
  const played: unknown[] = []
  let glanceWrites = 0

  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  // A subagent's calls finish at once; the main loop's wait to be let go.
  on('tool.call', async (_, e) => {
    if (e.agentId === undefined) {
      await new Promise<void>(resolve => held.push(resolve))
    }

    return { result: {} }
  })
  on('audio.play', (_, e) => {
    played.push(e.clip)

    return { value: undefined }
  })
  on('state.set', (_, e, next) => {
    if (e.plugin === 'sakura-desk' && e.key === 'glance') {
      glanceWrites += 1
    }

    return next(e)
  })
  await startSession($, on)

  return {
    clock,
    /** Lets the oldest held tool call finish. */
    release: () => held.shift()?.(),
    writes: () => glanceWrites,
    /** The clips played so far. */
    played: () => played,
  }
}

/** The glance's line as the strip draws it now; undefined when nothing shows. */
async function glanceLine($: Engine): Promise<string | undefined> {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const line = await ui.find({ type: 'Text', text: /^·/ })
  await ui.unmount()

  return line?.text
}

function complete($: Engine, durationMs: number, agentId?: string) {
  return $.turn.complete({ answer: 'done', durationMs, isAborted: false, turnId: 't1', reason: 'answer', agentId })
}

test('each tool in plain words', () => {
  expect(toolLabel('Bash', { command: 'npm test', description: 'Run the test suite' })).toBe('running the test suite')
  expect(toolLabel('Bash', { command: 'git status', description: 'Show working tree status' })).toBe(
    'showing working tree status',
  )
  expect(toolLabel('Bash', { command: 'cd sakura && FOO=1 npm test' })).toBe('running npm')
  expect(toolLabel('Bash', { command: '' })).toBe('running a command')
  expect(toolLabel('Edit', { file_path: 'C:\\work\\src\\scene.ts' })).toBe('editing scene.ts')
  expect(toolLabel('Write', { file_path: '/work/notes.md' })).toBe('writing notes.md')
  expect(toolLabel('Read', { file_path: '/work/core.ts' })).toBe('reading core.ts')
  expect(toolLabel('Grep', { pattern: 'x' })).toBe('searching')
  expect(toolLabel('Glob', { pattern: '*.ts' })).toBe('searching')
  expect(toolLabel('Agent', { prompt: 'x' })).toBe('a helper is working')
  expect(toolLabel('mcp__claude_ai_Gmail__create_draft', {})).toBe('using Gmail')
  expect(toolLabel('mcp__github__get_issue', {})).toBe('using github')
  expect(toolLabel('Bash', { command: 'x', description: 'Check that the worktree tip matches main and is clean' })).toBe(
    'checking that the worktree',
  )
})

test('a description reads as what is happening; a command by its first word', () => {
  expect(describeCommand('Make the chime')).toBe('making the chime')
  expect(describeCommand('Stage the activity files for')).toBe('staging the activity files')
  expect(describeCommand('git status')).toBe('git status')
  expect(describeCommand('   ')).toBe(undefined)
  expect(commandWord('sudo /usr/bin/git log')).toBe('git')
  expect(commandWord('cd /x; pnpm run build')).toBe('pnpm')
  expect(serverName('mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__read')).toBe('a connector')
  expect(serverName('mcp__plugin_figma_figma__get')).toBe('figma')
})

test('the time: whole seconds, then minutes and seconds, then minutes alone from ten', () => {
  expect(formatElapsed(800)).toBe('0s')
  expect(formatElapsed(8_400)).toBe('8s')
  expect(formatElapsed(59_999)).toBe('59s')
  expect(formatElapsed(60_000)).toBe('1m')
  expect(formatElapsed(72_000)).toBe('1m 12s')
  expect(formatElapsed(599_000)).toBe('9m 59s')
  expect(formatElapsed(634_000)).toBe('10m')
  expect(pieceText('thinking', 400)).toBe('· thinking')
  expect(pieceText('running tests', 72_000)).toBe('· running tests 1m 12s')
})

test('a reply shows what it is doing, then its time, and the piece goes when it completes', async ($, on) => {
  const { clock, release } = await desk($, on)

  await $.turn.start({ text: 'fix it', turnId: 't1' })
  expect(await glanceLine($)).toBe('· thinking')

  await clock.advance(24_000)
  const edit = $.tool.call({ tool: 'Edit', file_path: '/w/scene.ts', old_string: 'a', new_string: 'b' })
  await clock.settle()
  expect(await glanceLine($)).toBe('· editing scene.ts 24s')

  // The timer's next look moves the time on.
  await clock.advance(6_000)
  expect(await glanceLine($)).toBe('· editing scene.ts 30s')

  release()
  await edit
  // The words stay a moment past the tool, then the reply is thinking again.
  expect(await glanceLine($)).toBe('· editing scene.ts 30s')
  await clock.advance(5_000)
  expect(await glanceLine($)).toBe('· thinking 35s')

  await complete($, 35_000)
  expect(await glanceLine($)).toBe(undefined)
})

test('reads in a row count up; helpers too', async ($, on) => {
  const { clock, release } = await desk($, on)

  await $.turn.start({ text: 'look', turnId: 't1' })
  await clock.advance(2_000)
  const reads = [
    $.tool.call({ tool: 'Read', file_path: '/w/a.ts' }),
    $.tool.call({ tool: 'Read', file_path: '/w/b.ts' }),
    $.tool.call({ tool: 'Read', file_path: '/w/c.ts' }),
  ]
  await clock.settle()
  expect(await glanceLine($)).toBe('· reading 3 files 2s')
  release()
  release()
  release()
  await Promise.all(reads)

  const helpers = [
    $.tool.call({ tool: 'Agent', prompt: 'one', description: 'one', subagent_type: 'Explore' }),
    $.tool.call({ tool: 'Agent', prompt: 'two', description: 'two', subagent_type: 'Explore' }),
  ]
  await clock.settle()
  expect(await glanceLine($)).toBe('· 2 helpers are working 2s')
  release()
  await clock.settle()
  expect(await glanceLine($)).toBe('· a helper is working 2s')

  // On hover: what the reply has done so far, each run of steps once.
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const recent = await ui.find({ type: 'Text', text: /^this reply/ })
  expect(recent?.text).toBe('this reply: reading 3 files · 2 helpers are working')
  expect(recent?.props.dimColor).toBe(true)
  await ui.unmount()

  release()
  await Promise.all(helpers)
  await complete($, 2_000)
})

test('a subagent’s turns and tools leave the piece alone', async ($, on) => {
  const { clock, release } = await desk($, on)

  // A subagent's turn alone shows nothing.
  await $.turn.start({ text: 'look around', turnId: 's1', agentId: 'a1' })
  expect(await glanceLine($)).toBe(undefined)
  await $.turn.complete({ answer: '', durationMs: 90_000, isAborted: false, turnId: 's1', reason: 'answer', agentId: 'a1' })

  // Inside a main reply, a subagent's tool and its turn's end change nothing.
  await $.turn.start({ text: 'go', turnId: 't1' })
  await clock.advance(3_000)
  const helper = $.tool.call({ tool: 'Agent', prompt: 'p', description: 'd', subagent_type: 'Explore' })
  await clock.settle()
  await $.tool.call({ tool: 'Bash', command: 'ls', description: 'List files', agentId: 'a1' })
  expect(await glanceLine($)).toBe('· a helper is working 3s')
  await $.turn.complete({ answer: '', durationMs: 1_000, isAborted: false, turnId: 's2', reason: 'answer', agentId: 'a1' })
  expect(await glanceLine($)).toBe('· a helper is working 3s')
  release()
  await helper
  await complete($, 3_000)
  expect(await glanceLine($)).toBe(undefined)
})

test('the time is written no more than every 5 seconds, every 10 past a minute, and stops with the reply', async ($, on) => {
  const { clock, writes } = await desk($, on)

  await $.turn.start({ text: 'think', turnId: 't1' })
  const atStart = writes()

  // The first minute: one write per 5 seconds (5s … 55s).
  for (let second = 0; second < 60; second += 1) {
    await clock.advance(1_000)
  }
  expect(writes() - atStart).toBe(11)

  // The next minute: one per 10 seconds (1m 5s … 1m 55s).
  const atMinute = writes()
  for (let second = 0; second < 60; second += 1) {
    await clock.advance(1_000)
  }
  expect(writes() - atMinute).toBe(6)
  expect(await glanceLine($)).toBe('· thinking 1m 55s')

  await complete($, 120_000)
  const atEnd = writes()
  await clock.advance(60_000)
  expect(writes()).toBe(atEnd)
})

test('with the activity setting off, nothing shows and no timer writes', { options: { activity: false } }, async ($, on) => {
  const { clock, release, writes } = await desk($, on)

  await $.turn.start({ text: 'go', turnId: 't1' })
  const call = $.tool.call({ tool: 'Read', file_path: '/w/a.ts' })
  await clock.settle()
  release()
  await call
  await clock.advance(60_000)
  expect(await glanceLine($)).toBe(undefined)
  expect(writes()).toBe(0)
  await complete($, 60_000)
})

test('a long reply done rings one soft chime, a moment after its end', async ($, on) => {
  const { clock, played } = await desk($, on)

  await $.turn.start({ text: 'build it', turnId: 't1' })
  await clock.advance(75_000)
  await complete($, 75_000)
  expect(played()).toEqual([])
  await clock.advance(CHIME_DELAY_MS)
  expect(played()).toEqual([{ asset: CHIME_ASSET }])
  await clock.advance(60_000)
  expect(played().length).toBe(1)
})

test('no chime for a short reply, a subagent’s, or one interrupted or failed', async ($, on) => {
  const { clock, played } = await desk($, on)

  await complete($, 59_000)
  await complete($, 90_000, 'a1')
  await $.turn.complete({ answer: '', durationMs: 90_000, isAborted: true, turnId: 't2', reason: 'aborted' })
  await $.turn.complete({ answer: '', durationMs: 90_000, isAborted: false, turnId: 't3', reason: 'error' })
  await clock.advance(10_000)
  expect(played()).toEqual([])
})

test('with the chime off, no sound', { options: { chime: false } }, async ($, on) => {
  const { clock, played } = await desk($, on)

  await complete($, 120_000)
  await clock.advance(10_000)
  expect(played()).toEqual([])
})

test('the chime keeps to its own setting: on with the activity piece off', { options: { activity: false } }, async ($, on) => {
  const { clock, played } = await desk($, on)

  await complete($, 120_000)
  await clock.advance(CHIME_DELAY_MS)
  expect(played()).toEqual([{ asset: CHIME_ASSET }])
})
