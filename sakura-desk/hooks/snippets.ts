import type { EngineInterface } from 'claude-code'

import type { InputOf } from './core'

// `/snip`: prompts kept under short names, put in the prompt box to read and
// send. One small map in the mod's store, shared by every session and project;
// each change is written only while the map stands as it was read, so two
// sessions saving at once both land.

/** The store key that holds the map, name → text. */
const KEY = 'snippets'

/** The most snippets kept, and the longest text one holds. */
export const MAX_SNIPPETS = 50
export const MAX_LENGTH = 2000
export const MAX_NAME = 24

/** How many words of each snippet `/snip list` shows. */
const PREVIEW_WORDS = 6
const PREVIEW_CHARS = 48

/** How many times a change is tried again when another session wrote first. */
const TRIES = 5

/** `/snip`'s own words, which no snippet may be named. */
export const SNIP_VERBS = ['save', 'list', 'show', 'delete', 'help'] as const

const NAME = new RegExp(`^[a-z0-9][a-z0-9-]{0,${MAX_NAME - 1}}$`)

export type Snippets = Record<string, string>

export type SnipAsk =
  | { kind: 'list' }
  | { kind: 'help' }
  | { kind: 'show'; name: string }
  | { kind: 'delete'; name: string }
  | { kind: 'save'; name: string; text: string }
  | { kind: 'use'; name: string; rest: string }
  | { kind: 'usage'; problem: string }
  | { kind: 'bad-name'; name: string }

/** `/snip` alone, or a word it didn't follow: what it offers. */
export function snipHelp(problem?: string): string {
  const lead = problem === undefined ? '' : `${problem}. `

  return `🌸 ${lead}/snip <name> [args…] fills one in · save <name> <text…> · show <name> · delete <name> · list`
}

/** Whether `name` (lowercased already) can name a snippet. */
export function isSnipName(name: string): boolean {
  return NAME.test(name) && !(SNIP_VERBS as readonly string[]).includes(name)
}

/** The first word of `text` and everything after it, as typed. */
function splitFirst(text: string): [string, string] {
  const trimmed = text.trim()
  const match = /^(\S+)\s*([\s\S]*)$/.exec(trimmed)

  return match === null ? ['', ''] : [match[1] ?? '', match[2] ?? '']
}

/** Reads `/snip <args>` into what was asked. */
export function parseSnip(args: string): SnipAsk {
  const [first, rest] = splitFirst(args)
  const verb = first.toLowerCase()

  if (verb === '' || verb === 'list') {
    return rest === '' ? { kind: 'list' } : { kind: 'usage', problem: 'list takes nothing after it' }
  }

  if (verb === 'help') {
    return { kind: 'help' }
  }

  if (verb === 'show' || verb === 'delete') {
    const [raw, more] = splitFirst(rest)
    const name = raw.toLowerCase()

    if (name === '' || more !== '') {
      return { kind: 'usage', problem: `${verb} takes one name` }
    }

    return { kind: verb, name }
  }

  if (verb === 'save') {
    const [raw, text] = splitFirst(rest)
    const name = raw.toLowerCase()

    if (name === '') {
      return { kind: 'usage', problem: 'save takes a name, then the text' }
    }

    if (!isSnipName(name)) {
      return { kind: 'bad-name', name: raw }
    }

    if (text.trim() === '') {
      return { kind: 'usage', problem: `save ${name} takes the text after the name` }
    }

    return { kind: 'save', name, text: text.trim() }
  }

  return { kind: 'use', name: verb, rest }
}

/**
 * The arguments of `/snip <name> …`, one per word; "two words" or 'two words'
 * in quotes are one.
 */
export function splitArgs(rest: string): string[] {
  const words: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g

  for (const match of rest.matchAll(pattern)) {
    words.push(match[1] ?? match[2] ?? match[3] ?? '')
  }

  return words
}

export type Filled = {
  /** The snippet with its arguments put in. */
  text: string
  /** The places nothing was given for (`{}`, `{2}`), each once, left as typed in `text`. */
  missing: string[]
  /** Arguments no place took. */
  unused: string[]
}

