import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode, Timer } from 'claude-code'

import type { Playback, Song, Track } from '../types'

import { artNode } from './art'
import type { On } from './core'
import { control } from './core'
import { toggleLike } from './like'
import { playTrack, refreshRecent } from './panel-data'
import { elapsedOf, isLikeable } from './spotify'

// The side panel: a pane beside the chat with the song, its picture, the
// controls, what plays next and what played recently. Quiet on purpose: dim
// text, plain buttons, nothing that moves faster than a gentle tick.

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
// core.ts's SIGNED_OUT, spelled here: this file loads inside core's import
// cycle (core → features → panel), before core's constants are set.
const SIGNED_OUT: Playback = { status: 'signed-out', canControl: true }
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, SIGNED_OUT, {
  shape: 'playback-1',
})
const queue = atom({ plugin: 'sakura-spotify', key: 'queue' } as const, null, { shape: 'queue-1' })
const recent = atom({ plugin: 'sakura-spotify', key: 'recent' } as const, null, { shape: 'recent-1' })
const nowArt = atom({ plugin: 'sakura-spotify', key: 'nowArt' } as const, null, { shape: 'now-art-1' })

export const PANEL = 'spotify'
const TITLE = 'Now playing'
const UP_NEXT_MAX = 5
const RECENT_MAX = 8
const ART_PX = 120
const GLANCE_ART_PX = 40
/** How often the progress text moves while a song plays: calm, not a ticking clock. */
const TICK_MS = 5_000

/** Moves the progress text along while the panel is open; undefined while closed. */
let ticker: Timer | undefined

// ---------------------------------------------------------------- helpers

/** `1:02`, or `1:02:03` past an hour. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')

  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** `text` cut to `width` characters, an ellipsis marking the cut. */
export function cut(text: string, width: number): string {
  const room = Math.max(4, Math.floor(width))
  const chars = [...text]

  return chars.length <= room ? text : `${chars.slice(0, room - 1).join('').trimEnd()}…`
}

/** A song as a list row shows it: `Title — Artist`. */
export function rowText(track: Track): string {
  return track.artist === '' ? track.title : `${track.title} — ${track.artist}`
}

/** The one line the panel shows while there is no song to show, or undefined when there is. */
export function quietLine(status: string, detail: string | undefined, hasSong: boolean): string | undefined {
  switch (status) {
    case 'signed-out':
      return '♪ Not connected: run /spotify-login to show what is playing.'
    case 'signing-in':
      return '♪ Finish signing in: /spotify-login <the 127.0.0.1 address>'
    case 'problem':
      return `♪ Spotify: ${detail ?? 'something went wrong'}`
    case 'offline':
      return '♪ Spotify can’t be reached right now.'
    case 'idle':
      return '♪ Nothing is playing.'
    default:
      return hasSong ? undefined : '♪ Nothing is playing.'
  }
}

// ----------------------------------------------------------------- ticker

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

async function tick($: EngineInterface): Promise<void> {
  if ((await read($, playback)).status === 'playing') {
    $.ui.invalidate('ui.render')
  }
}

async function isPanelOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANEL)
}

// ------------------------------------------------------------------ /sp panel

/** `/sp panel`: opens the panel, or closes it when it is already open. */
export async function panelCommand($: EngineInterface): Promise<string> {
  if (await isPanelOpen($)) {
    stopTicker()
    await $.ui.close({ id: PANEL })

    return '♪ Panel closed.'
  }

  const opened = await $.ui.open({ id: PANEL, title: TITLE })
  startTicker($)
  await refreshRecent($)

  return opened.isPlaced ? '♪ Panel open beside the chat (/sp panel again closes it).' : `♪ Panel open, waiting for room: ${opened.reason}`
}

// ------------------------------------------------------------------ drawing

