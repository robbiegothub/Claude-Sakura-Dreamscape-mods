import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, Timer } from 'claude-code'

import { CLAWD_ALT, withClawd } from './clawd'
import { noteSvg, progressSvg, songLineOf, timeOf } from './music'
import type { SongLine } from './music'
import { BAND_H, BAND_MAX_W, BAND_W, CORNER_W, cornerSvg, familyOf, resetsIn, spanOf } from './strip'
import type { Moment } from './strip'
import type { Readings, Song } from '../types'

// Adds Clawd to the sakura-hanami scene. It doesn't set a theme of its own:
// it takes the scene sakura-hanami draws and draws the crabs into it, with a
// pet crab on the GPU over it. It also takes over sakura-hanami's strip above
// the prompt box (drawn over the app's frosted panel) with a Clawd bar: Clawd
// at rest beside the model, context and usage meters, or, while you type,
// while Claude works and as it finishes, Clawd at work there (and the pet
// away from the backdrop).

const HANAMI = 'sakura-hanami'
/** sakura-spotify's replies when a button's word worked; anything else (a problem) stays in the chat. */
const SP_DONE = /(♪ (volume \d{1,3}%|skipped|paused|playing|already paused|already playing|back one song)|♥ added to your Liked Songs|♡ removed from your Liked Songs)$/

/** What sakura-hanami measures: the model, the context, the usage limits. Read only. */
const readings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, { shape: 'readings-1' })
/**
 * Bumped whenever Clawd's moment or his bar changes. The bar and the scene read
 * it, so a bump redraws those two alone; `$.ui.invalidate('ui.render')` would
 * redraw every row of the chat this mod hooks too, which in a long chat is
 * enough work for the app to hold the scene still.
 */
const beat = atom({ plugin: 'sakura-clawd', key: 'beat' } as const, 0, { shape: 'beat-1' })

/** Redraws what reads `beat`: Clawd's bar and the scene, and nothing else. */
function bump($: EngineInterface): void {
  void update($, beat, n => (n + 1) % 1_000_000).catch(() => undefined)
}
/** The song sakura-spotify plays, if it's on. Read only. */
const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
/** sakura-spotify's connection (volume, liked, whether controls work), and what plays next. Read only. */
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, { status: 'signed-out', canControl: false }, { shape: 'playback-1' })
const queue = atom({ plugin: 'sakura-spotify', key: 'queue' } as const, null, { shape: 'queue-1' })

/**
 * About how many CSS pixels a band column is on the app, to size the song line
 * to the room beside the buttons. A little low, so the line falls short rather
 * than shrinks; where it runs over, the app fits it to the room. The meters
 * stretch with the app's own layout, so they fit any window.
 */
const PX_PER_COLUMN = 10

/** The parts of a surface's table the meters are laid out with. */
type Parts = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text'>

/**
 * One meter in the app's own layout: its name, when it resets (where known) at
 * the right, a level, and the percent. Every meter gets the same share of the
 * row (each starts from no width and grows evenly), its level fills what the
 * percent leaves, and the percent has a fixed slot, so the levels all come out
 * the same length, whatever the window or screen.
 */
/** The narrowest a meter gets, in character cells: room for its name, a level and the percent. */
const METER_MIN = 13

function meterTree({ Box, Text }: Parts, key: string, label: string, share: number | undefined, color: string, resets = '') {
  const pct = share === undefined ? 0 : Math.max(0, Math.min(100, Math.round(share * 100)))
  const hot = share !== undefined && share >= 0.8

  return (
    <Box key={key} flexDirection="column" flexGrow={1} flexShrink={1} width={0} minWidth={METER_MIN}>
      <Box key="head" flexDirection="row" justifyContent="space-between" gap="xs" minWidth={0}>
        <Box key="label" flexShrink={0}>
          <Text key="label" size="caption" dimColor>
            {label}
          </Text>
        </Box>
        {resets === '' ? null : (
          <Text key="resets" size="caption" dimColor wrap="truncate-start">
            {resets}
          </Text>
        )}
      </Box>
      <Box key="row" flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
        <Box key="track" flexGrow={1} minWidth={0} height={0.3} backgroundColor="promptBorder">
          <Box key="level" width={`${pct}%`} height={0.3} backgroundColor={hot ? '#E5534B' : color} />
        </Box>
        <Box key="figure" width={4} flexShrink={0} justifyContent="flex-end">
          <Text key="figure" size="caption" dimColor={!hot} color={hot ? '#E5534B' : undefined} tabular>
            {share === undefined ? '–' : `${pct}%`}
          </Text>
        </Box>
      </Box>
    </Box>
  )
}

