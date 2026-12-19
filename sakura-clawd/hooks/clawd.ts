// Little orange pixel crabs, drawn into the sakura-hanami scene's SVG.
//
// Pure string work, no engine calls, so the same code serves the mod and its
// tests. Every crab answers the pointer with CSS alone (the backdrop is drawn
// in a script-less frame): hover and it hops, squints and waves its claws;
// click and it spins and a pixel heart floats up (SMIL, begun on click).

/** The crab, 13 by 7 pixels: b body, e eye, a arm, l legs (frame one), m legs (frame two). */
const SPRITE = [
  '..bbbbbbbbb..',
  '..bbebbbebb..',
  '..bbebbbebb..',
  'aabbbbbbbbbaa',
  '..bbbbbbbbb..',
  '..l.l.m.l.l..',
  '..l.lm.ml.l..',
]

// The second leg frame shuffles each leg one pixel inward, for a scuttle.
const LEGS_A = ['..l.l...l.l..', '..l.l...l.l..']
const LEGS_B = ['...l.l.l.l...', '...l.l.l.l...']

const HEART = ['.p.p.', 'ppppp', 'ppppp', '.ppp.', '..p..']

const ORANGE = '#D97757'
const EYE = '#3A2216'
const PINK = '#F08DB4'

const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()

/** One path for every pixel of `mark` in `rows`, runs merged, `s` units a pixel. */
function pixels(rows: readonly string[], mark: string, s: number, top = 0): string {
  let d = ''

  rows.forEach((row, y) => {
    let x = 0

    while (x < row.length) {
      if (row[x] !== mark) {
        x++
        continue
      }

      const start = x

      while (row[x] === mark) {
        x++
      }

      d += `M${n1(start * s)} ${n1((y + top) * s)}h${n1((x - start) * s)}v${n1(s)}h${n1(-(x - start) * s)}z`
    }
  })

  return d
}

export type Crab = {
  /** A unique id, for the click animations. */
  id: string
  /** Top left of the sprite, in the layer's units. */
  x: number
  y: number
  /** Units a pixel. */
  s: number
  /** Scuttling legs. */
  walks?: boolean
  /** Only the top `rows` rows (a crab half in the water). */
  rows?: number
  /** Claws held up (a crab in the water, or under a parasol). */
  clawsUp?: boolean
  /** Extra markup drawn behind the crab, in its own units (a parasol). */
  behind?: string
  /**
   * In the bar's corner, where the room is above him: a click makes him leap
   * up and flip in the air, and the heart rises only a little way.
   */
  leaps?: boolean
  /** Claws tapping one after the other, as at a keyboard. */
  tapping?: boolean
}

/** One crab, ready to hover and click. Drawn a unit a pixel, then scaled. */
export function crab(c: Crab): string {
  const { s } = c
  // SMIL reads a hyphen in `begin`'s id as an offset, so the id has none.
  const id = c.id.replace(/[^A-Za-z0-9]/g, '')
  const rows = c.rows ?? SPRITE.length
  const body = SPRITE.slice(0, Math.min(rows, 5))
  // Each crab blinks on its own beat, so they never blink all at once.
  const beat = [...id].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 997, 7)
  const blink = `animation-duration:${n1(4 + (beat % 40) / 10)}s;animation-delay:-${n1((beat % 70) / 10)}s`
  const arms = c.clawsUp
    ? // Raised: the claw pixels one row up, then a pixel higher still.
      pixels(['a...........a', 'a...........a', 'aa.........aa'], 'a', 1, 1)
    : pixels(body, 'a', 1)
  const legs =
    rows < 7
      ? ''
      : c.walks
        ? `<path class="cw-b cw-la" d="${LEGS_A_D}"/><path class="cw-b cw-lb" d="${LEGS_B_D}"/>`
        : `<path class="cw-b" d="${LEGS_A_D}"/>`
  const cy = n1(rows / 2)

  return (
    `<g id="${id}" class="cw" transform="translate(${n1(c.x)} ${n1(c.y)}) scale(${s})">` +
    `<rect x="-1" y="-2" width="15" height="${rows + 3}" fill="none" pointer-events="all"/>` +
    (c.behind ?? '') +
    `<g class="cw-hop"><g>` +
    (c.leaps
      ? // Up, a full flip at the top of the leap, and down again.
        `<animateTransform attributeName="transform" type="translate" values="0 0;0 -4.5;0 -4.5;0 0" keyTimes="0;0.3;0.7;1" dur="0.8s" begin="${id}.click"/>` +
        `<animateTransform attributeName="transform" type="rotate" additive="sum" values="0 6.5 ${cy};0 6.5 ${cy};360 6.5 ${cy};360 6.5 ${cy}" keyTimes="0;0.2;0.8;1" dur="0.8s" begin="${id}.click"/>`
      : `<animateTransform attributeName="transform" type="rotate" values="0 6.5 ${cy};360 6.5 ${cy}" dur="0.7s" begin="${id}.click"/>`) +
    `<path class="cw-b" d="${pixels(body.map(row => row.replace(/e/g, 'b')), 'b', 1)}"/>` +
    (c.tapping
      ? `<path class="cw-a cw-al" d="${pixels(['aa...........'], 'a', 1, 3)}"/><path class="cw-a cw-ar" d="${pixels(['...........aa'], 'a', 1, 3)}"/>`
      : `<path class="cw-a" d="${arms}"/>`) +
    `<path class="cw-e" d="${EYES_LOW_D}"/><path class="cw-e cw-et" style="${blink}" d="${EYES_TOP_D}"/>` +
    legs +
    `</g></g>` +
    `<path class="cw-h" opacity="0" d="${HEART_D}">` +
    `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.7;1" dur="1.6s" begin="${id}.click"/>` +
    `<animateTransform attributeName="transform" type="translate" values="${c.leaps ? '0 0;0 -3' : '0 0;0 -9'}" dur="1.6s" begin="${id}.click"/>` +
    `</path>` +
    `</g>`
  )
}

