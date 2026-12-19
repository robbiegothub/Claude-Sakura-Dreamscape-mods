import { atom, read } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type { Song } from '../types'

import type { BandContext, Outcome, Pending } from './core'
import {
  accessToken,
  applySettings,
  clientIdOf,
  control,
  dropAccess,
  forget,
  hasRefreshInMemory,
  hasScope,
  keepRefresh,
  keepScopes,
  nextLookAt,
  noTokenOutcome,
  PENDING_FOR,
  quickLine,
  restartPolling,
  schedule,
  setAccess,
  setPlayback,
  setSong,
  setStatus,
  settingsNow,
  stop,
  unmuteVolume,
  wake,
} from './core'
import {
  ACCOUNTS,
  API,
  apiReason,
  authorizeUrl,
  challengeOf,
  form,
  isClientId,
  isLikeable,
  isStepLit,
  LIKE_SCOPE,
  lineOf,
  parseCallback,
  parseContains,
  parseQuick,
  parseTokens,
  quickHelp,
  randomToken,
  REDIRECT_URI,
  settingsOf,
  STRIP_COLUMNS,
  fitWords,
  SIGNED_OUT,
  tokenError,
  uriOf,
  VOLUME_GLYPHS,
  VOLUME_STEPS,
} from './spotify'
import type { Sealed } from './vault'
import { isSealed, whereKept } from './vault'

import { forgetLiked, toggleLike } from './like'
// Feature modules plug in through features.tsx; this file needs no change for one.
import { featuresBand, featuresRegister, featuresSp, featuresSpSignedOut, featuresSpUsages, isFeatureVerb } from './features'

const song = atom({ plugin: 'sakura-spotify', key: 'song' } as const, null, { shape: 'song-2' })
const playback = atom({ plugin: 'sakura-spotify', key: 'playback' } as const, SIGNED_OUT, {
  shape: 'playback-1',
})
// The sakura-hanami strip, when that mod runs: the song joins its row.
const sakuraReadings = atom({ plugin: 'sakura-hanami', key: 'readings' } as const, null, {
  shape: 'readings-1',
})

/** Whether the song has drawn in the sakura-hanami strip yet, this load. */
let hasJoined = false

/**
 * Whether a row holds sakura-clawd's bar, which draws the song and its buttons
 * itself: the song stays out of it, whichever of the two mods runs first.
 */
export function holdsClawdBar(node: unknown): boolean {
  const { props, children } = (node ?? {}) as { props?: { key?: unknown }; children?: unknown }

  return props?.key === 'clawd-band' || (Array.isArray(children) && children.some(holdsClawdBar))
}

// --------------------------------------------------------------- sign-in

async function beginSignIn($: EngineInterface, clientId: string): Promise<string> {
  const verifier = randomToken(64)
  const state = randomToken(16)
  const url = authorizeUrl(clientId, await challengeOf(verifier), state)
  const pending: Pending = { clientId, verifier, state, at: await $.clock.now() }

  await $.store.set('clientId', clientId)
  await $.store.set('pending', pending)
  await setPlayback($, { status: 'signing-in', authUrl: url, canControl: true })

  return [
    '♪ Spotify sign-in',
    '',
    `1. Open this page and approve: ${url}`,
    `2. Your browser then goes to ${REDIRECT_URI}?code=… and shows that it can't connect. That is expected.`,
    '3. Copy that whole address from the address bar and run: /spotify-login <the address>',
    '',
    'The band above the prompt has the same link.',
  ].join('\n')
}

async function finishSignIn($: EngineInterface, args: string): Promise<string> {
  const callback = parseCallback(args)
  const stored = (await $.store.get('pending')) as Pending | undefined
  const now = await $.clock.now()

  if (callback === null) {
    return '♪ That address has no sign-in code in it. Copy the whole 127.0.0.1 address from the browser.'
  }

  if ('error' in callback) {
    await $.store.delete('pending')
    await setPlayback($, SIGNED_OUT)

    return `♪ Spotify did not sign in (${callback.error}). Run /spotify-login to try again.`
  }

  if (stored === undefined || stored.state !== callback.state || now - stored.at > PENDING_FOR) {
    return '♪ That address is from another or an older sign-in. Run /spotify-login to start again.'
  }

  let res

  try {
    res = await $.http.fetch(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        grant_type: 'authorization_code',
        code: callback.code,
        redirect_uri: REDIRECT_URI,
        client_id: stored.clientId,
        code_verifier: stored.verifier,
      }),
      timeoutMs: 15_000,
    })
  } catch {
    return '♪ Spotify could not be reached. Check the connection and paste the address again (it works for a few minutes).'
  }

  const tokens = res.ok ? parseTokens(res.text) : null

  if (tokens === null || tokens.refresh === undefined) {
    return `♪ Spotify refused the sign-in: ${tokenError(res.status, res.text)}. Check the redirect URI is exactly ${REDIRECT_URI}, then run /spotify-login again.`
  }

  await $.store.delete('pending')
  setAccess(tokens.access, now + tokens.expiresIn * 1000)
  await keepScopes($, tokens.scope)
  forgetLiked()
  const kept = await keepRefresh($, tokens.refresh)
  await setPlayback($, { status: 'idle', canControl: (tokens.scope ?? '').includes('user-modify-playback-state') })
  restartPolling($, 200)

  return kept !== null
    ? `♪ Connected to Spotify. The sign-in is kept ${KEPT_FOR[kept.scheme]}; /spotify-logout removes it.`
    : '♪ Connected to Spotify for this session. The sign-in could not be encrypted here, so it is kept in memory only and you will sign in again next session.'
}

