import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode, Timer } from 'claude-code'

import type { InputOf } from './core'
import { setPart, settingsNow } from './core'

// What Claude is doing, while a reply of the main conversation runs: the tool
// at work in plain words, then how long the reply has taken
// (`· editing scene.ts 24s`). A subagent's turns and tools carry its `agentId`
// and are left out: while one works, the main loop's Agent call reads
// "waiting on helpers" (their count is its own piece, helpers.ts). The piece
// is written at event time, and the time in
// it on a timer at most every 5 seconds (10 past the first minute), never
// while drawing. Gone when the reply completes.

/** One reply of the main conversation, while it runs. */
type Turn = {
  turnId: string
  startedAt: number
  /** What the piece says now, without the time. */
  label: string
  /** The tool calls running now, oldest first. */
  running: { id: string; label: string; isAgent: boolean }[]
  /** Read calls in a row this reply (another tool ends the run). */
  reads: number
  /** When the last tool ended with none left running; null while one runs. */
  idleSince: number | null
  /** The last few things this reply did, oldest first, for the hover. */
  recent: string[]
}

const activity = atom({ plugin: 'sakura-desk', key: 'activity' } as const, null, { shape: 'activity-1' })

/** How often the timer looks; the piece's time is written at most this often. */
export const TICK_MS = 5_000
/** Past the first minute, the time is written at most this often. */
export const SLOW_TICK_MS = 10_000
/** With no tool running this long, the piece says "thinking". */
export const THINKING_AFTER_MS = 3_000
/** How many of the reply's steps the hover lists. */
const RECENT = 4
/** The longest a label may be before it is cut. */
const LABEL_MAX = 28

let ticker: Timer | undefined
/** The label last written and when, this load: the timer writes no faster than its rate. */
let lastLabel: string | undefined
let lastWriteAt = 0

// ------------------------------------------------------------------ words

/** A reply's elapsed time: `8s`, `1m 12s`, then minutes only from 10m. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))

  if (seconds < 60) {
    return `${seconds}s`
  }

  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60

  return minutes >= 10 || rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`
}

/** The glance's piece: `· <label> <time>`, the time left off in the first second. */
export function pieceText(label: string, elapsedMs: number): string {
  return elapsedMs < 1000 ? `· ${label}` : `· ${label} ${formatElapsed(elapsedMs)}`
}

/** A path's last part: `src/scene.ts` → `scene.ts`. */
export function baseName(path: unknown): string | undefined {
  if (typeof path !== 'string') {
    return undefined
  }

  return path.split(/[\\/]/).filter(part => part !== '').pop()
}

/** Cuts a label to fit, at a word where it can. */
function cut(label: string): string {
  if (label.length <= LABEL_MAX) {
    return label
  }

  const head = label.slice(0, LABEL_MAX - 1)
  const space = head.lastIndexOf(' ')

  return `${space > LABEL_MAX / 2 ? head.slice(0, space) : head}…`
}

/** Verbs a command's description may start with, which then read as `-ing`. */
const VERBS = new Set([
  'add', 'apply', 'build', 'bump', 'check', 'checkout', 'clean', 'clone', 'close', 'commit', 'compare', 'compile',
  'confirm', 'convert', 'copy', 'count', 'create', 'debug', 'delete', 'deploy', 'describe', 'diff', 'display',
  'download', 'dump', 'edit', 'execute', 'export', 'extract', 'fetch', 'find', 'fix', 'format', 'generate', 'get',
  'import', 'inspect', 'install', 'kill', 'launch', 'lint', 'list', 'load', 'look', 'make', 'measure', 'merge', 'move',
  'open', 'package', 'parse', 'preview', 'print', 'probe', 'publish', 'pull', 'push', 'query', 'read', 'rebase',
  'rebuild', 'refresh', 'remove', 'rename', 'render', 'replace', 'rerun', 'reset', 'resolve', 'restart', 'restore',
  'revert', 'review', 'run', 'save', 'scan', 'search', 'set', 'show', 'sort', 'split', 'squash', 'stage', 'start',
  'stop', 'switch', 'sync', 'tag', 'test', 'tidy', 'touch', 'trace', 'try', 'type-check', 'typecheck', 'uninstall',
  'unpack', 'unstage', 'unzip', 'update', 'upgrade', 'upload', 'use', 'validate', 'verify', 'view', 'wait', 'watch',
  'write', 'zip',
])

