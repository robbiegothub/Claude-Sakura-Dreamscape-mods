import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput, RenderNode } from 'claude-code'

// Album and show pictures for the side panel.
//
// `prefetchArt` fetches a picture's bytes once (from an event, never while
// drawing) into a small cache in module memory, then bumps `artReady`;
// `artNode` reads `artReady` while drawing, which subscribes the pane to it, so
// the pane alone redraws when a picture lands. A reload empties the cache (the
// module's variables start over): `artNode` notes what it then misses, and the
// next look at the player (`prefetchMissed`, from the hub) fetches it again.
//
// The bytes come through `$.http.stream(url, init, { as: 'bytes' })`, whose
// pieces are base64: `$.http.fetch` answers the body as text alone, which
// would mangle a JPEG.
//
// Desktop, VS Code and mobile draw an `Svg` that embeds the picture as a
// `data:` image under a rounded clip; the terminal's `Image` takes PNG or raw
// pixels only, so a JPEG (what Spotify serves) draws nothing there.

/** Bumped each time a picture lands in the cache: the pane reads it to redraw. */
const artReady = atom({ plugin: 'sakura-spotify', key: 'artReady' } as const, 0, { shape: 'art-ready-1' })

/** Where Spotify's pictures come from; anything else is refused. */
export const ART_ORIGIN = 'https://i.scdn.co/'

/** How many pictures the cache holds; past it, the oldest goes. */
export const ART_CACHE_CAP = 24

/** The most characters an `Svg`'s `source` may hold. */
export const SVG_SOURCE_MAX = 131_072

/** The room the markup around the base64 takes, with a margin. */
const SVG_OVERHEAD = 1_024

/** The most base64 characters a picture may have to be drawn (and kept). */
export const ART_BASE64_MAX = SVG_SOURCE_MAX - SVG_OVERHEAD

/** How long one picture may take to fetch. */
const FETCH_TIMEOUT_MS = 10_000

export type ArtMime = 'image/jpeg' | 'image/png'

/** A cached picture: its bytes as base64, or null when too big to draw. */
export type ArtEntry = { mime: ArtMime; base64: string | null }

// ------------------------------------------------------------------ cache

/** A small first-in, first-out cache: a hit does not refresh an entry's place. */
export class ArtCache {
  private readonly entries = new Map<string, ArtEntry>()

  constructor(readonly cap: number = ART_CACHE_CAP) {}

  get(url: string): ArtEntry | undefined {
    return this.entries.get(url)
  }

  has(url: string): boolean {
    return this.entries.has(url)
  }

  set(url: string, entry: ArtEntry): void {
    this.entries.delete(url)
    this.entries.set(url, entry)

    while (this.entries.size > this.cap) {
      const oldest = this.entries.keys().next().value

      if (oldest === undefined) {
        break
      }

      this.entries.delete(oldest)
    }
  }

  get size(): number {
    return this.entries.size
  }

  keys(): string[] {
    return [...this.entries.keys()]
  }

  clear(): void {
    this.entries.clear()
  }
}

/** The pictures fetched so far, for this copy of the module. */
export const artCache = new ArtCache()

/** Pictures being fetched now, so two asks for one fetch it once. */
const inFlight = new Set<string>()

/** The most missed pictures remembered for the next player look. */
export const MISSED_CAP = 8

/**
 * Pictures the pane asked for and the cache lacked (a reload emptied it, a
 * fetch failed), newest last: the next player look fetches them, since
 * drawing never does. Module memory, written while drawing, never state.
 */
const missed = new Set<string>()

/** Notes a picture the pane wanted and did not have, keeping the newest few. */
export function noteMissed(url: string): void {
  missed.delete(url)
  missed.add(url)

  while (missed.size > MISSED_CAP) {
    const oldest = missed.values().next().value

    if (oldest === undefined) {
      break
    }

    missed.delete(oldest)
  }
}

/** The pictures noted as missed, oldest first. */
export function missedArt(): string[] {
  return [...missed]
}

