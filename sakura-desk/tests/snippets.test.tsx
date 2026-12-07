import type { PromptAutocompleteInput, PromptAutocompleteResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import {
  fillSnippet,
  isSnipName,
  MAX_LENGTH,
  MAX_SNIPPETS,
  parseSnip,
  previewOf,
  snipHelp,
  snipList,
  splitArgs,
  usedLine,
} from '../hooks/snippets'

import type { Engine, On } from './kit'
import { runCommand, startSession } from './kit'

const REVIEW = 'Review {1} for bugs, then suggest {2} small fixes'
const TIDY = 'Tidy up the imports in {} and keep the order stable'

/** A store in memory that versions each key, as the app's does; readable by the test. */
function versionedStore(on: On, entries: Record<string, unknown> = {}, beforeWrite?: () => void) {
  const kept = new Map(Object.entries(entries).map(([key, value]) => [key, { value, version: 1 }]))

  on('store.get', (_, e) => {
    const held = kept.get(e.key)

    return { value: held?.value, version: held?.version ?? 0 }
  })
  on('store.set', (_, e) => {
    beforeWrite?.()
    const version = kept.get(e.key)?.version ?? 0

    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }

    kept.set(e.key, { value: e.value, version: version + 1 })

    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: version + 1 } }
  })
  on('store.keys', () => ({ value: [...kept.keys()] }))

  return kept
}

/** What `/snip <name>` put in the prompt box, as the box takes it. */
function promptBox(on: On, answer: { isFilled: boolean; refusal?: 'no_composer' | 'dialog' | 'unanswered' } = { isFilled: true }) {
  const filled: { text: string; mode: string }[] = []

  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })

    return answer
  })

  return filled
}

async function snipText($: Engine, args = '') {
  const ran = await runCommand($, 'snip', args)

  expect(ran.isTextDisplayOnly).toBe(true)

  return ran.text ?? ''
}

test('/snip words read as asked', () => {
  expect(parseSnip('')).toEqual({ kind: 'list' })
  expect(parseSnip('  list ')).toEqual({ kind: 'list' })
  expect(parseSnip('help')).toEqual({ kind: 'help' })
  expect(parseSnip('save Review  Look at {1}\nclosely')).toEqual({ kind: 'save', name: 'review', text: 'Look at {1}\nclosely' })
  expect(parseSnip('show review')).toEqual({ kind: 'show', name: 'review' })
  expect(parseSnip('DELETE review')).toEqual({ kind: 'delete', name: 'review' })
  expect(parseSnip('review src/app.ts 3')).toEqual({ kind: 'use', name: 'review', rest: 'src/app.ts 3' })
  expect(parseSnip('save')).toEqual({ kind: 'usage', problem: 'save takes a name, then the text' })
  expect(parseSnip('save review')).toEqual({ kind: 'usage', problem: 'save review takes the text after the name' })
  expect(parseSnip('show')).toEqual({ kind: 'usage', problem: 'show takes one name' })
  expect(parseSnip('delete a b')).toEqual({ kind: 'usage', problem: 'delete takes one name' })
  expect(parseSnip('save no_way text')).toEqual({ kind: 'bad-name', name: 'no_way' })
})

test('names are letters, digits and dashes, short, and never one of /snip’s words', () => {
  expect(isSnipName('review')).toBe(true)
  expect(isSnipName('fix-2')).toBe(true)
  expect(isSnipName('-lead')).toBe(false)
  expect(isSnipName('a b')).toBe(false)
  expect(isSnipName('dots.no')).toBe(false)
  expect(isSnipName('x'.repeat(24))).toBe(true)
  expect(isSnipName('x'.repeat(25))).toBe(false)
  expect(isSnipName('list')).toBe(false)
  expect(isSnipName('save')).toBe(false)
})

test('arguments fill {} and {1}, {2}; quotes keep words together', () => {
  expect(splitArgs(`one "two words" 'three'`)).toEqual(['one', 'two words', 'three'])

  expect(fillSnippet(REVIEW, 'src/app.ts three')).toEqual({
    text: 'Review src/app.ts for bugs, then suggest three small fixes',
    missing: [],
    unused: [],
  })
  expect(fillSnippet(TIDY, ' src/a.ts  src/b.ts ').text).toBe('Tidy up the imports in src/a.ts  src/b.ts and keep the order stable')
  expect(fillSnippet('Explain {1}', '"the cache layer"').text).toBe('Explain the cache layer')
  expect(fillSnippet('{1} and {1} again', 'echo').text).toBe('echo and echo again')
})

