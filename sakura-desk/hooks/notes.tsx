import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { On } from './core'

// The desk's pane: notes kept per project. `/desk notes` opens or closes it
// beside the chat, `/desk note <text>` adds a note from the prompt. Quiet like
// the Spotify panel: dim headings, plain buttons.

/** A note, kept in `$.store` under its project's key. */
export type Note = { id: string; text: string; at: number }

const notes = atom({ plugin: 'sakura-desk', key: 'notes' } as const, [], { shape: 'notes-1' })

export const NOTES_PANE = 'desk-notes'
const TITLE = 'Desk'
export const NOTES_MAX = 30
export const NOTE_CHARS = 200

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

/** A short id, unique enough for one list: the time and a few random letters. */
function idAt(lead: string, now: number): string {
  return `${lead}${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The widget's one line: `3 notes`. */
export function glanceLine(noteCount: number): string {
  return plural(noteCount, 'note')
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

  if (e.props.placement === 'widget') {
    return (
      <Box>
        <Text dimColor wrap="truncate-end">
          {glanceLine(noted.length)}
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
    </Box>
  )
}

// ------------------------------------------------------------------ hooks

export function registerNotes(on: On): void {
  on('ui.render', { component: 'Pane', requestId: NOTES_PANE }, async ($, e) => drawPane($, e))
}

export async function notesSessionStart($: EngineInterface): Promise<void> {
  // Never in the way of the rest of the desk's start: the pane reads them
  // again as it opens.
  try {
    await loadNotes($)
  } catch {
    // The notes stay as the session last had them.
  }
}