async function glance($: EngineInterface, e: RenderInput<'Pane'>, now: Song | null, line: string | undefined) {
  const { Box, Text } = $.ui.resolve(e)

  if (line !== undefined || now === null) {
    return (
      <Box>
        <Text dimColor wrap="truncate-end">
          {line ?? '♪ Nothing is playing.'}
        </Text>
      </Box>
    )
  }

  const art = await artNode($, e, (await read($, nowArt)) ?? undefined, GLANCE_ART_PX)
  const who = now.artist === '' ? '' : ` — ${now.artist}`

  return (
    <Box flexDirection="row" alignItems="center" gap="sm">
      {art}
      <Text dimColor={now.isPlaying !== true} wrap="truncate-end">{`${now.title}${who}`}</Text>
    </Box>
  )
}

/** A dim heading and its songs, each a plain button that plays it. */
function songList(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  name: string,
  heading: string,
  tracks: readonly Track[],
  width: number,
): RenderNode {
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box key={name} flexDirection="column" marginTop="md">
      <Text dimColor>{heading}</Text>
      {tracks.map((track, i) => (
        <Button key={`${name}-${i}`} plain dimColor label={cut(rowText(track), width)} onPress={() => playTrack($, track.uri)} />
      ))}
    </Box>
  )
}

async function full($: EngineInterface, e: RenderInput<'Pane'>) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const pb = await read($, playback)
  const now = await read($, song)
  const line = quietLine(pb.status, pb.detail, now !== null)

  if (e.props.placement === 'widget') {
    return glance($, e, now, line)
  }

  if (line !== undefined || now === null) {
    return (
      <Box>
        <Text dimColor wrap="truncate-end">
          {line ?? '♪ Nothing is playing.'}
        </Text>
      </Box>
    )
  }

  const width = Math.max(12, e.props.bodyColumns - 2)
  const shown = pb.status === 'playing' ? 'playing' : 'paused'
  const canPlay = pb.canControl
  const canHeart = isLikeable(now)
  const art = await artNode($, e, (await read($, nowArt)) ?? undefined, ART_PX)
  const elapsed = elapsedOf(now, await $.clock.now())
  const progress = now.durationMs > 0 ? `${clockText(elapsed)} / ${clockText(now.durationMs)}` : ''
  const ahead = await read($, queue)
  const upNext = ahead !== null && ahead.forSong === now.id ? ahead.items.slice(0, UP_NEXT_MAX) : []
  const played = ((await read($, recent)) ?? []).slice(0, RECENT_MAX)
  // Beside the picture where there's room for both, else the picture above.
  const isBeside = art !== null && e.props.bodyColumns >= 40

  const about = (
    <Box key="about" flexDirection="column" flexShrink={1}>
      <Text wrap="truncate-end">{now.title}</Text>
      {now.artist === '' ? null : (
        <Text dimColor wrap="truncate-end">
          {now.artist}
        </Text>
      )}
      {progress === '' ? null : <Text dimColor>{shown === 'paused' ? `${progress} · paused` : progress}</Text>}
      {canPlay || canHeart ? (
        <Box key="controls" flexDirection="row" marginTop="sm">
          {canPlay ? (
            <Box flexDirection="row">
              <Button
                key="toggle"
                plain
                label={shown === 'playing' ? '⏸' : '▶'}
                onPress={() => control($, shown === 'playing' ? 'pause' : 'play')}
              />
              <Text> </Text>
              <Button key="skip" plain label="⏭" onPress={() => control($, 'next')} />
              <Text> </Text>
            </Box>
          ) : null}
          {canHeart ? <Button key="like" plain label={pb.liked === true ? '♥' : '♡'} onPress={() => toggleLike($)} /> : null}
        </Box>
      ) : null}
    </Box>
  )

  return (
    <Box flexDirection="column">
      {isBeside ? (
        <Box key="now" flexDirection="row" gap="md">
          {art}
          {about}
        </Box>
      ) : (
        <Box key="now" flexDirection="column" gap="sm">
          {art}
          {about}
        </Box>
      )}
      {upNext.length > 0 ? songList($, e, 'next', 'up next', upNext, width) : null}
      {played.length > 0 ? songList($, e, 'recent', 'recently played', played, width) : null}
    </Box>
  )
}

// ------------------------------------------------------------------ hooks

export function registerPanel(on: On): void {
  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => full($, e))

  // Closed by the person's mark or key: the progress text stops moving.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANEL) {
      stopTicker()
    }

    return next(e)
  })
}
