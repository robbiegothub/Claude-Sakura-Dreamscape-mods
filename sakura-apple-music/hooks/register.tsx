import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register, RenderInput } from 'claude-code'

import type { Playback } from '../types'

import { BRIDGE } from './bridge'
import { WINDOWS_ARGV } from './bridge-windows'
import {
  argvOf,
  fitWords,
  HELP,
  isNewSong,
  lineOf,
  parseAnswer,
  parseQuick,
  readingOf,
  STRIP_COLUMNS,
  TOOL_DESCRIPTION,
  TOOL_SCHEMA,
  waitOf,
  WINDOWS_ONLY,
  WINDOWS_TOOL_DESCRIPTION,
  windowsAsk,
} from './music'
import type { Answer } from './music'

const TOOL = 'apple_music'
const CLOSED: Playback = { status: 'closed' }

const song = atom({ plugin: 'sakura-apple-music', key: 'song' } as const, null, { shape: 'song-1' })
const playback = atom({ plugin: 'sakura-apple-music', key: 'playback' } as const, CLOSED, { shape: 'playback-1' })
// The sakura-hanami strip, when that mod runs: the song joins its row.
const sakuraReadings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})

type Settings = { band: boolean; joinStrip: boolean }

const settingsOf = (options: PluginOptions | undefined): Settings => ({
  band: options?.band !== false,
  joinStrip: options?.joinStrip !== false,
})

// Where the mod runs: the Music app's scripting on a Mac, the system's media
// controls on Windows, and nothing to ask anywhere else.
let os: 'mac' | 'windows' | null = null
let timer: { cancel: () => void } | undefined
/** Whether the song has drawn in the sakura-hanami strip yet, this load. */
let hasJoined = false

/**
 * Asks the Music app one thing. No sign-in and nothing stored: macOS asks the
 * person once whether this app may control Music, and keeps the answer.
 */
async function ask($: EngineInterface, argv: readonly string[]): Promise<Answer | null> {
  try {
    if (os === 'windows') {
      const words = windowsAsk(argv)

      if (words === null) {
        return { running: true, error: WINDOWS_ONLY }
      }

      return parseAnswer((await $.process.run(WINDOWS_ARGV, { stdin: words, timeoutMs: 20_000 })).stdout)
    }

    const done = await $.process.run(['osascript', '-l', 'JavaScript', '-e', BRIDGE, ...argv], { timeoutMs: 20_000 })

    return parseAnswer(done.stdout)
  } catch {
    return null
  }
}

/** Keeps what an answer says of the song and the app; the scene hears only a real change. */
async function keep($: EngineInterface, answer: Answer | null): Promise<Playback> {
  const next =
    answer === null
      ? { song: null, playback: { status: 'problem', detail: 'the Music app did not answer' } as Playback }
      : readingOf(answer, await $.clock.now())

  if (isNewSong(await read($, song), next.song)) {
    await update($, song, () => next.song)
  }

  const last = await read($, playback)

  if (last.status !== next.playback.status || last.volume !== next.playback.volume || last.favorited !== next.playback.favorited) {
    await update($, playback, () => next.playback)
  }

  return next.playback
}

function schedule($: EngineInterface, ms: number): void {
  timer?.cancel()
  timer = $.clock.after(ms, () => {
    void look($)
  })
}

async function look($: EngineInterface): Promise<void> {
  schedule($, waitOf((await keep($, await ask($, ['status']))).status))
}

/** Does one thing in the Music app, and takes the song from its answer when it gives one. */
async function act($: EngineInterface, argv: readonly string[]): Promise<Answer | null> {
  const answer = await ask($, argv)

  if (answer === null || answer.state !== undefined || !answer.running) {
    schedule($, waitOf((await keep($, answer)).status))
  } else {
    // A list, or the app just opened: the song is as it was; look again soon.
    schedule($, 2_000)
  }

  return answer
}

const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

async function statusOf($: EngineInterface): Promise<string> {
  const answer = await ask($, ['status'])
  const pb = await keep($, answer)
  const now = await read($, song)

  if (now === null && os === 'windows') {
    const seen = Array.isArray(answer?.sources) ? answer.sources.join(', ') : ''

    return pb.status === 'problem'
      ? `♫ ${pb.detail}.`
      : pb.status === 'closed'
        ? `♫ Windows has no Apple Music song in its media controls. Players it has there now: ${seen === '' ? 'none' : seen}.`
        : '♫ The Apple Music app is open with no song loaded.'
  }

  if (now === null) {
    return pb.status === 'closed'
      ? '♫ The Music app is closed. /am open opens it.'
      : pb.status === 'problem'
        ? `♫ ${pb.detail}. If macOS asked whether Claude may control Music, allow it in System Settings → Privacy & Security → Automation.`
        : '♫ The Music app is open with no song loaded.'
  }

  return [
    `♫ ${lineOf(now)}`,
    '',
    `place     ${clock(now.progressMs)} of ${clock(now.durationMs)}`,
    ...(os === 'windows' ? [] : [`favorite  ${pb.favorited === true ? 'yes ♥' : 'no'}`, `volume    ${pb.volume ?? '?'}%`]),
    '',
    '/am help lists the words.',
  ].join('\n')
}

/**
 * The song for the band, on its own row or in sakura's strip, and on hover
 * back, pause, skip and the heart. Null with no song loaded.
 */
