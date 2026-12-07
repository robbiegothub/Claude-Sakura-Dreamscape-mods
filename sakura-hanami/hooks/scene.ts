import type { Form, SceneKey, Stage } from '../types'

import { FORM_NAMES, STAGE_NAMES } from './metrics'
import { DEFAULTS } from './settings'
import type { Settings } from './settings'

/** The settings the backdrop reads. */
export type SceneOptions = Pick<Settings, 'grain' | 'bokeh' | 'boat' | 'motion'>

// The Hanami backdrop as a dream of one: low contrast, soft pastels, haze and
// slow light. Layers pinned to the window's edges so a change of width (the
// sidebar opening) crops or reveals rather than zooming:
//   the sky (dawn gradient, bloom around the sun or moon, lanterns, clouds)
//   pinned top left;
//   the horizon along the foot, receding into fog: a far skyline of rooftops
//   and a slow ferris wheel, hills, sakura trees and the pagoda, drifting mist
//   bands, and still water holding their reflection and floating petals;
//   light bleeding in at the top corners, and slow bokeh;
//   the branch (blossoms, paper slip, drifting petals) pinned top right, the
//   one layer kept clear of the fog so the bloom still reads;
//   a faint still grain over all.
// Only transforms and opacity animate, slowly. Everything organic comes from
// a seeded random, so a stage always draws the same branch and the same trees.

type P = { x: number; y: number }

type Spot = { x: number; y: number; scale: number; turn: number; r: number; tone: string; stem?: P }

function seeded(seed: number): () => number {
  let a = seed >>> 0

  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()
const n0 = (v: number): string => Math.round(v).toString()

function bezier(a: P, b: P, c: P, d: P, t: number): P {
  const u = 1 - t

  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  }
}

function bezierSlope(a: P, b: P, c: P, d: P, t: number): P {
  const u = 1 - t

  return {
    x: 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x),
    y: 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y),
  }
}

function turned(v: P, degrees: number): P {
  const r = (degrees * Math.PI) / 180

  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) }
}

/** A smooth path through points (Catmull-Rom as cubic curves). */
function smooth(points: readonly P[]): string {
  let d = `M${n1(points[0]!.x)} ${n1(points[0]!.y)}`

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!
    const p1 = points[i]!
    const p2 = points[i + 1]!
    const p3 = points[Math.min(points.length - 1, i + 2)]!
    d +=
      ` C${n1(p1.x + (p2.x - p0.x) / 6)} ${n1(p1.y + (p2.y - p0.y) / 6)}` +
      ` ${n1(p2.x - (p3.x - p1.x) / 6)} ${n1(p2.y - (p3.y - p1.y) / 6)}` +
      ` ${n1(p2.x)} ${n1(p2.y)}`
  }

  return d
}

// ---------------------------------------------------------------- the branch

type Sample = { p: P; n: P; d: P; w: number; t: number }

type Branch = { bark: string; marks: string; spots: Spot[]; hang: P }

const TONES = ['pa', 'pb', 'pc'] as const

function buildBranch(): Branch {
  const rand = seeded(11)
  const bark: string[] = []
  const marks: string[] = []
  const spots: Spot[] = []
  const tone = (): string => TONES[Math.floor(rand() * 3)]!

  function limb(a: P, b: P, c: P, d: P, w0: number, w1: number, steps: number): Sample[] {
    const left: P[] = []
    const right: P[] = []
    const samples: Sample[] = []

    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const p = bezier(a, b, c, d, t)
      const s = bezierSlope(a, b, c, d, t)
      const len = Math.hypot(s.x, s.y) || 1
      const dir = { x: s.x / len, y: s.y / len }
      const n = { x: -dir.y, y: dir.x }
      const wobble = i === 0 || i === steps ? 0 : (rand() - 0.5) * w0 * 0.14
      const w = (w0 + (w1 - w0) * Math.pow(t, 0.75)) * (0.93 + rand() * 0.14)
      const at = { x: p.x + n.x * wobble, y: p.y + n.y * wobble }
      left.push({ x: at.x + (n.x * w) / 2, y: at.y + (n.y * w) / 2 })
      right.push({ x: at.x - (n.x * w) / 2, y: at.y - (n.y * w) / 2 })
      samples.push({ p: at, n, d: dir, w, t })
    }

    const outline = [...left, ...right.reverse()]
    bark.push(`<path class="bk" d="M${outline.map(q => `${n1(q.x)} ${n1(q.y)}`).join('L')}Z"/>`)

    return samples
  }

  // A hanging cluster of flowers on short stems, as sakura grow.
  function cluster(at: P, count: number, reach: number): void {
    for (let k = 0; k < count; k++) {
      const angle = rand() * Math.PI * 2
      const dist = reach * (0.35 + rand() * 0.65)
      const spot = { x: at.x + Math.cos(angle) * dist, y: at.y + Math.abs(Math.sin(angle)) * dist + 4 }
      spots.push({ ...spot, scale: 0.85 + rand() * 0.5, turn: rand() * 72, r: rand(), tone: tone(), stem: at })
    }
  }

  function along(samples: readonly Sample[], from: number, every: number): void {
    samples.forEach((s, i) => {
      if (s.t < from || i % every !== 0) {
        return
      }

      const side = rand() < 0.5 ? 1 : -1
      const off = s.w / 2 + 3 + rand() * 6

      spots.push({
        x: s.p.x + s.n.x * off * side + (rand() - 0.5) * 6,
        y: s.p.y + s.n.y * off * side + (rand() - 0.5) * 6,
        scale: 0.8 + rand() * 0.55,
        turn: rand() * 72,
        r: rand(),
        tone: tone(),
      })
    })
  }

  // The main limb comes in from beyond the top-right edge.
  const main = limb({ x: 860, y: 18 }, { x: 660, y: 26 }, { x: 500, y: 160 }, { x: 170, y: 236 }, 36, 3.5, 30)

  // Lenticels: the short pale bands across cherry bark.
  main.forEach((s, i) => {
    if (i % 2 === 0 && s.w > 9 && i > 0) {
      const half = s.w * 0.22
      const shift = (rand() - 0.5) * s.w * 0.4
      const c = { x: s.p.x + s.n.x * shift, y: s.p.y + s.n.y * shift }
      marks.push(`M${n1(c.x - s.d.x * half)} ${n1(c.y - s.d.y * half)}L${n1(c.x + s.d.x * half)} ${n1(c.y + s.d.y * half)}`)
    }
  })

  const children: readonly (readonly [number, number, number])[] = [
    [0.16, 48, 250],
    [0.3, -38, 170],
    [0.43, 62, 215],
    [0.56, -30, 130],
    [0.68, 50, 160],
    [0.8, -42, 95],
    [0.9, 35, 80],
  ]

  for (const [t, angle, length] of children) {
    const base = main[Math.round(t * (main.length - 1))]!
    const dir = turned(base.d, angle + (rand() - 0.5) * 12)
    const len = length * (0.85 + rand() * 0.3)
    const start = base.p
    const end = { x: start.x + dir.x * len, y: start.y + dir.y * len + len * 0.12 }
    const c1 = { x: start.x + dir.x * len * 0.35, y: start.y + dir.y * len * 0.35 }
    const c2 = { x: end.x - dir.x * len * 0.3, y: end.y - dir.y * len * 0.3 + len * 0.16 }
    const child = limb(start, c1, c2, end, base.w * 0.5, 1.6, 14)

    along(child, 0.3, 3)
    cluster(end, 4 + Math.floor(rand() * 3), 16)

    for (const at of [0.5, 0.8]) {
      if (rand() < 0.25) {
        continue
      }

      const s = child[Math.round(at * (child.length - 1))]!
      const tdir = turned(s.d, (rand() < 0.5 ? 1 : -1) * (30 + rand() * 25))
      const tlen = 38 + rand() * 40
      const tend = { x: s.p.x + tdir.x * tlen, y: s.p.y + tdir.y * tlen + 6 }
      limb(
        s.p,
        { x: s.p.x + tdir.x * tlen * 0.4, y: s.p.y + tdir.y * tlen * 0.4 },
        { x: tend.x - tdir.x * tlen * 0.3, y: tend.y - tdir.y * tlen * 0.3 + 3 },
        tend,
        Math.max(1.6, s.w * 0.6),
        1,
        6,
      )
      cluster(tend, 3 + Math.floor(rand() * 2), 12)
    }
  }

  along(main, 0.5, 3)
  cluster(main[main.length - 1]!.p, 5, 15)

  const hangAt = main[Math.round(0.6 * (main.length - 1))]!
  const down = hangAt.n.y > 0 ? 1 : -1
  const hang = {
    x: hangAt.p.x + hangAt.n.x * (hangAt.w / 2) * down,
    y: hangAt.p.y + hangAt.n.y * (hangAt.w / 2) * down,
  }

  return {
    bark: bark.join(''),
    marks: `<path class="lt" d="${marks.join('')}"/>`,
    spots,
    hang,
  }
}

