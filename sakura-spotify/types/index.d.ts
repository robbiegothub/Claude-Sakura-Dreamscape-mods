/** The song now playing, as the band and the sakura scene read it. */
export type Song = {
  /** Spotify's id for the track or episode: a new id is a new song. */
  id: string
  title: string
  /** The artists, or the show for an episode. */
  artist: string
  kind: 'track' | 'episode'
  /** Which of the scene's six light tints this song takes, 0 to 5. */
  mood: number
  /** The song's length, and how far in it was at `at` (ms since the epoch). */
  durationMs: number
  progressMs: number
  at: number
  /** False while paused: the scene's boat holds still. */
  isPlaying: boolean
}

/**
 * Where the connection stands.
 * - `signed-out`: no Spotify sign-in stored
 * - `signing-in`: waiting for the address Spotify sends the browser back to
 * - `idle`: signed in, nothing playing or the Spotify app closed
 * - `playing`, `paused`: a song is loaded
 * - `offline`: Spotify could not be reached; the last song stays, dimmed
 * - `problem`: Spotify refused (the app's settings, the account); see `detail`
 */
export type PlaybackStatus = 'signed-out' | 'signing-in' | 'idle' | 'playing' | 'paused' | 'offline' | 'problem'

export type Playback = {
  status: PlaybackStatus
  /** A short line for the band in `problem` and `signing-in`. */
  detail?: string
  /** The Spotify sign-in page, while signing in. */
  authUrl?: string
  /** False once Spotify says controls need Premium (or none was granted). */
  canControl: boolean
  /** The active device's volume, 0 to 100, or absent when it can't be set there. */
  volume?: number
  /** Whether the song is in your Liked Songs; absent while unknown. */
  liked?: boolean
}

/** A song as a list shows it: in the queue, recently played, a soundtrack. */
export type Track = {
  /** `spotify:track:…` or `spotify:episode:…`: what play and the library take. */
  uri: string
  title: string
  /** The artists, or the show for an episode. */
  artist: string
  kind: 'track' | 'episode'
  durationMs: number
  /** The smallest album or show picture's address (i.scdn.co), when Spotify gives one. */
  art?: string
}

/** What plays after the song, from Spotify's queue. */
export type UpNext = {
  /** The song's id this queue was read for: a new song reads it again. */
  forSong: string
  /** The next few, soonest first. */
  items: Track[]
  /** When it was read, ms since the epoch. */
  at: number
}

/** A Spotify device, as the band names where it plays. */
export type Device = {
  name: string
  /** Spotify's kind, lowercased: `computer`, `smartphone`, `speaker`, ... */
  type: string
}

/** A song from "recently played", with when it finished. */
export type Played = Track & {
  /** When it was played, ms since the epoch. */
  playedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'sakura-spotify': {
      /**
       * Changes when the song does, and on a pause, a resume or a seek: never
       * with each poll, so the scene redraws rarely.
       */
      song: Shaped<Song | null>
      playback: Shaped<Playback>
      /** Up next, read once per song; null until read or with no queue. */
      queue: Shaped<UpNext | null>

      // Features add their state below, each on its own line by its marker.

      // [state: devices]
      /** The device playing now; null for none or unknown. */
      device: Shaped<Device | null>

      // [state: soundtrack]
      /** The songs heard this session, oldest first, at most 200. */ soundtrack: Shaped<Track[]>

      /** The side panel's "recently played", newest first; null until read. */
      recent: Shaped<Played[] | null>
      /** The song now playing's picture (i.scdn.co), for the side panel; null for none. */
      nowArt: Shaped<string | null>

      // [state: panel-view]

      // [state: panel-data]

      // [state: panel-art]
      /** Counts pictures landed in the art cache: the pane reads it to redraw when one does. */
      artReady: Shaped<number>

      // [state: more]
    }
    /** Read only: the sakura-desk glance in the same strip, to leave it room. */
    'sakura-desk': {
      glance: Shaped<unknown>
    }
    /** Read only: whether the sakura-hanami strip is up, to join its row. */
    'sakura-hanami': {
      readings: Shaped<unknown>
    }
  }
}
