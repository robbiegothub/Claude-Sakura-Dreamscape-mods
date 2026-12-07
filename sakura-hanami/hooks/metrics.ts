import type { SessionRateLimit } from 'claude-code'

import type { Form, Limit, Readings, SceneKey, Stage } from '../types'

/** The poetic form a model name maps to. */
export function formOf(model: string): Form {
  const name = model.toLowerCase()

  if (name.includes('haiku')) {
    return 'haiku'
  }

  if (name.includes('sonnet')) {
    return 'sonnet'
  }

  if (name.includes('opus')) {
    return 'opus'
  }

  if (name.includes('fable')) {
    return 'fable'
  }

  return 'other'
}

/**
 * The branch's bloom, from how far the context is toward auto-compaction
 * (not the raw window): 0 fresh buds (no reading yet, or just compacted),
 * 1 buds, 2 opening, 3 full bloom, 4 petals falling, 5 nearly bare.
 */
export function stageOf(fill: number | undefined): Stage {
  if (fill === undefined) {
    return 0
  }

  if (fill < 0.2) {
    return 1
  }

  if (fill < 0.45) {
    return 2
  }

  if (fill < 0.7) {
    return 3
  }

  if (fill < 0.88) {
    return 4
  }

  return 5
}

/** A 0 to 100 share in five steps: 0 under 20, ... 4 from 80. */
export function stepOf(percent: number | undefined): number | null {
  if (percent === undefined) {
    return null
  }

  return Math.max(0, Math.min(4, Math.floor(percent / 20)))
}

/** Of `count` lanterns, how many stay lit with `percent` of a window used. */
export function litOf(percent: number | undefined, count: number): number | null {
  if (percent === undefined) {
    return null
  }

  return Math.max(0, Math.min(count, Math.ceil(((100 - percent) / 100) * count)))
}

export function limitOf(limits: readonly SessionRateLimit[], kind: string): Limit | undefined {
  const found = limits.find(one => one.kind === kind)

  if (found === undefined) {
    return undefined
  }

  return found.resetsAt === undefined
    ? { percent: found.percentUsed }
    : { percent: found.percentUsed, resetsAt: found.resetsAt }
}

export function sceneOf(readings: Readings): SceneKey {
  return {
    stage: stageOf(readings.fill),
    sun: stepOf(readings.fiveHour?.percent),
    lanterns: litOf(readings.week?.percent, 7),
    form: formOf(readings.model),
  }
}

export function isSameScene(a: SceneKey, b: SceneKey): boolean {
  return a.stage === b.stage && a.sun === b.sun && a.lanterns === b.lanterns && a.form === b.form
}

/** The 5-hour window as the sky: morning, late morning, noon, afternoon, sunset. */
export const SKY_GLYPHS = ['🌅', '🌤️', '☀️', '🌥️', '🌇'] as const

export const STAGE_NAMES: Record<Stage, string> = {
  0: 'fresh buds',
  1: 'buds',
  2: 'opening',
  3: 'full bloom',
  4: 'petals falling',
  5: 'nearly bare',
}

export const FORM_NAMES: Record<Form, string> = {
  haiku: 'a haiku, three short lines',
  sonnet: 'a sonnet, fourteen lines',
  opus: 'an opus, a long scroll',
  fable: 'a fable, a picture-book page',
  other: 'a blank slip',
}

export const FORM_GLYPHS: Record<Form, string> = {
  haiku: '俳',
  sonnet: '十四',
  opus: '作',
  fable: '寓',
  other: '·',
}

/** "2h 10m", "4d 3h" or "now", from an ISO time and the clock's now. */
export function untilOf(resetsAt: string | undefined, now: number): string | undefined {
  if (resetsAt === undefined) {
    return undefined
  }

  const at = Date.parse(resetsAt)

  if (Number.isNaN(at)) {
    return undefined
  }

  const minutes = Math.max(0, Math.round((at - now) / 60_000))

  if (minutes < 1) {
    return 'now'
  }

  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60

  if (days > 0) {
    return `${days}d ${hours}h`
  }

  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`
}

export function kOf(tokens: number): string {
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens)
}

/**
 * The Engawa strip: the wind chime (model), the sunlit sill with the cat
 * (context), the sky (5-hour window) and the week's lanterns, as the scene.
 */
export function stripOf(readings: Readings): string {
  const form = formOf(readings.model)
  const cells = 8
  const fill = readings.fill ?? 0
  const at = Math.max(0, Math.min(cells - 1, Math.round(fill * (cells - 1))))
  const sill = Array.from({ length: cells }, (_, i) => (i === at ? '☼' : '┈')).join('')
  const cat = stageOf(readings.fill) === 5 ? '🐈💤' : '🐈'
  const sky = SKY_GLYPHS[stepOf(readings.fiveHour?.percent) ?? 0]
  const lit = litOf(readings.week?.percent, 7) ?? 7
  const lanterns = '🏮'.repeat(lit) + '·'.repeat(7 - lit)

  return `🎐${FORM_GLYPHS[form]}  ${sill} ${cat}  ${sky}  ${lanterns}`
}

/** The exact figures the strip reveals on hover. */
export function detailsOf(readings: Readings, now: number): string {
  const parts: string[] = []

  if (readings.tokens !== undefined && readings.percent !== undefined) {
    parts.push(`context ${readings.percent}% · ${kOf(readings.tokens)} / ${kOf(readings.window)}`)
  } else {
    parts.push('context: no reading yet')
  }

  parts.push(readings.model)

  for (const [label, limit] of [
    ['5h', readings.fiveHour],
    ['week', readings.week],
  ] as const) {
    if (limit !== undefined) {
      const until = untilOf(limit.resetsAt, now)
      parts.push(`${label} ${limit.percent}%${until === undefined ? '' : ` ↺ ${until}`}`)
    }
  }

  return parts.join('  ·  ')
}