/** Verbs whose `-ing` doubles the last letter. */
const DOUBLED: Record<string, string> = {
  commit: 'committing',
  get: 'getting',
  rerun: 'rerunning',
  run: 'running',
  set: 'setting',
  stop: 'stopping',
  tag: 'tagging',
  unzip: 'unzipping',
  zip: 'zipping',
}

export function gerund(verb: string): string {
  const word = verb.toLowerCase()

  if (DOUBLED[word] !== undefined) {
    return DOUBLED[word]
  }

  if (word.endsWith('ie')) {
    return `${word.slice(0, -2)}ying`
  }

  if (word.endsWith('e') && !word.endsWith('ee')) {
    return `${word.slice(0, -1)}ing`
  }

  return `${word}ing`
}

/** Small words a cut-short description shouldn't end on. */
const TRAILING = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'versus', 'vs', 'with'])

/** A Bash call's description, in a few words: `Run the test suite` → `running the test suite`. */
export function describeCommand(description: string): string | undefined {
  const words = description
    .trim()
    .replace(/[.:;,]+$/, '')
    .split(/\s+/)
    .filter(word => word !== '')
    .slice(0, 4)

  const first = words[0]

  if (first === undefined) {
    return undefined
  }

  words[0] = VERBS.has(first.toLowerCase()) ? gerund(first) : `${first.charAt(0).toLowerCase()}${first.slice(1)}`

  while (words.length > 1 && TRAILING.has((words[words.length - 1] ?? '').toLowerCase())) {
    words.pop()
  }

  return words.join(' ').replace(/[.:;,]+$/, '')
}

/** What leads a command that isn't what it runs. */
const PREFIXES = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec'])

