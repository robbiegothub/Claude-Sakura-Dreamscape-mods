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

      // [state: snippets]

      // [state: notes]

      // [state: more]
    }
    /** Read only: whether the sakura-hanami strip is up, to join its row. */
    'sakura-hanami': {
      readings: Shaped<unknown>
    }
  }
}