const BRANCH = buildBranch()

type Kind = 'fl' | 'cup' | 'bud' | 'lf' | null

function kindAt(stage: Stage, r: number): Kind {
  switch (stage) {
    case 0:
      return r < 0.45 ? 'bud' : null
    case 1:
      return r < 0.88 ? 'bud' : null
    case 2:
      return r < 0.12 ? 'fl' : r < 0.55 ? 'cup' : 'bud'
    case 3:
      return r < 0.8 ? 'fl' : r < 0.93 ? 'cup' : 'bud'
    case 4:
      return r < 0.48 ? 'fl' : r < 0.58 ? 'cup' : r < 0.72 ? 'lf' : null
    case 5:
      return r < 0.12 ? 'fl' : r < 0.58 ? 'lf' : null
  }
}

function blossoms(stage: Stage): string {
  const stems: string[] = []
  const flowers: string[] = []

  for (const spot of BRANCH.spots) {
    const kind = kindAt(stage, spot.r)

    if (kind === null) {
      continue
    }

    if (spot.stem !== undefined && kind !== 'lf') {
      stems.push(`M${n0(spot.stem.x)} ${n0(spot.stem.y)}L${n0(spot.x)} ${n0(spot.y)}`)
    }

    const scale = spot.scale * (stage === 0 ? 0.7 : 1)
    const toneClass = kind === 'fl' || kind === 'cup' ? ` class="${spot.tone}"` : ''
    flowers.push(
      `<use href="#${kind}"${toneClass} transform="translate(${n0(spot.x)} ${n0(spot.y)}) rotate(${n0(spot.turn + (kind === 'lf' ? 120 : 0))}) scale(${n1(scale)})"/>`,
    )
  }

  return `<path class="pd" d="${stems.join('')}"/>${flowers.join('')}`
}

// Fewer petals than a real tree sheds: they drift and hang, never a flurry.
const FALLING: Record<Stage, number> = { 0: 1, 1: 1, 2: 3, 3: 6, 4: 10, 5: 7 }
const FLOATING: Record<Stage, number> = { 0: 0, 1: 0, 2: 2, 3: 6, 4: 14, 5: 22 }

function drifting(count: number, seed: number, isGust: boolean): string {
  const rand = seeded(seed)
  const spots = BRANCH.spots

  return Array.from({ length: count }, (_, i) => {
    const from = spots[Math.floor(rand() * spots.length)]!
    const path = ['fa', 'fb', 'fc'][i % 3]
    // A gust plays once, as the scene is drawn for a new song; the rest loop.
    const timing = isGust
      ? `animation-duration:${n0(24 + rand() * 8)}s;animation-delay:${n1(rand() * 3)}s`
      : `animation-duration:${n0(40 + rand() * 30)}s;--d:${n0(-rand() * 70)}s`
    const flip = n1(10 + rand() * 6)

    return (
      `<g transform="translate(${n0(from.x)} ${n0(from.y + 12)}) scale(${n1(0.7 + rand() * 0.35)})">` +
      `<g class="${path}${isGust ? ' gust' : ''}" style="${timing}">` +
      `<use href="#pt" class="flip ${TONES[i % 3]}" style="animation-duration:${flip}s"/></g></g>`
    )
  }).join('')
}

// ----------------------------------------------------------------- the slip

function inkColumns(xs: readonly number[], top: number, length: number, width: number, seed: number): string {
  const rand = seeded(seed)
  const d = xs
    .map(x => {
      const end = top + length * (0.7 + rand() * 0.3)
      let y = top
      let col = `M${n1(x)} ${n1(y)}`

      while (y < end) {
        const mark = 3 + rand() * 7
        const gap = 2 + rand() * 3.5
        col += `v${n1(mark)}m0 ${n1(gap)}`
        y += mark + gap
      }

      return col
    })
    .join('')

  return `<path class="ink" d="${d}" stroke-width="${width}"/>`
}

/** The paper slip on the branch, drawn from its hang point (0, 0). */
function slipBody(form: Form): string {
  switch (form) {
    case 'haiku':
      return (
        '<rect class="slip-lav" x="-16" y="28" width="32" height="124" rx="2"/>' +
        inkColumns([8, 0, -8], 42, 96, 2.2, 3)
      )
    case 'sonnet':
      return (
        '<rect class="slip-sky" x="-33" y="28" width="66" height="156" rx="3"/>' +
        inkColumns(Array.from({ length: 14 }, (_, i) => 27 - i * 4.15), 40, 128, 1.3, 5)
      )
    case 'opus':
      return (
        '<rect class="slip-cream" x="-21" y="32" width="42" height="240"/>' +
        '<rect class="rod" x="-27" y="26" width="54" height="9" rx="4.5"/>' +
        '<rect class="rod" x="-27" y="268" width="54" height="9" rx="4.5"/>' +
        inkColumns([14, 7, 0, -7, -14], 46, 206, 1.7, 7)
      )
    case 'fable':
      return (
        '<rect class="slip-gold" x="-39" y="28" width="78" height="72" rx="4"/>' +
        '<circle class="sunspot" cx="22" cy="45" r="7"/>' +
        '<ellipse class="ink-fill" cx="-11" cy="78" rx="13" ry="8"/>' +
        '<circle class="ink-fill" cx="-24" cy="68" r="6.5"/>' +
        '<path class="ink-fill" d="M-29 64L-28 55L-23 62Z M-21 62L-17 55L-17 64Z"/>' +
        '<path class="ink" d="M2 78Q11 72 9 64" fill="none" stroke-width="2"/>' +
        '<path class="ink" d="M-30 92Q0 89 30 92" fill="none" stroke-width="1.5"/>'
      )
    case 'other':
      return '<rect class="slip-lav" x="-14" y="28" width="28" height="96" rx="2" opacity="0.7"/>'
  }
}

