# sakura-spotify

Shows what's playing on Spotify in a quiet band above the prompt (`♪ drifting by: track — artist`). Hover it for what plays next, a progress line you can click to seek, ⏮ ⏸ ⏭, a ♡ like button, five volume bars and the device it plays on. `/sp panel` opens a side panel with the album art, up next and recently played. With the `sakura-hanami` mod on, the song joins that mod's strip as one band, a paper boat carrying the title crosses the scene's water over the length of the song (and glides to its new place when you seek), and each new song tints the light and sends one slow gust of petals. Turn it off in `/plugin` without touching the theme.

## Install

It's optional: it pairs with `sakura-hanami`, the dreamscape theme, and also works on its own. At the prompt of a Claude Code terminal session:

```
/plugin install sakura-spotify --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope.

From a shell instead:

```
claude plugin install sakura-spotify --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

In the desktop app, where `/plugin` doesn't run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**.

## Setup (once)

1. At developer.spotify.com/dashboard, create an app. Tick **Web API** only, and add the redirect URI `http://127.0.0.1:8763/callback` exactly.
2. Copy the app's **Client ID** from its Settings. The client secret is never used: sign-in is PKCE.
3. In Claude Code, run `/spotify-login <client-id>` and open the link.
4. After you approve, the browser goes to `http://127.0.0.1:8763/callback?code=…` and says it can't connect. That's expected. Copy the whole address and run `/spotify-login <that address>`.

## Commands

- `/spotify-login`: sign in (again); the Client ID is remembered.
- `/spotify-logout`: disconnect and delete the stored sign-in (from the Keychain or keyring too).
- `/spotify`: connection, song, next poll and where the sign-in is kept.
- `/sp <word>`: quick control from the prompt, answered with one short line:
  - `/sp next` (or `skip`), `/sp prev` (or `back`): the next song, or back one.
  - `/sp pause`, `/sp play` (or `resume`).
  - `/sp seek 1:30` (or `90` seconds, or `50%`): move within the song.
  - `/sp like`: add the song to your Liked Songs, or remove it if it's already there, like the ♡.
  - `/sp vol 40` (or `volume 40`): set the volume, 0–100.
  - `/sp queue <song>`: find a song and play it next; `/sp queue` alone lists what plays next.
  - `/sp device`: list your open Spotify devices; `/sp device <name>` moves playback there (`/sp device phone`).
  - `/sp soundtrack`: the songs heard this session (each counts after 30 s); `/sp soundtrack save [name]` keeps them as a private playlist.
  - `/sp panel`: open the side panel beside the chat (again to close it): the album art, the song and its progress, ⏸ ⏭ ♡, up next, and recently played, where a click plays a song. Minimized, it shows the art and the title.
  - `/sp band|controls|join|hint on|off` and `/sp settings`: the settings below, from inside the app.
  - `/sp` alone, `/sp help`, or an unknown word, shows a short help.

  It says so plainly when you're not signed in, nothing is playing, no Spotify device is active, or the control needs Premium.

## Settings

Change these with `/sp <setting> on|off` (`/sp band off`, `/sp join on`; `/sp settings` lists them), which works in the desktop app too, or from the config menu (`/config`, or the mod's entry in `/plugin`) in the terminal. A change applies at once; if the app doesn't keep it, `/sp` says it holds for this session only. Each is on by default, which is how the mod has always behaved.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `band` | boolean | `true` | Show the now-playing band (`/sp band`). Off, no band is drawn, but the mod still follows Spotify for the sakura scene's boat and tint, and `/sp` and `/spotify` still work. |
| `controls` | boolean | `true` | Show up next, the progress line, the controls, ♡, volume and the device above the song when you hover the band (`/sp controls`). Off, the band shows the song alone. |
| `joinStrip` | boolean | `true` | With `sakura-hanami` on, show the song in its strip as one band (`/sp join`). Off, the song keeps a row of its own. |
| `signInHint` | boolean | `true` | While signed out, show the `/spotify-login` hint in the band (`/sp hint`). Off, nothing shows until you sign in. |

## What it keeps, and where

- The refresh token is kept in your system's own secret store, so you stay signed in across sessions:
  - **Windows:** encrypted with DPAPI for your account, and the encrypted blob kept in this mod's store under your Claude config folder, never in the mod's own folder.
  - **macOS:** a generic password in your login Keychain (service `claude-sakura-spotify`, account `refresh-token`), written with the `security` tool.
  - **Linux:** an item in your keyring through libsecret's `secret-tool` (attributes `service claude-sakura-spotify`, `account refresh-token`). Needs `secret-tool` installed (often the `libsecret-tools` package) and a running keyring such as GNOME Keyring or KWallet.

  On macOS and Linux the mod's store holds only a marker saying where the token is. The token is always handed to these tools on standard input, never on a command line where other programs could see it, and it is read back once to check it was saved. If the tool is missing or refuses, the token is held in memory for that session only and you sign in again next time. `/spotify-logout` deletes it everywhere, Keychain or keyring item included.
- The access token is held in memory only.
- It polls gently: every 15 s at most while a song plays (sooner only as a song ends), 30 s paused, 1–2 min when nothing plays, backing off to 5 min when offline, and as long as Spotify asks when it rate-limits.
- The ♡ adds the song to your Liked Songs (no Premium needed); liked songs show a ♥. A sign-in made before the like button existed needs `/spotify-login` once more, to grant the library permission.
- Saving a soundtrack and the panel's "recently played" each need a permission sign-ins made before them lack (to make private playlists, and to read recently played). Each asks for `/spotify-login` once more when you first use it, and sends nothing until then.
- Up next is read once per song, and recently played once per song only while the panel has been opened, so polling stays as gentle as above. The panel's album art comes from Spotify's picture server, `i.scdn.co`, kept in memory only.
- The soundtrack is kept for the session only; nothing is saved to Spotify until you run `/sp soundtrack save`.
- Pause, skip, seek, queue, moving to another device and volume need Spotify Premium. Without it, the buttons hide after the first try and the band just shows the song. Some devices (many phones and speakers) refuse outside volume changes; the bars then hide.