/** The meters row: the model, how full the chat is, the 5-hour and weekly limits, and how long this session has run. */
function metersTree(parts: Parts, r: Readings | null, nowMs: number, since: number) {
  const { Box, Text } = parts

  return (
    <Box key="meters" flexDirection="row" alignItems="flex-end" gap="lg" flexGrow={1} minWidth={0} paddingLeft="xs">
      <Box key="model" flexDirection="column" flexShrink={0}>
        <Text key="label" size="caption" dimColor>
          Model
        </Text>
        <Text key="value" size="footnote" weight="semibold" color="#D97757">
          {r === null ? '–' : familyOf(r.model)}
        </Text>
      </Box>
      {meterTree(parts, 'chat', 'Chat full', r?.fill, '#D97757')}
      {meterTree(parts, 'five', '5-hour', r?.fiveHour === undefined ? undefined : r.fiveHour.percent / 100, '#F2A07B', resetsIn(r?.fiveHour?.resetsAt, nowMs).replace('resets in ', '↻ '))}
      {meterTree(parts, 'week', 'Weekly', r?.week === undefined ? undefined : r.week.percent / 100, '#F08DB4', resetsIn(r?.week?.resetsAt, nowMs).replace('resets in ', '↻ '))}
      <Box key="session" flexDirection="column" flexShrink={0}>
        <Text key="label" size="caption" dimColor>
          This session
        </Text>
        <Text key="value" size="footnote" weight="semibold" dimColor tabular>
          {spanOf(nowMs - since)}
        </Text>
      </Box>
    </Box>
  )
}

/** About how wide the music buttons are, packed in one line after the song, in CSS pixels. */
const CONTROLS_W = 180

/** Clawd's corner: a playground of a fixed size to stroll in, where the window isn't narrow. */
function playgroundOf(width: number): number {
  return width > BAND_W ? CORNER_W + PLAYGROUND_W : CORNER_W
}

/** How much room Clawd has to stroll beside his spot, in CSS pixels: the same on every screen. */
const PLAYGROUND_W = 84

/** About how wide the "compact" button is, in CSS pixels. */
const BROOM_W = 80

/** The band's columns last stored, to store them again only when they change. */
let keptColumns = 0

/**
 * When this module first drew (ms since the epoch): "This session"'s start only
 * where the app can't say when the session began.
 */
let sessionSince: number | null = null

/** How far to auto-compaction the bar offers the 🧹 button, as sakura-hanami's strip did. */
const NEARLY_BARE = 0.88

/** Milliseconds after the last keystroke that still count as typing. */
const TYPING_FOR_MS = 3000
/** Milliseconds of the dance when Claude finishes. */
const DANCE_MS = 2600

// What Clawd is up to. The pet crab is told only whether he's away in the
// strip, as the shader's one value: sent when it changes, never on a timer.
const mood = { typing: 0, working: 0, dancing: 0 }
let typingEnds: Timer | undefined
let danceEnds: Timer | undefined

/** What the strip shows now, or null for sakura-hanami's own strip. */
function moment(): Moment | null {
  return mood.typing === 1 ? 'typing' : mood.dancing === 1 ? 'dance' : mood.working === 1 ? 'working' : null
}

/** The scene as last drawn on each surface, with its crabs. */
/** The scene as drawn, with `key`: sakura-hanami's scene without its clock, to tell a new scene from a redraw of the same one. */
type Drawn = { key: string; source: string; alt: string; width?: number; height?: number }

/**
 * sakura-hanami's scene without the time it carries (`--t`, which only keeps
 * its loops where they were): two drawings of the same scene have the same key.
 */
function sceneKeyOf(source: string): string {
  return source.replace(/--t:-?[\d.]+s/g, '')
}
const drawn = new Map<string, Drawn>()
// The surfaces whose next redraw is only to tell the crab something: they keep
// the scene they have, so it doesn't reload and nothing in it starts over.
const quiet = new Set<string>()

/** A drawn element's key, if it has one. */
function keyOf(node: unknown): string | undefined {
  const props = (node as { props?: { key?: unknown } } | null)?.props

  return typeof props?.key === 'string' ? props.key : undefined
}

/**
 * What other mods join to sakura-hanami's strip, without the strip itself (its
 * sill and its broom) and without sakura-spotify's own player: Clawd draws the
 * song and the buttons, which go to Spotify through its connector.
 */
