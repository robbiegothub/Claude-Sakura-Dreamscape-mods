/**
 * The glance in the strip: each feature's short piece of text, by its id.
 * A feature writes its own piece when what it shows changes (never while
 * drawing); the strip draws the pieces in a fixed order, dim.
 */
export type Glance = {
  parts: Record<string, string>
}

declare module 'claude-code' {
  interface PluginState {
    'sakura-desk': {
      /** The strip's glance; null until a feature has something to show. */
      glance: Shaped<Glance | null>

      // Features add their state below, each on its own line by its marker.

      // [state: git]

      // [state: activity]
      /** The main conversation's reply while it runs (what the activity piece says); null between replies. */
      activity: Shaped<{
        turnId: string
        startedAt: number
        label: string
        running: { id: string; label: string; isAgent: boolean }[]
        reads: number
        idleSince: number | null
        recent: string[]
      } | null>

      // [state: focus]
      /** The /timer focus timer running now (a focus or a break); null when none. */
      focus: Shaped<{ kind: 'focus' | 'break'; minutes: number; startedAt: number; endsAt: number } | null>

      // [state: snippets]

      // [state: notes]
      /** This project's notes, read from the store for the desk pane to draw. */
      notes: Shaped<{ id: string; text: string; at: number }[]>
      /** This session's bookmarks, newest first; kept with the conversation. */
      marks: Shaped<{ id: string; name: string; at: number; row: string; words: string }[]>

      // [state: more]
    }
    /** Read only: whether the sakura-hanami strip is up, to join its row. */
    'sakura-hanami': {
      readings: Shaped<unknown>
    }
  }
}
