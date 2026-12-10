import type { Playback, Song } from '../types'

// What the bridge's answers mean, as plain functions the tests can hold.

/** How many light tints the sakura scene has for songs. */
export const MOOD_COUNT = 6

/** A song's tint: the same song always takes the same one (as sakura-spotify does). */
export function moodOf(id: string): number {
  let hash = 0x811c9dc5

  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0
  }

  return hash % MOOD_COUNT
}

/** A song as the bridge lists it: in a search, a playlist, or now playing. */
export type Listed = {
  id: string
  title: string
  artist: string
  album: string
  durationMs: number
  favorited?: boolean
  /** False for an entry whose file is gone or that is no longer offered to stream: it won't play. */
  available?: boolean
}

/** One answer of the bridge, whatever the verb. */
export type Answer = {
  running: boolean
  error?: string
  state?: string
  volume?: number
  song?: Listed
  positionMs?: number
  [more: string]: unknown
}

/** The bridge's line of JSON, or null for anything else (a refusal, a crash). */
export function parseAnswer(stdout: string): Answer | null {
  try {
    const answer: unknown = JSON.parse(stdout.trim())

    return typeof answer === 'object' && answer !== null && typeof (answer as Answer).running === 'boolean'
      ? (answer as Answer)
      : null
  } catch {
    return null
  }
}

/** The song and where the app stands, from a status answer read at `now`. */
export function readingOf(answer: Answer, now: number): { song: Song | null; playback: Playback } {
  if (!answer.running) {
    return { song: null, playback: { status: 'closed' } }
  }

  const base = typeof answer.volume === 'number' ? { volume: answer.volume } : {}
  const isPlaying = answer.state === 'playing'

  if (answer.song === undefined || !(isPlaying || answer.state === 'paused')) {
    return { song: null, playback: { status: 'idle', ...base } }
  }

  return {
    song: {
      id: answer.song.id,
      title: answer.song.title,
      artist: answer.song.artist,
      mood: moodOf(answer.song.id),
      durationMs: answer.song.durationMs,
      progressMs: answer.positionMs ?? 0,
      at: now,
      isPlaying,
    },
    playback: { status: isPlaying ? 'playing' : 'paused', ...base, favorited: answer.song.favorited === true },
  }
}

/**
 * Whether the scene should hear of `next`: another song, a pause or a resume,
 * or a place in the song more than three seconds from where `last` would be
 * by now (a seek). A look that finds the song simply playing on changes nothing.
 */
export function isNewSong(last: Song | null, next: Song | null): boolean {
  if (last === null || next === null) {
    return last !== next
  }

  if (last.id !== next.id || last.isPlaying !== next.isPlaying) {
    return true
  }

  const expected = last.isPlaying ? last.progressMs + (next.at - last.at) : last.progressMs

  return Math.abs(expected - next.progressMs) > 3_000
}

/** How long until the next look: often while a song plays, seldom while nothing does. */
export function waitOf(status: Playback['status']): number {
  return status === 'playing' ? 5_000 : status === 'paused' ? 15_000 : 30_000
}

export function lineOf(song: Song): string {
  const who = song.artist === '' ? '' : ` — ${song.artist}`

  return `${song.isPlaying ? 'drifting by' : 'resting'}: ${song.title}${who}`
}

/** About how many columns the sakura-hanami strip takes before the song joins its row. */
export const STRIP_COLUMNS = 44

/** Words cut to `columns`, with … where cut, and never below a readable 16. */
export function fitWords(words: string, columns: number): string {
  const room = Math.max(16, Math.floor(columns))
  const chars = Array.from(words)

  return chars.length <= room ? words : `${chars.slice(0, room - 1).join('').trimEnd()}…`
}

/** `1:30` or `90` as seconds, or null. */
export function secondsOf(text: string): number | null {
  const found = /^(?:(\d+):)?(\d+)$/.exec(text.trim())

  if (found === null) {
    return null
  }

  return Number(found[1] ?? 0) * 60 + Number(found[2])
}