/** Empties the cache and the missed list, as a reload does (for tests). */
export function resetArt(): void {
  artCache.clear()
  missed.clear()
}

// ------------------------------------------------------------------ pure helpers

/** Whether `url` is one of Spotify's picture addresses (https://i.scdn.co/...). */
export function isArtUrl(url: string | undefined): url is string {
  return typeof url === 'string' && url.startsWith(ART_ORIGIN) && url.length > ART_ORIGIN.length && !/\s/.test(url)
}

// Spotify's picture ids start with a tag that names the size; the rest is the
// same for every size of one picture. 640px pictures run past what an Svg can
// hold, and 64px ones blur at the panel's size, so both are swapped for the
// 300px one, which suits ~120 CSS pixels on a sharp screen and fits.
const SIZE_SWAPS: readonly (readonly [from: string, to: string])[] = [
  // Albums: 640 and 64 to 300.
  ['ab67616d0000b273', 'ab67616d00001e02'],
  ['ab67616d00004851', 'ab67616d00001e02'],
  // Shows and episodes: 640 and 64 to 300.
  ['ab6765630000ba8a', 'ab67656300005f1f'],
  ['ab6765630000f68d', 'ab67656300005f1f'],
]

/**
 * The address actually fetched for `url`: Spotify's 300px size of the same
 * picture where the address names another size, else `url` itself. The cache
 * is keyed by `url` as the panel gives it, so both sides agree.
 */
export function fetchUrlFor(url: string): string {
  const path = url.slice(ART_ORIGIN.length)

  for (const [from, to] of SIZE_SWAPS) {
    const at = path.indexOf(from)

    if (at >= 0) {
      return ART_ORIGIN + path.slice(0, at) + to + path.slice(at + from.length)
    }
  }

  return url
}

/** Standard base64 of `bytes`. */
export function base64OfBytes(bytes: Uint8Array): string {
  let binary = ''

  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }

  return btoa(binary)
}

/** The bytes of standard base64 `text`. */
export function bytesOfBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes
}

/** One base64 text of a body that came in pieces (each piece decodes by itself). */
export function joinBase64(pieces: readonly string[]): string {
  if (pieces.length === 1) {
    return pieces[0] ?? ''
  }

  return btoa(pieces.map(piece => atob(piece)).join(''))
}

/** What the picture is: by its `content-type`, else by its first bytes; JPEG when unsure. */
export function mimeOf(contentType: string | undefined, base64: string): ArtMime {
  const type = (contentType ?? '').toLowerCase()

  if (type.includes('png')) {
    return 'image/png'
  }

  if (type.includes('jpeg') || type.includes('jpg')) {
    return 'image/jpeg'
  }

  const head = atob(base64.slice(0, 12))

  return head.startsWith('\x89PNG') ? 'image/png' : 'image/jpeg'
}

/** Whether `base64` opens as a PNG does: its signature, then the IHDR chunk. */
export function hasPngHeader(base64: string): boolean {
  try {
    return atob(base64.slice(0, 24)).startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR')
  } catch {
    return false
  }
}

/** The corner's radius for a picture `sizePx` across: soft, never sharp. */
export function cornerOf(sizePx: number): number {
  return Math.max(3, Math.round(sizePx * 0.1))
}

/**
 * The Svg source drawing the picture `sizePx` square with soft rounded
 * corners; null when it would pass the Svg's 131072-character limit.
 */
