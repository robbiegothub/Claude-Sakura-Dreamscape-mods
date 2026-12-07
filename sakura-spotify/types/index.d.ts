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

declare module 'claude-code' {
  interface PluginState {
    'sakura-spotify': {
      /**
       * Changes when the song does, and on a pause, a resume or a seek: never
       * with each poll, so the scene redraws rarely.
       */
      song: Shaped<Song | null>
      playback: Shaped<Playback>
    }
    /** Read only: whether the sakura-hanami strip is up, to join its row. */
    'sakura-hanami': {
      readings: Shaped<unknown>
    }
  }
}