/** What `/am` was asked: the bridge's arguments, or the help with why. */
export type Quick = { argv: string[]; said: string } | { help: string | null } | { status: true }

export const HELP = [
  '♫ /am: the Music app at a word',
  '',
  '/am              what is playing, and where the app stands',
  '/am play         resume            /am pause        pause',
  '/am next         skip              /am prev         back',
  '/am like         favorite the song /am unlike       take the heart off',
  '/am vol 40       volume, 0 to 100  /am seek 1:30    go to a place in the song',
  '/am open         open the Music app (this mod never opens it by itself)',
  '',
  'Ask Claude for the rest: “play something by Aoi”, “make a playlist of my piano songs”.',
].join('\n')

export function parseQuick(args: string): Quick {
  const [verb = '', value, ...rest] = args.trim().toLowerCase().split(/\s+/).filter(Boolean)

  if (verb === '' || verb === 'status') {
    return { status: true }
  }

  if (rest.length > 0) {
    return { help: '/am takes one word, or vol or seek and a number' }
  }

  switch (verb) {
    case 'play':
    case 'resume':
      return { argv: ['play'], said: '♫ playing' }
    case 'pause':
      return { argv: ['pause'], said: '♫ paused' }
    case 'next':
    case 'skip':
      return { argv: ['next'], said: '♫ skipped' }
    case 'prev':
    case 'previous':
    case 'back':
      return { argv: ['previous'], said: '♫ back' }
    case 'like':
      return { argv: ['favorite', 'on'], said: '♫ favorited ♥' }
    case 'unlike':
      return { argv: ['favorite', 'off'], said: '♫ heart taken off' }
    case 'open':
      return { argv: ['launch'], said: '♫ the Music app is open' }
    case 'vol':
    case 'volume': {
      const volume = Number((value ?? '').replace('%', ''))

      return value !== undefined && Number.isInteger(volume) && volume >= 0 && volume <= 100
        ? { argv: ['volume', String(volume)], said: `♫ volume ${volume}%` }
        : { help: 'vol takes a number from 0 to 100' }
    }
    case 'seek': {
      const seconds = secondsOf(value ?? '')

      return seconds === null ? { help: 'seek takes a place such as 1:30' } : { argv: ['seek', String(seconds)], said: `♫ at ${value}` }
    }
    case 'help':
      return { help: null }
    default:
      return { help: `“${verb}” isn’t an /am command` }
  }
}

/** The tool Claude calls: one name, an `action`, and what that action takes. */
export const ACTIONS = [
  'now_playing',
  'play',
  'pause',
  'next',
  'previous',
  'seek',
  'volume',
  'favorite',
  'search_library',
  'list_playlists',
  'playlist_songs',
  'play_song',
  'play_playlist',
  'create_playlist',
  'add_to_playlist',
  'open_app',
] as const

type Input = Record<string, unknown>

const text = (input: Input, key: string): string | null =>
  typeof input[key] === 'string' && (input[key] as string).trim() !== '' ? (input[key] as string) : null

const limitOf = (input: Input): string =>
  String(typeof input.limit === 'number' && input.limit >= 1 ? Math.min(200, Math.floor(input.limit)) : 25)

/**
 * The bridge's arguments for a tool call, or `{ deny }` saying what is
 * missing. Nothing here reaches past the Music app's own library.
 */