function slip(form: Form): string {
  const { x, y } = BRANCH.hang

  return (
    `<g transform="translate(${n1(x)} ${n1(y)})"><g class="sway">` +
    '<path class="string" d="M0 0Q2 14 0 28"/>' +
    slipBody(form) +
    '</g></g>'
  )
}

// ------------------------------------------------------------------- the sky

// Where the light stands for each fifth of the 5-hour window, rising to
// noon and setting: the sun by day, the moon in dark mode, never both.
const ARC: readonly P[] = [
  { x: 150, y: 520 }, { x: 240, y: 370 }, { x: 370, y: 300 }, { x: 500, y: 360 }, { x: 590, y: 510 },
]

function skyLight(step: number | null): string {
  const at = ARC[step ?? 0] ?? ARC[0]!
  const dusk = step === 4 ? 'd' : ''

  return (
    `<g opacity="${step === null ? 0.5 : 1}">` +
    `<g class="day"><circle cx="${at.x}" cy="${at.y}" r="320" fill="url(#bloom)"/>` +
    `<circle cx="${at.x}" cy="${at.y}" r="170" fill="url(#halo${dusk})"/>` +
    `<circle cx="${at.x}" cy="${at.y}" r="44" fill="url(#disc${dusk})"/></g>` +
    `<g class="night"><circle cx="${at.x}" cy="${at.y}" r="260" fill="url(#mbloom)"/>` +
    `<circle cx="${at.x}" cy="${at.y}" r="120" fill="url(#mhalo)"/>` +
    `<circle cx="${at.x}" cy="${at.y}" r="31" fill="url(#moon)"/>` +
    `<circle class="crater" cx="${at.x - 8}" cy="${at.y - 6}" r="5.5"/><circle class="crater" cx="${at.x + 8}" cy="${at.y + 8}" r="3.5"/></g>` +
    '</g>'
  )
}

/**
 * A festival string of seven paper lanterns across the top left, one for each
 * day of the week's limit: they go out from the right as the week is used.
 */
function lanterns(lit: number | null): string {
  const from = { x: -40, y: 26 }
  const sag = { x: 280, y: 150 }
  const to = { x: 600, y: 6 }
  const at = (t: number): P => ({
    x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * sag.x + t * t * to.x,
    y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * sag.y + t * t * to.y,
  })
  const rand = seeded(61)
  const out: string[] = [`<path class="cord" d="M${from.x} ${from.y}Q${sag.x} ${sag.y} ${to.x} ${to.y}"/>`]

  for (let i = 0; i < 7; i++) {
    const top = at((i + 1) / 8)
    const isLit = lit === null || i < lit
    const cord = 8 + rand() * 6
    const cy = top.y + cord + 15
    const state = isLit ? 'on' : 'off'

    out.push(
      `<g class="${state}"${lit === null ? ' opacity="0.6"' : ''}>` +
        `<line class="cord" x1="${n1(top.x)}" y1="${n1(top.y)}" x2="${n1(top.x)}" y2="${n1(cy - 15)}"/>` +
        (isLit ? `<circle cx="${n1(top.x)}" cy="${n1(cy)}" r="46" fill="url(#lglow)"/>` : '') +
        `<ellipse class="paper" cx="${n1(top.x)}" cy="${n1(cy)}" rx="11" ry="15"/>` +
        `<path class="rib" d="M${n1(top.x - 10)} ${n1(cy - 6)}Q${n1(top.x)} ${n1(cy - 4)} ${n1(top.x + 10)} ${n1(cy - 6)}M${n1(top.x - 11)} ${n1(cy)}Q${n1(top.x)} ${n1(cy + 2)} ${n1(top.x + 11)} ${n1(cy)}M${n1(top.x - 10)} ${n1(cy + 6)}Q${n1(top.x)} ${n1(cy + 8)} ${n1(top.x + 10)} ${n1(cy + 6)}"/>` +
        `<rect class="cap" x="${n1(top.x - 6)}" y="${n1(cy - 17)}" width="12" height="4" rx="1"/>` +
        `<rect class="cap" x="${n1(top.x - 6)}" y="${n1(cy + 13)}" width="12" height="4" rx="1"/>` +
        '</g>',
    )
  }

  return out.join('')
}

function clouds(): string {
  const rand = seeded(41)
  const at: readonly (readonly [number, number, number])[] = [
    [250, 250, 1.2],
    [600, 150, 0.9],
    [430, 600, 0.75],
  ]

  return at
    .map(([x, y, size], i) => {
      const puffs = Array.from({ length: 6 }, () => {
        const dx = (rand() - 0.5) * 220 * size
        const dy = (rand() - 0.5) * 34 * size
        const rx = (70 + rand() * 60) * size
        const ry = (22 + rand() * 14) * size

        return `<ellipse cx="${n0(x + dx)}" cy="${n0(y + dy)}" rx="${n0(rx)}" ry="${n0(ry)}"/>`
      }).join('')

      return `<g class="drift" fill="url(#cloud)" style="animation-duration:${200 + i * 45}s;--d:-${i * 70}s">${puffs}</g>`
    })
    .join('')
}

/** Soft out-of-focus lights, rising and fading over a minute or more. */
function bokeh(): string {
  const rand = seeded(71)

  return Array.from({ length: 10 }, (_, i) => {
    // Kept to the upper half and the sides, where the words are not.
    const side = i % 2 === 0 ? rand() * 260 : 540 + rand() * 260
    const x = i % 3 === 0 ? 120 + rand() * 560 : side
    const y = 40 + rand() * 520
    const r = 14 + rand() * 28

    return `<circle class="bo" cx="${n0(x)}" cy="${n0(y)}" r="${n0(r)}" fill="url(#bokeh)" opacity="0.28" style="animation-duration:${n0(60 + rand() * 40)}s;--d:-${n0(rand() * 90)}s"/>`
  }).join('')
}

// --------------------------------------------------------------- the horizon

type Ridge = { points: P[]; path: string }

function ridge(seed: number, base: number, amp: number): Ridge {
  const rand = seeded(seed)
  const phase = rand() * 6
  const points: P[] = []

  for (let x = -80; x <= 2480; x += 80) {
    const y =
      base +
      amp * (Math.sin(x / 310 + phase) * 0.6 + Math.sin(x / 130 + phase * 2) * 0.25 + (rand() - 0.5) * 0.3)
    points.push({ x, y })
  }

  return { points, path: `${smooth(points)}L2480 480L-80 480Z` }
}