/** A command's first word, past `cd …&&`, variables and `sudo`: `cd x && npm test` → `npm`. */
export function commandWord(command: string): string | undefined {
  for (const segment of command.split(/&&|\|\||;|\n/)) {
    const tokens = segment
      .trim()
      .split(/\s+/)
      .map(token => token.replace(/^["']|["']$/g, ''))
      .filter(token => token !== '' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token) && !PREFIXES.has(token))
    const first = tokens[0]

    if (first === undefined || first === 'cd' || first === 'pushd' || first === 'set') {
      continue
    }

    return baseName(first)
  }

  return undefined
}

/** An MCP server's name as a person knows it: `claude_ai_Gmail` → `Gmail`. */
export function serverName(tool: string): string {
  const server = tool.split('__')[1] ?? ''

  if (server === '' || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(server)) {
    return 'a connector'
  }

  const plain = server.startsWith('claude_ai_')
    ? server.slice('claude_ai_'.length)
    : server.startsWith('plugin_')
      ? (server.split('_').pop() ?? server)
      : server

  return plain.replace(/_/g, ' ')
}

export function isAgentTool(tool: string): boolean {
  return tool === 'Agent' || tool === 'Task'
}

/** Helpers at work in this reply: their count is the glance's own piece (helpers.ts), so not here. */
export function helpersLabel(count: number): string {
  void count

  return 'waiting on helpers'
}

/** What a run of Read calls says: the file alone, then how many. */
export function readingLabel(reads: number, path: unknown): string {
  return reads <= 1 ? `reading ${baseName(path) ?? 'a file'}` : `reading ${reads} files`
}

/**
 * The plain words for a tool at work, but for Read and Agent, whose words
 * count (see readingLabel and helpersLabel).
 */
export function toolLabel(tool: string, args: Readonly<Record<string, unknown>>): string {
  if (tool.startsWith('mcp__')) {
    return cut(`using ${serverName(tool)}`)
  }

  switch (tool) {
    case 'Bash':
    case 'PowerShell': {
      const described = typeof args.description === 'string' ? describeCommand(args.description) : undefined
      const word = typeof args.command === 'string' ? commandWord(args.command) : undefined

      return cut(described ?? (word === undefined ? 'running a command' : `running ${word}`))
    }
    case 'Edit':
    case 'MultiEdit':
      return cut(`editing ${baseName(args.file_path) ?? 'a file'}`)
    case 'NotebookEdit':
      return cut(`editing ${baseName(args.notebook_path) ?? 'a notebook'}`)
    case 'Write':
      return cut(`writing ${baseName(args.file_path) ?? 'a file'}`)
    case 'Read':
      return cut(readingLabel(1, args.file_path))
    case 'Grep':
    case 'Glob':
      return 'searching'
    case 'WebSearch':
      return 'searching the web'
    case 'WebFetch':
      return 'reading the web'
    case 'TodoWrite':
    case 'ExitPlanMode':
      return 'planning'
    case 'AskUserQuestion':
      return 'asking you'
    case 'Skill':
      return 'using a skill'
    case 'ToolSearch':
      return 'finding tools'
    default:
      return isAgentTool(tool) ? helpersLabel(1) : cut(`using ${tool}`)
  }
}

// ------------------------------------------------------------------ state

function turnStarted(turnId: string, now: number): Turn {
  return { turnId, startedAt: now, label: 'thinking', running: [], reads: 0, idleSince: null, recent: [] }
}

/** The reply once a tool has started: its words, the Read run, the running list. */
export function withToolStarted(turn: Turn, id: string, tool: string, args: Readonly<Record<string, unknown>>): Turn {
  const isAgent = isAgentTool(tool)
  const isRead = tool === 'Read'
  const reads = isRead ? turn.reads + 1 : 0
  const agents = turn.running.filter(one => one.isAgent).length + (isAgent ? 1 : 0)
  const label = isRead ? cut(readingLabel(reads, args.file_path)) : isAgent ? helpersLabel(agents) : toolLabel(tool, args)
  // A run of reads, or helpers side by side, is one step of the reply.
  const isSameStep = (isRead && turn.reads > 0) || (isAgent && agents > 1)
  const last = turn.recent[turn.recent.length - 1]
  const recent =
    isSameStep && last !== undefined
      ? [...turn.recent.slice(0, -1), label]
      : last === label
        ? turn.recent
        : [...turn.recent, label].slice(-RECENT)

  return { ...turn, label, reads, running: [...turn.running, { id, label, isAgent }], idleSince: null, recent }
}

/** The reply once a tool has ended: the latest still running speaks, else the words stay. */
export function withToolEnded(turn: Turn, id: string, now: number): Turn {
  const running = turn.running.filter(one => one.id !== id)

  if (running.length === turn.running.length) {
    return turn
  }

  const top = running[running.length - 1]
  const agents = running.filter(one => one.isAgent).length
  const label = top === undefined ? turn.label : top.isAgent ? helpersLabel(agents) : top.label

  return { ...turn, label, running, idleSince: running.length === 0 ? now : null }
}

// ------------------------------------------------------------------ writing

/**
 * The piece's writes, one after another: tools that start side by side would
 * otherwise race, and an older label could land last.
 */
let writing: Promise<void> = Promise.resolve()

function queued(work: () => Promise<void>): Promise<void> {
  const done = writing.then(work, work)
  writing = done.catch(() => undefined)

  return done
}

/**
 * Writes the piece from the reply as it stands: at once when its words
 * change, else (the time alone) no faster than the timer's rate.
 */
function showPiece($: EngineInterface, now: number): Promise<void> {
  return queued(() => writePiece($, now))
}

async function writePiece($: EngineInterface, now: number): Promise<void> {
  const turn = await read($, activity)

  if (turn === null) {
    return
  }

  const elapsed = now - turn.startedAt
  const gap = elapsed < 60_000 ? TICK_MS : SLOW_TICK_MS

  if (turn.label === lastLabel && now - lastWriteAt < gap - 500) {
    return
  }

  lastLabel = turn.label
  lastWriteAt = now
  await setPart($, 'activity', pieceText(turn.label, elapsed))
}

/** Takes the piece away, after any write already on its way. */
function hidePiece($: EngineInterface): Promise<void> {
  return queued(() => setPart($, 'activity', null))
}

function startTicker($: EngineInterface): void {
  if (ticker === undefined) {
    ticker = $.clock.every(TICK_MS, () => {
      void tick($)
    })
  }
}

function stopTicker(): void {
  ticker?.cancel()
  ticker = undefined
}

/** The timer: the time moves on, and after a quiet spell between tools, "thinking". */
async function tick($: EngineInterface): Promise<void> {
  if (!settingsNow().activity) {
    await clearPiece($)

    return
  }

  const turn = await read($, activity)

  if (turn === null) {
    stopTicker()

    return
  }

  const now = await $.clock.now()
  const isQuiet = turn.running.length === 0 && turn.idleSince !== null && now - turn.idleSince >= THINKING_AFTER_MS

  if (isQuiet && turn.label !== 'thinking') {
    await update($, activity, now_ =>
      now_ === null || now_.turnId !== turn.turnId || now_.running.length > 0 ? now_ : { ...now_, label: 'thinking' },
    )
  }

  await showPiece($, now)
}

/** A reply ended or the piece turned off: the piece goes, and the timer stops. */
async function clearPiece($: EngineInterface): Promise<void> {
  stopTicker()
  lastLabel = undefined
  await update($, activity, () => null)
  await hidePiece($)
}

// ------------------------------------------------------------------ the hub's calls

/** On (re)load: a reply still running carries on with its timer; with the piece off, it goes. */
export async function activitySessionStart($: EngineInterface): Promise<void> {
  if (!settingsNow().activity) {
    await clearPiece($)

    return
  }

  if ((await read($, activity)) !== null) {
    startTicker($)
  }
}

export async function activityTurnStart($: EngineInterface, e: InputOf<'turn.start'>): Promise<void> {
  // A subagent's or teammate's turn: its spawner's Agent call speaks for it.
  if (e.agentId !== undefined) {
    return
  }

  if (!settingsNow().activity) {
    await clearPiece($)

    return
  }

  const now = await $.clock.now()
  const turn = turnStarted(e.turnId, now)

  lastLabel = undefined
  await update($, activity, () => turn)
  await showPiece($, now)
  startTicker($)
}

export async function activityTurnComplete($: EngineInterface, e: InputOf<'turn.complete'>): Promise<void> {
  if (e.agentId !== undefined) {
    return
  }

  await clearPiece($)
}

export async function activityToolStart($: EngineInterface, e: InputOf<'tool.call'>): Promise<void> {
  if (e.agentId !== undefined || !settingsNow().activity || (await read($, activity)) === null) {
    return
  }

  const args = e as unknown as Readonly<Record<string, unknown>>
  const turn = await update($, activity, now_ =>
    now_ === null ? null : withToolStarted(now_, e.tool_use_id, e.tool, args),
  )

  if (turn !== null) {
    await showPiece($, await $.clock.now())
    // After a reload mid-reply, the timer starts again here.
    startTicker($)
  }
}

export async function activityToolEnd($: EngineInterface, e: InputOf<'tool.call'>): Promise<void> {
  if (e.agentId !== undefined || !settingsNow().activity || (await read($, activity)) === null) {
    return
  }

  const now = await $.clock.now()
  const turn = await update($, activity, now_ => (now_ === null ? null : withToolEnded(now_, e.tool_use_id, now)))

  if (turn !== null) {
    await showPiece($, now)
  }
}

/** On hover: what this reply has done so far, dim; nothing before its second step. */
export async function activityHover($: EngineInterface, e: RenderInput<'AbovePrompt'>, lead: string): Promise<RenderNode | null> {
  const turn = settingsNow().activity ? await read($, activity) : null

  if (turn === null || turn.recent.length < 2) {
    return null
  }

  const { Text } = $.ui.resolve(e)

  return (
    <Text key="activity-recent" dimColor wrap="truncate-end">
      {`${lead}this reply: ${turn.recent.join(' · ')}`}
    </Text>
  )
}