/**
 * Puts the arguments in: `{}` takes them all as typed, `{1}`, `{2}` one each.
 * A place with no argument stays as it is, to be seen and filled by hand. A
 * snippet with no places takes the arguments after it, after a space.
 */
export function fillSnippet(text: string, rest: string): Filled {
  const all = rest.trim()
  const args = splitArgs(all)
  const used = new Set<number>()
  const missing: string[] = []
  let hasPlace = false
  let hasAll = false

  const filled = text.replace(/\{([1-9][0-9]?)?\}/g, (place, digits: string | undefined) => {
    hasPlace = true

    if (digits === undefined) {
      hasAll = true

      if (all === '') {
        if (!missing.includes(place)) missing.push(place)

        return place
      }

      return all
    }

    const index = Number(digits) - 1
    const arg = args[index]

    if (arg === undefined) {
      if (!missing.includes(place)) missing.push(place)

      return place
    }

    used.add(index)

    return arg
  })

  if (!hasPlace) {
    return { text: all === '' ? text : `${text} ${all}`, missing: [], unused: [] }
  }

  return { text: filled, missing, unused: hasAll ? [] : args.filter((_, index) => !used.has(index)) }
}

/** A snippet's first few words, on one line. */
export function previewOf(text: string): string {
  const words = text.split(/\s+/).filter(Boolean)
  let shown = words.slice(0, PREVIEW_WORDS).join(' ')
  let isCut = words.length > PREVIEW_WORDS

  if (shown.length > PREVIEW_CHARS) {
    shown = shown.slice(0, PREVIEW_CHARS - 1).trimEnd()
    isCut = true
  }

  return isCut ? `${shown}…` : shown
}

/** `/snip list`: each name with its first few words, one short line each. */
export function snipList(snippets: Snippets): string {
  const names = Object.keys(snippets).sort()

  if (names.length === 0) {
    return '🌸 no snippets yet · /snip save <name> <text…> keeps one'
  }

  const width = Math.max(...names.map(name => name.length))

  return [
    `🌸 snippets · /snip <name> [args…] fills one in`,
    ...names.map(name => `   ${name.padEnd(width)}  ${previewOf(snippets[name] ?? '')}`),
  ].join('\n')
}

/** The map as stored, with anything that isn't a name and its text left out. */
export function snippetsOf(value: unknown): Snippets {
  const kept: Snippets = {}

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return kept
  }

  for (const [name, text] of Object.entries(value)) {
    if (NAME.test(name) && typeof text === 'string') {
      kept[name] = text
    }
  }

  return kept
}

export async function readSnippets($: EngineInterface): Promise<Snippets> {
  return snippetsOf(await $.store.get(KEY))
}

/** What a change to the map comes to: the map to write (none: nothing changes) and the line to show. */
type Change = { next?: Snippets; line: string }

function noSnippet(name: string, snippets: Snippets): string {
  return Object.keys(snippets).length === 0
    ? `🌸 no snippets yet · /snip save <name> <text…> keeps one`
    : `🌸 no snippet named “${name}” · /snip list shows them`
}

/** The change `/snip save` makes. */
export function saveChange(snippets: Snippets, name: string, text: string): Change {
  if (text.length > MAX_LENGTH) {
    return { line: `🌸 that’s ${text.length} characters; a snippet holds up to ${MAX_LENGTH}` }
  }

  const isNew = snippets[name] === undefined

  if (isNew && Object.keys(snippets).length >= MAX_SNIPPETS) {
    return { line: `🌸 ${MAX_SNIPPETS} snippets is the most; /snip delete one first` }
  }

  return {
    next: { ...snippets, [name]: text },
    line: isNew ? `🌸 saved “${name}” · /snip ${name} fills it in` : `🌸 “${name}” updated`,
  }
}

/** The change `/snip delete` makes. */
export function deleteChange(snippets: Snippets, name: string): Change {
  if (snippets[name] === undefined) {
    return { line: noSnippet(name, snippets) }
  }

  const next = { ...snippets }
  delete next[name]

  return { next, line: `🌸 deleted “${name}”` }
}

/**
 * Reads the map, works out the change and writes it only while the map stands
 * as read; when another session wrote first, reads it again and tries again.
 */
