import { expect, mock, test } from 'claude-code/testing'

import { cleanNote, glanceLine, NOTE_CHARS, NOTES_MAX, NOTES_PANE, projectKey } from '../hooks/notes'
import type { Note } from '../hooks/notes'

import type { Engine, On } from './kit'
import { NOW, runCommand, startSession } from './kit'

// The desk pane: notes per project, kept in the store. Every note and path
// here is made up.

const ALPHA = '/work/alpha'
const BETA = '/work/beta'

const PANE = {
  plugin: 'sakura-desk',
  component: 'Pane',
  requestId: NOTES_PANE,
  props: {
    title: 'Desk',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const note = (n: number): Note => ({ id: `fake${n}`, text: `fake note ${n}`, at: NOW + n })

/**
 * The world beneath the desk: a store in memory, the working folder (changed
 * by `world.cwd = …`), the panes open, and the toasts.
 */
function deskWorld(on: On, store: Record<string, unknown> = {}) {
  const kept = new Map(Object.entries(store))
  const world = {
    cwd: ALPHA,
    panes: new Set<string>(),
    toasts: [] as string[],
    kept,
  }

  mock.clock(on, { now: NOW })
  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    kept.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...kept.keys()] }))
  on('session.cwd', () => ({ value: world.cwd }))
  on('ui.open', (_, e) => {
    world.panes.add(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    world.panes.delete(e.id)

    return { value: undefined }
  })
  on('ui.panes', () => ({ value: [...world.panes].map(id => ({ id, title: 'Desk', isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.toast', (_, e) => {
    world.toasts.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })

  return world
}

/** The notes the store keeps for a folder. */
function storedFor(kept: Map<string, unknown>, folder: string): Note[] {
  return ((kept.get(projectKey(folder)) as { items?: Note[] } | undefined)?.items ?? []) as Note[]
}

async function mountPane($: Engine, surface: 'terminal' | 'desktop', placement: 'dock' | 'widget' = 'dock') {
  return $.ui.mount({ ...PANE, surface, props: { ...PANE.props, placement } })
}

/** The pane's buttons whose key starts with `lead`, in order. */
async function buttons(ui: Awaited<ReturnType<typeof mountPane>>, lead: string) {
  return (await ui.findAll({ type: 'Button' })).filter(one => one.key?.startsWith(lead))
}

// ------------------------------------------------------------------ helpers

test('a folder becomes one key, the same however it is spelled, and never shows its path', () => {
  expect(projectKey('C:\\Work\\Alpha\\')).toBe(projectKey('c:/work/alpha'))
  expect(projectKey('/work/alpha/')).toBe(projectKey('/work/alpha'))
  expect(projectKey('/work/alpha')).not.toBe(projectKey('/work/beta'))
  // A POSIX path keeps its case.
  expect(projectKey('/work/Alpha')).not.toBe(projectKey('/work/alpha'))
  expect(projectKey('/work/alpha')).toMatch(/^notes\/[0-9a-f]{16}$/)
})

test('a note is one line, cut to its length; the glance counts', () => {
  expect(cleanNote('  buy\n fake   milk ')).toBe('buy fake milk')
  expect([...cleanNote('x'.repeat(500))].length).toBe(NOTE_CHARS)
  expect(cleanNote('x'.repeat(500)).endsWith('…')).toBe(true)
  expect(glanceLine(3)).toBe('3 notes')
  expect(glanceLine(1)).toBe('1 note')
})

// --------------------------------------------------------------------- notes

test('the pane: notes with a ✓ each and an Input, dim, on both surfaces', async ($, on) => {
  deskWorld(on, { [projectKey(ALPHA)]: { items: [note(1), note(2)] } })
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface)

    expect((await ui.find({ type: 'Text', text: /^notes$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^fake note 1$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^fake note 2$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'done-fake1' }))?.props.label).toBe('✓')
    expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('add a note…')
    await ui.unmount()
  }
})

test('a note added through the Input is kept, the field starts over; ✓ takes it away', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface)
    const field = await ui.find({ type: 'Input' })
    await ui.input({ key: field!.key!, text: '  fake follow-up\nwith the team ' })

    expect(storedFor(world.kept, ALPHA).map(one => one.text)).toEqual(['fake follow-up with the team'])
    expect((await ui.find({ type: 'Text', text: /^fake follow-up/ }))?.text).toBe('fake follow-up with the team')
    // A new key: the field is drawn again, empty.
    expect((await ui.find({ type: 'Input' }))?.key).not.toBe(field!.key)

    // Enter on an empty field adds nothing.
    await ui.input({ key: (await ui.find({ type: 'Input' }))!.key!, text: '   ' })
    expect(storedFor(world.kept, ALPHA)).toHaveLength(1)

    const id = storedFor(world.kept, ALPHA)[0]!.id
    await ui.press({ key: `done-${id}` })
    expect(world.kept.has(projectKey(ALPHA))).toBe(false)
    expect(await ui.find({ type: 'Text', text: /^fake follow-up/ })).toBe(undefined)
    await ui.unmount()
  }
})

