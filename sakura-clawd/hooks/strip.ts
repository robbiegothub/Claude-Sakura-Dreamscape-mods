// Clawd's bar above the prompt box, drawn over the app's frosted panel. On the
// left, Clawd's corner: Clawd at rest beside the model's name, at a little
// keyboard while you type, scuttling to and fro with a parcel while Claude
// works, and dancing with hearts when it's done. On the right, always, three
// meters in plain words: how full the chat is, and the 5-hour and weekly limits.
// While Spotify plays (through the sakura-spotify mod), Clawd at rest puts on
// headphones and bops along, notes rising beside him.

import type { Readings } from '../types'

import { crab, CRAB_STYLE } from './clawd'

export type Moment = 'typing' | 'working' | 'dance'

/** The meters' line, in CSS pixels. */
export const STRIP_W = 360
export const STRIP_H = 30
/** Clawd's corner, on the left: as tall as the band, with room above for his leaps. */
export const CORNER_W = 64
export const CORNER_H = 62

const S = 3
const TOP = STRIP_H - 2 - 7 * S

const STYLE =
  '<style>' +
  `.cs-key{fill:#F7E9EF;opacity:.9}` +
  `.cs-lit{fill:#F08DB4;opacity:0;animation:cs-lit 1.2s steps(1) infinite}` +
  `.cs-al{animation:cs-tap .5s steps(1) infinite}` +
  `.cs-ar{animation:cs-tap .5s steps(1) -.25s infinite}` +
  `.cs-walk{animation:cs-walk 7s ease-in-out infinite alternate}` +
  `.cs-dance{transform-box:fill-box;transform-origin:50% 100%;animation:cs-dance .5s ease-in-out infinite}` +
  `.cs-heart{fill:#F08DB4;opacity:0;animation:cs-heart 1.5s ease-out infinite}` +
  `.cs-box{fill:#C99A6B}.cs-tape{fill:#E9C48E}` +
  `@keyframes cs-lit{0%{opacity:.95}25%{opacity:0}}` +
  `@keyframes cs-tap{0%{transform:translateY(0px)}50%{transform:translateY(-1.5px)}}` +
  `@keyframes cs-walk{0%{transform:translateX(0px)}100%{transform:translateX(${CORNER_W - 13 * S - 16}px)}}` +
  `@keyframes cs-dance{0%,100%{transform:translateY(0px) rotate(-9deg)}50%{transform:translateY(-4px) rotate(9deg)}}` +
  `@keyframes cs-heart{0%{opacity:0;transform:translateY(0px)}20%{opacity:1}100%{opacity:0;transform:translateY(-3px)}}` +
  '</style>'

/** Note colors, one for each of the song's six tints, so each song has its own. */
const NOTE_COLORS = ['#F08DB4', '#F2A07B', '#B9A2F0', '#7FC8C0', '#F2C46B', '#E58FD0']

const MUSIC_STYLE =
  '<style>' +
  `.cs-bop{transform-box:fill-box;transform-origin:50% 100%;animation:cs-bop .5s ease-in-out infinite}` +
  `.cs-note{opacity:0;animation:cs-note 2s ease-out infinite}` +
  `@keyframes cs-bop{0%,100%{transform:translateY(0px) rotate(-4deg)}50%{transform:translateY(-2px) rotate(4deg)}}` +
  `@keyframes cs-note{0%{opacity:0;transform:translate(0px,0px)}15%{opacity:1}100%{opacity:0;transform:translate(4px,-9px)}}` +
  '</style>'

/** Headphones, in the crab's own units: a band over his head and a pink cup at each side. */
const HEADPHONES =
  '<path fill="#4A3B4E" d="M3 -2h7v1h-7zM2 -1h1v1h-1zM10 -1h1v1h-1z"/>' +
  '<path fill="#F08DB4" d="M1 0h1v2h-1zM11 0h1v2h-1z"/>'

/** Two pixel notes (an eighth and a beamed pair) rising one after another from `x`. */
function notes(x: number, color: string): string {
  const eighth = 'M2 0h2v1h-1v3h-1zM0 3h2v2h-2z'
  const pair = 'M1 0h4v1h-4zM1 1h1v2h-1zM4 1h1v2h-1zM0 3h2v1h-2zM3 3h2v1h-2z'
  let out = ''

  for (let i = 0; i < 3; i++) {
    out +=
      `<g transform="translate(${x + i * 12} ${-6 - (i % 2) * 5}) scale(1.6)">` +
      `<path class="cs-note" fill="${color}" style="animation-delay:-${i * 0.66}s" d="${i % 2 === 0 ? eighth : pair}"/></g>`
  }

  return out
}