function heightAt(r: Ridge, x: number): number {
  const i = Math.max(0, Math.min(r.points.length - 2, Math.floor((x + 80) / 80)))
  const a = r.points[i]!
  const b = r.points[i + 1]!

  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
}

const FAR = ridge(3, 230, 46)
const MID = ridge(5, 300, 26)
const PAGODA_X = 760
const FERRIS_X = 1560
/** The still water's edge: the shore below the near hills, in the horizon's units. */
const WATER_Y = 352

function trees(on: Ridge, seed: number, count: number, size: number, fade: string): string {
  const rand = seeded(seed)
  const trunks: string[] = []
  // Each puff is a round-capped dot (`M x y h0` stroked as wide as the puff),
  // gathered by tone and size into a few paths: far shorter than a tag apiece.
  const puffs = new Map<string, string[]>()

  for (let k = 0; k < count; k++) {
    const x = 40 + (k + rand() * 0.8) * (2340 / count)

    if (Math.abs(x - PAGODA_X) < 90) {
      continue
    }

    const s = size * (0.75 + rand() * 0.5)
    const ground = heightAt(on, x) + 6
    const lean = (rand() - 0.5) * 8

    for (let j = 0; j < 9; j++) {
      const dx = (rand() - 0.5) * 84 * s
      const dy = (rand() - 0.5) * 30 * s - Math.max(0, 1 - Math.abs(dx) / (42 * s)) * 10 * s
      const tone = 1 + Math.floor(rand() * 3)
      const r = Math.max(3, Math.round(((13 + rand() * 11) * s) / 3) * 3)
      const group = `${tone} ${r}`
      puffs.set(group, [...(puffs.get(group) ?? []), `M${n0(x + lean + dx)} ${n0(ground - 42 * s + dy)}h0`])
    }

    trunks.push(
      `<path class="tk" d="M${n0(x)} ${n0(ground)}Q${n0(x + lean / 2)} ${n0(ground - 18 * s)} ${n0(x + lean)} ${n0(ground - 32 * s)}" stroke-width="${n1(3.4 * s)}"/>`,
    )
  }

  return (
    `<g opacity="${fade}">${trunks.join('')}` +
    [...puffs]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([group, d]) => {
        const [tone, r] = group.split(' ')

        return `<path class="pf t${tone}" stroke-width="${Number(r) * 2}" d="${d.join('')}"/>`
      })
      .join('') +
    '</g>'
  )
}

function pagoda(): string {
  const y = heightAt(MID, PAGODA_X) + 4

  return (
    `<g class="pg" transform="translate(${PAGODA_X} ${n0(y - 118)}) scale(1.4)">` +
    '<rect x="-16" y="46" width="32" height="40"/>' +
    '<path d="M-58 50Q-30 40 -22 34L22 34Q30 40 58 50Q0 44 -58 50Z"/>' +
    '<rect x="-13" y="16" width="26" height="22"/>' +
    '<path d="M-48 20Q-24 11 -18 5L18 5Q24 11 48 20Q0 14 -48 20Z"/>' +
    '<rect x="-10" y="-12" width="20" height="21"/>' +
    '<path d="M-38 -8Q-19 -16 -14 -22L14 -22Q19 -16 38 -8Q0 -14 -38 -8Z"/>' +
    '<rect x="-1.5" y="-50" width="3" height="30"/>' +
    '<circle cx="0" cy="-52" r="3"/>' +
    '</g>'
  )
}

/** Rooftops on the far hills, half lost in the fog, drawn behind the ridge. */
function rooftops(): string {
  const rand = seeded(83)
  const clusters: readonly (readonly [number, number])[] = [
    [400, 6],
    [1180, 4],
    [1860, 7],
    [2180, 4],
  ]
  const d: string[] = []

  for (const [at, count] of clusters) {
    let x = at

    for (let k = 0; k < count; k++) {
      const w = 26 + rand() * 22
      const h = 12 + rand() * 12
      const base = heightAt(FAR, x) + 4
      const top = base - h
      const eave = w * 0.2
      const ridgeY = top - w * 0.3
      d.push(
        `M${n0(x - w / 2)} ${n0(base)}V${n0(top)}H${n0(x + w / 2)}V${n0(base)}Z` +
          `M${n0(x - w / 2 - eave)} ${n0(top + 2)}Q${n0(x)} ${n0(top - 4)} ${n0(x + w / 2 + eave)} ${n0(top + 2)}L${n0(x + w * 0.28)} ${n0(ridgeY)}H${n0(x - w * 0.28)}Z`,
      )
      x += w * 0.8 + rand() * 18
    }
  }

  return `<path class="far" d="${d.join('')}"/>`
}

/** A far ferris wheel, turning once in six minutes. */
function ferris(): string {
  const base = heightAt(FAR, FERRIS_X) + 8
  const r = 78
  const hub = { x: FERRIS_X, y: base - r - 22 }
  const spokes = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2

    return `M0 0L${n1(Math.cos(a) * r)} ${n1(Math.sin(a) * r)}`
  }).join('')
  const cars = Array.from({ length: 12 }, (_, i) => {
    const a = ((i + 0.5) / 12) * Math.PI * 2

    return `<circle cx="${n1(Math.cos(a) * r)}" cy="${n1(Math.sin(a) * r)}" r="5"/>`
  }).join('')

  return (
    `<path class="farl" d="M${hub.x} ${n0(hub.y)}L${hub.x - 42} ${n0(base)}M${hub.x} ${n0(hub.y)}L${hub.x + 42} ${n0(base)}" stroke-width="4"/>` +
    `<g transform="translate(${hub.x} ${n0(hub.y)})"><g class="spin">` +
    `<circle class="farl" r="${r}" stroke-width="3"/><circle class="farl" r="${r - 9}" stroke-width="1.4"/>` +
    `<path class="farl" d="${spokes}" stroke-width="1.4"/><g class="far">${cars}</g>` +
    '</g></g>'
  )
}

/** Fallen petals floating on the still water, smaller as they lie further off. */
function floating(stage: Stage): string {
  const rand = seeded(53)

  return Array.from({ length: FLOATING[stage] }, (_, i) => {
    const x = 60 + rand() * 2280
    const depth = rand()
    const y = WATER_Y + 10 + depth * 110
    const s = 0.4 + depth * 0.35

    return `<use href="#pt" class="${TONES[i % 3]}" transform="translate(${n0(x)} ${n0(y)}) rotate(${n0(rand() * 360)}) scale(${n1(s)} ${n1(s * 0.55)})"/>`
  }).join('')
}

/** Faint light lying on the water, breathing slowly. */
function shimmer(): string {
  const rand = seeded(97)

  return Array.from({ length: 8 }, () => {
    const x = 100 + rand() * 2200
    const y = WATER_Y + 14 + rand() * 90

    return `<ellipse class="shim" cx="${n0(x)}" cy="${n0(y)}" rx="${n0(60 + rand() * 140)}" ry="1.4" opacity="0.3" style="--d:-${n0(rand() * 14)}s"/>`
  }).join('')
}