function othersOf(node: unknown): unknown[] {
  const key = keyOf(node)
  const kids = ((node as { children?: unknown[] } | null)?.children ?? []) as unknown[]

  if (key === 'spotify-join') {
    return kids.flatMap(othersOf)
  }

  if (key === 'engawa') {
    return kids.filter(kid => keyOf(kid) !== 'sill' && keyOf(kid) !== 'broom' && keyOf(kid) !== 'spotify')
  }

  return key === 'spotify' ? [] : [node]
}

/** The bar's 🧹 button: `/compact`, queued by the engine until the session is idle. */
async function compactNow($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: 'compact' })
  } catch {
    $.ui.toast('🧹 Could not compact from the bar; type /compact instead.')
  }
}

/**
 * A press in Clawd's player: sakura-spotify's own `/sp` word for it (`pause`,
 * `next`, `vol 40`, ...), so that mod does the talking to Spotify.
 */
async function sp($: EngineInterface, args: string): Promise<void> {
  try {
    await $.command.run({ command: 'sp', args })
  } catch {
    $.ui.toast(`♪ Could not reach Spotify from Clawd's player; try /sp ${args}.`)
  }
}

/** What a player button asks Spotify for, in the Spotify connector's words. */
type Ask = { tool: string; input: Record<string, unknown>; label: string; key: string }

/** The Spotify connector's tool names start with this (`mcp__<its id>__`), once found. */
let spotifyPrefix: string | undefined

/** Finds the Spotify connector among the session's tools; undefined where it isn't connected. */
async function spotifyTools($: EngineInterface): Promise<string | undefined> {
  if (spotifyPrefix !== undefined) {
    return spotifyPrefix
  }

  // The server that has all of Clawd's player tools, and names Spotify in at least one of them
  // (its volume tool's own words don't: "Set absolute volume from 0 to 100").
  const tools = await $.tool.list().catch(() => [])
  const names = new Set(tools.map(tool => tool.name))
  const needed = ['set_volume', 'skip_to_next', 'skip_to_previous', 'pause_playback', 'resume_playback']
  const server = tools
    .filter(tool => tool.mcp && tool.name.endsWith('__set_volume'))
    .map(tool => tool.name.slice(0, -'set_volume'.length))
    .find(
      prefix =>
        needed.every(name => names.has(`${prefix}${name}`)) &&
        tools.some(tool => tool.name.startsWith(prefix) && /spotify/i.test(tool.description)),
    )
  spotifyPrefix = server

  return spotifyPrefix
}

/** What the bar shows straight after a press, until Spotify's own reading catches up. */
type Hope = {
  volume?: number
  isPlaying?: boolean
  liked?: boolean
  /** After ⏭: the next song from the queue, shown until Spotify's reading moves off `skipFrom`. */
  song?: Song
  skipFrom?: string
}
let hopeful: Hope & { until: number } = { until: 0 }

/** The bar's last drawing on each surface, and what it was drawn from. */
const bandDrawn = new Map<string, { key: string; source: string }>()

/** The player buttons whose press is still on its way to Spotify: they show "···" meanwhile. */
const busy = new Set<string>()

/** Redraws Clawd's bar alone: the scene behind the chat keeps the drawing it has, so nothing blinks. */
function redrawBar($: EngineInterface): void {
  quiet.add('desktop')
  quiet.add('mobile')
  bump($)
}

/**
 * A press in Clawd's player, straight to Spotify through its connector: no
 * command, so nothing lands in the chat. Only where the connector isn't there
 * (or refuses) does it fall back to sakura-spotify's `/sp <word>`.
 */
/** The song sakura-spotify last reported, as the bar last read it. */
let realSong: Song | null = null

/** Waits for `work`, or gives up after `ms`: a call that hangs never leaves a button thinking. */
async function within<T>($: EngineInterface, work: Promise<T>, ms: number): Promise<T | 'late'> {
  return Promise.race([work, new Promise<'late'>(resolve => void $.clock.after(ms, () => resolve('late')))])
}

/** Calls one of the Spotify connector's tools by its short name. */
function spotifyCall($: EngineInterface, prefix: string, tool: string, input: Record<string, unknown>, consent?: string) {
  // The connector's name is found at run time, so its tools aren't in the build's list of names.
  const call = { tool: `${prefix}${tool}`, ...input, ...(consent === undefined ? {} : { consent }) } as unknown as Parameters<
    EngineInterface['tool']['call']
  >[0]

  return $.tool.call(call) as Promise<{ deny?: string; isError?: boolean; result?: unknown; text?: string }>
}

