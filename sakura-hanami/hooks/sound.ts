import type { ThemeSound } from 'claude-code'

// The garden's sound, made by the app from these numbers once the person
// presses the speaker in the session's title bar. Quiet and sparse, to sit
// beside hours of work: a breeze through the branches, and now and then a
// wind chime from the engawa. Its bells keep to one pentatonic set, so any
// two that ring together agree.

/** The chime's notes, low to high. */
const CHIME = ['D6', 'E6', 'G6', 'A6', 'B6', 'D7'] as const

export const SOUND: ThemeSound = {
  ambience: {
    reverb: 0.4,
    layers: [
      // The breeze: soft pink noise behind a lowpass that opens and closes
      // over 16 seconds, swelling slowly like a gust coming and going.
      {
        wave: 'pink',
        drone: true,
        gain: 0.1,
        filter: { type: 'lowpass', hz: 380, to: 900 },
        tremolo: { hz: 0.07, depth: 0.6 },
      },
      // A darker undertone, the air moving through the far trees.
      {
        wave: 'brown',
        drone: true,
        gain: 0.06,
        pan: -0.2,
        filter: { type: 'lowpass', hz: 260 },
        tremolo: { hz: 0.05, depth: 0.4 },
      },
      // The wind chime, a little left and a little right: one bell every
      // twenty seconds or so on each side, ringing out slowly.
      {
        wave: 'bell',
        notes: CHIME.slice(0, 5),
        scatter: 0.05,
        gain: 0.07,
        pan: -0.45,
        attack: 0.004,
        release: 3.2,
        filter: { type: 'lowpass', hz: 5200 },
      },
      {
        wave: 'bell',
        notes: CHIME.slice(1),
        scatter: 0.04,
        gain: 0.06,
        pan: 0.5,
        attack: 0.004,
        release: 3.6,
        filter: { type: 'lowpass', hz: 5200 },
      },
    ],
  },
  cues: {
    // A message sent: two small high chimes, close together.
    send: {
      reverb: 0.25,
      layers: [
        {
          wave: 'bell',
          notes: ['B6', 'E7'],
          step: 0.06,
          gain: 0.18,
          release: 1.1,
          filter: { type: 'lowpass', hz: 6000 },
        },
      ],
    },
    // The turn done: a soft low temple bell with a warm hum under it.
    done: {
      reverb: 0.35,
      layers: [
        { wave: 'bell', notes: ['E4'], gain: 0.28, release: 2.8, filter: { type: 'lowpass', hz: 1600 } },
        { wave: 'sine', notes: ['E3'], gain: 0.12, attack: 0.02, release: 2.2 },
      ],
    },
    // Compacted: a breath of air sweeping up, petals lifting off the branch.
    compact: {
      reverb: 0.3,
      layers: [
        { wave: 'pink', gain: 0.22, attack: 0.45, release: 1.3, filter: { type: 'bandpass', hz: 700, to: 2600 } },
        { wave: 'white', gain: 0.05, pan: 0.3, attack: 0.6, release: 1, filter: { type: 'highpass', hz: 4000 } },
      ],
    },
    // A question or a permission prompt: a gentle rising pair.
    ask: {
      reverb: 0.25,
      layers: [
        {
          wave: 'triangle',
          notes: ['A5', 'D6'],
          step: 0.14,
          gain: 0.12,
          attack: 0.01,
          release: 0.7,
          filter: { type: 'lowpass', hz: 3000 },
        },
      ],
    },
    // An error: a soft falling pair that sags a little, never a buzz.
    error: {
      reverb: 0.2,
      layers: [
        { wave: 'sine', notes: ['D5', 'A4'], step: 0.2, gain: 0.16, attack: 0.01, release: 0.9, glide: -1 },
      ],
    },
  },
}
