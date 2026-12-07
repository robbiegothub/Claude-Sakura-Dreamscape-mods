import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { On } from './core'

// The desk's pane: notes kept per project, and this session's bookmarks.
// `/desk notes` opens or closes it beside the chat, `/desk note <text>` adds a
// note from the prompt, `/mark [name]` names the latest spot in the
// conversation. Quiet like the Spotify panel: dim headings, plain buttons.

/** A note, kept in `$.store` under its project's key. */
export type Note = { id: string; text: string; at: number }

/** A named spot in this session's conversation. */
export type Mark = {
  id: string
  name: string
  /** When it was made, in ms. */
  at: number
  /** The transcript row's id (its uuid): what `$.ui.scroll` takes. */
  row: string
  /** The first words of the message there. */
  words: string
}

const notes = atom({ plugin: 'sakura-desk', key: 'notes' } as const, [], { shape: 'notes-1' })
const marks = atom({ plugin: 'sakura-desk', key: 'marks' } as const, [], { shape: 'marks-1' })

export const NOTES_PANE = 'desk-notes'
const TITLE = 'Desk'
export const NOTES_MAX = 30
export const NOTE_CHARS = 200
export const MARKS_MAX = 30
const WORDS_SHOWN = 8

// ----------------------------------------------------------------- helpers

/**
 * A folder as one key, its path never kept: separators made one, a trailing
 * one dropped, Windows paths lowercased, then hashed (two 32-bit FNV-1a runs).
 */
export function projectKey(folder: string): string {
  let path = folder.trim().replace(/\\/g, '/').replace(/\/+/g, '/')

  if (path.length > 1) {
    path = path.replace(/\/$/, '')
  }

  if (/^[a-z]:/i.test(path)) {
    path = path.toLowerCase()
  }

  const fnv = (seed: number) => {
    let hash = seed >>> 0

    for (let i = 0; i < path.length; i++) {
      hash ^= path.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }

    return hash.toString(16).padStart(8, '0')
  }

  return `notes/${fnv(0x811c9dc5)}${fnv(0x5bd1e995)}`
}

/** A note's text: one line, spaces made one, cut to NOTE_CHARS. */
export function cleanNote(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  const chars = [...line]

  return chars.length <= NOTE_CHARS ? line : `${chars.slice(0, NOTE_CHARS - 1).join('').trimEnd()}…`
}

/** `14:32`, the time a mark is named by when given no name. */
export function clockName(ms: number): string {
  const at = new Date(ms)

  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

/** The first few words of a message, on one line. */
export function firstWords(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)

  return words.length <= WORDS_SHOWN ? words.join(' ') : `${words.slice(0, WORDS_SHOWN).join(' ')}…`
}

