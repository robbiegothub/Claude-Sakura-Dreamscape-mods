/** The song now playing in the Music app, as the band and the sakura scene read it. */
export type Song = {
  /** The Music app's own id for the song in this library: a new id is a new song. */
  id: string
  title: string
  artist: string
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
 * Where the Music app stands.
 * - `unsupported`: not a Mac, where this mod has nothing to ask
 * - `closed`: the Music app isn't open (this mod never opens it by itself)
 * - `idle`: open, with no song loaded
 * - `playing`, `paused`: a song is loaded
 * - `problem`: the app could not be asked; see `detail`
 */
export type PlaybackStatus = 'unsupported' | 'closed' | 'idle' | 'playing' | 'paused' | 'problem'

export type Playback = {
  status: PlaybackStatus
  /** A short line for `/am` in `problem`. */
  detail?: string
  /** The Music app's volume, 0 to 100. */
  volume?: number
  /** Whether the song is a favorite. */
  favorited?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'sakura-apple-music': {
      /** Changes when the song does, and on a pause, a resume or a seek: never with each look. */
      song: Shaped<Song | null>
      playback: Shaped<Playback>
    }
    /** Read only: whether the sakura-hanami strip is up, to join its row. */
    'sakura-hanami': {
      readings: Shaped<unknown>
    }
  }
}
