import type { AgentInfo } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { atWork, helpersPiece } from '../hooks/helpers'

import { BAND, NOW, startSession } from './kit'

test('the helpers piece counts those at work, and says nothing for none', () => {
  expect(helpersPiece(0)).toBe(null)
  expect(helpersPiece(1)).toBe('⚘ 1 helper')
  expect(helpersPiece(3)).toBe('⚘ 3 helpers')
  expect(
    atWork([{ status: 'running' }, { status: 'pending' }, { status: 'waiting' }, { status: 'idle' }, { status: 'completed' }, { status: 'killed' }]),
  ).toBe(3)
})

test('helpers at work show in the glance, and leave it when they finish', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const agents = { list: [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'running' }] }

  // A stand-in list: only `status` is read, so the rest of AgentInfo is left out.
  on('agent.list', () => ({ value: agents.list as unknown as AgentInfo[] }))
  await startSession($, on)

  const line = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const text = (await ui.find({ type: 'Text', text: /helper/ }))?.text
    await ui.unmount()

    return text
  }

  expect(await line()).toBe('⚘ 2 helpers')

  // One finishes without a word: the slow recount catches it.
  agents.list = [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'completed' }]
  await clock.advance(20_000)
  expect(await line()).toBe('⚘ 1 helper')

  agents.list = [{ id: 'a1', status: 'completed' }, { id: 'a2', status: 'completed' }]
  await clock.advance(20_000)
  expect(await line()).toBe(undefined)
})
