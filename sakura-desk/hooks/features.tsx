import type { EngineInterface, RenderInput, RenderNode } from 'claude-code'

import type { InputOf, On } from './core'

// The hub where each feature plugs in. The engine follows `$` only into
// functions it can see in the source, and refuses a second hook on the same
// event from one module, so register.tsx owns the event hooks and calls each
// feature here by name. A feature adds one line by its own marker at each point
// it uses, and nothing else in this file changes.
//
// The points:
// - featuresRegister: hooks only it has (its own command's `command.run`, a Pane)
// - featuresSessionStart: once per session start or reload (register commands here)
// - featuresPromptSubmit: each prompt the person sends
// - featuresTurnStart / featuresTurnComplete: each turn's start and end (subagents' too: check)
// - featuresToolStart / featuresToolEnd: around each tool call, with how long it took
// - featuresDesk / isFeatureDeskVerb / featuresDeskUsages: its `/desk` words
// - featuresHover: lines that open above the glance on hover (details, buttons)

// [import: git]
import { gitDesk, gitHover, gitPromptSubmit, gitSessionStart, gitToolEnd, gitTurnComplete } from './git'

// [import: activity]
import { activityHover, activitySessionStart, activityToolEnd, activityToolStart, activityTurnComplete, activityTurnStart } from './activity'
import { chimeTurnComplete } from './chime'

// [import: focus]
import { focusCommand, focusHover, focusResume } from './focus'

// [import: snippets]
import { registerSnip, snip, snipSuggestions } from './snippets'

// [import: notes]
import { notesDesk, notesSessionStart, registerNotes } from './notes'

// [import: more]
import { recountHelpers, registerHelpers } from './helpers'

export function featuresRegister(on: On): void {
  void on

  // [register: git]

  // [register: activity]

  // [register: focus]
  on('command.run', { command: 'timer' }, async ($, e) => ({ text: await focusCommand($, e.args), isTextDisplayOnly: true }))

  // [register: snippets]
  on('command.run', { command: 'snip' }, async ($, e) => ({ text: await snip($, e.args), isTextDisplayOnly: true }))
  on('prompt.autocomplete', { text: /^\/snip\s/i }, async ($, e, next) => {
    const mine = await snipSuggestions($, e)
    const below = await next(e)

    return { suggestions: [...below.suggestions, ...mine] }
  })

  // [register: notes]
  registerNotes(on)

  // [register: more]
  registerHelpers(on)
}

export async function featuresSessionStart($: EngineInterface): Promise<void> {
  void $

  // [session-start: git]
  await gitSessionStart($)

  // [session-start: activity]
  await activitySessionStart($)

  // [session-start: focus]
  await $.command.register({
    name: 'timer',
    description: 'A focus timer in the sakura strip: /timer 25, /timer break 5, /timer stop',
    argumentHint: '[minutes] | break [minutes] | stop',
    immediate: true,
  })
  await focusResume($)

  // [session-start: snippets]
  await registerSnip($)

  // [session-start: notes]
  await notesSessionStart($)

  // [session-start: more]
  await recountHelpers($)
}

export async function featuresPromptSubmit($: EngineInterface, e: InputOf<'prompt.submit'>): Promise<void> {
  void $
  void e

  // [prompt-submit: git]
  await gitPromptSubmit($)

  // [prompt-submit: activity]

  // [prompt-submit: focus]
  await focusResume($)

  // [prompt-submit: snippets]

  // [prompt-submit: notes]

  // [prompt-submit: more]
}

export async function featuresTurnStart($: EngineInterface, e: InputOf<'turn.start'>): Promise<void> {
  void $
  void e

  // [turn-start: git]

  // [turn-start: activity]
  await activityTurnStart($, e)

  // [turn-start: more]
}

export async function featuresTurnComplete($: EngineInterface, e: InputOf<'turn.complete'>): Promise<void> {
  void $
  void e

  // [turn-complete: git]
  await gitTurnComplete($, e)

  // [turn-complete: activity]
  await activityTurnComplete($, e)
  chimeTurnComplete($, e)

  // [turn-complete: more]
  await recountHelpers($)
}

export async function featuresToolStart($: EngineInterface, e: InputOf<'tool.call'>): Promise<void> {
  void $
  void e

  // [tool-start: activity]
  await activityToolStart($, e)

  // [tool-start: more]
}

export async function featuresToolEnd($: EngineInterface, e: InputOf<'tool.call'>, ms: number): Promise<void> {
  void $
  void e
  void ms

  // [tool-end: git]
  await gitToolEnd($, e)

  // [tool-end: activity]
  await activityToolEnd($, e)

  // [tool-end: more]
}

/** A feature's `/desk` word (`verb` lowercased); undefined when none claims it. */
export async function featuresDesk($: EngineInterface, verb: string, words: string[]): Promise<string | undefined> {
  void $
  void words

  switch (verb) {
    // [desk: git]
    case 'git':
      return gitDesk($)

    // [desk: focus]

    // [desk: snippets]

    // [desk: notes]
    case 'notes':
    case 'note':
      return notesDesk($, verb, words)

    // [desk: more]

    default:
      return undefined
  }
}

export function isFeatureDeskVerb(verb: string): boolean {
  const words: string[] = [
    // [desk-verbs: git]
    'git',

    // [desk-verbs: focus]

    // [desk-verbs: snippets]

    // [desk-verbs: notes]
    'notes',
    'note',

    // [desk-verbs: more]
  ]

  return words.includes(verb)
}

/** How `/desk` help lists the features' words. */
export function featuresDeskUsages(): string[] {
  return [
    // [desk-usage: git]
    'git',

    // [desk-usage: focus]

    // [desk-usage: snippets]

    // [desk-usage: notes]
    'notes',
    'note <text>',

    // [desk-usage: more]
  ]
}

/** The lines that open above the glance on hover, in order; empty for none. */
export async function featuresHover($: EngineInterface, e: RenderInput<'AbovePrompt'>, lead: string): Promise<RenderNode[]> {
  const drawn: (RenderNode | null)[] = []

  void $
  void e
  void lead

  // [hover: activity]
  drawn.push(await activityHover($, e, lead))

  // [hover: focus]
  drawn.push(await focusHover($, e, lead))

  // [hover: git]
  drawn.push(await gitHover($, e, lead))

  // [hover: more]

  return drawn.filter((node): node is RenderNode => node !== null)
}
