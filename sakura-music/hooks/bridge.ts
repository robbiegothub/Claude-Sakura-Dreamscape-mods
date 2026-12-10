// The one script this mod runs: JavaScript for Automation, the Music app's own
// scripting interface on macOS. It talks to the app on this computer and to
// nothing else. What the person or Claude asks for arrives as arguments, never
// spliced into the script's text, so no title or name can change what it does.
//
// Every verb answers one line of JSON. `running: false` whenever the Music app
// is closed: asking never opens it, only `launch` does.
export const BRIDGE = `
// Whether the song can play: a library keeps entries whose file is gone and
// songs no longer offered to stream, and the Music app skips them in silence.
function available(t) {
  var cloud = ''
  try { cloud = String(t.cloudStatus()) } catch (e) {}
  if (cloud === 'no longer available') return false
  if (cloud !== '' && cloud !== 'unknown') return true
  try { return !!t.location() } catch (e) { return false }
}
function song(t) {
  var fav = false
  try { fav = t.favorited() } catch (e) { try { fav = t.loved() } catch (e2) {} }
  return { id: t.persistentID(), title: t.name(), artist: t.artist(), album: t.album(), durationMs: Math.round(t.duration() * 1000), favorited: fav, available: available(t) }
}
function status(m) {
  var out = { running: true, state: String(m.playerState()), volume: m.soundVolume() }
  try {
    out.song = song(m.currentTrack())
    out.positionMs = Math.round(m.playerPosition() * 1000)
  } catch (e) {}
  return out
}
function rows(list, limit) {
  var names = list.name(), artists = list.artist(), albums = list.album(), ids = list.persistentID(), times = list.duration()
  var out = []
  for (var i = 0; i < names.length && i < limit; i++) {
    out.push({ id: ids[i], title: names[i], artist: artists[i], album: albums[i], durationMs: Math.round(times[i] * 1000), available: available(list[i]) })
  }
  return { total: names.length, songs: out }
}
function byId(m, id) {
  var found = m.libraryPlaylists[0].tracks.whose({ persistentID: id })
  if (found.length === 0) throw new Error('no song in your library has the id ' + id)
  return found[0]
}
function listed(m, name) {
  var found = m.userPlaylists.whose({ name: name })
  if (found.length === 0) throw new Error('no playlist is named ' + name)
  return found[0]
}
// The Music app takes a play it cannot honor (a song no longer offered to
// stream) without a word and stays stopped: wait for it, and say so.
function started(m) {
  for (var i = 0; i < 10; i++) {
    if (String(m.playerState()) === 'playing') return
    delay(0.5)
  }
  throw new Error('the Music app did not start it: the song may no longer be available to stream')
}
function run(argv) {
  var verb = argv[0]
  var m = Application('Music')
  if (verb === 'launch') { m.launch(); return JSON.stringify({ running: true }) }
  if (!m.running()) return JSON.stringify({ running: false })
  try {
    switch (verb) {
      case 'status': break
      case 'play': m.play(); break
      case 'pause': m.pause(); break
      case 'next': m.nextTrack(); break
      case 'previous': m.previousTrack(); break
      case 'seek': m.playerPosition = Number(argv[1]); break
      case 'volume': m.soundVolume = Number(argv[1]); break
      case 'favorite': {
        var t = m.currentTrack()
        try { t.favorited = argv[1] === 'on' } catch (e) { t.loved = argv[1] === 'on' }
        break
      }
      case 'search': {
        var hits = m.search(m.libraryPlaylists[0], { for: argv[1] })
        var out = []
        for (var i = 0; i < hits.length && i < Number(argv[2]); i++) out.push(song(hits[i]))
        return JSON.stringify({ running: true, total: hits.length, songs: out })
      }
      case 'playlists': {
        var all = m.userPlaylists
        var names = all.name(), counts = []
        for (var j = 0; j < names.length; j++) counts.push(all[j].tracks.length)
        return JSON.stringify({ running: true, playlists: names.map(function (n, k) { return { name: n, songs: counts[k] } }) })
      }
      case 'tracks': {
        var got = rows(listed(m, argv[1]).tracks, Number(argv[2]))
        got.running = true
        return JSON.stringify(got)
      }
      case 'play-song': byId(m, argv[1]).play(); started(m); break
      case 'play-playlist': listed(m, argv[1]).play(); started(m); break
      case 'create': {
        if (m.userPlaylists.whose({ name: argv[1] }).length > 0) throw new Error('a playlist named ' + argv[1] + ' already exists')
        m.make({ new: 'userPlaylist', withProperties: { name: argv[1] } })
        return JSON.stringify({ running: true, created: argv[1] })
      }
      case 'add': {
        var into = listed(m, argv[1]), added = 0, missing = []
        for (var a = 2; a < argv.length; a++) {
          try { m.duplicate(byId(m, argv[a]), { to: into }); added++ } catch (e) { missing.push(argv[a]) }
        }
        return JSON.stringify({ running: true, added: added, missing: missing, songs: into.tracks.length })
      }
      default: throw new Error('unknown verb ' + verb)
    }
    return JSON.stringify(status(m))
  } catch (e) {
    return JSON.stringify({ running: true, error: String(e.message || e) })
  }
}
`
