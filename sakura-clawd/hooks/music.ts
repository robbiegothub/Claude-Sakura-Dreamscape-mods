// Clawd's music player, above his meters: the song sakura-spotify follows. A
// pixel note in the song's color, the title and artist in the app's own text
// (so the line takes all the room there is, and the app cuts it only where it
// runs out), and a thin progress line that stretches to fit and moves along by
// itself (worked out from the clock at each draw, so it needs no redraws).

import type { Playback, Song, UpNext } from '../types'

/** The same six note colors as the bar's notes, one per song tint. */
const TINTS = ['#F08DB4', '#F2A07B', '#B9A2F0', '#7FC8C0', '#F2C46B', '#E58FD0']

const plain = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `m:ss` for a length in ms. */
export function timeOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))

  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** What the song line shows, worked out from the song, the player and the clock. */
export type SongLine = {
  tint: string
  title: string
  artist: string
  /** '' while playing; else 'paused' or 'offline'. */
  state: '' | 'paused' | 'offline'
  isPlaying: boolean
  /** The song's length (`m:ss`), or '' when Spotify gives none. */
  length: string
  /** How far in, 0 to 1, and how many ms are left. */
  share: number
  leftMs: number
  /** The next song, `title · artist`, or null. */
  next: string | null
  /** The whole of it, for a tooltip. */
  hover: string
}

export function songLineOf(song: Song, pb: Playback, nowMs: number, upNext: UpNext | null): SongLine {
  const isPlaying = song.isPlaying && pb.status === 'playing'
  const length = Math.max(0, song.durationMs)
  const elapsed = Math.min(length, song.progressMs + (isPlaying ? nowMs - song.at : 0))
  const next = upNext !== null && upNext.forSong === song.id ? upNext.items[0] : undefined
  const nextText = next === undefined ? null : next.title + (next.artist === '' ? '' : ` · ${next.artist}`)

  return {
    tint: TINTS[song.mood % TINTS.length]!,
    title: song.title,
    artist: song.artist,
    state: pb.status === 'offline' ? 'offline' : isPlaying ? '' : 'paused',
    isPlaying,
    length: length > 0 ? timeOf(length) : '',
    share: length > 0 ? elapsed / length : 0,
    leftMs: Math.max(0, length - elapsed),
    next: nextText,
    hover:
      `${song.title}${song.artist === '' ? '' : ` — ${song.artist}`}` +
      (length > 0 ? ` · ${timeOf(elapsed)} / ${timeOf(length)}` : '') +
      (next === undefined ? '' : `\nUp next: ${next.title}${next.artist === '' ? '' : ` — ${next.artist}`}`),
  }
}

/** The pixel eighth note in the song's color, bobbing while it plays. */
export function noteSvg(line: SongLine): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="14" viewBox="0 0 10 14">' +
    (line.isPlaying
      ? '<style>.cm-note{animation:cm-bob .5s ease-in-out infinite alternate}@keyframes cm-bob{from{transform:translateY(0px)}to{transform:translateY(-1.5px)}}</style>'
      : '') +
    `<g class="cm-note" opacity="${line.isPlaying ? 1 : 0.6}"><path fill="${line.tint}" transform="translate(0 2) scale(2)" d="M2 0h3v1h-2v4h-1zM0 4h2v2h-2z"/></g>` +
    '</svg>'
  )
}

/**
 * The progress line: drawn wider than any window and stretched to the room it
 * gets (`preserveAspectRatio="none"`), so it always runs the whole way across.
 */
export function progressSvg(line: SongLine): string {
  const share = line.share.toFixed(4)

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="6" viewBox="0 0 1000 6" preserveAspectRatio="none">' +
    '<style>' +
    `.cm-fill{transform-box:fill-box;transform-origin:0 50%;transform:scaleX(${share})}` +
    (line.isPlaying && line.leftMs > 0
      ? `.cm-fill{animation:cm-go ${Math.round(line.leftMs)}ms linear forwards}@keyframes cm-go{from{transform:scaleX(${share})}to{transform:scaleX(1)}}`
      : '') +
    '</style>' +
    `<title>${plain(line.hover)}</title>` +
    `<g opacity="${line.isPlaying ? 1 : 0.6}">` +
    '<rect y="1.5" width="1000" height="3" fill="#8A7F88" fill-opacity=".28"/>' +
    `<rect class="cm-fill" y="1.5" width="1000" height="3" fill="${line.tint}"/>` +
    '</g></svg>'
  )
}