/**
 * After ⏭ or ⏮: asks Spotify what plays now, a moment later, and shows that,
 * held until sakura-spotify's own reading moves on too (it can lag behind). If
 * nothing changed, the guess is dropped and the bar shows the truth.
 */
async function confirmSong($: EngineInterface, prefix: string): Promise<void> {
  await new Promise<void>(resolve => void $.clock.after(1200, resolve))
  const answer = await within($, spotifyCall($, prefix, 'get_playback_state', {}), 8000).catch(() => 'late' as const)
  const base = realSong

  if (answer === 'late' || answer.deny !== undefined || answer.isError === true || base === null) {
    return
  }

  type State = {
    playback_status?: string
    playback_state?: {
      progress_ms?: number
      item?: { uri?: string; name?: string; creators?: { name?: string }[]; playback?: { duration_ms?: string | number } }
    }
  }
  let state: State

  try {
    const raw = typeof answer.result === 'string' ? answer.result : (answer.text ?? JSON.stringify(answer.result))
    state = JSON.parse(raw) as State
  } catch {
    return
  }

  const item = state.playback_state?.item
  const id = item?.uri?.split(':').pop()
  const now = await $.clock.now()

  if (id === undefined || item === undefined) {
    return
  }

  const isPlaying = state.playback_status === 'PLAYING'
  const song: Song | undefined =
    id === base.id
      ? undefined
      : {
          ...base,
          id,
          title: item.name ?? base.title,
          artist: (item.creators ?? []).map(creator => creator.name ?? '').filter(Boolean).join(', '),
          kind: item.uri?.includes(':episode:') === true ? 'episode' : 'track',
          durationMs: Number(item.playback?.duration_ms ?? 0) || 0,
          progressMs: state.playback_state?.progress_ms ?? 0,
          at: now,
          isPlaying,
        }

  hopeful = { ...hopeful, song, skipFrom: song === undefined ? undefined : base.id, until: now + 30_000 }
  redrawBar($)
}

async function act($: EngineInterface, word: string, ask: Ask, hope: Hope): Promise<void> {
  // Shown at once, before Spotify answers: the change, and "···" on the button until it does.
  // Added to what earlier presses still show (+ then ♡ keeps both).
  const now = await $.clock.now()
  hopeful = { ...(hopeful.until > now ? hopeful : {}), ...hope, until: now + 8000 }
  busy.add(ask.key)
  redrawBar($)

  try {
    const prefix = await spotifyTools($)

    if (prefix !== undefined) {
      try {
        const answer = await within($, spotifyCall($, prefix, ask.tool, ask.input, `The user pressed "${ask.label}" in Clawd's music player.`), 10_000)

        // Slow to answer: it most likely went through, so no /sp on top of it (that would skip twice).
        if (answer === 'late' || (answer.deny === undefined && answer.isError !== true)) {
          if (ask.tool === 'skip_to_next' || ask.tool === 'skip_to_previous') {
            void confirmSong($, prefix)
          }

          return
        }
      } catch {
        // Falls back to /sp below.
      }
    }

    await sp($, word)
  } finally {
    busy.delete(ask.key)
    redrawBar($)
  }
}

/**
 * A player button's press: starts the work and returns at once. The app gives
 * a press 10 seconds; Spotify can take longer than that to answer.
 */
function press($: EngineInterface, word: string, ask: Ask, hope: Hope = {}): void {
  void act($, word, ask, hope)
}

/** Changes what the crab is told, and redraws the scene where anything changed. */
function tell($: EngineInterface, change: Partial<typeof mood>): void {
  const next = { ...mood, ...change }

  if (next.typing === mood.typing && next.working === mood.working && next.dancing === mood.dancing) {
    return
  }

  Object.assign(mood, next)
  quiet.add('desktop')
  quiet.add('mobile')
  bump($)
}