test('/desk note adds one from the prompt without opening the pane', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)

  expect((await runCommand($, 'desk', 'note fake idea for later')).text).toBe('🌸 noted (1 note here)')
  expect((await runCommand($, 'desk', 'note')).text).toBe('🌸 a note needs some words: /desk note <text>')
  expect(storedFor(world.kept, ALPHA).map(one => one.text)).toEqual(['fake idea for later'])
  expect(world.panes.size).toBe(0)
})

test('/desk notes opens the pane, and again closes it', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)

  expect((await runCommand($, 'desk', 'notes')).text).toBe('🌸 desk open beside the chat (/desk notes again closes it)')
  expect([...world.panes]).toEqual([NOTES_PANE])
  expect((await runCommand($, 'desk', 'notes')).text).toBe('🌸 desk closed')
  expect(world.panes.size).toBe(0)
})

test('notes are kept per project: another folder has its own, and the store holds no path', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)

  await runCommand($, 'desk', 'note fake alpha note')
  world.cwd = BETA
  await runCommand($, 'desk', 'notes')

  let ui = await mountPane($, 'desktop')
  expect(await ui.find({ type: 'Text', text: /fake alpha note/ })).toBe(undefined)
  await ui.unmount()

  await runCommand($, 'desk', 'note fake beta note')
  expect(storedFor(world.kept, BETA).map(one => one.text)).toEqual(['fake beta note'])
  expect(storedFor(world.kept, ALPHA).map(one => one.text)).toEqual(['fake alpha note'])
  expect([...world.kept.keys()].some(key => key.includes('work'))).toBe(false)

  // Back in the first folder, its note is there again.
  world.cwd = ALPHA
  await runCommand($, 'desk', 'notes')
  await runCommand($, 'desk', 'notes')
  ui = await mountPane($, 'terminal')
  expect((await ui.find({ type: 'Text', text: /fake alpha note/ }))?.text).toBe('fake alpha note')
  expect(await ui.find({ type: 'Text', text: /fake beta note/ })).toBe(undefined)
  await ui.unmount()
})

test(`a project holds ${NOTES_MAX} notes at most`, async ($, on) => {
  const full = Array.from({ length: NOTES_MAX }, (_, i) => note(i))
  const world = deskWorld(on, { [projectKey(ALPHA)]: { items: full } })
  await startSession($, on)

  expect((await runCommand($, 'desk', 'note one too many')).text).toBe(`🌸 the desk holds ${NOTES_MAX} notes; tick one off in /desk notes first`)
  expect(storedFor(world.kept, ALPHA)).toHaveLength(NOTES_MAX)

  const ui = await mountPane($, 'desktop')
  const field = await ui.find({ type: 'Input' })
  expect(field?.props.placeholder).toBe(`full: ${NOTES_MAX} notes`)
  await ui.input({ key: field!.key!, text: 'still one too many' })
  expect(storedFor(world.kept, ALPHA)).toHaveLength(NOTES_MAX)
  expect(world.toasts.at(-1)).toMatch(/holds 30 notes/)
  await ui.unmount()
})

test('what an earlier version stored in another shape reads as no notes', async ($, on) => {
  deskWorld(on, { [projectKey(ALPHA)]: ['not', 'notes'] })
  await startSession($, on)

  const ui = await mountPane($, 'desktop')
  expect(await buttons(ui, 'done-')).toEqual([])
  await ui.unmount()
})


// -------------------------------------------------------------------- widget

test('as a widget the pane is one dim line: how many notes', async ($, on) => {
  deskWorld(on, { [projectKey(ALPHA)]: { items: [note(1), note(2), note(3)] } })
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface, 'widget')
    const line = await ui.find({ type: 'Text' })
    expect(line?.text).toBe('3 notes')
    expect(line?.props.dimColor).toBe(true)
    expect(await ui.find({ type: 'Input' })).toBe(undefined)
    await ui.unmount()
  }
})
