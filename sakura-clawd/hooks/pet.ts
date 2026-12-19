// The pet Clawd and the click hearts, drawn on the GPU over the sakura scene.
//
// The scene itself never feels the pointer, but a shader does. The crab
// follows the mouse and hops when you click (hearts burst at each click);
// after 30 seconds with nothing going on he lies down and sleeps (z z z), and
// wakes with a startled "!" when the mouse moves. While you type, while Claude
// works and as it finishes, he's away in the strip above the prompt box (the
// mod draws him there), so here he hides.
// He keeps out of the conversation column (the prompt box's width), where the
// app's frosted panel would blur him: there he waits at its nearer edge.
// Each part is a small square shape, so only the pixels under it are painted.

import {
  abs,
  buffer,
  composer,
  dt,
  first,
  floor,
  fract,
  fresh,
  int,
  length,
  max,
  min,
  mod,
  picture,
  pointer,
  pointerCount,
  pointers,
  shader,
  shapes,
  signed,
  sin,
  size,
  smoothstep,
  table,
  time,
  values,
  vec2,
  vec4,
} from 'claude-code/shader'
import type { Buffer } from 'claude-code/shader'

/** What the mod tells the crab: 1 while he's away in the strip above the prompt box. */
const mood = values({ away: [0, 1], music: [0, 1] })

/** Points a sprite pixel. */
const S = 4
/** The crab's body, 13 wide, top row first: a bit for each filled pixel, the leftmost the lowest. */
const CRAB = table([2044, 2044, 2044, 8191, 2044], 'int')
/** Its legs, two frames for a scuttle, its eyes, and its claws raised (one or both). */
const LEGS_A = 1300
const LEGS_B = 680
const EYES = 272
const CLAW_LEFT = 1
const CLAW_RIGHT = 4096
/** The heart, 5 by 5, top row first. */
const HEART = table([10, 31, 31, 14, 4], 'int')
const HEART_S = 3
const HEARTS = 5
/** A "z" and a "!", 4 by 5, top row first. */
const ZED = table([15, 8, 4, 2, 15], 'int')
const BANG = table([6, 6, 6, 0, 6], 'int')

/** Where the crab sits from the pointer, in points: below and right, clear of the cursor. */
const BESIDE = vec2(18, -40)
/** Seconds with nothing going on before he naps. */
const SLEEP_AFTER = 30
/** The crab's width, in points, and the gap he keeps from the column. */
const W = 13 * S
const GAP = 10
const PI = 3.14159

/** `x` moved out of the conversation column to its nearer side, where that side has room. */
function clear(x: number): number {
  const left = composer.x * size.x
  const right = composer.z * size.x
  const onLeft = left - W - GAP
  const onRight = right + GAP
  const isInside = right - left > 1 && x + W > left - GAP && x < right + GAP ? 1 : 0
  const leftFits = onLeft >= 0 ? 1 : 0
  const rightFits = onRight + W <= size.x ? 1 : 0
  const wantsLeft = x + W / 2 < (left + right) / 2 ? 1 : 0
  let out = x

  if (isInside === 1) {
    if ((wantsLeft === 1 && leftFits === 1) || rightFits === 0) {
      out = leftFits === 1 ? onLeft : x
    } else {
      out = onRight
    }
  }

  return out
}

/**
 * The crab's state, three texels:
 *   0: where he is (bottom left, in points), his speed, how far his legs have stepped;
 *   1: when something last happened (x) and when his last jump began (w);
 *   2: whether that jump was a startle (y), and a mark that the state is kept (w).
 */
