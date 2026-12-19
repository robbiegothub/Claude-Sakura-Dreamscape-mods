/** What sakura-hanami measures, as much of it as Clawd's bar shows. */
export type Readings = {
  model: string
  window: number
  tokens?: number
  /** Of the whole window. */
  percent?: number
  /** Of the way to auto-compaction, 0 to 1 and past it. */
  fill?: number
  fiveHour?: { percent: number; resetsAt?: string }
  week?: { percent: number; resetsAt?: string }
}

/** The part of sakura-spotify's song Clawd reads: whether it plays, and its tint. */
export type Song = {
  id: string
  title: string
  /** A track or a podcast episode (sakura-spotify always says; older readings may not). */
  kind?: 'track' | 'episode'
  artist: string
  /** Which of six tints the song takes, 0 to 5. */
  mood: number
  /** The song's length, and how far in it was at `at` (ms since the epoch). */
  durationMs: number
  progressMs: number
  at: number
  isPlaying: boolean
}

/** The part of sakura-spotify's connection Clawd's player reads. */
export type Playback = {
  status: 'signed-out' | 'signing-in' | 'idle' | 'playing' | 'paused' | 'offline' | 'problem'
  /** False once Spotify says controls need Premium. */
  canControl: boolean
  /** The device's volume, 0 to 100, when it can be set. */
  volume?: number
  /** Whether the song is in your Liked Songs. */
  liked?: boolean
}

/** What plays after the song, as sakura-spotify read it. */
export type UpNext = {
  forSong: string
  items: { title: string; artist: string; kind?: 'track' | 'episode'; durationMs?: number }[]
}

declare module 'claude-code' {
  interface PluginState {
    'sakura-clawd': {
      /** Bumped when Clawd's moment or bar changes, so only his bar and the scene redraw. */
      beat: Shaped<number>
    }
    /** Read only: what sakura-hanami measures, for the meters in Clawd's bar. */
    'sakura-hanami': {
      readings: Shaped<Readings | null>
    }
    /** Read only: the song sakura-spotify is playing, so Clawd can bop along. */
    'sakura-spotify': {
      song: Shaped<Song | null>
      playback: Shaped<Playback>
      queue: Shaped<UpNext | null>
    }
  }
}