/** A short id, unique enough for one list: the time and a few random letters. */
function idAt(lead: string, now: number): string {
  return `${lead}${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The widget's one line: `3 notes · 2 marks`. */
export function glanceLine(noteCount: number, markCount: number): string {
  return `${plural(noteCount, 'note')} · ${plural(markCount, 'mark')}`
}

/** A mark as its row shows it: `14:32 — first words`, or `name · 14:32 — first words`. */
export function markLabel(mark: Mark): string {
  const time = clockName(mark.at)
  const head = mark.name === time ? time : `${mark.name} · ${time}`

  return mark.words === '' ? head : `${head} — ${mark.words}`
}

/** `text` cut to `width` characters, an ellipsis marking the cut. */
function cut(text: string, width: number): string {
  const room = Math.max(4, Math.floor(width))
  const chars = [...text]

  return chars.length <= room ? text : `${chars.slice(0, room - 1).join('').trimEnd()}…`
}

function isNote(value: unknown): value is Note {
  const one = value as Note

  return typeof value === 'object' && value !== null && typeof one.id === 'string' && typeof one.text === 'string' && typeof one.at === 'number'
}

/** This project's notes as the store holds them; a value of another shape reads as none. */
async function storedNotes($: EngineInterface, key: string): Promise<Note[]> {
  const kept = (await $.store.get(key)) as { items?: unknown } | undefined

  return Array.isArray(kept?.items) ? kept.items.filter(isNote).slice(0, NOTES_MAX) : []
}

async function keyNow($: EngineInterface): Promise<string> {
  return projectKey(await $.session.cwd())
}

// ------------------------------------------------------------------ notes

/** Reads this project's notes into the session, for the pane to draw. */
export async function loadNotes($: EngineInterface): Promise<void> {
  const list = await storedNotes($, await keyNow($))
  await update($, notes, () => list)
}

/** Adds a note to this project; answers the line to show. */
export async function addNote($: EngineInterface, text: string): Promise<string> {
  const clean = cleanNote(text)

  if (clean === '') {
    return '🌸 a note needs some words: /desk note <text>'
  }

  const key = await keyNow($)
  // Read afresh, so a note another session added meanwhile is kept.
  const list = await storedNotes($, key)

  if (list.length >= NOTES_MAX) {
    await update($, notes, () => list)

    return `🌸 the desk holds ${NOTES_MAX} notes; tick one off in /desk notes first`
  }

  const now = await $.clock.now()
  const next = [...list, { id: idAt('n', now), text: clean, at: now }]
  await $.store.set(key, { items: next })
  await update($, notes, () => next)

  return `🌸 noted (${plural(next.length, 'note')} here)`
}

/** The Input's Enter: a note added, nothing said unless it was refused. */
export async function submitNote($: EngineInterface, text: string): Promise<void> {
  if (cleanNote(text) === '') {
    return
  }

  const said = await addNote($, text)

  if (said.includes('holds')) {
    $.ui.toast(said)
  }
}

/** Ticks a note off this project's list. */
export async function removeNote($: EngineInterface, id: string): Promise<void> {
  const key = await keyNow($)
  const next = (await storedNotes($, key)).filter(note => note.id !== id)

  if (next.length === 0) {
    await $.store.delete(key)
  } else {
    await $.store.set(key, { items: next })
  }

  await update($, notes, () => next)
}

// ------------------------------------------------------------------ marks

/** Whether a row is the `/mark` (or any slash command) the person just typed. */
function isCommandRow(text: string): boolean {
  const line = text.trim()

  return line.startsWith('/') || line.includes('<command-name>')
}

/** `/mark [name]`: names the latest message of the conversation. */
export async function markCommand($: EngineInterface, args: string): Promise<string> {
  const rows = await $.session.messages({ last: 6 })
  const found = 'deny' in rows ? undefined : [...rows].reverse().find(row => row.uuid !== undefined && row.text.trim() !== '' && !isCommandRow(row.text))

  if (found?.uuid === undefined) {
    return '🌸 nothing to mark yet: the conversation has no message'
  }

  const now = await $.clock.now()
  const name = args.replace(/\s+/g, ' ').trim().slice(0, 40) || clockName(now)
  const mark: Mark = { id: idAt('m', now), name, at: now, row: found.uuid, words: firstWords(found.text) }

  // Kept with the conversation: a resume brings the marks back, /clear drops them.
  await update($, marks, list => [mark, ...list.filter(one => one.row !== mark.row || one.name !== mark.name)].slice(0, MARKS_MAX), {
    lasts: 'transcript',
  })

  return `🌸 marked ${markLabel(mark)}; /desk notes lists the marks`
}

/** A mark pressed: the conversation scrolls back to its message. */
export async function goToMark($: EngineInterface, id: string): Promise<void> {
  const mark = (await read($, marks)).find(one => one.id === id)

  if (mark === undefined) {
    return
  }

  // A press is the person's own input, so the engine lets a transcript row
  // move: the row's id is what its `ui.render` reads as `e.requestId`.
  let why: string | undefined

  try {
    why = (await $.ui.scroll({ to: { requestId: mark.row }, block: 'start' })).deny
  } catch (error) {
    why = error instanceof Error ? error.message : String(error)
  }

  if (why !== undefined) {
    $.ui.toast(`🌸 can’t scroll back to “${mark.name}” (${why}); it began: ${mark.words}`)
  }
}

// ------------------------------------------------------------------- pane

async function isOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === NOTES_PANE)
}

/** `/desk notes`: opens the pane, or closes it when it is open. */
export async function notesPaneCommand($: EngineInterface): Promise<string> {
  if (await isOpen($)) {
    await $.ui.close({ id: NOTES_PANE })

    return '🌸 desk closed'
  }

  await loadNotes($)
  const opened = await $.ui.open({ id: NOTES_PANE, title: TITLE })

  return opened.isPlaced ? '🌸 desk open beside the chat (/desk notes again closes it)' : `🌸 desk open, waiting for room: ${opened.reason}`
}

/** `/desk notes` and `/desk note <text>`. */
export async function notesDesk($: EngineInterface, verb: string, words: string[]): Promise<string> {
  return verb === 'note' ? addNote($, words.join(' ')) : notesPaneCommand($)
}

async function drawPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const noted = await read($, notes)
  const marked = await read($, marks)

  if (e.props.placement === 'widget') {
    return (
      <Box>
        <Text dimColor wrap="truncate-end">
          {glanceLine(noted.length, marked.length)}
        </Text>
      </Box>
    )
  }

  const width = Math.max(12, e.props.bodyColumns - 2)

  return (
    <Box flexDirection="column">
      <Box key="notes" flexDirection="column">
        <Text dimColor>notes</Text>
        {/* Keyed by the count, so the field starts empty again once a note is in. */}
        <Input
          key={`note-add-${noted.length}`}
          placeholder={noted.length >= NOTES_MAX ? `full: ${NOTES_MAX} notes` : 'add a note…'}
          submitLabel="add"
          value=""
          onSubmit={value => submitNote($, value)}
        />
        {noted.map(note => (
          <Box key={`note-${note.id}`} flexDirection="row" gap="sm">
            <Button key={`done-${note.id}`} plain dimColor label="✓" onPress={() => removeNote($, note.id)} />
            <Box flexShrink={1}>
              <Text dimColor wrap="truncate-end">
                {cut(note.text, width - 3)}
              </Text>
            </Box>
          </Box>
        ))}
      </Box>
      <Box key="marks" flexDirection="column" marginTop="md">
        <Text dimColor>bookmarks</Text>
        {marked.length === 0 ? (
          <Text dimColor>/mark names this spot in the conversation</Text>
        ) : (
          marked.map(mark => (
            <Button key={`mark-${mark.id}`} plain dimColor label={cut(markLabel(mark), width)} onPress={() => goToMark($, mark.id)} />
          ))
        )}
      </Box>
    </Box>
  )
}

// ------------------------------------------------------------------ hooks

export function registerNotes(on: On): void {
  on('ui.render', { component: 'Pane', requestId: NOTES_PANE }, async ($, e) => drawPane($, e))

  on('command.run', { command: 'mark' }, async ($, e) => ({ text: await markCommand($, e.args), isTextDisplayOnly: true }))
}

export async function notesSessionStart($: EngineInterface): Promise<void> {
  await $.command.register({
    name: 'mark',
    description: 'Name this spot in the conversation, to come back to it from /desk notes',
    argumentHint: '[name]',
    immediate: true,
  })

  // Never in the way of the rest of the desk's start: the pane reads them
  // again as it opens.
  try {
    await loadNotes($)
  } catch {
    // The notes stay as the session last had them.
  }
}
