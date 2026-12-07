import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Device } from '../types'

import type { BandContext, PlayerLook } from './core'
import { quickLine, send } from './core'

// The device picker: which Spotify device is playing, shown at the end of the
// band's hover controls, and `/sp device <name>` to move playback to another
// (a laptop, a phone, a speaker). Moving needs Premium, as the controls do.

/** The device playing now, from each look at the player; changes only when it does. */
const device = atom({ plugin: 'sakura-spotify', key: 'device' } as const, null, { shape: 'device-1' })

/** The devices `GET /me/player/devices` answered, with an id to move to; unreadable ones left out. */
export function parseDevices(text: string): (Device & { id: string; isActive: boolean; isRestricted: boolean })[] {
  try {
    const body = JSON.parse(text) as { devices?: unknown }

    if (!Array.isArray(body.devices)) {
      return []
    }

    return body.devices.flatMap(one => {
      const d = one as { id?: unknown; name?: unknown; type?: unknown; is_active?: unknown; is_restricted?: unknown }

      return typeof d.id === 'string' && typeof d.name === 'string'
        ? [
            {
              id: d.id,
              name: d.name,
              type: typeof d.type === 'string' ? d.type.toLowerCase() : 'device',
              isActive: d.is_active === true,
              isRestricted: d.is_restricted === true,
            },
          ]
        : []
    })
  } catch {
    return []
  }
}

/** The device in the player endpoint's answer, or null for none. */
export function deviceOfPlayer(text: string): Device | null {
  try {
    const body = JSON.parse(text) as { device?: { name?: unknown; type?: unknown } | null }
    const d = body.device

    return d !== null && d !== undefined && typeof d.name === 'string'
      ? { name: d.name, type: typeof d.type === 'string' ? d.type.toLowerCase() : 'device' }
      : null
  } catch {
    return null
  }
}

type Listed = ReturnType<typeof parseDevices>[number]

/**
 * Which device the words name: the exact name first (any case), then one
 * whose name starts with the words, then one that holds them.
 */
export function pickDevice(devices: readonly Listed[], words: string): { one: Listed } | { many: Listed[] } | { none: true } {
  const wanted = words.trim().toLowerCase()

  for (const fits of [
    (name: string) => name === wanted,
    (name: string) => name.startsWith(wanted),
    (name: string) => name.includes(wanted),
  ]) {
    const found = devices.filter(d => fits(d.name.toLowerCase()))

    if (found.length === 1) {
      return { one: found[0]! }
    }

    if (found.length > 1) {
      return { many: found }
    }
  }

  return { none: true }
}

/** `/sp device` with no name: where it plays, and where it could. */
export function devicesLine(devices: readonly Listed[]): string {
  if (devices.length === 0) {
    return '♪ No Spotify devices are open right now: open Spotify on one first.'
  }

  const active = devices.find(d => d.isActive)
  const others = devices.filter(d => d !== active).map(d => d.name)
  const where = active === undefined ? '♪ Nothing is playing on a device' : `♪ Playing on ${active.name}`

  return others.length === 0
    ? `${where}; no other device is open.`
    : `${where} · also open: ${others.join(', ')} · /sp device <name> moves it`
}

/** Keeps the device playing now, writing only when it changes. */
export async function noteDevice($: EngineInterface, look: PlayerLook): Promise<void> {
  const now = deviceOfPlayer(look.text)
  const last = await read($, device)

  if (JSON.stringify(last) !== JSON.stringify(now)) {
    await update($, device, () => now)
  }
}

/** `/sp device [name]`: list the devices, or move playback to one. */
export async function deviceWords($: EngineInterface, words: string[]): Promise<string> {
  const listed = await send($, 'GET', 'me/player/devices', { quiet: true, lookAgainMs: null })

  if (listed.outcome !== 'ok' || listed.res === undefined) {
    return quickLine(listed.outcome, '')
  }

  const devices = parseDevices(listed.res.text)

  if (words.length === 0) {
    return devicesLine(devices)
  }

  const picked = pickDevice(devices, words.join(' '))

  if ('none' in picked) {
    return `♪ No open device is called “${words.join(' ')}”. ${devicesLine(devices).slice(2)}`
  }

  if ('many' in picked) {
    return `♪ Which one: ${picked.many.map(d => d.name).join(', ')}?`
  }

  const target = picked.one

  if (target.isActive) {
    return `♪ Already playing on ${target.name}.`
  }

  if (target.isRestricted) {
    return `♪ ${target.name} doesn’t take commands from outside Spotify.`
  }

  // No `play`: the song keeps playing, or stays paused, as it was.
  const { outcome } = await send($, 'PUT', 'me/player', { quiet: true, json: { device_ids: [target.id] }, lookAgainMs: 1_500 })

  return quickLine(outcome, `♪ moved to ${target.name}`)
}

/** The band's hover controls end with where it plays: dim, and only when known. */
export async function devicePiece($: EngineInterface, ctx: BandContext): Promise<RenderNode | null> {
  const now = await read($, device)

  if (now === null || ctx.shown === 'offline') {
    return null
  }

  const { Text } = $.ui.resolve(ctx.e)

  return (
    <Text key="device" dimColor wrap="truncate-end">
      {`  · on ${now.name}`}
    </Text>
  )
}