const LEGS_A_D = pixels(LEGS_A, 'l', 1, 5)
const LEGS_B_D = pixels(LEGS_B, 'l', 1, 5)
// The eyes are two pixels tall; a blink (or a happy squint) hides the top pixel.
const EYES_TOP_D = pixels(SPRITE.slice(0, 2), 'e', 1)
const EYES_LOW_D = pixels(SPRITE.slice(0, 3).map((row, y) => (y === 2 ? row : row.replace(/e/g, 'b'))), 'e', 1)
// The heart floats from just above the crab's head, centred.
const HEART_D = pixels(HEART, 'p', 1).replace(/M(\d+) (\d+)/g, (_, x, y) => `M${Number(x) + 4} ${Number(y) - 7}`)

/**
 * A crab that walks between `from` and `to` (layer units) and back, forever.
 * `delay` places it in its walk; it counts from the epoch, so a redraw finds
 * the crab where it was rather than starting it over.
 */
function walker(c: Crab, k: string, from: number, to: number, seconds: number, delay: number): string {
  return (
    `<style>@keyframes cw-w${k}{0%{transform:translateX(0px)}100%{transform:translateX(${n1(to - from)}px)}}</style>` +
    `<g class="cw-move${Number(k) % 2 === 0 && Number(k) < 6 ? ' cw-keep' : ''}" style="animation:cw-w${k} ${seconds}s ease-in-out ${-delay}s infinite alternate">` +
    crab({ ...c, x: from, walks: true }) +
    `</g>`
  )
}

const STYLE =
  '<style>' +
  `.cw{cursor:pointer}` +
  `.cw-b,.cw-a{fill:${ORANGE}}` +
  `.cw-e{fill:${EYE}}` +
  `.cw-et{animation:cw-blink 5s steps(1) infinite}` +
  `.cw-h{fill:${PINK}}` +
  `.cw-hop,.cw-a{transform-box:fill-box;transform-origin:50% 100%;transition:transform .18s ease-out}` +
  // The legs swap 2.5 times a second: the app holds still a scene whose spots flicker more than 3 times a second.
  `.cw-la{animation:cw-la .8s steps(1) infinite}` +
  `.cw-lb{animation:cw-lb .8s steps(1) infinite}` +
  `.cw:hover .cw-hop{animation:cw-hop .7s ease-in-out infinite}` +
  `.cw:hover .cw-a{animation:cw-wave .7s ease-in-out infinite}` +
  `.cw:hover .cw-et{animation:none;opacity:0}` +
  `.cw:active .cw-hop{animation:none;transform:scale(1.12,.82)}` +
  `.cw-bob{animation:cw-bob 3.2s ease-in-out infinite}` +
  `.cw-sway{transform-box:fill-box;transform-origin:50% 0%;animation:cw-sway 6s ease-in-out infinite}` +
  `.cw-fly{animation:cw-fly 150s linear infinite}` +
  `@keyframes cw-blink{0%{opacity:1}96%{opacity:0}99%{opacity:1}}` +
  `@keyframes cw-la{0%{opacity:1}50%{opacity:0}}` +
  `@keyframes cw-lb{0%{opacity:0}50%{opacity:1}}` +
  `@keyframes cw-hop{0%,100%{transform:translateY(0%)}50%{transform:translateY(-38%)}}` +
  `@keyframes cw-wave{0%,100%{transform:translateY(0%)}50%{transform:translateY(-200%)}}` +
  `@keyframes cw-bob{0%,100%{transform:translateY(0px)}50%{transform:translateY(5px)}}` +
  `@keyframes cw-sway{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}` +
  `@keyframes cw-fly{0%{transform:translateX(-160px)}100%{transform:translateX(980px)}}` +
  '</style>'

