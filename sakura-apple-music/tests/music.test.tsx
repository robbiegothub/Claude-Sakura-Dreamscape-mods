import { expect, mock, test } from 'claude-code/testing'

import { WINDOWS_BRIDGE } from '../hooks/bridge-windows'
import { argvOf, isNewSong, moodOf, parseAnswer, parseQuick, readingOf, secondsOf, waitOf, windowsAsk } from '../hooks/music'
import type { Song } from '../types'

const PLAYING = {
  running: true,
  state: 'playing',
  volume: 60,
  song: { id: 'A1B2C3D4E5F60718', title: 'Hanami Dream', artist: 'Aoi', album: 'Spring', durationMs: 200_000, favorited: true },
  positionMs: 60_000,
}

const SONG: Song = {
  id: 'x',
  title: 'Hanami Dream',
  artist: 'Aoi',
  mood: 1,
  durationMs: 200_000,
  progressMs: 60_000,
  at: 1_000_000,
  isPlaying: true,
}

test('the bridge’s answer is one line of JSON, and anything else is no answer', () => {
  expect(parseAnswer('{"running":false}\n')?.running).toBe(false)
  expect(parseAnswer('execution error: Not authorized to send Apple events to Music. (-1743)')).toBe(null)
  expect(parseAnswer('"running"')).toBe(null)
  expect(parseAnswer('')).toBe(null)
})

test('a status answer becomes the song and where the app stands', () => {
  expect(readingOf({ running: false }, 5)).toEqual({ song: null, playback: { status: 'closed' } })
  expect(readingOf({ running: true, state: 'stopped', volume: 40 }, 5)).toEqual({
    song: null,
    playback: { status: 'idle', volume: 40 },
  })

  const { song, playback } = readingOf(PLAYING, 1_000)

  expect(song).toEqual({
    id: 'A1B2C3D4E5F60718',
    title: 'Hanami Dream',
    artist: 'Aoi',
    mood: moodOf('A1B2C3D4E5F60718'),
    durationMs: 200_000,
    progressMs: 60_000,
    at: 1_000,
    isPlaying: true,
  })
  expect(playback).toEqual({ status: 'playing', volume: 60, favorited: true })
  expect(readingOf({ ...PLAYING, state: 'paused' }, 1_000).song?.isPlaying).toBe(false)
})

test('the scene hears a new song, a pause or a seek, and not a song simply playing on', () => {
  expect(isNewSong(null, null)).toBe(false)
  expect(isNewSong(null, SONG)).toBe(true)
  expect(isNewSong(SONG, null)).toBe(true)
  // Five seconds later, five seconds further in: nothing to say.
  expect(isNewSong(SONG, { ...SONG, progressMs: 65_000, at: 1_005_000 })).toBe(false)
  expect(isNewSong(SONG, { ...SONG, progressMs: 120_000, at: 1_005_000 })).toBe(true)
  expect(isNewSong(SONG, { ...SONG, isPlaying: false, progressMs: 65_000, at: 1_005_000 })).toBe(true)
  expect(isNewSong(SONG, { ...SONG, id: 'y' })).toBe(true)
  // Paused, it stays where it was however long passes.
  expect(isNewSong({ ...SONG, isPlaying: false }, { ...SONG, isPlaying: false, at: 9_000_000 })).toBe(false)
})

test('a song’s tint is one of six, and always the same one', () => {
  expect(moodOf('A1B2C3D4E5F60718')).toBe(moodOf('A1B2C3D4E5F60718'))
  expect(moodOf('A1B2C3D4E5F60718') >= 0 && moodOf('A1B2C3D4E5F60718') < 6).toBe(true)
})

test('it looks often while a song plays and seldom while nothing does', () => {
  expect(waitOf('playing') < waitOf('paused')).toBe(true)
  expect(waitOf('paused') < waitOf('closed')).toBe(true)
})

test('/am reads its words', () => {
  expect(parseQuick('')).toEqual({ status: true })
  expect(parseQuick('pause')).toEqual({ argv: ['pause'], said: '♫ paused' })
  expect(parseQuick('PREV')).toEqual({ argv: ['previous'], said: '♫ back' })
  expect(parseQuick('vol 40%')).toEqual({ argv: ['volume', '40'], said: '♫ volume 40%' })
  expect('help' in parseQuick('vol 140')).toBe(true)
  expect(parseQuick('seek 1:30')).toEqual({ argv: ['seek', '90'], said: '♫ at 1:30' })
  expect('help' in parseQuick('seek soon')).toBe(true)
  expect('help' in parseQuick('dance')).toBe(true)
  expect(secondsOf('45')).toBe(45)
})

