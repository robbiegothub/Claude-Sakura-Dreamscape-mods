// Makes sounds/done-chime.wav, the desk's soft chime for a long reply done:
// two small glass bells rising a fourth (B5, then E6), quiet and short. Run
// it with Node from the mod's folder: node sounds/make-chime.mjs
//
// The notes sit in sakura-hanami's pentatonic set and above its done cue (a
// low E4 temple bell), so if the two ever ring together they agree.

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RATE = 22_050
const SECONDS = 1.6
/** The loudest the chime gets, of full scale: about -15 dBFS, soft. */
const PEAK = 0.18

/** Each bell: when it strikes, its pitch, how loud against the other. */
const BELLS = [
  { at: 0, hz: 987.77, level: 0.85 },
  { at: 0.16, hz: 1318.51, level: 1 },
]

/** A glass bell's partials: ratio to the note, level, how fast it fades (seconds to 1/e). */
const PARTIALS = [
  { ratio: 1, level: 1, decay: 0.42 },
  { ratio: 2.76, level: 0.16, decay: 0.16 },
  { ratio: 5.4, level: 0.05, decay: 0.07 },
]

const ATTACK = 0.006
const FADE = 0.08

const length = Math.round(RATE * SECONDS)
const samples = new Float64Array(length)

for (const bell of BELLS) {
  const start = Math.round(bell.at * RATE)

  for (let i = start; i < length; i += 1) {
    const t = (i - start) / RATE
    const attack = Math.min(1, t / ATTACK)
    let value = 0

    for (const partial of PARTIALS) {
      value += partial.level * Math.exp(-t / partial.decay) * Math.sin(2 * Math.PI * bell.hz * partial.ratio * t)
    }

    samples[i] += bell.level * attack * value
  }
}

// To the peak, with a short fade at the end so it closes without a click.
const loudest = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
const fadeFrom = length - Math.round(FADE * RATE)
const pcm = Buffer.alloc(length * 2)

for (let i = 0; i < length; i += 1) {
  const fade = i < fadeFrom ? 1 : (length - i) / (length - fadeFrom)
  const value = (samples[i] / loudest) * PEAK * fade

  pcm.writeInt16LE(Math.round(value * 32_767), i * 2)
}

// A plain PCM WAV header: mono, 16-bit.
const header = Buffer.alloc(44)
header.write('RIFF', 0, 'ascii')
header.writeUInt32LE(36 + pcm.length, 4)
header.write('WAVE', 8, 'ascii')
header.write('fmt ', 12, 'ascii')
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(1, 22)
header.writeUInt32LE(RATE, 24)
header.writeUInt32LE(RATE * 2, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36, 'ascii')
header.writeUInt32LE(pcm.length, 40)

const out = join(dirname(fileURLToPath(import.meta.url)), 'done-chime.wav')
writeFileSync(out, Buffer.concat([header, pcm]))
console.log(`wrote ${out} (${44 + pcm.length} bytes)`)