export function argvOf(input: Input): { argv: string[] } | { deny: string } {
  const need = (key: string, then: (value: string) => string[]) => {
    const value = text(input, key)

    return value === null ? { deny: `${String(input.action)} needs ${key}` } : { argv: then(value) }
  }

  switch (input.action) {
    case 'now_playing':
      return { argv: ['status'] }
    case 'play':
    case 'pause':
    case 'next':
    case 'previous':
      return { argv: [input.action] }
    case 'open_app':
      return { argv: ['launch'] }
    case 'seek':
      return typeof input.seconds === 'number' && input.seconds >= 0
        ? { argv: ['seek', String(input.seconds)] }
        : { deny: 'seek needs seconds, 0 or more' }
    case 'volume':
      return typeof input.percent === 'number' && input.percent >= 0 && input.percent <= 100
        ? { argv: ['volume', String(Math.round(input.percent))] }
        : { deny: 'volume needs percent, 0 to 100' }
    case 'favorite':
      return { argv: ['favorite', input.on === false ? 'off' : 'on'] }
    case 'search_library':
      return need('query', query => ['search', query, limitOf(input)])
    case 'list_playlists':
      return { argv: ['playlists'] }
    case 'playlist_songs':
      return need('playlist', name => ['tracks', name, limitOf(input)])
    case 'play_song':
      return need('song_id', id => ['play-song', id])
    case 'play_playlist':
      return need('playlist', name => ['play-playlist', name])
    case 'create_playlist':
      return need('playlist', name => ['create', name])
    case 'add_to_playlist': {
      const ids = Array.isArray(input.song_ids) ? input.song_ids.filter((id): id is string => typeof id === 'string') : []

      return ids.length === 0
        ? { deny: 'add_to_playlist needs song_ids, from search_library' }
        : need('playlist', name => ['add', name, ...ids])
    }
    default:
      return { deny: `action must be one of: ${ACTIONS.join(', ')}` }
  }
}

export const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ACTIONS },
    query: { type: 'string', description: 'search_library: words from a title, artist or album' },
    song_id: { type: 'string', description: 'play_song: an id from search_library or playlist_songs' },
    song_ids: { type: 'array', items: { type: 'string' }, description: 'add_to_playlist: ids from search_library' },
    playlist: { type: 'string', description: 'A playlist’s exact name' },
    seconds: { type: 'number', description: 'seek: the place in the song' },
    percent: { type: 'number', description: 'volume: 0 to 100' },
    on: { type: 'boolean', description: 'favorite: false takes the heart off' },
    limit: { type: 'number', description: 'How many songs to list, 25 unless given, 200 at most' },
  },
  required: ['action'],
} as const

export const TOOL_DESCRIPTION =
  'Controls the Music app (Apple Music) on this Mac through its own scripting interface: what is playing, play, pause, skip, seek, volume and favorite; search the person’s library, list playlists and their songs, play a song or playlist, create a playlist and add library songs to it. It reaches only songs already in the person’s library: it cannot search or add from the Apple Music catalog, so for a song search_library does not find, say it must first be added in the Music app. Each listed song has `available`: one that is false will not play (its file is gone or it is no longer streamed), so leave it out of what you play or add. Answers `running: false` when the Music app is closed; open_app opens it.'

/**
 * On Windows the mod reaches the Apple Music app through the system's media
 * controls alone: the song, and play, pause, skip and seek. The words for
 * the Windows bridge's stdin, or null for what only a Mac can do.
 */
export function windowsAsk(argv: readonly string[]): string | null {
  const [verb = '', value] = argv

  if (verb === 'seek') {
    return Number.isFinite(Number(value)) && Number(value) >= 0 ? `seek ${Number(value)}` : null
  }

  return ['status', 'play', 'pause', 'next', 'previous'].includes(verb) ? verb : null
}

export const WINDOWS_ONLY =
  'On Windows this mod can show the song and play, pause, skip and seek; the library, playlists, volume and favorites need a Mac.'

export const WINDOWS_TOOL_DESCRIPTION =
  'Controls the Apple Music app on this Windows machine through the system media controls. Only these actions work here: now_playing, play, pause, next, previous, seek. It cannot search, play a chosen song or playlist, build playlists, set volume or favorite; say so if asked. Answers `running: false` when the Apple Music app is not playing anything Windows can see.'