test('a tool call becomes the bridge’s arguments, or says what is missing', () => {
  expect(argvOf({ action: 'now_playing' })).toEqual({ argv: ['status'] })
  expect(argvOf({ action: 'search_library', query: 'aoi' })).toEqual({ argv: ['search', 'aoi', '25'] })
  expect(argvOf({ action: 'search_library', query: 'aoi', limit: 999 })).toEqual({ argv: ['search', 'aoi', '200'] })
  expect('deny' in argvOf({ action: 'search_library' })).toBe(true)
  expect(argvOf({ action: 'add_to_playlist', playlist: 'Focus', song_ids: ['A', 'B'] })).toEqual({ argv: ['add', 'Focus', 'A', 'B'] })
  expect('deny' in argvOf({ action: 'add_to_playlist', playlist: 'Focus', song_ids: [] })).toBe(true)
  expect(argvOf({ action: 'favorite', on: false })).toEqual({ argv: ['favorite', 'off'] })
  expect('deny' in argvOf({ action: 'volume', percent: 140 })).toBe(true)
  expect('deny' in argvOf({ action: 'delete_everything' })).toBe(true)
  // A name is an argument, never part of the script: quotes and all.
  expect(argvOf({ action: 'create_playlist', playlist: '"); m.quit(); ("' })).toEqual({ argv: ['create', '"); m.quit(); ("'] })
})

test('on Windows only the song and its transport are asked for, as words on stdin', () => {
  expect(windowsAsk(['status'])).toBe('status')
  expect(windowsAsk(['next'])).toBe('next')
  expect(windowsAsk(['seek', '90'])).toBe('seek 90')
  // Nothing but a number rides along with seek.
  expect(windowsAsk(['seek', '90; Remove-Item x'])).toBe(null)
  expect(windowsAsk(['search', 'aoi', '25'])).toBe(null)
  expect(windowsAsk(['volume', '40'])).toBe(null)
  expect(windowsAsk(['create', 'Focus'])).toBe(null)
  // The script travels as one argument: one line, with no double quote to be re-quoted.
  expect(WINDOWS_BRIDGE.includes('"')).toBe(false)
  expect(WINDOWS_BRIDGE.includes('\n')).toBe(false)
})

test('on Windows the song shows in the band, and a press on pause goes to PowerShell on stdin', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-09T12:00:00Z') })
  const asked: string[] = []
  let state = 'playing'

  on('command.register', () => ({ value: { command: 'am' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__sakura-apple-music__apple_music' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' as const } }))
  on('process.run', (_, e) => {
    expect(e.argv.slice(0, 4)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command'])
    asked.push(String(e.init?.stdin))

    if (e.init?.stdin === 'pause') {
      state = 'paused'
    }

    return { value: { exitCode: 0, stdout: JSON.stringify({ ...PLAYING, song: { ...PLAYING.song, favorited: false }, state }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  const ui = await $.ui.mount({
    plugin: 'sakura-apple-music',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 6,
      bodyColumns: 120,
      scroll: { offset: 0, bodyRows: 6 },
      view: {},
    },
  })

  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♫ drifting by: Hanami Dream — Aoi')
  await ui.press({ key: 'toggle' })
  expect(asked.at(-1)).toBe('pause')
  expect((await ui.find({ type: 'Text', text: /resting/ }))?.text).toBe('♫ resting: Hanami Dream — Aoi')
  await ui.unmount()
})

test('on a Mac the song shows in the band, and a press on pause asks the Music app to pause', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-09T12:00:00Z') })
  const asked: string[][] = []
  let state = 'playing'

  on('command.register', () => ({ value: { command: 'am' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__sakura-apple-music__apple_music' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'macos' as const } }))
  on('process.run', (_, e) => {
    const argv = e.argv.slice(5)
    asked.push([...argv])
    // The whole script goes as one argument, and what was asked after it.
    expect(e.argv.slice(0, 4)).toEqual(['osascript', '-l', 'JavaScript', '-e'])

    if (argv[0] === 'pause') {
      state = 'paused'
    }

    return { value: { exitCode: 0, stdout: JSON.stringify({ ...PLAYING, state }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  const ui = await $.ui.mount({
    plugin: 'sakura-apple-music',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'desktop',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 6,
      bodyColumns: 120,
      scroll: { offset: 0, bodyRows: 6 },
      view: {},
    },
  })

  expect((await ui.find({ type: 'Text', text: /drifting by/ }))?.text).toBe('♫ drifting by: Hanami Dream — Aoi ♥')
  await ui.press({ key: 'toggle' })
  expect(asked.at(-1)).toEqual(['pause'])
  expect((await ui.find({ type: 'Text', text: /resting/ }))?.text).toBe('♫ resting: Hanami Dream — Aoi ♥')
  await ui.unmount()
})