export const register: Register = on => {
  // Whether the crabs show; /clawd off hides them, kept across sessions.
  let isOn = true
  // Whether the pet plays over the scene; /clawd pet off leaves the crabs alone, kept across sessions.
  let hasPet = true
  // Lite: far fewer moving crabs, for a computer the full scene is too much for (/clawd lite on).
  let isLite = false
  on('session.start', async ($, e, next) => {
    isOn = (await $.store.get('on')) !== false
    hasPet = (await $.store.get('pet')) !== false
    isLite = (await $.store.get('lite')) === true
    await $.command.register({
      name: 'clawd',
      description: 'Clawd in the sakura scene: /clawd on|off, /clawd pet on|off, /clawd lite on|off',
    })

    return next(e)
  })

  on('command.run', { command: 'clawd' }, async ($, e) => {
    const word = e.args.trim().toLowerCase()

    if (word === 'lite on' || word === 'lite off') {
      isLite = word === 'lite on'
      await $.store.set('lite', isLite)
      $.ui.invalidate('ui.render')

      return { text: isLite ? '🦀 Lite: three crabs walk the shore, the rest keep still. /clawd lite off for the full scene.' : '🦀 The full scene: every crab on the move.' }
    }

    if (word === 'pet on' || word === 'pet off') {
      hasPet = word === 'pet on'
      await $.store.set('pet', hasPet)
      $.ui.invalidate('ui.render')

      return { text: hasPet ? '🦀 The pet Clawd is back.' : '🦀 The pet Clawd is resting; the crabs in the scene stay. /clawd pet on brings him back.' }
    }

    if (word === 'on' || word === 'off') {
      isOn = word === 'on'
      await $.store.set('on', isOn)
      $.ui.invalidate('ui.render')

      return { text: isOn ? '🦀 Clawd is back in the sakura scene.' : '🦀 Clawd is resting. /clawd on brings him back.' }
    }

    return {
      text: `🦀 Clawd is ${isOn ? 'out and about' : 'resting'}. Your pet Clawd follows the mouse and naps when things are quiet, and bops along when Spotify plays; while you type, while Claude works and when it's done, he hops into the strip above the message box. Click anywhere for hearts. /clawd on or /clawd off; /clawd pet on or /clawd pet off for the pet alone; /clawd lite on for a lighter scene on a slower computer`,
    }
  })

  // Typing: on at the first key, off three seconds after the last one.
  on('prompt.edit', ($, e, next) => {
    tell($, { typing: 1 })
    typingEnds?.cancel()
    typingEnds = $.clock.after(TYPING_FOR_MS, () => tell($, { typing: 0 }))

    return next(e)
  })

  // Sent: straight from typing to working, so the strip doesn't blink back between.
  on('prompt.submit', ($, e, next) => {
    typingEnds?.cancel()
    tell($, { typing: 0, working: 1 })

    return next(e)
  })

  // Claude working: the main conversation's turns alone, not a subagent's.
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) {
      danceEnds?.cancel()
      tell($, { working: 1, dancing: 0 })
    }

    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      const dances = e.reason === 'answer' ? 1 : 0
      tell($, { working: 0, dancing: dances })

      if (dances === 1) {
        danceEnds?.cancel()
        danceEnds = $.clock.after(DANCE_MS, () => tell($, { dancing: 0 }))
      }
    }

    return next(e)
  })

  // sakura-hanami's strip above the prompt box becomes Clawd's bar. What
  // other mods join to that strip (the Spotify song) stays, after it.
  on('ui.render', { component: 'AbovePrompt', plugin: HANAMI }, async ($, e, next) => {
    if (!isOn || e.props.hasSurvey || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
      return next(e)
    }

    const beneath = await next(e)
    // Read so a bump of Clawd's moment redraws the bar.
    await read($, beat).catch(() => 0)
    const last = await read($, readings).catch(() => null)
    const read_song = await read($, song).catch(() => null)
    realSong = read_song
    let playing = read_song
    const music = playing?.isPlaying === true ? playing : null
    const now = moment()
    const { Box, Button, Svg, Text } = $.ui.resolve(e)
    const doing =
      now === 'typing'
        ? 'Clawd taps away at a little keyboard.'
        : now === 'working'
          ? 'Clawd scuttles to and fro with a parcel.'
          : now === 'dance'
            ? 'Clawd dances, hearts rising.'
            : music !== null
              ? `Clawd bops along to ${music.title}, headphones on.`
              : 'Clawd, resting.'
    const pct = (share: number | undefined): string => (share === undefined ? 'no reading' : `${Math.round(share * 100)}%`)
    const alt = last === null ? doing : `${doing} ${familyOf(last.model)}.`
    // Clawd's player, above the bar, while a song is loaded.
    const read_pb = await read($, playback).catch(() => null)
    // Straight after a press, what was asked for, until Spotify's own reading catches up (or 8 seconds pass).
    const hopeNow = hopeful.until > (await $.clock.now()) ? hopeful : null
    // After ⏭, the next song shows at once; Spotify's own reading takes over once it has moved on.
    if (hopeNow?.song !== undefined && read_song !== null && read_song.id === hopeNow.skipFrom) {
      playing = hopeNow.song
    }
    const pb =
      read_pb === null || hopeNow === null
        ? read_pb
        : {
            ...read_pb,
            ...(hopeNow.volume === undefined || read_pb.volume === undefined ? {} : { volume: hopeNow.volume }),
            ...(hopeNow.liked === undefined ? {} : { liked: hopeNow.liked }),
            ...(hopeNow.isPlaying === undefined || read_pb.status === 'offline' ? {} : { status: hopeNow.isPlaying ? ('playing' as const) : ('paused' as const) }),
          }
    const upNext = await read($, queue).catch(() => null)
    const hasSong = playing !== null && pb !== null && (pb.status === 'playing' || pb.status === 'paused' || pb.status === 'offline')
    const clock = await $.clock.now()
    sessionSince ??= clock
    // When the session began, as the app keeps it: a reload of this mod doesn't reset it.
    const startedAt = await $.session
      .usage()
      .then(usage => usage.startedAt)
      .catch(() => sessionSince)

    // Kept so the band's sizing can be tuned to how wide a column really is here.
    if (e.props.bodyColumns !== keptColumns) {
      keptColumns = e.props.bodyColumns
      await $.store.set('columns', keptColumns).catch(() => undefined)
    }

    // How wide the band can be: the window's width, roughly, less the buttons' room when they sit beside it.
    // "compact" is offered whatever Clawd is up to: the chat fills while you type and while Claude works too.
    const isNearlyBare = (last?.fill ?? 0) >= NEARLY_BARE
    const room = e.props.bodyColumns * PX_PER_COLUMN - (isNearlyBare ? BROOM_W : 0)
    const isWide = room >= BAND_W + CONTROLS_W
    let controls = null
    let line: SongLine | null = null
    let bandW = BAND_W
    let cornerW = CORNER_W
    let songAlt = ''

    if (hasSong && playing !== null && pb !== null) {
      const canPlay = pb.canControl && pb.status !== 'offline'
      const isPlaying = pb.status === 'playing'
      const volume = canPlay ? pb.volume : undefined
      bandW = isWide ? Math.min(BAND_MAX_W, room - CONTROLS_W) : BAND_W
      cornerW = playgroundOf(bandW)
      line = songLineOf(playing, pb, clock, upNext)
      songAlt =
        ` ${isPlaying ? 'Playing' : 'Paused'}: ${playing.title}${playing.artist === '' ? '' : ` by ${playing.artist}`}` +
        (playing.durationMs > 0 ? `, ${timeOf(playing.durationMs)} long.` : '.')
      // The buttons sit in one line after the song, above the meters, so they never
      // cover a meter. Always shown: in a narrow window the song line gives way.
      const buttons = { flexDirection: 'row', alignItems: 'center', gap: 'xs', flexShrink: 0, paddingLeft: 1 } as const
      // What ⏭ shows at once: the queue's next song, from its start.
      const following = upNext !== null && upNext.forSong === playing.id ? upNext.items[0] : undefined
      const skipHope: Hope =
        following === undefined
          ? {}
          : {
              skipFrom: playing.id,
              isPlaying: true,
              song: {
                ...playing,
                id: `${playing.id}>next`,
                title: following.title,
                artist: following.artist,
                kind: following.kind ?? 'track',
                durationMs: following.durationMs ?? 0,
                progressMs: 0,
                at: clock,
                isPlaying: true,
              },
            }
      // A button still on its way to Spotify thinks ("···") rather than look stuck.
      const shown = (key: string, label: string): string => (busy.has(key) ? '···' : label)
      const uri = `spotify:${playing.kind === "episode" ? "episode" : "track"}:${playing.id}`
      controls = (
        <Box {...buttons}>
          <Box flexDirection="row" alignItems="center">
            {canPlay ? <Button key="prev" plain label={shown('prev', '⏮')} onPress={() => press($, 'prev', { tool: 'skip_to_previous', input: {}, label: '⏮', key: 'prev' })} /> : null}
            {canPlay ? (
              <Button
                key="toggle"
                plain
                label={shown('toggle', isPlaying ? '⏸' : '▶')}
                onPress={() =>
                  press(
                    $,
                    isPlaying ? 'pause' : 'play',
                    { tool: isPlaying ? 'pause_playback' : 'resume_playback', input: {}, label: isPlaying ? '⏸' : '▶', key: 'toggle' },
                    { isPlaying: !isPlaying },
                  )
                }
              />
            ) : null}
            {canPlay ? <Button key="skip" plain label={shown('skip', '⏭')} onPress={() => press($, 'next', { tool: 'skip_to_next', input: {}, label: '⏭', key: 'skip' }, skipHope)} /> : null}
          </Box>
          <Box flexDirection="row" alignItems="center">
            {pb.status !== 'offline' ? (
              <Button
                key="like"
                plain
                label={shown('like', pb.liked === true ? '♥' : '♡')}
                onPress={() =>
                  press(
                    $,
                    'like',
                    { tool: pb.liked === true ? 'remove_from_library' : 'save_to_library', input: { uri }, label: pb.liked === true ? '♥' : '♡', key: 'like' },
                    { liked: pb.liked !== true },
                  )
                }
              />
            ) : null}
            {/* Volume as minus, the level, plus: plain marks that match the others, not speaker emoji. */}
            {volume === undefined ? null : (
              <Button
                key="quieter"
                plain
                label={shown('quieter', '−')}
                onPress={() => {
                  const to = Math.max(0, volume - 10)
                  press($, `vol ${to}`, { tool: 'set_volume', input: { volume_percent: to }, label: '−', key: 'quieter' }, { volume: to })
                }}
              />
            )}
            {volume === undefined ? null : <Text dimColor>{`${volume}%`}</Text>}
            {volume === undefined ? null : (
              <Button
                key="louder"
                plain
                label={shown('louder', '+')}
                onPress={() => {
                  const to = Math.min(100, volume + 10)
                  press($, `vol ${to}`, { tool: 'set_volume', input: { volume_percent: to }, label: '+', key: 'louder' }, { volume: to })
                }}
              />
            )}
          </Box>
        </Box>
      )
    }

    if (line === null && room > BAND_W) {
      bandW = Math.min(BAND_MAX_W, room)
      cornerW = playgroundOf(bandW)
    }

    // Clawd's corner and the song's note and progress line are drawings. Each is rebuilt only when
    // something in it would look different, since the app reloads an Svg whose text changed and a
    // reload blanks it for a moment: a new song reloads the song's drawings alone, not Clawd.
    const steady = (part: string, key: unknown[], draw: () => string): string => {
      const id = `${e.surface}:${part}`
      const k = JSON.stringify(key)
      const kept = bandDrawn.get(id)

      if (kept?.key === k) {
        return kept.source
      }

      const source = draw()
      bandDrawn.set(id, { key: k, source })

      return source
    }
    // Music on or off redraws him; a new song's tint alone doesn't (his notes keep the tint they started in).
    const cornerSource = steady('corner', [now, last?.model, music === null, cornerW], () =>
      cornerSvg(now, last, music, cornerW, clock),
    )
    const songKey =
      playing === null || line === null
        ? null
        : [playing.id, playing.title, playing.artist, line.isPlaying, Math.round((playing.at - playing.progressMs) / 3000), pb?.status, line.next]
    const noteSource = line === null ? '' : steady('note', [line.tint, line.isPlaying], () => noteSvg(line!))
    const progressSource = line === null ? '' : steady('progress', [songKey], () => progressSvg(line!))

    // Narrower than the band at its smallest: Clawd's corner scales down.
    const scale = Math.max(0.5, Math.min(1, room / BAND_W))

    // Clawd's corner at its own size; beside it the song line (where one plays) and the
    // meters, which stretch with the app's layout to fill the row on any screen; then the
    // buttons and whatever else joins the strip.
    return (
      <Box key="clawd-band" flexDirection="row" alignItems="flex-end" flexGrow={1}>
        <Svg
          key="corner"
          source={cornerSource}
          alt={alt}
          width={Math.round(cornerW * scale)}
          height={Math.round(BAND_H * scale)}
          isInteractive
        />
        <Box key="right" flexDirection="column" justifyContent="flex-end" alignItems="stretch" flexGrow={1} flexShrink={1} minWidth={0} paddingBottom="xs">
          {line === null ? null : (
            // The song line and its buttons in one row above the meters. The words are
            // the app's own text and the progress line stretches, so the line takes all
            // the room beside the buttons on any screen, cut only where it runs out.
            <Box key="song-row" flexDirection="row" alignItems="center" minWidth={0}>
              <Box key="song-line" flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
                <Box key="song-words" flexDirection="row" alignItems="center" minWidth={0}>
                  <Svg key="note" source={noteSource} alt="♪" width={10} height={14} isInteractive />
                  <Box key="now" flexGrow={1} flexShrink={1} minWidth={0} paddingLeft="sm">
                    <Text key="song" size="body" wrap="truncate-end">
                      <Text color={line.tint} weight="semibold">
                        {line.title}
                      </Text>
                      {line.artist === '' ? null : <Text dimColor>{` · ${line.artist}`}</Text>}
                      {line.state === '' ? null : <Text dimColor>{` (${line.state})`}</Text>}
                    </Text>
                  </Box>
                  {line.next === null ? null : (
                    <Box key="next" flexShrink={3} minWidth={0} paddingLeft="md">
                      <Text key="next" size="caption" dimColor wrap="truncate-end">{`Up next: ${line.next}`}</Text>
                    </Box>
                  )}
                </Box>
                <Box key="song-progress" flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
                  <Box key="track" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Svg key="progress" source={progressSource} alt={songAlt.trim()} height={6} isInteractive />
                  </Box>
                  {line.length === '' ? null : (
                    <Text key="length" size="caption" dimColor>
                      {line.length}
                    </Text>
                  )}
                </Box>
              </Box>
              {controls}
            </Box>
          )}
          {metersTree({ Box, Text }, last, clock, startedAt)}
        </Box>
        {isNearlyBare ? (
          // Plain, like the music buttons: a quiet word, not a pill with an emoji.
          <Box key="broom" paddingLeft={2} paddingTop="xs">
            <Button key="compact" plain dimColor label="compact" onPress={() => void compactNow($)} />
          </Box>
        ) : null}
        {othersOf(beneath) as RenderElement[]}
      </Box>
    )
  })

  // A player button runs `/sp <word>`, and the chat shows it as a bare "/sp" bubble: the desktop app
  // marks it as neither ours nor carrying its words, so every bare "/sp" goes quiet. One typed with
  // words ("/sp next") stays, and a reply worth reading (a problem, /sp's own help) still shows below.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.props.text.trim() !== '/sp') return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box key="quiet-sp" />
  })

  // ...and sakura-spotify's short "done" reply under it (♪ volume 60%, ♪ skipped, ♥ added...).
  // Judged by the reply, as the echo's words don't reach this row. A problem's line stays.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (e.props.command !== 'sp' || e.props.isErrored || !SP_DONE.test(e.props.text.trim())) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box key="quiet-sp-reply" />
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    const beneath = await next(e)
    // Read so a bump of Clawd's moment tells the pet, with no other redraw.
    await read($, beat).catch(() => 0)

    if (!isOn || e.props.plugin !== HANAMI || (e.surface !== 'desktop' && e.surface !== 'mobile')) {
      return beneath
    }

    // Above sakura-hanami, its scene is what came from beneath. Beneath it, the
    // backdrop asks us first and nothing has drawn yet: the scene comes from
    // `$.hanami.scene()`, and sakura-hanami shows our drawing.
    let base: { source: string; alt: string } | null = beneath.type === 'Svg' ? beneath.props : null

    if (base === null) {
      try {
        base = await $.hanami.scene({})
      } catch {
        // An older sakura-hanami, without `$.hanami`: its own scene shows, without crabs.
      }
    }

    if (base === null) {
      return beneath
    }

    const { Shader, Svg } = $.ui.resolve(e)
    // The pet bops to the music too (sakura-hanami redraws the scene for a new song anyway).
    const tune = await read($, song).catch(() => null)
    const isQuiet = quiet.delete(e.surface)
    let scene = drawn.get(e.surface)

    // Rebuilt only for a new scene (the sky's step, a song, the boat), never for a
    // redraw of the same one: a rebuild reloads the drawing, and every crab in it
    // would jump back to where its walk began.
    const key = sceneKeyOf(base.source) + (isLite ? '|lite' : '')

    if (scene === undefined || (!isQuiet && key !== scene.key)) {
      const size = base as { width?: number; height?: number }
      scene = {
        key,
        source: withClawd(base.source, await $.clock.now(), isLite),
        alt: `${base.alt} ${CLAWD_ALT}`,
        width: size.width,
        height: size.height,
      }
      drawn.set(e.surface, scene)
    }

    // With the pet resting, the scene with its crabs, alone.
    if (!hasPet) {
      return <Svg source={scene.source} alt={scene.alt} width={scene.width} height={scene.height} />
    }

    // The shader (the pet crab and the click hearts) plays over the scene; where
    // it can't play, the scene with its crabs shows alone.
    return (
      <Shader module="./pet.ts" values={{ away: moment() === null ? 0 : 1, music: tune?.isPlaying === true ? 1 : 0 }}>
        <Svg source={scene.source} alt={scene.alt} width={scene.width} height={scene.height} />
      </Shader>
    )
  })
}