test('a place with nothing given stays visible and is reported; left-over words are reported', () => {
  expect(fillSnippet(REVIEW, 'src/app.ts')).toEqual({
    text: 'Review src/app.ts for bugs, then suggest {2} small fixes',
    missing: ['{2}'],
    unused: [],
  })
  expect(fillSnippet(TIDY, '')).toEqual({ text: TIDY, missing: ['{}'], unused: [] })
  expect(fillSnippet('Look at {1}', 'a b c')).toEqual({ text: 'Look at a', missing: [], unused: ['b', 'c'] })
  // With no places at all, the words go after the snippet.
  expect(fillSnippet('Write tests for', 'the parser')).toEqual({ text: 'Write tests for the parser', missing: [], unused: [] })
  expect(fillSnippet('Write tests', '').text).toBe('Write tests')
})

test('the list is one short line a snippet: its name and first words', () => {
  expect(previewOf('one two three')).toBe('one two three')
  expect(previewOf('one two three four five six seven')).toBe('one two three four five six…')
  expect(previewOf('line one\nline two')).toBe('line one line two')
  expect(previewOf('x'.repeat(80)).length).toBe(48)

  expect(snipList({})).toBe('🌸 no snippets yet · /snip save <name> <text…> keeps one')
  expect(snipList({ tidy: TIDY, review: REVIEW })).toBe(
    [
      '🌸 snippets · /snip <name> [args…] fills one in',
      '   review  Review {1} for bugs, then suggest…',
      '   tidy    Tidy up the imports in {}…',
    ].join('\n'),
  )
})

test('save, list, show and delete, kept in the store', async ($, on) => {
  const kept = versionedStore(on)
  await startSession($, on)

  expect(await snipText($)).toBe('🌸 no snippets yet · /snip save <name> <text…> keeps one')
  expect(await snipText($, `save Review ${REVIEW}`)).toBe('🌸 saved “review” · /snip review fills it in')
  expect(await snipText($, `save tidy ${TIDY}`)).toBe('🌸 saved “tidy” · /snip tidy fills it in')
  expect(kept.get('snippets')?.value).toEqual({ review: REVIEW, tidy: TIDY })

  expect((await snipText($, 'list')).split('\n')).toHaveLength(3)
  expect(await snipText($, 'show review')).toBe(`🌸 review\n${REVIEW}`)
  expect(await snipText($, 'save review Look again')).toBe('🌸 “review” updated')
  expect(await snipText($, 'show review')).toBe('🌸 review\nLook again')

  expect(await snipText($, 'delete review')).toBe('🌸 deleted “review”')
  expect(await snipText($, 'delete review')).toBe('🌸 no snippet named “review” · /snip list shows them')
  expect(await snipText($, 'show nope')).toBe('🌸 no snippet named “nope” · /snip list shows them')
  expect(kept.get('snippets')?.value).toEqual({ tidy: TIDY })
})

test('bad names and odd words are told plainly', async ($, on) => {
  versionedStore(on)
  await startSession($, on)

  expect(await snipText($, 'save no_way text')).toBe('🌸 “no_way” won’t do as a name: letters, digits and dashes, up to 24')
  expect(await snipText($, 'save list text')).toBe('🌸 “list” is one of /snip’s own words; pick another name')
  expect(await snipText($, 'save tidy')).toBe(snipHelp('save tidy takes the text after the name'))
  expect(await snipText($, 'help')).toBe(snipHelp())
  expect(await snipText($, 'nothing-here')).toBe('🌸 no snippets yet · /snip save <name> <text…> keeps one')
})

test('caps: a long text and one snippet too many are refused, nothing written', async ($, on) => {
  const full: Record<string, string> = {}

  for (let index = 0; index < MAX_SNIPPETS; index++) {
    full[`s${index}`] = `Snippet number ${index}`
  }

  const kept = versionedStore(on, { snippets: full })
  await startSession($, on)

  expect(await snipText($, `save s1 ${'x'.repeat(MAX_LENGTH + 1)}`)).toBe(
    `🌸 that’s ${MAX_LENGTH + 1} characters; a snippet holds up to ${MAX_LENGTH}`,
  )
  expect(await snipText($, 'save one-more hello')).toBe(`🌸 ${MAX_SNIPPETS} snippets is the most; /snip delete one first`)
  // Replacing one that's there still works when full.
  expect(await snipText($, 'save s1 Snippet one, again')).toBe('🌸 “s1” updated')
  expect(Object.keys(kept.get('snippets')?.value as object)).toHaveLength(MAX_SNIPPETS)
})