/** Stops every crab where it stands (the scene's own still setting). */
const STILL_STYLE =
  '<style>.cw-move,.cw-la,.cw-lb,.cw-bob,.cw-sway,.cw-fly,.cw-et{animation:none}.cw-lb{opacity:0}</style>'

/**
 * Lite (/clawd lite on), for a computer the full scene is too much for: three
 * crabs walk the shore, legs still; the rest stay in place, and the sky's
 * parasol crabs stay home. Fewer moving parts, so the app has less to redraw.
 */
const LITE_STYLE =
  '<style>.cw-move:not(.cw-keep),.cw-la,.cw-lb,.cw-bob,.cw-sway,.cw-et{animation:none}.cw-lb{opacity:0}.cw-skies{display:none}</style>'

// The horizon's units, the scene's own: 2400 by 480, the water from y 352.
const WATER_Y = 352
const SHORE_S = 4
const SHORE_TOP = WATER_Y - 2 - 7 * SHORE_S

/** Each shore crab: where it walks from and to, how long one way takes, and how far along it starts. */
const SHORE: readonly (readonly [from: number, to: number, seconds: number, delay: number])[] = [
  [240, 400, 10, 3],
  [430, 640, 11, 0],
  [930, 1110, 9, 4],
  [1250, 1430, 13, 2],
  [1560, 1720, 10, 7],
  [1850, 2040, 12, 5],
  [2090, 2260, 11, 8],
]

/** A pink paper parasol over a crab, in the crab's units. */
function parasol(): string {
  return (
    '<path d="M6.5 -5V3.5" stroke="#8A5A44" stroke-width=".6" fill="none"/>' +
    '<path d="M-5.5 -5Q-5.5 -14 6.5 -14Q18.5 -14 18.5 -5Q14.5 -7 10.5 -5Q6.5 -7 2.5 -5Q-1.5 -7 -5.5 -5Z" fill="#F6B8CF" stroke="#E592B3" stroke-width=".5"/>'
  )
}

/** The crabs on the shore and in the water, in a layer laid exactly over the scene's horizon. */
/** How far into a loop of `period` seconds an animation is at `nowS`, for a negative delay. */
function into(nowS: number, period: number, offset = 0): string {
  return n1((((nowS + offset) % period) + period) % period)
}

function horizonLayer(isStill: boolean, pagoda: { x: number; y: number } | null, nowS: number): string {
  let out =
    '<svg x="0" y="52%" width="100%" height="48%" viewBox="0 0 2400 480" preserveAspectRatio="xMidYMax slice" overflow="visible">'

  SHORE.forEach(([from, to, seconds, delay], i) => {
    const c: Crab = { id: `cw-shore${i}`, x: from, y: SHORE_TOP, s: SHORE_S }
    out += isStill ? crab({ ...c, x: (from + to) / 2 }) : walker(c, String(i), from, to, seconds, Number(into(nowS, 2 * seconds, delay)))
  })

  // Two half in the water, claws up, bobbing, each with a ripple round it.
  for (const [i, x, s] of [
    [0, 1180, 4],
    [1, 760, 3],
  ] as const) {
    const y = WATER_Y + 40 + i * 30
    out +=
      `<ellipse cx="${x + 6.5 * s}" cy="${y}" rx="${14 * s}" ry="${1.6 * s}" fill="none" stroke="#FFFFFF" stroke-opacity=".45" stroke-width="2"/>` +
      `<g class="cw-bob" style="animation-delay:-${into(nowS, 3.2, i * 1.3)}s">${crab({ id: `cw-swim${i}`, x, y: y - 4 * s, s, rows: 4, clawsUp: true })}</g>`
  }

  // On the pagoda's top roof, beside the spire.
  if (pagoda !== null) {
    const s = 1.3
    out += crab({ id: 'cw-pagoda', x: pagoda.x - 19.5, y: pagoda.y - 22 * 1.4 - 7 * s, s })
  }

  return out + '</svg>'
}