export function artSvgSource(mime: ArtMime, base64: string, sizePx: number): string | null {
  const size = Math.max(1, Math.round(sizePx))
  const r = cornerOf(size)
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs><clipPath id="art-corner"><rect width="${size}" height="${size}" rx="${r}" ry="${r}"/></clipPath></defs>` +
    `<image href="data:${mime};base64,${base64}" width="${size}" height="${size}" ` +
    `preserveAspectRatio="xMidYMid slice" clip-path="url(#art-corner)"/>` +
    '</svg>'

  return source.length <= SVG_SOURCE_MAX ? source : null
}

/** The terminal cells a picture about `sizePx` CSS pixels square takes. */
export function cellsOf(sizePx: number): { columns: number; rows: number } {
  const columns = Math.min(255, Math.max(2, Math.round(sizePx / 8)))

  return { columns, rows: Math.min(255, Math.max(1, Math.round(columns / 2))) }
}

// ------------------------------------------------------------------ fetching

/** Fetches `url`'s bytes as base64 with the response's content type; null on a failure. */
async function fetchBytes($: EngineInterface, url: string): Promise<{ base64: string; contentType?: string } | null> {
  const feed = $.http.stream(url, { timeoutMs: FETCH_TIMEOUT_MS }, { as: 'bytes' })
  const pieces: string[] = []

  for await (const piece of feed) {
    if (piece.base64 !== undefined) {
      pieces.push(piece.base64)
    }
  }

  const response = await feed.result

  if (!response.ok || pieces.length === 0) {
    return null
  }

  return { base64: joinBase64(pieces), contentType: response.headers['content-type'] }
}

/**
 * Starts fetching a picture so it is ready by the time the panel draws it.
 *
 * Call it from an event (a player look, a pane opening), never from a render
 * hook: it fetches and writes state. Only https://i.scdn.co/ addresses are
 * fetched; one cached or already on its way is not fetched again. It resolves
 * once the picture is in (or failed), within about ten seconds, and never
 * rejects. The pane redraws by itself once the picture lands.
 */
export async function prefetchArt($: EngineInterface, url: string | undefined): Promise<void> {
  if (!isArtUrl(url) || artCache.has(url) || inFlight.has(url)) {
    return
  }

  inFlight.add(url)

  try {
    const wanted = fetchUrlFor(url)
    let got = await fetchBytes($, wanted).catch(() => null)

    if (got === null && wanted !== url) {
      got = await fetchBytes($, url).catch(() => null)
    }

    if (got === null) {
      return
    }

    const mime = mimeOf(got.contentType, got.base64)

    artCache.set(url, { mime, base64: got.base64.length <= ART_BASE64_MAX ? got.base64 : null })
    await update($, artReady, n => (n ?? 0) + 1).catch(() => undefined)
  } finally {
    inFlight.delete(url)
  }
}

/**
 * Fetches the pictures the pane missed, once each: called on each look at the
 * player, so a pane drawn after a reload gets its picture back within a poll.
 * A picture that fails again waits until the pane misses it again.
 */
export async function prefetchMissed($: EngineInterface): Promise<void> {
  const urls = missedArt()

  missed.clear()

  for (const url of urls) {
    await prefetchArt($, url)
  }
}

// ------------------------------------------------------------------ drawing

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
  if (!isArtUrl(url) || !(sizePx > 0)) {
    return null
  }

  // Read first, hit or miss: the read subscribes this pane, so it redraws once
  // a picture lands. A refused read only costs that redraw.
  await read($, artReady).catch(() => 0)

  const entry = artCache.get(url)

  if (entry === undefined) {
    if (!inFlight.has(url)) {
      noteMissed(url)
    }

    return null
  }

  if (entry.base64 === null) {
    return null
  }

  // By the surface, not by which names the table answers: the terminal's table
  // answers `Svg` too, as an empty box.
  if (e.surface === 'terminal') {
    // The terminal's Image takes PNG or raw pixels, never JPEG; and the engine
    // refuses the whole tree over a PNG without its header, so check it first.
    if (entry.mime !== 'image/png' || !hasPngHeader(entry.base64)) {
      return null
    }

    const { Image } = $.ui.resolve(e)
    const { columns, rows } = cellsOf(sizePx)

    return <Image source={{ png: entry.base64 }} columns={columns} rows={rows} alt="album art" />
  }

  const { Svg } = $.ui.resolve(e)
  const source = artSvgSource(entry.mime, entry.base64, sizePx)

  if (source === null) {
    return null
  }

  return <Svg source={source} alt="album art" width={Math.round(sizePx)} height={Math.round(sizePx)} />
}
