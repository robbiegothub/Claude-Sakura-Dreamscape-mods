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
      /**
       * The git glance's last reads, for its hover line and `/desk git`:
       * `status` from `git status` (null outside a repository or before the
       * first read), `pr` the branch's open pull request and its checks.
       */
      git: Shaped<{
        isRepo: boolean
        status: {
          /** null when detached */
          branch: string | null
          /** null before the first commit */
          oid: string | null
          upstream: string | null
          ahead: number
          behind: number
          changed: number
        } | null
        pr: {
          number: number
          passed: number
          running: number
          /** The failing checks' names. */
          failed: string[]
        } | null
      } | null>

      // [state: activity]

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