test('two sessions saving at once: the later one reads again and both are kept', async ($, on) => {
  let isFirst = true
  // Another session writes between this one's read and its write, once.
  const kept = versionedStore(on, { snippets: { tidy: TIDY } }, () => {
    if (isFirst) {
      isFirst = false
      const held = kept.get('snippets')
      kept.set('snippets', { value: { ...(held?.value as object), other: 'From the other session' }, version: (held?.version ?? 0) + 1 })
    }
  })
  await startSession($, on)

  expect(await snipText($, `save review ${REVIEW}`)).toBe('🌸 saved “review” · /snip review fills it in')
  expect(kept.get('snippets')?.value).toEqual({ tidy: TIDY, other: 'From the other session', review: REVIEW })
})

test('/snip <name> puts the filled snippet in the prompt box, to read and send', async ($, on) => {
  versionedStore(on, { snippets: { review: REVIEW, tidy: TIDY } })
  const filled = promptBox(on)
  await startSession($, on)

  expect(await snipText($, 'review src/app.ts three')).toBe('🌸 review is in the prompt box: read it over, then send')
  expect(filled).toEqual([{ text: 'Review src/app.ts for bugs, then suggest three small fixes', mode: 'append' }])

  expect(await snipText($, 'Review src/app.ts')).toBe('🌸 review is in the prompt box: fill in {2}, then send')
  expect(filled[1]?.text).toBe('Review src/app.ts for bugs, then suggest {2} small fixes')

  expect(await snipText($, 'tidy')).toBe('🌸 tidy is in the prompt box: fill in {}, then send')
  expect(await snipText($, 'missing')).toBe('🌸 no snippet named “missing” · /snip list shows them')
  expect(filled).toHaveLength(3)
})

test('where the prompt box can’t take it, the snippet is shown to copy instead', async ($, on) => {
  mock.store(on, { snippets: { review: REVIEW } })
  promptBox(on, { isFilled: false, refusal: 'no_composer' })
  await startSession($, on)

  expect(await snipText($, 'review a.ts two extra')).toBe(
    '🌸 the prompt box couldn’t take review, so here it is to copy (not used: extra):\nReview a.ts for bugs, then suggest two small fixes',
  )
})

test('an app that didn’t answer: the snippet may be there, and is shown too', () => {
  // The engine alone answers `unanswered` (a hook's own cause is stripped), so the line is checked here.
  expect(usedLine('review', fillSnippet(REVIEW, 'a.ts two'), 'maybe')).toBe(
    '🌸 review may be in the prompt box (the app didn’t answer); here it is:\nReview a.ts for bugs, then suggest two small fixes',
  )
})

test('the typeahead offers saved names after /snip, /snip show and /snip delete', async ($, on) => {
  versionedStore(on, { snippets: { review: REVIEW, refactor: 'Refactor {1}', tidy: TIDY } })
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  await startSession($, on)

  // The kit raises `prompt.autocomplete` as the prompt box does, though its typings don't list the call.
  const engine = $.prompt as unknown as { autocomplete: (e: PromptAutocompleteInput) => Promise<PromptAutocompleteResult> }
  const ask = (text: string) => {
    const start = text.search(/\S+$/)

    return engine.autocomplete({ text, cursor: text.length, token: text.slice(start), start })
  }

  expect((await ask('/snip re')).suggestions.map(row => row.text)).toEqual(['refactor', 'review'])
  expect((await ask('/snip show t')).suggestions).toEqual([{ text: 'tidy', description: 'Tidy up the imports in {}…' }])
  expect((await ask('/snip delete RE')).suggestions.map(row => row.text)).toEqual(['refactor', 'review'])
  expect((await ask('/snip review sr')).suggestions).toEqual([])
  expect((await ask('/snip save re')).suggestions).toEqual([])
  expect((await ask('please re')).suggestions).toEqual([])
})
