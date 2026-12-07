import type { EngineInterface, RenderInput, RenderNode } from 'claude-code'

// Album and show pictures for the side panel. A stub until the art feature
// fills it in: the panel calls these and draws without a picture meanwhile.

/**
 * The picture at `url` (an i.scdn.co address from Spotify), drawn about
 * `sizePx` CSS pixels square on the desktop (or the terminal's nearest cells),
 * for the pane being drawn; null where it can't show (not fetched yet, a
 * surface without pictures, no url).
 */
export async function artNode(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  url: string | undefined,
  sizePx: number,
): Promise<RenderNode | null> {
  void $
  void e
  void url
  void sizePx

  return null
}

/** Starts fetching a picture so it is ready by the time the panel draws it. */
export async function prefetchArt($: EngineInterface, url: string | undefined): Promise<void> {
  void $
  void url
}