const state: Buffer = buffer({ size: [3, 1], float: 32, filter: 'nearest' }, p => {
  const a = state.at(vec2(0, 0))
  const b = state.at(vec2(1, 0))
  const c = state.at(vec2(2, 0))
  let x = a.x
  let y = a.y
  let steps = a.w
  let idleSince = b.x
  let jumpStart = b.w
  let startled = c.y
  const isAway = mood.away > 0.5 ? 1 : 0

  // New, at a new size, or wiped by the app: start fresh (texel 2's w marks a kept state).
  if (first || fresh || c.w < 0.5) {
    x = size.x * 0.72
    y = size.y * 0.3
    steps = 0
    idleSince = time
    jumpStart = -100
    startled = 0
  }

  // The newest pointer still there, and whether it moved or pressed this frame.
  let target = vec2(x, y)
  let has = 0
  let moved = 0
  for (const ptr of pointers) {
    if (ptr.gone === 0) {
      target = vec2(clear(ptr.at.x + BESIDE.x), ptr.at.y + BESIDE.y)
      has = 1

      if (length(vec2(ptr.at - ptr.was)) > 0.5 || ptr.age < 0.05) {
        moved = 1
      }
    }
  }

  const wasAsleep = time - idleSince > SLEEP_AFTER ? 1 : 0

  if (moved === 1 || isAway === 1) {
    if (wasAsleep === 1 && moved === 1 && isAway === 0) {
      jumpStart = time
      startled = 1
    }

    idleSince = time
  }

  // Asleep he stays put; away, he waits where he was for his return.
  if (time - idleSince > SLEEP_AFTER || isAway === 1) {
    has = 0
  }

  const to = vec2(target - vec2(x, y))
  const far = length(to)
  const step = min(dt, 0.1)
  // Quick when far, easing in as he arrives; he stops a little short.
  const speed = has * min(far * 2.6, 340) * smoothstep(3, 10, far)
  const move = vec2((to / max(far, 0.5)) * speed * step)
  const nx = min(max(x + move.x, 0), max(size.x - 13 * S, 0))
  const ny = min(max(y + move.y, 0), max(size.y - 7 * S, 0))

  if (p.cell.x < 0.5) {
    // His legs swap once a step, but never more than 2.5 times a second, however fast he runs:
    // the app stops a shader whose spots flicker more than 3 times a second.
    return vec4(nx, ny, speed, fract((steps + min(speed * 0.06, 2.5) * step) / 64) * 64)
  }

  if (p.cell.x < 1.5) {
    return vec4(idleSince, 0, 0, jumpStart)
  }

  return vec4(0, startled, 0, 1)
})

/** Whether bit `col` of `mask` is set. */
function bit(mask: number, col: number): number {
  return signed((int(mask) >> int(col)) & 1)
}

/** `mask` with `more`'s bits set too. */
function also(mask: number, more: number): number {
  return signed(int(mask) | int(more))
}

/** A point in points as the -1 to 1 the shapes are placed in. */
function clip(point: number): number {
  return vec4((point / max(size, vec2(1, 1))) * 2 - 1, 0, 1)
}

/** Bit `n` of the whole number `flags`, as 0 or 1. */
function flag(flags: number, n: number): number {
  return mod(floor(flags / n), 2)
}

// Nothing of its own: the scene shows through, the shapes go on top.
const ground = picture(() => vec4(0, 0, 0, 0))

const crab = shapes(
  { count: 4, draw: 'strip', cover: 0.01 },
  vertex => {
    if (mood.away > 0.5) {
      return { hide: true }
    }

    const now = state.at(vec2(0, 0))
    const when = state.at(vec2(1, 0))
    const jump = time - when.w
    const isAsleep = time - when.x > SLEEP_AFTER ? 1 : 0
    const isStartled = state.at(vec2(2, 0)).y > 0.5 && jump < 0.9 ? 1 : 0

    // Off the ground: a hop at each click, and a jump when he wakes with a start.
    let hop = 0
    for (const ptr of pointers) {
      if (ptr.down === 1 && ptr.age < 0.45) {
        hop = max(hop, sin((ptr.age / 0.45) * PI) * 14)
      }
    }
    hop = max(hop, jump < 0.45 ? sin((jump / 0.45) * PI) * 18 : 0)
    // With music on, a little bop to the beat while he stands (awake, not walking).
    const isStill = now.z < 8 && isAsleep === 0 ? 1 : 0
    hop = max(hop, mood.music > 0.5 && isStill === 1 ? abs(sin(time * PI * 2)) * 5 : 0)
    // Asleep he lies flat, legs tucked under.
    const drop = isAsleep === 1 ? -2 * S : 0
    const corner = vec2(vertex % 2, floor(vertex / 2))
    const base = vec2(now.x, now.y + hop + drop)

    const isWalking = now.z > 8 ? 1 : 0
    const legs = isWalking === 1 && fract(now.w * 0.5) >= 0.5 ? 1 : 0
    const blink = isAsleep === 1 || fract(time / 4.3) > 0.965 ? 1 : 0
    // Claws up in surprise as he wakes.
    const flags = blink + 2 * isStartled + 4 * isAsleep

    return {
      at: clip(vec2(base + corner * vec2(13 * S, 7 * S))),
      a: vec4(corner.x * 13, corner.y * 7, legs, flags),
    }
  },
  spot => {
    const col = min(floor(spot.a.x), 12)
    const row = 6 - min(floor(spot.a.y), 6)
    const flags = floor(spot.a.w + 0.5)
    const blink = flag(flags, 1)
    const bothUp = flag(flags, 2)
    const tucked = flag(flags, 4)
    const leftUp = flag(flags, 8)
    const rightUp = flag(flags, 16)
    const claws = bothUp > 0.5 ? CLAW_LEFT + CLAW_RIGHT : leftUp * CLAW_LEFT + rightUp * CLAW_RIGHT
    const legs = tucked > 0.5 ? 0 : spot.a.z > 0.5 ? LEGS_B : LEGS_A
    const body = row < 5 ? signed(CRAB.at(row)) : legs
    const mask = row === 1 || row === 2 ? also(body, claws) : body
    const isEyeRow = row === 2 || (row === 1 && blink < 0.5) ? 1 : 0

    if (isEyeRow === 1 && bit(EYES, col) === 1) {
      return vec4(0.227, 0.133, 0.086, 1)
    }

    if (bit(mask, col) === 1) {
      return vec4(0.851, 0.467, 0.341, 1)
    }

    return vec4(0, 0, 0, 0)
  },
)