const KEPT_FOR: Record<Sealed['scheme'], string> = {
  dpapi: 'encrypted for your Windows account',
  keychain: 'in your macOS login Keychain',
  'secret-service': 'in your system keyring (libsecret)',
}

// ------------------------------------------------------------- /sp quick

async function quick($: EngineInterface, args: string): Promise<string> {
  const [first = '', ...words] = args.trim().split(/\s+/).filter(Boolean)
  const verb = first.toLowerCase()
  const pb = await read($, playback)
  const isSignedOut = pb.status === 'signed-out' || pb.status === 'signing-in'

  // A word a feature added: `/sp queue <song>`, `/sp join off`, ...
  if (isFeatureVerb(verb)) {
    if (isSignedOut && !featuresSpSignedOut(verb)) {
      return quickLine('signed-out', '')
    }

    return (await featuresSp($, verb, words)) ?? quickHelp(`“${verb}” isn’t a /sp command`, featuresSpUsages())
  }

  const asked = parseQuick(args)

  if (asked.kind === 'help') {
    return quickHelp(asked.problem, featuresSpUsages())
  }

  if (isSignedOut) {
    return quickLine('signed-out', '')
  }

  const now = await read($, song)
  const hasSong = now !== null && (pb.status === 'playing' || pb.status === 'paused')

  switch (asked.kind) {
    case 'like':
      return quickLine(await toggleLike($, true), '')
    case 'pause':
      if (!hasSong) {
        return quickLine('nothing-playing', '')
      }

      return pb.status === 'paused' ? '♪ already paused' : quickLine(await control($, 'pause', true), '♪ paused')
    case 'play':
      return pb.status === 'playing' && hasSong ? '♪ already playing' : quickLine(await control($, 'play', true), '♪ playing')
    case 'next':
      return quickLine(await control($, 'next', true), '♪ skipped')
    case 'volume':
      return quickLine(await control($, { volume: asked.volume }, true), `♪ volume ${asked.volume}%`)
  }
}

// ------------------------------------------------------------------- band

/**
 * The Spotify part of the band, for its own row or for sakura's strip:
 * the song, and on hover pause, skip and five volume bars. Null for none.
 */