async function change($: EngineInterface, ask: (snippets: Snippets) => Change): Promise<string> {
  for (let tries = 0; tries < TRIES; tries++) {
    const held = await $.store.get(KEY, { isVersioned: true })
    const made = ask(snippetsOf(held.value))

    if (made.next === undefined) {
      return made.line
    }

    const { isSet } = await $.store.set(KEY, made.next, { ifVersion: held.version })

    if (isSet) {
      return made.line
    }
  }

  return '🌸 the snippets were busy just then; try again'
}

/** The line once a snippet is in the prompt box, or what to do when it isn't. */
export function usedLine(name: string, filled: Filled, landed: 'filled' | 'maybe' | 'refused'): string {
  const missing = filled.missing.length === 0 ? '' : `fill in ${filled.missing.join(' and ')}, then send`
  const unused = filled.unused.length === 0 ? '' : ` (not used: ${filled.unused.join(' ')})`

  switch (landed) {
    case 'filled':
      return `🌸 ${name} is in the prompt box${unused}: ${missing === '' ? 'read it over, then send' : missing}`
    case 'maybe':
      return `🌸 ${name} may be in the prompt box (the app didn’t answer); here it is${unused}:\n${filled.text}`
    case 'refused':
      return `🌸 the prompt box couldn’t take ${name}, so here it is to copy${unused}:\n${filled.text}`
  }
}

/** `/snip <name> [args…]`: the snippet, filled in, put in the prompt box for the person to read and send. */
async function useSnippet($: EngineInterface, name: string, rest: string): Promise<string> {
  const snippets = await readSnippets($)
  const text = snippets[name]

  if (text === undefined) {
    return noSnippet(name, snippets)
  }

  const filled = fillSnippet(text, rest)
  // After the draft, so nothing typed is lost; the box is empty once `/snip` has run.
  const put = await $.prompt.fill({ text: filled.text, mode: 'append' })

  if (put.isFilled) {
    return usedLine(name, filled, 'filled')
  }

  return usedLine(name, filled, put.refusal === 'unanswered' ? 'maybe' : 'refused')
}

/** Answers `/snip <args>` with its line. */
export async function snip($: EngineInterface, args: string): Promise<string> {
  const asked = parseSnip(args)

  switch (asked.kind) {
    case 'list':
      return snipList(await readSnippets($))
    case 'help':
      return snipHelp()
    case 'usage':
      return snipHelp(asked.problem)
    case 'bad-name':
      return (SNIP_VERBS as readonly string[]).includes(asked.name.toLowerCase())
        ? `🌸 “${asked.name}” is one of /snip’s own words; pick another name`
        : `🌸 “${asked.name}” won’t do as a name: letters, digits and dashes, up to ${MAX_NAME}`
    case 'show': {
      const snippets = await readSnippets($)
      const text = snippets[asked.name]

      return text === undefined ? noSnippet(asked.name, snippets) : `🌸 ${asked.name}\n${text}`
    }
    case 'save': {
      const { name, text } = asked

      return change($, snippets => saveChange(snippets, name, text))
    }
    case 'delete': {
      const { name } = asked

      return change($, snippets => deleteChange(snippets, name))
    }
    case 'use':
      return useSnippet($, asked.name, asked.rest)
  }
}

/** Registers `/snip` for the session. */
export async function registerSnip($: EngineInterface): Promise<void> {
  await $.command.register({
    name: 'snip',
    description: 'Prompt snippets: keep a prompt under a short name, put it in the prompt box with /snip <name>',
    argumentHint: '<name> [args…] | save <name> <text…> | list | show | delete',
    immediate: true,
  })
}

/**
 * The saved names for the typeahead after `/snip `, `/snip show ` or
 * `/snip delete `, those starting with what's typed so far.
 */
export async function snipSuggestions($: EngineInterface, e: InputOf<'prompt.autocomplete'>) {
  const before = e.text.slice(0, e.start)

  if (!/^\/snip\s+((show|delete)\s+)?$/i.test(before)) {
    return []
  }

  const typed = e.token.toLowerCase()
  const snippets = await readSnippets($)

  return Object.keys(snippets)
    .sort()
    .filter(name => name.startsWith(typed))
    .map(name => ({ text: name, description: previewOf(snippets[name] ?? '') }))
}
