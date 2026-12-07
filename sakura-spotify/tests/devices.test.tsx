import { expect, mock, test } from 'claude-code/testing'

import { devicesLine, deviceOfPlayer, parseDevices, pickDevice } from '../hooks/devices'

import type { Engine, On } from './kit'
import { BAND, CLIENT_ID, json, runCommand, TRACK } from './kit'

const DEVICES = {
  devices: [
    { id: 'dev-laptop', is_active: true, is_restricted: false, name: 'Laptop', type: 'Computer', volume_percent: 60 },
    { id: 'dev-phone', is_active: false, is_restricted: false, name: 'Phone', type: 'Smartphone', volume_percent: 80 },
    { id: 'dev-kitchen', is_active: false, is_restricted: false, name: 'Kitchen speaker', type: 'Speaker' },
    { id: 'dev-car', is_active: false, is_restricted: true, name: 'Car', type: 'Automobile' },
    { id: null, is_active: false, name: 'No id', type: 'Speaker' },
  ],
}

const PLAYING_ON_LAPTOP = { ...TRACK, device: { name: 'Laptop', type: 'Computer', volume_percent: 60, supports_volume: true } }

/** Signed in, a song playing on the laptop; Spotify lists DEVICES and answers each move with `moved`. */
async function deviceSession($: Engine, on: On, moved = 204) {
  const clock = mock.clock(on, { now: Date.parse('2026-12-07T12:00:00Z') })
  mock.store(on, { clientId: CLIENT_ID, refresh: { scheme: 'dpapi', blob: 'abcdef' } })
  const sent: string[] = []

  on('command.register', () => ({ value: { command: 'sp' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'fake-refresh', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('http.fetch', (_, e) => {
    const method = e.init?.method ?? 'GET'

    if (e.url.endsWith('/api/token')) {
      return json(200, { access_token: 'fake-access', expires_in: 3600, scope: 'user-modify-playback-state' })
    }

    if (e.url.includes('/me/library/contains')) {
      return json(200, [false])
    }

    if (e.url.endsWith('/me/player/devices')) {
      return json(200, DEVICES)
    }

    if (method === 'GET') {
      return json(200, PLAYING_ON_LAPTOP)
    }

    sent.push(`${method} ${e.url} ${String(e.init?.body ?? '')}`)

    return moved === 403
      ? json(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: 'PREMIUM_REQUIRED' } })
      : json(moved, null)
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  return { sent, sp: async (args: string) => (await runCommand($, 'sp', args)).text }
}

test('devices: the list, the one playing, and picking one by name', () => {
  const devices = parseDevices(JSON.stringify(DEVICES))

  expect(devices.map(d => d.name)).toEqual(['Laptop', 'Phone', 'Kitchen speaker', 'Car'])
  expect(devices[0]?.type).toBe('computer')
  expect(deviceOfPlayer(JSON.stringify(PLAYING_ON_LAPTOP))).toEqual({ name: 'Laptop', type: 'computer' })
  expect(deviceOfPlayer(JSON.stringify(TRACK))).toBe(null)
  expect(parseDevices('not json')).toEqual([])

  expect(pickDevice(devices, 'phone')).toEqual({ one: devices[1]! })
  expect(pickDevice(devices, 'kitchen')).toEqual({ one: devices[2]! })
  expect(pickDevice(devices, 'speaker')).toEqual({ one: devices[2]! })
  expect('many' in pickDevice(devices, 'a')).toBe(true)
  expect('none' in pickDevice(devices, 'tv')).toBe(true)

  expect(devicesLine(devices)).toBe('♪ Playing on Laptop · also open: Phone, Kitchen speaker, Car · /sp device <name> moves it')
  expect(devicesLine([])).toBe('♪ No Spotify devices are open right now: open Spotify on one first.')
})

test('/sp device lists the devices; /sp device <name> moves playback there', async ($, on) => {
  const { sent, sp } = await deviceSession($, on)

  expect(await sp('device')).toBe('♪ Playing on Laptop · also open: Phone, Kitchen speaker, Car · /sp device <name> moves it')
  expect(sent).toEqual([])

  expect(await sp('device kitchen')).toBe('♪ moved to Kitchen speaker')
  expect(sent).toEqual(['PUT https://api.spotify.com/v1/me/player {"device_ids":["dev-kitchen"]}'])

  expect(await sp('device laptop')).toBe('♪ Already playing on Laptop.')
  expect(await sp('device car')).toBe('♪ Car doesn’t take commands from outside Spotify.')
  expect(await sp('device tv')).toBe('♪ No open device is called “tv”. Playing on Laptop · also open: Phone, Kitchen speaker, Car · /sp device <name> moves it')
  expect(await sp('devices')).toBe(await sp('device'))
  expect(sent.length).toBe(1)
})

test('/sp device without Premium says so', async ($, on) => {
  const { sp } = await deviceSession($, on, 403)

  expect(await sp('device phone')).toBe('♪ That needs Spotify Premium (liking doesn’t).')
})

test('the band’s hover controls end with where it plays', async ($, on) => {
  await deviceSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /on Laptop/ }))?.text).toBe('  · on Laptop')
    await ui.unmount()
  }
})

test('/sp help lists the device word', async ($, on) => {
  const { sp } = await deviceSession($, on)

  expect((await sp('help'))?.includes('device [name]')).toBe(true)
})