/**
 * The song on the paper boat: its words, and where it stands. After a seek,
 * `glideFromMs` is where the boat was, and `glideAgoMs` how long ago the seek
 * was drawn: the boat glides from there to its place over GLIDE_MS.
 */
export type Boat = {
  label: string
  durationMs: number
  elapsedMs: number
  isPlaying: boolean
  glideFromMs?: number
  glideAgoMs?: number
}

/** How long the boat takes to glide to its new place after a seek. */
export const GLIDE_MS = 2_400

const BOAT_FROM = 300
const BOAT_RUN = 1800

/**
 * The words for the sail, made safe for the markup: no control characters,
 * entities escaped, a few words the engine refuses in a scene left out, and
 * cut to a length the water can hold.
 */
export function boatLabel(text: string): string {
  const plain = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/href|javascript:|url\(|@import|<!--|-->/gi, '·')
    .trim()
  const cut = plain.length > 44 ? `${plain.slice(0, 43).trimEnd()}…` : plain

  return cut.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * A folded paper boat crossing the still water over the whole song: the boat
 * is the song's progress. One CSS animation as long as the song, started where
 * the song stands, so it moves with no redraws; held still while paused, and
 * at its place in the song where motion is reduced.
 */
function boat(b: Boat, isStill = false): string {
  const total = Math.max(1_000, Math.round(b.durationMs))
  const elapsed = Math.max(0, Math.min(total, Math.round(b.elapsedMs)))
  const at = (elapsed / total) * BOAT_RUN
  const ago = Math.max(0, Math.round(b.glideAgoMs ?? 0))
  // After a seek the boat glides to its place rather than jumping there:
  // eased, from the gap between where it was and where it is.
  const gap = b.glideFromMs === undefined ? 0 : ((Math.max(0, Math.min(total, b.glideFromMs)) - elapsed) / total) * BOAT_RUN
  const isGliding = !isStill && Math.abs(gap) >= 1 && ago < GLIDE_MS
  // Its own keyframes, the gap written out: an image's SVG ignores var() there.
  const glide = isGliding
    ? `<style>@keyframes gl{0%{transform:translate(${n0(gap)}px,0px)}100%{transform:translate(0px,0px)}}</style>` +
      `<g style="animation:gl ${GLIDE_MS}ms ease-in-out -${ago}ms both">`
    : '<g>'

  return (
    `<g transform="translate(${BOAT_FROM} ${WATER_Y + 34})">${glide}` +
    `<g class="sail" transform="translate(${n0(at)} 0)" style="animation-duration:${total}ms;animation-delay:-${elapsed}ms;animation-play-state:${b.isPlaying ? 'running' : 'paused'}">` +
    '<path class="wake" d="M-44 9Q-92 7 -150 11M-42 13Q-78 12 -112 15"/>' +
    '<ellipse cx="0" cy="12" rx="60" ry="7" fill="url(#bokeh)" opacity="0.6"/>' +
    '<g class="bob"><g id="boat">' +
    '<path class="bh" d="M-38 -2H38L26 12H-26Z"/><path class="bs" d="M-38 -2H0L-8 12H-26Z"/>' +
    '<path class="bp" d="M0 -2V-46L28 -2Z"/><path class="bs" d="M-3 -2V-36L-26 -2Z"/>' +
    '</g>' +
    '<use href="#boat" transform="translate(0 22) scale(1 -0.55)" opacity="0.16"/>' +
    `<text class="bt" x="0" y="-58" text-anchor="middle">${boatLabel(b.label)}</text>` +
    '</g></g></g></g>'
  )
}

const NEAR_HILLS =
  `<path class="r2" d="${MID.path}"/>` + pagoda() + trees(MID, 23, 15, 0.95, '0.9')

const HORIZON_STILL =
  // The glow where the sky meets the hills.
  '<rect x="-80" y="40" width="2560" height="300" fill="url(#hglow)"/>' +
  rooftops() +
  ferris() +
  `<path class="r1" d="${FAR.path}"/>` +
  trees(FAR, 17, 12, 0.5, '0.5') +
  // Fog over the far hills, then a mist band drifting across them.
  '<rect x="-80" y="100" width="2560" height="380" fill="url(#fog)"/>' +
  '<g class="mist" style="animation-duration:170s"><rect x="-240" y="180" width="2880" height="110" fill="url(#mistg)"/></g>' +
  `<g id="near">${NEAR_HILLS}</g>` +
  '<rect x="-80" y="220" width="2560" height="132" fill="url(#fog2)"/>' +
  '<g class="mist" style="animation-duration:230s;--d:-90s"><rect x="-240" y="290" width="2880" height="80" fill="url(#mistg)"/></g>' +
  // The still water and what it holds: the near hills upside down, fading.
  `<rect x="-80" y="${WATER_Y}" width="2560" height="140" fill="url(#water)"/>` +
  `<g clip-path="url(#wclip)" class="refl"><use href="#near" transform="translate(0 ${WATER_Y * 2}) scale(1 -1)"/></g>` +
  `<rect x="-80" y="${WATER_Y}" width="2560" height="140" fill="url(#wfade)"/>` +
  shimmer()

const BOKEH = bokeh()

// ----------------------------------------------------------- shared pieces

const PETAL = 'M0 0C-5.5 -2.5 -7.5 -10 -4.2 -14.5Q-2 -13 0 -12.2Q2 -13 4.2 -14.5C7.5 -10 5.5 -2.5 0 0Z'

/** A faint grain: a tile of scattered specks, drawn once and never moving. */
function grainTile(): string {
  const rand = seeded(101)
  const specks = Array.from({ length: 70 }, () => `M${n0(rand() * 95)} ${n0(rand() * 95)}h1v1h-1z`).join('')

  return `<pattern id="grain" width="96" height="96" patternUnits="userSpaceOnUse"><path class="gk" d="${specks}"/></pattern>`
}

const linear = (id: string, stops: readonly (readonly [number, string])[]): string =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, cls]) => `<stop offset="${at}" class="${cls}"/>`).join('')}</linearGradient>`

const radial = (id: string, stops: readonly (readonly [number, string])[], at = ''): string =>
  `<radialGradient id="${id}"${at}>${stops.map(([o, cls]) => `<stop offset="${o}" class="${cls}"/>`).join('')}</radialGradient>`

const GRAIN_TILE = grainTile()

// The shared pieces but the grain's tile, which comes last when it is on.
const DEFS_OPEN =
  '<defs>' +
  `<path id="pt" d="${PETAL}" fill="currentColor" class="pe" stroke-width="0.6"/>` +
  '<g id="fl">' +
  [0, 72, 144, 216, 288].map(a => `<use href="#pt" transform="rotate(${a})"/>`).join('') +
  '<path class="st" d="M0 0L0 -6.5M0 0L5.5 -3.5M0 0L4 4.5M0 0L-4 4.5M0 0L-5.5 -3.5"/>' +
  '<circle class="hr" r="2.4"/></g>' +
  '<g id="cup"><path class="cx" d="M-3 2Q0 9 3 2Z"/>' +
  '<use href="#pt" transform="rotate(-38) scale(0.9 1)"/><use href="#pt" transform="rotate(38) scale(0.9 1)"/><use href="#pt"/></g>' +
  '<g id="bud"><path class="bd" d="M0 0C-4 -3 -4 -9 0 -13C4 -9 4 -3 0 0Z"/><path class="cx" d="M-3 -1Q0 5 3 -1Q0 1 -3 -1Z"/></g>' +
  '<g id="lf"><path class="lf" d="M0 0C4 -6 12 -9 20 -6C14 0 7 3 0 0Z"/><path class="lv" d="M1 -0.5Q10 -4 18 -6"/></g>' +
  linear('sky', [[0, 'sa'], [0.4, 'sb'], [0.72, 'sc']]) +
  linear('hglow', [[0, 'g0'], [0.6, 'g1'], [1, 'g0']]) +
  linear('fog', [[0, 'f0'], [0.3, 'f1'], [1, 'f2']]) +
  linear('fog2', [[0, 'f0'], [1, 'f1']]) +
  linear('mistg', [[0, 'm0'], [0.5, 'm1'], [1, 'm0']]) +
  linear('water', [[0, 'wa'], [1, 'wb']]) +
  linear('wfade', [[0, 'w0'], [1, 'w1']]) +
  radial('bloom', [[0, 'b1'], [1, 'b0']]) +
  radial('halo', [[0, 'h1'], [1, 'h0']]) +
  radial('halod', [[0, 'hd1'], [1, 'hd0']]) +
  radial('disc', [[0.5, 's1'], [1, 's0']]) +
  radial('discd', [[0.5, 'sd1'], [1, 'sd0']]) +
  radial('mbloom', [[0, 'mb1'], [1, 'mb0']]) +
  radial('mhalo', [[0, 'mh1'], [1, 'mh0']]) +
  radial('moon', [[0.82, 'mo1'], [1, 'mo0']]) +
  radial('lglow', [[0, 'l1'], [1, 'l0']]) +
  radial('cloud', [[0, 'c1'], [1, 'c0']]) +
  radial('bokeh', [[0, 'k1'], [0.7, 'k2'], [1, 'k0']]) +
  radial('bglow', [[0, 'g1'], [1, 'g0']]) +
  radial('bleedl', [[0, 'e1'], [1, 'e0']], ' cx="0" cy="0" r="0.8"') +
  radial('bleedr', [[0, 'e1'], [1, 'e0']], ' cx="1" cy="0" r="0.6"') +
  `<clipPath id="wclip"><rect x="-80" y="${WATER_Y}" width="2560" height="140"/></clipPath>`

// With motion `still`, what drifts, turns and breathes rests where its plain
// markup puts it: clouds and mist at their middle, the wheel upright, the
// bokeh and the shimmer at a soft middle opacity. Falling petals are left out.
const STILL = '.drift,.mist,.spin,.bo,.shim{animation:none}'

// The sky by the sun's step, morning to sunset, top to the horizon: a pale
// blue that settles through lavender into dawn pink, warmer as the day ends.
const SKY_LIGHT: readonly (readonly [string, string, string])[] = [
  ['#DCE5F3', '#E7DFF0', '#F7E2E7'],
  ['#D8E6F4', '#E4E0F1', '#F5E5EA'],
  ['#D4E5F5', '#E1E3F3', '#F1E8EE'],
  ['#DDE1F1', '#E8DEEF', '#F5E2E4'],
  ['#E4DCEE', '#EFD9E6', '#F8DFD8'],
]

// By night: indigo above, plum, and a dusty rose low light.
const SKY_DARK: readonly (readonly [string, string, string])[] = [
  ['#1B1A2C', '#262136', '#342634'],
  ['#1B1B2E', '#252238', '#322735'],
  ['#1A1C30', '#24233A', '#2F2836'],
  ['#1C1A2E', '#272137', '#352633'],
  ['#1E1A2C', '#2B2034', '#3C2A30'],
]

/**
 * The glow on the horizon and behind the blossoms: dawn pink, or one of six
 * hues while a song plays (sakura-spotify), so each song tints the light.
 */
const GLOW_LIGHT = ['#FAD6E0', '#FBDCC6', '#E3D4F4', '#D4EBE3', '#D5E3F6', '#F6E5BE'] as const
const GLOW_DARK = ['#6E4A66', '#74584C', '#5C4C7A', '#4A6862', '#4C5C7A', '#73664A'] as const
const GLOW_REST = { light: '#FAD8E1', dark: '#6A4864' } as const

export const MOOD_COUNT = GLOW_LIGHT.length

function style(step: number | null, mood: number | null, isStill: boolean): string {
  const [a, b, c] = SKY_LIGHT[step ?? 0] ?? SKY_LIGHT[0]!
  const [da, db, dc] = SKY_DARK[step ?? 0] ?? SKY_DARK[0]!
  const glow = mood === null ? GLOW_REST.light : GLOW_LIGHT[mood % MOOD_COUNT]!
  const dglow = mood === null ? GLOW_REST.dark : GLOW_DARK[mood % MOOD_COUNT]!

  return (
    '<style>' +
    `.sa{stop-color:${a}}.sb{stop-color:${b}}.sc{stop-color:${c}}` +
    `.g1{stop-color:${glow};stop-opacity:0.55}.g0{stop-color:${glow};stop-opacity:0}` +
    `.f0{stop-color:${c};stop-opacity:0}.f1{stop-color:${c};stop-opacity:0.38}.f2{stop-color:${c};stop-opacity:0.6}` +
    '.m1{stop-color:#FFFFFF;stop-opacity:0.5}.m0{stop-color:#FFFFFF;stop-opacity:0}' +
    '.wa{stop-color:#E5E3F1}.wb{stop-color:#EEE6EE}.w0{stop-color:#EEE6EE;stop-opacity:0}.w1{stop-color:#EEE6EE;stop-opacity:0.85}' +
    '.refl{opacity:0.3}.shim{fill:#FFFFFF;animation:shim 12s ease-in-out infinite alternate}' +
    '.b1{stop-color:#FFF1DE;stop-opacity:0.4}.b0{stop-color:#FFF1DE;stop-opacity:0}' +
    '.h1{stop-color:#FFEED6;stop-opacity:0.6}.h0{stop-color:#FFEED6;stop-opacity:0}' +
    '.hd1{stop-color:#F7C9BA;stop-opacity:0.55}.hd0{stop-color:#F7C9BA;stop-opacity:0}' +
    '.s1{stop-color:#FFF8EA}.s0{stop-color:#FFF8EA;stop-opacity:0}' +
    '.sd1{stop-color:#F6C2AF}.sd0{stop-color:#F6C2AF;stop-opacity:0}' +
    '.mb1{stop-color:#C9B6E6;stop-opacity:0.14}.mb0{stop-color:#C9B6E6;stop-opacity:0}' +
    '.mh1{stop-color:#F1E8FA;stop-opacity:0.3}.mh0{stop-color:#F1E8FA;stop-opacity:0}' +
    '.c1{stop-color:#FFFFFF;stop-opacity:0.5}.c0{stop-color:#FFFFFF;stop-opacity:0}' +
    '.k1{stop-color:#FFFFFF;stop-opacity:0.7}.k2{stop-color:#FFF3F7;stop-opacity:0.35}.k0{stop-color:#FFF3F7;stop-opacity:0}' +
    '.e1{stop-color:#FFFFFF;stop-opacity:0.42}.e0{stop-color:#FFFFFF;stop-opacity:0}' +
    '.gk{fill:#6E6078}.grain{opacity:0.07}' +
    '.night{display:none}.mo1{stop-color:#EFE7F4}.mo0{stop-color:#EFE7F4;stop-opacity:0}.crater{fill:#DCD0E4;opacity:0.45}' +
    '.l1{stop-color:#FFE0B4;stop-opacity:0.5}.l0{stop-color:#FFE0B4;stop-opacity:0}' +
    '.cord{fill:none;stroke:#B3A6AA;stroke-width:1.1}.rib{fill:none;stroke-width:0.9}' +
    '.on .paper{fill:#FBE6C6}.on .rib{stroke:#E2B892}.off .paper{fill:#EDE8EE}.off .rib{stroke:#D9D1D8}.cap{fill:#8E7D86}' +
    '.r1{fill:#E2DCEA}.r2{fill:#EAE1E9}' +
    '.far{fill:#D8D2E3}.farl{fill:none;stroke:#D2CBDF}' +
    '.pf{fill:none;stroke-linecap:round}.t1{stroke:#F2DFE5}.t2{stroke:#ECD5DD}.t3{stroke:#F6E8EC}.tk{fill:none;stroke:#C4B5BB;stroke-linecap:round}.pg{fill:#DBD4E1}' +
    '.bk{fill:#A08B97}.lt{fill:none;stroke:#BCAAB4;stroke-width:1.4;stroke-linecap:round}' +
    '.pd{fill:none;stroke:#A99B98;stroke-width:0.9}' +
    '.pe{stroke:#D3A1B0;stroke-opacity:0.45}' +
    '.pa{color:#FBEAF0}.pb{color:#F6D7E0}.pc{color:#F0C7D3}' +
    '.hr{fill:#DD98AC}.st{fill:none;stroke:#CB8698;stroke-width:0.7;stroke-linecap:round}' +
    '.bd{fill:#E3A4B7}.cx{fill:#A9BFA2}.lf{fill:#BCD3AF}.lv{fill:none;stroke:#A4BF99;stroke-width:0.8}' +
    '.string{fill:none;stroke:#A99B98;stroke-width:1.1}' +
    '.slip-lav{fill:#ECE5F5}.slip-sky{fill:#E3EEF6}.slip-cream{fill:#FFFAF3}.slip-gold{fill:#F5E8C8}.rod{fill:#C98C9C}.sunspot{fill:#F0C0AA}' +
    '.ink{fill:none;stroke:#7A6C84;stroke-opacity:0.7;stroke-linecap:round}.ink-fill{fill:#7A6C84;fill-opacity:0.7}' +
    '.flip{transform-box:fill-box;transform-origin:center;animation:flip 12s ease-in-out infinite}' +
    '.fa,.fb,.fc{animation-timing-function:ease-in-out;animation-iteration-count:infinite}' +
    '.fa{animation-name:fa}.fb{animation-name:fb}.fc{animation-name:fc}' +
    '.gust{animation-iteration-count:1;animation-fill-mode:both}' +
    '.sway{animation:sway 14s ease-in-out infinite alternate}' +
    '.drift{animation:drift 200s ease-in-out infinite alternate}' +
    '.mist{animation:mist 170s ease-in-out infinite alternate}' +
    '.spin{animation:spin 360s linear infinite}' +
    '.bo{animation:bo 70s ease-in-out infinite alternate}' +
    '.sail{animation-name:sail;animation-timing-function:linear;animation-fill-mode:both}' +
    '.bob{animation:bob 7s ease-in-out infinite alternate}' +
    '.bh{fill:#FBF6F1}.bp{fill:#FFFDFA}.bs{fill:#EADFE7}.bh,.bp,.bs{stroke:#CFC2D0;stroke-width:1;stroke-linejoin:round}.wake{fill:none;stroke:#FFFFFF;stroke-opacity:0.55;stroke-width:1.6;stroke-linecap:round}' +
    '.bt{fill:#7E6F86;fill-opacity:0.78;font:italic 21px serif;letter-spacing:0.5px}' +
    '@keyframes sail{0%{transform:translate(0px,0px);opacity:0}2%{opacity:1}97%{opacity:1}100%{transform:translate(1800px,0px);opacity:0}}' +
    '@keyframes bob{0%{transform:translate(0px,-1.5px) rotate(-1.2deg)}100%{transform:translate(0px,1.5px) rotate(1.2deg)}}' +
    // Each petal drifts down in three falls with a hang between them.
    '@keyframes fa{0%{transform:translate(0px,0px);opacity:0}8%{opacity:0.8}22%{transform:translate(-40px,110px)}34%{transform:translate(-52px,128px)}52%{transform:translate(6px,300px)}64%{transform:translate(16px,318px)}84%{transform:translate(-60px,520px);opacity:0.7}100%{transform:translate(-30px,660px);opacity:0}}' +
    '@keyframes fb{0%{transform:translate(0px,0px);opacity:0}8%{opacity:0.8}26%{transform:translate(36px,140px)}38%{transform:translate(46px,156px)}58%{transform:translate(-40px,350px)}70%{transform:translate(-52px,366px)}88%{transform:translate(-10px,560px);opacity:0.7}100%{transform:translate(-30px,690px);opacity:0}}' +
    '@keyframes fc{0%{transform:translate(0px,0px);opacity:0}8%{opacity:0.8}18%{transform:translate(-70px,90px)}30%{transform:translate(-84px,104px)}50%{transform:translate(-30px,280px)}62%{transform:translate(-22px,298px)}82%{transform:translate(-110px,500px);opacity:0.7}100%{transform:translate(-140px,640px);opacity:0}}' +
    '@keyframes flip{0%{transform:rotate(0deg) scaleX(1)}50%{transform:rotate(160deg) scaleX(-0.35)}100%{transform:rotate(330deg) scaleX(1)}}' +
    '@keyframes sway{0%{transform:rotate(-1.1deg)}100%{transform:rotate(1.1deg)}}' +
    '@keyframes drift{0%{transform:translate(-40px,0px)}100%{transform:translate(40px,0px)}}' +
    '@keyframes mist{0%{transform:translate(-120px,0px)}100%{transform:translate(120px,0px)}}' +
    '@keyframes spin{0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}' +
    '@keyframes bo{0%{transform:translate(0px,0px);opacity:0.12}50%{opacity:0.4}100%{transform:translate(14px,-70px);opacity:0.16}}' +
    '@keyframes shim{0%{opacity:0.12}100%{opacity:0.42}}' +
    '@media (prefers-color-scheme: dark){' +
    `.sa{stop-color:${da}}.sb{stop-color:${db}}.sc{stop-color:${dc}}` +
    `.g1{stop-color:${dglow};stop-opacity:0.5}.g0{stop-color:${dglow}}` +
    `.f0{stop-color:${dc}}.f1{stop-color:${dc};stop-opacity:0.4}.f2{stop-color:${dc};stop-opacity:0.62}` +
    '.m1{stop-color:#9C8DBE;stop-opacity:0.16}.m0{stop-color:#9C8DBE}' +
    '.wa{stop-color:#2A2539}.wb{stop-color:#221E2E}.w0{stop-color:#221E2E}.w1{stop-color:#221E2E}' +
    '.refl{opacity:0.26}.shim{fill:#8F82B0}' +
    '.b1{stop-color:#F2C46D;stop-opacity:0.1}.b0{stop-color:#F2C46D}' +
    '.h1{stop-color:#F2C46D;stop-opacity:0.16}.h0{stop-color:#F2C46D}' +
    '.hd1{stop-color:#E9A890;stop-opacity:0.18}.hd0{stop-color:#E9A890}' +
    '.s1{stop-color:#F1E2C4}.s0{stop-color:#F1E2C4}.sd1{stop-color:#E3A592}.sd0{stop-color:#E3A592}' +
    '.c1{stop-color:#4A4262;stop-opacity:0.32}.c0{stop-color:#4A4262}' +
    '.k1{stop-color:#F3D9E8;stop-opacity:0.3}.k2{stop-color:#C9B2E2;stop-opacity:0.14}.k0{stop-color:#C9B2E2}' +
    '.e1{stop-color:#B9A0D8;stop-opacity:0.13}.e0{stop-color:#B9A0D8}' +
    '.gk{fill:#FFFFFF}.grain{opacity:0.05}' +
    '.day{display:none}.night{display:inline}' +
    '.l1{stop-color:#F6C27A;stop-opacity:0.36}.l0{stop-color:#F6C27A}' +
    '.on .paper{fill:#F2CB98}.on .rib{stroke:#C99A68}.off .paper{fill:#3D3646}.off .rib{stroke:#544A5A}.cap{fill:#251F2C}.cord{stroke:#6E6474}' +
    '.r1{fill:#2D2840}.r2{fill:#322A3F}' +
    '.far{fill:#383250}.farl{stroke:#443D5E}' +
    '.t1{stroke:#5C4A5E}.t2{stroke:#524259}.t3{stroke:#675468}.tk{stroke:#3F3549}.pg{fill:#3D3550}' +
    '.bk{fill:#9B8A9F}.lt{stroke:#B6A6BA}.pd{stroke:#9A8E96}' +
    '.pe{stroke:#C394A8;stroke-opacity:0.35}' +
    '.pa{color:#E8CFDA}.pb{color:#DEBBCB}.pc{color:#D3A9BC}.bd{fill:#C98DA6}.hr{fill:#C77F98}' +
    '.string{stroke:#9A8E96}' +
    '.slip-lav{fill:#D8CFE4}.slip-sky{fill:#CCDAE6}.slip-cream{fill:#E6DDE2}.slip-gold{fill:#DFD1B0}.rod{fill:#A87486}' +
    '.bh{fill:#D8CED7}.bp{fill:#E6DEE4}.bs{fill:#B3A6B8}.bh,.bp,.bs{stroke:#8E80A0}.wake{stroke:#9C8DBE;stroke-opacity:0.45}.bt{fill:#CDBFD8;fill-opacity:0.75}' +
    '}' +
    // Every loop runs on the clock (--t, set on the root): a redraw for a seek
    // or a new stage carries each one on where it was, instead of restarting
    // them all at once. Last, so it wins over the classes' own timing; an
    // inline delay (a gust, the boat) still wins over it.
    ':root *{animation-delay:calc(var(--d,0s) - var(--t,0s))}' +
    (isStill ? STILL : '') +
    '</style>'
  )
}

/**
 * The backdrop for a scene key. `mood`, while a song plays, tints the light
 * on the horizon and behind the blossoms; `ship`, the song's paper boat on
 * the water. A song just begun also sends one slow gust of petals.
 * `options`, the person's settings: grain, bokeh, the boat and motion.
 */
export function sceneSvg(
  key: SceneKey,
  mood: number | null = null,
  ship: Boat | null = null,
  options: SceneOptions = DEFAULTS,
  nowMs = 0,
): string {
  const isStill = options.motion === 'still'
  const isGust = !isStill && mood !== null && (ship === null || ship.elapsedMs < 20_000)
  const sailing = options.boat ? ship : null

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="--t:${n1((nowMs / 1000) % 86_400)}s">` +
    style(key.sun, mood, isStill) +
    DEFS_OPEN +
    (options.grain ? GRAIN_TILE : '') +
    '</defs>' +
    '<rect width="100%" height="100%" fill="url(#sky)"/>' +
    '<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMinYMin meet" overflow="visible">' +
    clouds() +
    skyLight(key.sun) +
    lanterns(key.lanterns) +
    '</svg>' +
    '<svg x="0" y="52%" width="100%" height="48%" viewBox="0 0 2400 480" preserveAspectRatio="xMidYMax slice">' +
    HORIZON_STILL +
    floating(key.stage) +
    (sailing === null ? '' : boat(sailing, isStill)) +
    '</svg>' +
    '<rect width="100%" height="100%" fill="url(#bleedl)"/>' +
    '<rect width="100%" height="100%" fill="url(#bleedr)"/>' +
    (options.bokeh
      ? '<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMidYMid slice">' +
        BOKEH +
        '</svg>'
      : '') +
    '<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMaxYMin meet" overflow="visible">' +
    '<ellipse cx="560" cy="180" rx="340" ry="220" fill="url(#bglow)" opacity="0.7"/>' +
    BRANCH.bark +
    BRANCH.marks +
    blossoms(key.stage) +
    slip(key.form) +
    (isStill ? '' : drifting(FALLING[key.stage], 29, false)) +
    (isGust && mood !== null ? drifting(5, 131 + mood, true) : '') +
    '</svg>' +
    (options.grain ? '<rect class="grain" width="100%" height="100%" fill="url(#grain)"/>' : '') +
    '</svg>'
  )
}

export function sceneAlt(
  key: SceneKey,
  mood: number | null = null,
  sailing: Boat | null = null,
  options: SceneOptions = DEFAULTS,
): string {
  const ship = options.boat ? sailing : null
  const sky =
    key.sun === null
      ? 'a pale dawn sky'
      : ['a dawn sky', 'a mid-morning sky', 'a noon sky', 'an afternoon sky', 'a sunset sky'][key.sun]
  const lit =
    key.lanterns === null ? 'seven dim festival lanterns' : `${key.lanterns} of seven festival lanterns lit`
  const light =
    ship !== null
      ? `, a paper boat crossing the water as the song plays, ${Math.round((ship.elapsedMs / Math.max(1, ship.durationMs)) * 100)}% of the way`
      : mood === null
        ? ''
        : ', the light tinted by the song playing'

  return `A dreamlike sakura branch in ${STAGE_NAMES[key.stage]} under ${sky} with ${lit}, hills and a ferris wheel fading into mist over still water${light}, a paper slip on the branch holding ${FORM_NAMES[key.form]}.`
}