const hearts = shapes(
  { count: 4, draw: 'strip', instances: 4 * HEARTS, cover: 0.01 },
  (vertex, instance) => {
    // A burst of five at each click, one group a pointer.
    const which = floor(instance / HEARTS)
    const i = instance - which * HEARTS
    let from = vec2(0, 0)
    let age = 2

    if (which < pointerCount) {
      const p = pointer(which)

      if (p.down > 0.5) {
        from = vec2(p.at)
        age = p.age
      }
    }

    if (age < 0 || age >= 1) {
      return { hide: true }
    }

    // Rising and spreading, faded out within a second.
    const corner = vec2(vertex % 2, floor(vertex / 2))
    const spread = (i - 2) * 16 + sin(age * 7 + i * 1.7) * 4
    const rise = age * (52 + abs(i - 2) * 10) + (i % 2) * 6
    const base = vec2(from + vec2(spread - 7.5, rise + 6))
    const fade = 1 - smoothstep(0.55, 1, age)

    return {
      at: clip(vec2(base + corner * (5 * HEART_S))),
      a: vec4(corner.x * 5, corner.y * 5, fade, 0),
    }
  },
  spot => {
    const col = min(floor(spot.a.x), 4)
    const row = 4 - min(floor(spot.a.y), 4)
    const a = spot.a.z

    return bit(signed(HEART.at(row)), col) === 1 ? vec4(0.941 * a, 0.553 * a, 0.706 * a, a) : vec4(0, 0, 0, 0)
  },
)

/** The z z z of his nap, or the "!" when he wakes with a start. */
const marks = shapes(
  { count: 4, draw: 'strip', instances: 3, cover: 0.01 },
  (vertex, instance) => {
    const now = state.at(vec2(0, 0))
    const when = state.at(vec2(1, 0))
    const isStartled = state.at(vec2(2, 0)).y > 0.5 && time - when.w < 0.9 ? 1 : 0
    const isAsleep = time - when.x > SLEEP_AFTER && mood.away < 0.5 ? 1 : 0
    const corner = vec2(vertex % 2, floor(vertex / 2))
    const head = vec2(now.x + 6.5 * S, now.y + 7 * S)

    if (isStartled === 1 && instance < 1) {
      return {
        at: clip(vec2(head + vec2(-6, 26) + corner * vec2(4 * 3, 5 * 3))),
        a: vec4(corner.x * 4, corner.y * 5, 1, 1),
      }
    }

    if (isAsleep === 0) {
      return { hide: true }
    }

    // Three z's, a second apart, each drifting up and away over three seconds.
    const rise = fract((time + instance) / 3)
    const zs = 2 + rise * 1.5
    const glow = sin(rise * PI) * 0.85

    return {
      at: clip(vec2(head + vec2(18 + rise * 22, 2 + rise * 40) + corner * vec2(4 * zs, 5 * zs))),
      a: vec4(corner.x * 4, corner.y * 5, 0, glow),
    }
  },
  spot => {
    const col = min(floor(spot.a.x), 3)
    const row = 4 - min(floor(spot.a.y), 4)
    const isBang = spot.a.z > 0.5
    const mask = isBang ? signed(BANG.at(row)) : signed(ZED.at(row))
    const a = spot.a.w

    if (bit(mask, col) === 0) {
      return vec4(0, 0, 0, 0)
    }

    return isBang ? vec4(0.85, 0.32, 0.28, 1) : vec4(0.55 * a, 0.5 * a, 0.72 * a, a)
  },
)

export default shader({ fps: 30, passes: [state, ground, crab, hearts, marks] })