/** A little keyboard beside the crab, its keys lighting up as he types. */
function keyboard(x: number): string {
  let keys = `<rect x="${x}" y="${STRIP_H - 12}" width="64" height="11" rx="2" fill="#E8D3DC"/>`

  for (let i = 0; i < 9; i++) {
    const kx = x + 3 + i * 6.6
    keys +=
      `<rect class="cs-key" x="${kx}" y="${STRIP_H - 10}" width="5" height="3" rx=".6"/>` +
      `<rect class="cs-lit" x="${kx}" y="${STRIP_H - 10}" width="5" height="3" rx=".6" style="animation-delay:-${((i * 7) % 9) * 0.13}s"/>`
  }

  for (let i = 0; i < 8; i++) {
    keys += `<rect class="cs-key" x="${x + 6 + i * 6.6}" y="${STRIP_H - 6}" width="5" height="3" rx=".6"/>`
  }

  return keys
}

/** Three pink hearts rising one after another above `x`. */
function hearts(x: number): string {
  let out = ''

  for (let i = 0; i < 3; i++) {
    out +=
      `<g transform="translate(${x + i * 20} ${-12 - (i % 2) * 4}) scale(2)"><path class="cs-heart" style="animation-delay:-${i * 0.5}s" ` +
      'd="M1 0h1v1h-1zM3 0h1v1h-1zM0 1h5v2h-5zM1 3h3v1h-3zM2 4h1v1h-1z"/></g>'
  }

  return out
}

/**
 * Clawd's corner, in the bar's own units (the room above him is negative y):
 * at rest, bopping with notes rising over his head, at a keyboard set in front
 * of him, hurrying with a parcel, or dancing with hearts overhead.
 */
function corner(moment: Moment | null, tint: number | null): string {
  let body = ''

  if (moment === null && tint !== null) {
    // Music on: headphones, a bop to the beat, notes in the song's color.
    body =
      `<g class="cs-bop">${crab({ leaps: true, id: 'strip', x: 8, y: TOP, s: S, behind: HEADPHONES })}</g>` +
      notes(14, NOTE_COLORS[tint % NOTE_COLORS.length]!)
  } else if (moment === null) {
    body = `<g class="cs-idle">${crab({ leaps: true, id: 'strip', x: 8, y: TOP, s: S })}</g>`
  } else if (moment === 'typing') {
    body =
      `<g class="cs-typing">${crab({ leaps: true, id: 'strip', x: 8, y: TOP - 4, s: S, tapping: true })}</g>` + keyboard(0)
  } else if (moment === 'working') {
    // A parcel on his back as he hurries to and fro.
    const parcel = '<rect class="cs-box" x="4" y="-3" width="5" height="3"/><rect class="cs-tape" x="6" y="-3" width="1" height="3"/>'
    body = `<g class="cs-walk">${crab({ leaps: true, id: 'strip', x: 4, y: TOP + S, s: S, walks: true, behind: parcel })}</g>`
  } else {
    body = `<g class="cs-dance">${crab({ leaps: true, id: 'strip', x: 8, y: TOP, s: S, clawsUp: true })}</g>` + hearts(2)
  }

  return body
    .replace(/class="cw-a cw-al"/, 'class="cw-a cs-al"')
    .replace(/class="cw-a cw-ar"/, 'class="cw-a cs-ar"')
}

/** The model's family name, short: Opus, Sonnet, Haiku, Fable. */
export function familyOf(model: string): string {
  const m = /(opus|sonnet|haiku|fable)/i.exec(model)

  return m === null ? 'Claude' : m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase()
}

const kOf = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** Escapes text for an SVG title. */
const plain = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** One meter's width, and the gap between meters. */
const METER_W = 92
const METER_GAP = 8

/**
 * A meter: its name in plain words above, ten pixel cells and the percent
 * below, `share` (0 to 1) of the cells filled. Hovering shows `title`.
 */