async function part($: EngineInterface, e: RenderInput<'AbovePrompt'>, isJoined: boolean) {
  const settings = settingsNow()
  const pb = await read($, playback)
  const now = await read($, song)
  const { Box, Button, Link, Text } = $.ui.resolve(e)
  const lead = isJoined ? ' │ ♪ ' : '♪ '

  if (pb.status === 'signing-in' && pb.authUrl !== undefined) {
    return (
      <Box key="spotify" flexDirection="row">
        <Text dimColor>{lead}</Text>
        <Link href={pb.authUrl} label="Open Spotify sign-in" />
        <Text dimColor wrap="truncate-end">
          {', then /spotify-login <the 127.0.0.1 address>'}
        </Text>
      </Box>
    )
  }

  // With the hint turned off, nothing shows until you sign in.
  if (pb.status === 'signed-out' && !settings.signInHint) {
    return null
  }

  if (pb.status === 'signed-out' || pb.status === 'problem') {
    const words =
      pb.status === 'problem'
        ? `Spotify: ${pb.detail ?? 'something went wrong'}`
        : (pb.detail ?? (isJoined ? '/spotify-login' : 'Spotify: /spotify-login to show what is playing'))

    return (
      <Box key="spotify">
        <Text dimColor wrap="truncate-end">{`${lead}${words}`}</Text>
      </Box>
    )
  }

  if (now === null || pb.status === 'idle') {
    return null
  }

  const shown = pb.status === 'playing' ? 'playing' : pb.status === 'paused' ? 'paused' : 'offline'
  const canPlay = pb.canControl && shown !== 'offline'
  // Liking needs no Premium, so the heart shows even where playback controls can't.
  const canHeart = shown !== 'offline' && isLikeable(now)
  const volume = canPlay ? pb.volume : undefined
  // Cut to the room the row has: a title wider than the window widened the
  // part past its edge and carried the hover rows above it out of sight.
  const room = e.props.bodyColumns - lead.length - (isJoined ? STRIP_COLUMNS : 0)
  const words = fitWords(`${lineOf(now, shown).slice(2)}${pb.liked === true ? ' ♥' : ''}`, room)
  const ctx: BandContext = { e, now, pb, shown, canPlay, isJoined, lead }
  const before = settings.controls ? await featuresBand($, 'controls-start', ctx) : []
  const after = settings.controls ? await featuresBand($, 'controls-end', ctx) : []
  const lines = settings.controls ? await featuresBand($, 'hover-line', ctx) : []
  const hasControls = settings.controls && (canPlay || canHeart || before.length + after.length + lines.length > 0)

  // The part grows to the row's end, so hovering anywhere right of the song
  // counts. The controls open on a line of their own just above the song: the
  // desktop draws each Button natively, wider than the cells the band lays it
  // out in, so beside the song they would run off the edge. Above it, the song
  // stays under the pointer as the band grows upward.
  return (
    <Box key="spotify" flexDirection="column" flexGrow={1}>
      {hasControls ? (
        // Padding above the controls widens the hover area upward, so a pointer
        // drifting a little high while setting the volume keeps them open.
        <Box display="none" hover={{ display: 'flex' }} flexDirection="column" paddingTop="md">
          {lines}
          <Box key="controls" flexDirection="row">
            <Text dimColor>{' '.repeat(lead.length)}</Text>
            {before}
            {canPlay ? (
              <Box flexDirection="row">
                <Button
                  key="toggle"
                  plain
                  label={shown === 'playing' ? '⏸' : '▶'}
                  onPress={() => control($, shown === 'playing' ? 'pause' : 'play')}
                />
                <Text> </Text>
                <Button key="skip" plain label="⏭" onPress={() => control($, 'next')} />
                <Text> </Text>
              </Box>
            ) : null}
            {canHeart ? (
              <Button key="like" plain label={pb.liked === true ? '♥' : '♡'} onPress={() => toggleLike($)} />
            ) : null}
            {volume === undefined ? null : (
              <Box flexDirection="row">
                <Text dimColor>{'  '}</Text>
                <Button
                  key="mute"
                  plain
                  label={volume === 0 ? '🔇' : '🔈'}
                  onPress={() => control($, { volume: volume === 0 ? unmuteVolume() : 0 })}
                />
                <Text> </Text>
                {VOLUME_STEPS.map((step, i) => (
                  <Button
                    key={`vol-${step}`}
                    plain
                    label={VOLUME_GLYPHS[i]!}
                    dimColor={!isStepLit(step, volume)}
                    onPress={() => control($, { volume: step })}
                  />
                ))}
              </Box>
            )}
            {after}
          </Box>
        </Box>
      ) : null}
      <Text dimColor={shown !== 'playing'} wrap="truncate-end">
        {`${lead}${words}`}
      </Text>
    </Box>
  )
}

// ------------------------------------------------------------------ hooks

