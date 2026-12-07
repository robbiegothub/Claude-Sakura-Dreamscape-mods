import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Song } from '../types'

import type { Outcome } from './core'
import { accessToken, dropAccess, hasScope, noTokenOutcome, setPlayback, SIGNED_OUT } from './core'
import { API, apiReason, isLikeable, LIKE_SCOPE, parseContains, uriOf } from './spotify'

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, SIGNED_OUT, {
  shape: 'playback-1',
})

// Liking: whether the song is in your Liked Songs, asked once per song, and
// the heart that adds or removes it.


/** The song whose liked state was last asked for, so each song asks once. */
let likedFor: string | undefined

/** Asks again for the next song (after a sign-in or sign-out). */
export function forgetLiked(): void {
  likedFor = undefined
}

const RELOGIN_TO_LIKE =
  '♡ To like songs, run /spotify-login once more: it asks Spotify for permission to save to your library.'

/** Asks Spotify once per song whether it is in your Liked Songs. */
export async function checkLiked($: EngineInterface, now: Song, token: string): Promise<void> {
  if (likedFor === now.id) {
    return
  }

  likedFor = now.id
  const { liked: _was, ...rest } = await read($, playback)
  await setPlayback($, rest)

  if (!isLikeable(now)) {
    return
  }

  try {
    const res = await $.http.fetch(`${API}/me/library/contains?uris=${encodeURIComponent(uriOf(now))}`, {
      headers: { authorization: `Bearer ${token}` },
      timeoutMs: 10_000,
    })
    const liked = res.ok ? parseContains(res.text) : undefined

    if (liked !== undefined && (await read($, song))?.id === now.id) {
      await setPlayback($, { ...(await read($, playback)), liked })
    }
  } catch {
    // Offline: the heart stays hollow until the next song asks again.
    likedFor = undefined
  }
}

/**
 * Likes the song, or unlikes one already liked: shown at once, undone if
 * Spotify refuses. Toasts how it went unless `quiet` (`/sp` says it instead).
 */
export async function toggleLike($: EngineInterface, quiet = false): Promise<Outcome> {
  const say = (text: string, timeoutMs?: number) => {
    if (!quiet) {
      $.ui.toast(text, timeoutMs === undefined ? undefined : { timeoutMs })
    }
  }
  const now = await read($, song)

  if (now === null) {
    return 'nothing-playing'
  }

  if (!isLikeable(now)) {
    return 'not-likeable'
  }

  if ((await hasScope($, LIKE_SCOPE)) === false) {
    say(RELOGIN_TO_LIKE, 8_000)

    return 'relogin-to-like'
  }

  const token = await accessToken($)

  if (typeof token !== 'string') {
    say('♪ Spotify is not connected right now.')

    return noTokenOutcome(token)
  }

  const before = await read($, playback)
  const isLiked = before.liked === true
  await setPlayback($, { ...before, liked: !isLiked })

  let res

  try {
    res = await $.http.fetch(`${API}/me/library?uris=${encodeURIComponent(uriOf(now))}`, {
      method: isLiked ? 'DELETE' : 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: '',
      timeoutMs: 10_000,
    })
  } catch {
    await setPlayback($, { ...(await read($, playback)), liked: isLiked })
    say('♪ Spotify could not be reached.')

    return 'offline'
  }

  if (res.ok) {
    say(isLiked ? '♡ Removed from your Liked Songs' : '♥ Added to your Liked Songs', 2_500)

    return isLiked ? 'unliked' : 'liked'
  }

  await setPlayback($, { ...(await read($, playback)), liked: isLiked })
  const { message } = apiReason(res.text)

  if (res.status === 401 || res.status === 403) {
    if (res.status === 401) {
      dropAccess()
    }

    say(res.status === 403 ? RELOGIN_TO_LIKE : '♪ Spotify: try again in a moment.', 8_000)

    return res.status === 403 ? 'relogin-to-like' : { error: 'try again in a moment' }
  }

  say(`♪ Spotify: ${message ?? `HTTP ${res.status}`}`)

  return { error: message ?? `HTTP ${res.status}` }
}
