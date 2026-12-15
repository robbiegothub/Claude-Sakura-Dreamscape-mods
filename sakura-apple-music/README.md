# sakura-apple-music

What's playing in the Music app (Apple Music) on your Mac, in a band above the prompt:

```
♫ drifting by: Hanami Dream — Aoi
```

Hover it for ⏮ ⏸ ⏭ and a ♡. With sakura-hanami on, the song joins its strip, a paper boat carries the title across the water, and each song tints the light. It works on its own too, and does not need sakura-spotify.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sakura-apple-music --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope.

From a shell instead:

```
claude plugin install sakura-apple-music --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

In the desktop app, where `/plugin` doesn't run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**.

## No sign-in

There is no account to connect, no key and nothing stored. The mod asks the Music app on your Mac through the app's own scripting interface (the one AppleScript uses) and talks to nothing else: no request leaves your computer. The first time, macOS asks whether Claude may control Music; allow it once and it is remembered for every later session. To change your mind: System Settings → Privacy & Security → Automation.

The mod never opens the Music app by itself. Closed, the band shows nothing until you open it (`/am open` does).

## Commands

- `/am` shows the song, its place, the volume and whether it is a favorite.
- `/am play`, `/am pause`, `/am next`, `/am prev`, `/am like`, `/am unlike`, `/am vol 40`, `/am seek 1:30`, `/am open`.

## Ask Claude

The mod gives Claude one tool, `apple_music`, so you can ask in words:

- “What's playing?” · “Skip this.” · “Turn it down to 30.”
- “Play something by Aoi.” · “Play my Focus playlist.”
- “Make a playlist called Focus from my classical songs.”

It can search your library, list playlists and their songs, play a song or a playlist, create a playlist and add library songs to it. It cannot delete or rename anything.

## What it can't do

- **Songs that aren't in your library.** The scripting interface reaches your library and not the Apple Music catalog: it can't search the catalog or add from it. Add a song in the Music app first, and then everything here works on it.
- **The Up Next queue**, which the interface doesn't expose.
- **Linux.** The band stays empty there.

## On Windows (experimental)

The Apple Music app for Windows has no scripting interface, so there the mod reads the system's own media controls, the ones behind the keyboard's media keys. That gives the song in the band, the boat, and play, pause, skip and seek. It gives nothing of the library: no search, no playlists, no choosing a song, no volume and no heart.

This part has not been run on a Windows machine yet. To try it: play a song in the Apple Music app, then type `/am`. It shows the song, or lists the players Windows has in its media controls if Apple Music is not among them.
- A song whose file is gone, or that Apple no longer offers to stream, stays in your library but won't start. Each song the tool lists says whether it is available, so Claude leaves those out, and a play that doesn't start says so.

## Settings

In `/plugin`: the band (off, the scene's boat and tint still follow the song), and joining the sakura strip or keeping a row of its own.