function meter(x: number, label: string, share: number | undefined, color: string, title: string, width = METER_W, extra = ''): string {
  const filled = share === undefined ? 0 : Math.max(0, Math.min(10, Math.round(share * 10)))
  const hot = share !== undefined && share >= 0.8
  const figure = share === undefined ? '–' : `${Math.round(share * 100)}%`
  let cells = ''

  for (let i = 0; i < 10; i++) {
    const isOn = i < filled
    cells +=
      `<rect x="${x + i * 5.4}" y="${STRIP_H - 12}" width="4.4" height="7" rx=".6" ` +
      (isOn ? `fill="${hot ? '#E5534B' : color}"/>` : 'fill="#8A7F88" fill-opacity=".28"/>')
  }

  return (
    `<g><title>${plain(title)}</title>` +
    `<rect x="${x - 2}" y="0" width="${width}" height="${STRIP_H}" fill="none" pointer-events="all"/>` +
    `<text x="${x}" y="11" class="cs-label">${plain(label)}${extra === '' ? '' : `<tspan class="cs-extra"> · ${plain(extra)}</tspan>`}</text>` +
    cells +
    `<text x="${x + 57}" y="${STRIP_H - 5.5}" class="cs-figure${hot ? ' cs-hot' : ''}">${figure}</text>` +
    '</g>'
  )
}

/** The playground's ground: a few pixel tufts and petals along the bottom, faint. */
function ground(width: number): string {
  let out = ''

  for (let x = 14, i = 0; x < width - 6; x += 23 + ((i * 7) % 11), i++) {
    out +=
      i % 3 === 1
        ? `<rect x="${x}" y="${STRIP_H - 3}" width="3" height="2" rx="1" fill="#F08DB4" fill-opacity=".45"/>`
        : `<path d="M${x} ${STRIP_H - 1}h1v-2h1v2h1v-1h1v1h1v1h-5z" fill="#8A7F88" fill-opacity=".35"/>`
  }

  return out
}

/** Text styles shared by the corner and the meters. */
const TEXT_STYLE =
  '<style>' +
  `.cs-label{font:600 9px -apple-system,system-ui,sans-serif;fill:#9C8E98}` +
  `.cs-figure{font:600 9.5px -apple-system,system-ui,sans-serif;fill:#9C8E98}.cs-hot{fill:#E5534B}` +
  `.cs-model{font:600 11px -apple-system,system-ui,sans-serif;fill:#D97757}` +
  `.cs-extra{font-weight:500;fill-opacity:.75}` +
  `.cs-value{font:600 11px -apple-system,system-ui,sans-serif;fill:#B9AEB6}` +
  `.cs-idle .cw-a{animation:cs-wave 7s steps(1) infinite}` +
  `@keyframes cs-wave{0%,88%,100%{transform:translateY(0px)}90%,94%{transform:translateY(-1.5px)}92%,96%{transform:translateY(0px)}}` +
  '</style>'

/**
 * Clawd's corner: at rest (with the model's name), bopping to music, or in
 * one of his moments, along the bottom of a drawing that leaves room above
 * him for a leap and a flip.
 */
export function cornerSvg(
  moment: Moment | null,
  readings: Readings | null,
  music: { mood: number } | null = null,
  width = CORNER_W,
  nowMs = 0,
): string {
  const r = readings
  const range = width - CORNER_W
  let body = corner(moment, music === null ? null : music.mood)

  // A playground, where there's room: at rest he strolls across it, stops to
  // look about, and strolls back. Timed from the clock, so a redraw finds him
  // where he was.
  if (moment === null && range >= 24) {
    const period = 8 + range / 14
    const into = ((nowMs / 1000) % period).toFixed(2)
    body =
      '<style>' +
      `.cs-stroll{animation:cs-stroll ${period.toFixed(1)}s ease-in-out -${into}s infinite}` +
      `@keyframes cs-stroll{0%,8%{transform:translateX(0px)}38%,55%{transform:translateX(${range}px)}88%,100%{transform:translateX(0px)}}` +
      '</style>' +
      ground(width) +
      `<g class="cs-stroll">${body}</g>`
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${CORNER_H}" viewBox="0 0 ${width} ${CORNER_H}">` +
    CRAB_STYLE +
    STYLE +
    (music === null ? '' : MUSIC_STYLE) +
    TEXT_STYLE +
    `<g transform="translate(0 ${CORNER_H - STRIP_H})"><title>${plain(r === null ? 'Clawd' : `Clawd · ${r.model}`)}</title>` +
    body +
    '</g></svg>'
  )
}

/** "2h 10m", "35m", "3d 4h": how long until (or since) a time, roughly. */
export function spanOf(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))

  if (m < 60) {
    return `${m}m`
  }

  const h = Math.floor(m / 60)

  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