/** Crabs drifting across the sky under parasols. */
function skyLayer(nowS: number): string {
  let out =
    '<svg class="cw-skies" x="0" y="0" width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMidYMid slice" overflow="visible">'

  for (const [i, y, s, seconds, delay] of [
    [0, 170, 2.6, 150, 60],
    [1, 270, 2, 210, 170],
  ] as const) {
    out +=
      `<g class="cw-fly" style="animation-duration:${seconds}s;animation-delay:-${into(nowS, seconds, delay)}s"><g class="cw-bob"><g class="cw-sway">` +
      crab({ id: `cw-sky${i}`, x: 0, y, s, clawsUp: true, behind: parasol() }) +
      '</g></g></g>'
  }

  return out + '</svg>'
}

/** A point on the lantern cord, the scene's own curve, in its sky layer's units. */
function onCord(t: number): { x: number; y: number } {
  const u = 1 - t

  return { x: u * u * -40 + 2 * u * t * 280 + t * t * 600, y: u * u * 26 + 2 * u * t * 150 + t * t * 6 }
}

/** One crab sitting on the lantern cord, one hanging under it, in a layer over the scene's sky. */
function cordLayer(): string {
  const sit = onCord(0.3125)
  const hang = onCord(0.6875)
  const s = 2.2

  return (
    '<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMinYMin meet" overflow="visible">' +
    crab({ id: 'cw-cord0', x: sit.x - 6.5 * s, y: sit.y - 7 * s + 1, s }) +
    `<g class="cw-sway">${crab({ id: 'cw-cord1', x: hang.x - 6.5 * s, y: hang.y - 1.5 * s, s, clawsUp: true })}</g>` +
    '</svg>'
  )
}

/** A crab riding on the paper boat, at the stern. */
function sailor(): string {
  const s = 2

  return crab({ id: 'cw-boat', x: -40, y: -2 - 7 * s, s })
}

/** A crab perched on top of the paper slip that hangs from the branch, swaying with it. */
function percher(): string {
  const s = 2.4

  return crab({ id: 'cw-slip', x: -6.5 * s, y: 26 - 7 * s, s })
}

const STILL_MARK = '.drift,.mist,.spin,.bo,.shim{animation:none}'
const BOAT_MARK = '<use href="#boat"'
const SLIP_MARK = '<path class="string" d="M0 0Q2 14 0 28"/>'
const PAGODA = /class="pg" transform="translate\((-?[\d.]+) (-?[\d.]+)\)/

/** `scene` with `add` put in just before `mark`, or after it; unchanged where `mark` isn't found. */
function beside(scene: string, mark: string, add: string, after = false): string {
  const at = scene.indexOf(mark)

  if (at < 0) {
    return scene
  }

  const cut = after ? at + mark.length : at

  return scene.slice(0, cut) + add + scene.slice(cut)
}

/**
 * The scene with the crabs drawn in. Anything not shaped as expected is left
 * as it was: a source with no closing tag comes back untouched.
 */
export function withClawd(source: string, nowMs = 0, isLite = false): string {
  const nowS = nowMs / 1000

  if (!source.includes('</svg>')) {
    return source
  }

  const isStill = source.includes(STILL_MARK)
  const found = PAGODA.exec(source)
  const pagoda = found === null ? null : { x: Number(found[1]), y: Number(found[2]) }
  // The boat appears only while a song plays.
  let scene = beside(source, BOAT_MARK, sailor())
  scene = beside(scene, SLIP_MARK, percher(), true)
  const close = scene.lastIndexOf('</svg>')

  return (
    scene.slice(0, close) +
    '<g class="cw-all">' +
    STYLE +
    (isStill ? STILL_STYLE : isLite ? LITE_STYLE : '') +
    horizonLayer(isStill, pagoda, nowS) +
    cordLayer() +
    skyLayer(nowS) +
    '</g>' +
    scene.slice(close)
  )
}

/** The crab's own look and moves, for a drawing of its own (the strip above the prompt). */
export const CRAB_STYLE = STYLE

export const CLAWD_ALT =
  'Little orange pixel crabs scuttle along the shore, bob in the water, ride the boat, sit on the lantern cord and the paper slip, and drift by under parasols.'