async function part($: EngineInterface, e: RenderInput<'AbovePrompt'>, isJoined: boolean) {
  const now = await read($, song)
  const pb = await read($, playback)

  if (now === null) {
    return null
  }

  const { Box, Button, Text } = $.ui.resolve(e)
  const lead = isJoined ? ' │ ♫ ' : '♫ '
  const room = e.props.bodyColumns - lead.length - (isJoined ? STRIP_COLUMNS : 0)
  const words = fitWords(`${lineOf(now)}${pb.favorited === true ? ' ♥' : ''}`, room)
  const press = (argv: readonly string[]) => async () => {
    await act($, argv)
  }

  // The controls open on a line of their own just above the song, as
  // sakura-spotify's do: the song stays under the pointer as the band grows.
  return (
    <Box key="music" flexDirection="column" flexGrow={1}>
      <Box display="none" hover={{ display: 'flex' }} flexDirection="column" paddingTop="md">
        <Box key="controls" flexDirection="row">
          <Text dimColor>{' '.repeat(lead.length)}</Text>
          <Button key="previous" plain label="⏮" onPress={press(['previous'])} />
          <Text> </Text>
          <Button key="toggle" plain label={now.isPlaying ? '⏸' : '▶'} onPress={press([now.isPlaying ? 'pause' : 'play'])} />
          <Text> </Text>
          <Button key="next" plain label="⏭" onPress={press(['next'])} />
          {os === 'mac' && <Text> </Text>}
          {os === 'mac' && (
            <Button
              key="favorite"
              plain
              label={pb.favorited === true ? '♥' : '♡'}
              onPress={press(['favorite', pb.favorited === true ? 'off' : 'on'])}
            />
          )}
        </Box>
      </Box>
      <Text dimColor={!now.isPlaying} wrap="truncate-end">
        {`${lead}${words}`}
      </Text>
    </Box>
  )
}

export const register: Register = (on, options) => {
  const settings = settingsOf(options)

  on('session.start', async ($, e, next) => {
    const started = await next(e)

    const { platform } = await $.session.info()

    os = platform === 'macos' ? 'mac' : platform === 'windows' ? 'windows' : null

    await $.command.register({
      name: 'am',
      description: 'The Music app at a word: play, pause, next, prev, like, vol 0–100, seek 1:30 (/am help)',
      argumentHint: 'play | pause | next | prev | like | vol <0-100> | seek <m:ss> | open | help',
      immediate: true,
    })

    if (os === null) {
      await update($, playback, () => ({ status: 'unsupported' as const }))

      return started
    }

    await $.tool.register({
      name: TOOL,
      title: 'Apple Music',
      description: os === 'windows' ? WINDOWS_TOOL_DESCRIPTION : TOOL_DESCRIPTION,
      inputSchema: TOOL_SCHEMA,
      isDeferred: false,
    })
    schedule($, 1_500)

    return started
  })

  // Back at the keyboard: look now, not at the end of a quiet wait.
  on('prompt.submit', ($, e, next) => {
    if (os !== null) {
      schedule($, 300)
    }

    return next(e)
  })

  // Its own row, until the song has joined the sakura-hanami strip.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!settings.band || e.props.hasSurvey || (hasJoined && settings.joinStrip && (await read($, sakuraReadings)) !== null)) {
      return next(e)
    }

    return (await part($, e, false)) ?? next(e)
  })

  // Joined to the sakura-hanami strip: whatever that row is, then the song.
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, async ($, e, next) => {
    const beneath = await next(e)

    if (!settings.band || !settings.joinStrip || e.props.hasSurvey || (await read($, sakuraReadings)) === null) {
      return beneath
    }

    const joined = await part($, e, true)

    if (joined === null) {
      return beneath
    }

    // The first join: draw the own row again, so it steps aside now.
    if (!hasJoined) {
      hasJoined = true
      $.ui.invalidate('ui.render')
    }

    const { Box } = $.ui.resolve(e)

    return (
      <Box key="music-join" flexDirection="row" flexGrow={1} alignItems="flex-end">
        {beneath}
        {joined}
      </Box>
    )
  })

  on('command.run', { command: 'am' }, async ($, e) => {
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

    if (os === null) {
      return say('♫ sakura-apple-music asks the Music app on a Mac or Windows; there is nothing for it to ask here.')
    }

    const asked = parseQuick(e.args)

    if ('help' in asked) {
      return say(asked.help === null ? HELP : `♫ ${asked.help}\n\n${HELP}`)
    }

    if ('status' in asked) {
      return say(await statusOf($))
    }

    const answer = await act($, asked.argv)

    if (answer === null) {
      return say('♫ The Music app did not answer.')
    }

    if (!answer.running) {
      return say(
        os === 'windows'
          ? '♫ Windows has no Apple Music song in its media controls. /am says what it has there.'
          : '♫ The Music app is closed. /am open opens it.',
      )
    }

    return say(answer.error === undefined ? asked.said : `♫ The Music app said no: ${answer.error}`)
  })

  // Claude's tool: every action is one question to the Music app on this Mac.
  on('tool.run', { tool: 'mcp__sakura-apple-music__apple_music' }, async ($, e) => {
    if (os === null) {
      return { deny: 'The Music app can be asked only on a Mac or Windows.' }
    }

    const asked = argvOf(e as unknown as Record<string, unknown>)

    if ('deny' in asked) {
      return { deny: asked.deny }
    }

    const answer = await act($, asked.argv)

    if (answer === null) {
      return {
        deny: 'The Music app did not answer. If macOS asked whether Claude may control Music, the person must allow it (System Settings → Privacy & Security → Automation).',
      }
    }

    // A registered tool answers text: the bridge's JSON, as the model reads it.
    return answer.error === undefined ? { result: JSON.stringify(answer) } : { deny: answer.error }
  })
}