export const register: Register = (on, options) => {
  applySettings(settingsOf(options))
  // Each feature's hooks, from features.tsx.
  featuresRegister(on)

  on('session.start', async ($, e, next) => {
    const started = await next(e)

    await $.command.register({
      name: 'spotify-login',
      description: 'Connect Spotify for the now-playing band: give your app’s Client ID, then the address the browser lands on',
      argumentHint: '<client-id> | <the 127.0.0.1 address>',
      immediate: true,
    })
    await $.command.register({
      name: 'spotify-logout',
      description: 'Disconnect Spotify and delete the stored sign-in',
      immediate: true,
    })
    await $.command.register({
      name: 'sp',
      description: 'Spotify at a word: next, pause, play, like, vol 0–100, and more (/sp help)',
      argumentHint: 'next | pause | play | like | vol <0-100> | help',
      immediate: true,
    })
    await $.command.register({
      name: 'spotify',
      description: 'Show the Spotify band’s connection, song and polling',
      immediate: true,
    })

    const clientId = await clientIdOf($)
    const pending = (await $.store.get('pending')) as Pending | undefined
    const now = await $.clock.now()

    if (clientId !== undefined && isSealed(await $.store.get('refresh'))) {
      await setStatus($, 'idle')
      schedule($, 1_500)
    } else if (pending !== undefined && now - pending.at < PENDING_FOR) {
      const url = authorizeUrl(pending.clientId, await challengeOf(pending.verifier), pending.state)
      await setPlayback($, { status: 'signing-in', authUrl: url, canControl: true })
    } else {
      await setPlayback($, SIGNED_OUT)
    }

    return started
  })

  // Back at the keyboard after a quiet spell: look again soon, not in two minutes.
  on('prompt.submit', async ($, e, next) => {
    await wake($)

    return next(e)
  })

  // Its own row, until the song has joined the sakura-hanami strip: it steps
  // aside only once the join has drawn, so the song is never lost between them.
  // With the band turned off it draws nothing, while polling goes on for the
  // sakura scene's boat and tint.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const settings = settingsNow()

    if (!settings.band || e.props.hasSurvey || (hasJoined && settings.joinStrip && (await read($, sakuraReadings)) !== null)) {
      return next(e)
    }

    return (await part($, e, false)) ?? next(e)
  })

  // Joined to the sakura-hanami strip: whatever that row is, then the song.
  // Both mods pass the row along, so it joins in either order. Turned off,
  // the song never joins and keeps its own row.
  on('ui.render', { component: 'AbovePrompt', plugin: 'sakura-hanami' }, async ($, e, next) => {
    const settings = settingsNow()
    const beneath = await next(e)

    // Not joining, or no strip up (no readings yet, or a survey): the song keeps its own row.
    if (!settings.band || !settings.joinStrip || e.props.hasSurvey || (await read($, sakuraReadings)) === null) {
      return beneath
    }

    // sakura-clawd's bar already shows the song: it counts as joined, so the
    // own row steps aside too, and the song isn't drawn twice.
    const isClawds = holdsClawdBar(beneath)
    const joined = isClawds ? null : await part($, e, true)

    if (joined === null && !isClawds) {
      return beneath
    }

    // The first join: draw the own row again, so it steps aside now.
    if (!hasJoined) {
      hasJoined = true
      $.ui.invalidate('ui.render')
    }

    if (joined === null) {
      return beneath
    }

    const { Box } = $.ui.resolve(e)

    return (
      <Box key="spotify-join" flexDirection="row" flexGrow={1} alignItems="flex-end">
        {beneath}
        {joined}
      </Box>
    )
  })

  on('command.run', { command: 'spotify-login' }, async ($, e) => {
    const args = e.args.trim()

    if (args.includes('?')) {
      return { text: await finishSignIn($, args), isTextDisplayOnly: true }
    }

    if (isClientId(args)) {
      return { text: await beginSignIn($, args.toLowerCase()), isTextDisplayOnly: true }
    }

    const saved = await clientIdOf($)

    if (args === '' && saved !== undefined) {
      return { text: await beginSignIn($, saved), isTextDisplayOnly: true }
    }

    return {
      text: [
        '♪ Give your Spotify app’s Client ID: /spotify-login <client-id>',
        '',
        'From developer.spotify.com/dashboard → your app → Settings. The app needs the',
        `redirect URI ${REDIRECT_URI} and the Web API ticked. No client secret is used.`,
      ].join('\n'),
      isTextDisplayOnly: true,
    }
  })

  on('command.run', { command: 'spotify-logout' }, async $ => {
    stop()
    await forget($)
    await $.store.delete('pending')
    await $.store.delete('scopes')
    forgetLiked()
    await setSong($, null)
    await setPlayback($, SIGNED_OUT)

    return {
      text: '♪ Disconnected from Spotify; the stored sign-in is deleted. Your Client ID is kept, so /spotify-login alone signs in again.',
      isTextDisplayOnly: true,
    }
  })

  on('command.run', { command: 'sp' }, async ($, e) => ({ text: await quick($, e.args), isTextDisplayOnly: true }))

  on('command.run', { command: 'spotify' }, async $ => {
    const pb = await read($, playback)
    const now = await read($, song)
    const clock = await $.clock.now()
    const stored = await $.store.get('refresh')
    const lines = ['♪ Spotify band', '', `status    ${pb.status}${pb.detail === undefined ? '' : `: ${pb.detail}`}`]
    const nextAt = nextLookAt()

    if (now !== null) {
      lines.push(`song      ${now.title}${now.artist === '' ? '' : ` — ${now.artist}`} (${now.kind}, light tint ${now.mood})`)
      const like = await hasScope($, LIKE_SCOPE)
      lines.push(
        `liked     ${pb.liked === undefined ? 'unknown' : pb.liked ? 'yes ♥' : 'no'}${like === false ? ' (run /spotify-login once more to allow liking)' : ''}`,
      )
    }

    lines.push(
      `next look ${nextAt === undefined ? 'none scheduled' : `in ${Math.max(0, Math.round((nextAt - clock) / 1000))}s`}`,
      `controls  ${pb.canControl ? 'pause and skip on hover' : 'off (Premium or permission missing)'}`,
      `sign-in   ${isSealed(stored) ? `stored, ${whereKept(stored)}` : hasRefreshInMemory() ? 'in memory for this session only' : 'none'}`,
      `client ID ${(await clientIdOf($)) === undefined ? 'not set' : 'set'}`,
    )

    return { text: lines.join('\n'), isTextDisplayOnly: true }
  })
}
