import { expect, mock, test } from 'claude-code/testing'

import {
  cleanNote,
  clockName,
  firstWords,
  glanceLine,
  markLabel,
  MARKS_MAX,
  NOTE_CHARS,
  NOTES_MAX,
  NOTES_PANE,
  projectKey,
} from '../hooks/notes'
import type { Mark, Note } from '../hooks/notes'

import type { Engine, On } from './kit'
import { NOW, runCommand, startSession } from './kit'

// The desk pane: notes per project, kept in the store, and this session's
// bookmarks. Every note, path and message here is made up.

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

type Row = { role: 'user' | 'assistant'; text: string; uuid: string }

/**
 * The world beneath the desk: a store in memory, the working folder (changed
 * by `world.cwd = …`), the transcript's rows, the panes open, and the toasts.
 */
function deskWorld(on: On, store: Record<string, unknown> = {}) {
  const kept = new Map(Object.entries(store))
  const world = {
    cwd: ALPHA,
    rows: [] as Row[],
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
  on('session.messages', (_, e) => {
    const last = (e as { last?: number }).last ?? world.rows.length

    return { value: world.rows.slice(-last).map(row => ({ ...row, toolUses: [] })) }
  })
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
  expect(glanceLine(3, 2)).toBe('3 notes · 2 marks')
  expect(glanceLine(1, 1)).toBe('1 note · 1 mark')
  expect(glanceLine(0, 0)).toBe('0 notes · 0 marks')
})

test('a mark reads as its name, its time and the first words there', () => {
  expect(firstWords('one two  three')).toBe('one two three')
  expect(firstWords('a b c d e f g h i j')).toBe('a b c d e f g h…')
  expect(clockName(NOW)).toMatch(/^\d\d:\d\d$/)

  const mark: Mark = { id: 'm1', name: clockName(NOW), at: NOW, row: 'row-1', words: 'Fix the fake parser' }
  expect(markLabel(mark)).toBe(`${clockName(NOW)} — Fix the fake parser`)
  expect(markLabel({ ...mark, name: 'parser' })).toBe(`parser · ${clockName(NOW)} — Fix the fake parser`)
})

// --------------------------------------------------------------------- notes

test('the pane: notes with a ✓ each, an Input, and the bookmarks, dim, on both surfaces', async ($, on) => {
  deskWorld(on, { [projectKey(ALPHA)]: { items: [note(1), note(2)] } })
  await startSession($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface)

    expect((await ui.find({ type: 'Text', text: /^notes$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^fake note 1$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^fake note 2$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'done-fake1' }))?.props.label).toBe('✓')
    expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('add a note…')
    expect((await ui.find({ type: 'Text', text: /^bookmarks$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^\/mark names/ }))?.props.dimColor).toBe(true)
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

// --------------------------------------------------------------------- marks

test('/mark names the latest message, not the /mark itself; with no name, by the time', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)

  expect((await runCommand($, 'mark')).text).toBe('🌸 nothing to mark yet: the conversation has no message')

  world.rows = [
    { role: 'user', text: 'Please fix the fake parser in the demo project today', uuid: 'row-1' },
    { role: 'assistant', text: 'Done: commas parse now.', uuid: 'row-2' },
    { role: 'user', text: '<command-name>/mark</command-name>', uuid: 'row-3' },
  ]
  expect((await runCommand($, 'mark')).text).toBe(`🌸 marked ${clockName(NOW)} — Done: commas parse now.; /desk notes lists the marks`)
  expect((await runCommand($, 'mark', 'parser fix')).text).toBe(
    `🌸 marked parser fix · ${clockName(NOW)} — Done: commas parse now.; /desk notes lists the marks`,
  )

  const ui = await mountPane($, 'desktop')
  const rows = await buttons(ui, 'mark-')
  // Newest first.
  expect(rows.map(row => row.props.label)).toEqual([
    `parser fix · ${clockName(NOW)} — Done: commas parse now.`,
    `${clockName(NOW)} — Done: commas parse now.`,
  ])
  expect(rows[0]?.props.dimColor).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^\/mark names/ })).toBe(undefined)
  await ui.unmount()
})

test('pressing a mark asks to scroll the conversation back to its row; where it can’t, it says so', async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)
  world.rows = [{ role: 'user', text: 'Fake question about the build', uuid: 'row-7' }]
  await runCommand($, 'mark', 'build')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface)
    const [row] = await buttons(ui, 'mark-')
    await ui.press({ key: row!.key! })
    // The test kit has no transcript to scroll, so the scroll is refused, and
    // the mark says where it was instead.
    expect(world.toasts.at(-1)).toMatch(/^🌸 can’t scroll back to “build” \(.+\); it began: Fake question about the build$/)
    await ui.unmount()
  }
})

test(`marks are kept newest first, ${MARKS_MAX} at most`, async ($, on) => {
  const world = deskWorld(on)
  await startSession($, on)
  world.rows = [{ role: 'user', text: 'A fake message', uuid: 'row-1' }]

  for (let i = 0; i < MARKS_MAX + 3; i++) {
    await runCommand($, 'mark', `spot ${i}`)
  }

  const ui = await mountPane($, 'terminal')
  const rows = await buttons(ui, 'mark-')
  expect(rows).toHaveLength(MARKS_MAX)
  expect(rows[0]?.props.label).toMatch(new RegExp(`^spot ${MARKS_MAX + 2} ·`))
  await ui.unmount()
})

// -------------------------------------------------------------------- widget

test('as a widget the pane is one dim line: how many notes and marks', async ($, on) => {
  const world = deskWorld(on, { [projectKey(ALPHA)]: { items: [note(1), note(2), note(3)] } })
  await startSession($, on)
  world.rows = [{ role: 'user', text: 'A fake message', uuid: 'row-1' }]
  await runCommand($, 'mark', 'one')
  await runCommand($, 'mark', 'two')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface, 'widget')
    const line = await ui.find({ type: 'Text' })
    expect(line?.text).toBe('3 notes · 2 marks')
    expect(line?.props.dimColor).toBe(true)
    expect(await ui.find({ type: 'Input' })).toBe(undefined)
    await ui.unmount()
  }
})