/** "resets in 2h 10m", from a limit's reset time, or '' when it isn't known. */
export function resetsIn(resetsAt: string | undefined, nowMs: number): string {
  const at = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt)

  return Number.isNaN(at) || at <= nowMs ? '' : `resets in ${spanOf(at - nowMs)}`
}

/**
 * The meters, in plain words, spread across `width`: the model, how full the
 * chat is, the 5-hour and weekly limits and, where there's room, when each
 * limit resets and how long this session has run (`since`, ms since the epoch).
 */
export function metersSvg(readings: Readings | null, width = STRIP_W, nowMs = 0, since: number | null = null): string {
  const r = readings
  const chat =
    r?.fill === undefined
      ? 'How full this chat is: no reading yet.'
      : `This chat is ${Math.round(r.fill * 100)}% of the way to full. When it fills, Claude summarizes the older messages to make room.` +
        (r.tokens !== undefined ? ` (${kOf(r.tokens)} of ${kOf(r.window)} tokens)` : '')
  const limit = (name: string, l: { percent: number; resetsAt?: string } | undefined): string => {
    if (l === undefined) {
      return `Your ${name}: no reading yet.`
    }

    const when = resetsIn(l.resetsAt, nowMs)

    return `You've used ${l.percent}% of your ${name}.${when === '' ? '' : ` It ${when}.`}`
  }
  const modelW = 52
  const hasSession = since !== null && width >= 470
  const columns = hasSession ? 4 : 3
  // Each column gets an even share of what's left; reset times show once a column is roomy.
  const col = Math.max(METER_W + METER_GAP, (width - 8 - modelW) / columns)
  const isRoomy = col >= 150
  const x = (i: number): number => 8 + modelW + i * col

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${STRIP_H}" viewBox="0 0 ${width} ${STRIP_H}">` +
    TEXT_STYLE +
    // The model, first, as its own small column.
    `<g><title>${plain(r === null ? 'Model: no reading yet.' : `Model: ${r.model}`)}</title>` +
    `<text x="8" y="11" class="cs-label">Model</text>` +
    `<text x="8" y="${STRIP_H - 5}" class="cs-model">${plain(r === null ? '–' : familyOf(r.model))}</text></g>` +
    meter(x(0), 'Chat full', r?.fill, '#D97757', chat, col) +
    meter(x(1), '5-hour limit', r?.fiveHour === undefined ? undefined : r.fiveHour.percent / 100, '#F2A07B', limit('5-hour limit', r?.fiveHour), col, isRoomy ? resetsIn(r?.fiveHour?.resetsAt, nowMs) : '') +
    meter(x(2), 'Weekly limit', r?.week === undefined ? undefined : r.week.percent / 100, '#F08DB4', limit('weekly limit', r?.week), col, isRoomy ? resetsIn(r?.week?.resetsAt, nowMs) : '') +
    (hasSession && since !== null
      ? `<g><title>This session has been going for ${spanOf(nowMs - since)}.</title>` +
        `<text x="${x(3)}" y="11" class="cs-label">This session</text>` +
        `<text x="${x(3)}" y="${STRIP_H - 5}" class="cs-value">${spanOf(nowMs - since)}</text></g>`
      : '') +
    '</svg>'
  )
}

/** The whole band as one drawing: its size, in CSS pixels. */
export const BAND_W = CORNER_W + STRIP_W
export const BAND_H = CORNER_H
/** The widest the band stretches to, so a very wide window doesn't strand the meters far apart. */
export const BAND_MAX_W = 1100

/**
 * Clawd's corner on the left, as tall as the band; on its right, the song
 * line along the top (`song`, an SVG document, when one plays) and the meters
 * along the bottom. One drawing, so the parts can't drift apart however the
 * app lays out the band, and it shrinks as one in a narrow window.
 */
export function bandSvg(corner: string, song: string | null, meters: string, width = BAND_W, cornerW = CORNER_W): string {
  // Each part is an SVG document of its own; nested, it keeps its own coordinates.
  const at = (svg: string, x: number, y: number): string => svg.replace('<svg ', `<svg x="${x}" y="${y}" `)

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${BAND_H}" viewBox="0 0 ${width} ${BAND_H}">` +
    at(corner, 0, 0) +
    (song === null ? '' : at(song, cornerW + 6, 2)) +
    at(meters, cornerW, BAND_H - STRIP_H) +
    '</svg>'
  )
}
