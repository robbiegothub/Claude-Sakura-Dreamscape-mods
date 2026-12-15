# Claude Sakura Dreamscape mods

![Time-lapse of the sakura dreamscape: petals drift and pause in the air, mist and bokeh float by, and a paper boat carrying the song title crosses the water, beside a frosted chat column with the strip and the playing song above the prompt](docs/dreamscape.png)

<p>
  <img src="docs/scene-light.png" alt="The dreamscape in light mode: a pastel dawn sky, lanterns, a blossoming sakura branch with a paper slip, and a paper boat carrying the song title on misty water beside a frosted chat column, with the strip and the playing song above the prompt" width="49%">
  <img src="docs/scene-dark.png" alt="The dreamscape in dark mode: a moonlit violet sky, glowing lanterns, the sakura branch and the paper boat beside a frosted chat column, with the strip and the playing song above the prompt" width="49%">
</p>

<sub>Renders of the backdrop scene with a mock chat column (light and dark); the real app's panels look slightly different.</sub>

Two mods for [Claude Code](https://claude.com/claude-code) that turn the desktop app's Code tab into a soft, pastel dream of hanami, cherry-blossom viewing:

- **sakura-hanami**, the dreamscape: a hazy dawn sky, hills and a ferris wheel fading into mist, still water and slow drifting petals. The scene quietly shows how your session is going:
  - **the sakura branch** blooms with your **context window** (buds → full bloom → petals falling → nearly bare as auto-compaction nears),
  - **the sun** (the moon in dark mode) rises and sets with your **5-hour usage limit**,
  - **seven festival lanterns** go out one by one as you use your **weekly limit**,
  - **the paper slip** on the branch takes the shape of the **model** you're using (haiku, sonnet, opus, fable).

  A strip above the prompt shows the same at a glance (hover it for exact numbers), and `/omikuji` draws a fortune slip with every figure. When the branch is nearly bare, a 🧹 button in the strip runs `/compact` in one click. Press the speaker in the session's title bar for a quiet garden ambience: a soft breeze and sparse wind chimes, with small chimes when you send and when Claude finishes.
- **sakura-spotify**, optional: what's playing on Spotify, `♪ drifting by: title — artist`, in the same strip. Hover it for up next, a progress line to click and seek, ⏮ ⏸ ⏭, a ♡ to like the song, volume and the device it plays on. `/sp panel` opens a side panel with the album art, up next and recently played. With sakura-hanami on, a paper boat carrying the song's title crosses the water over the length of the song, and each new song tints the light.

- **sakura-desk**, optional: a quiet glance at your work in the same strip: the git branch and its changes, the pull request's checks, a focus timer, and what Claude is doing while it replies, with a soft chime when a long reply is done. `/snip` keeps prompt snippets, and `/desk notes` opens a pane with this project's notes and the session's bookmarks (`/mark`).

- **sakura-apple-music**, optional, macOS (on Windows, experimental: the song and play, pause, skip only): what's playing in the Music app (Apple Music), `♫ drifting by: title — artist`, in the same strip, with ⏮ ⏸ ⏭ and a ♡ on hover and `/am` words for the keyboard. It also gives Claude a tool, so you can ask for “something by Aoi” or “a playlist of my piano songs”. No account, key or sign-in: it asks the Music app on your Mac and nothing else, so it reaches the songs in your library and not the wider catalog. See [its README](sakura-apple-music/README.md).

Each mod works on its own; turn any of them off in `/plugin` without touching the others.

## Platform support

These mods are developed and tested primarily on **Windows**, in the Claude Code desktop app. **macOS support is limited for the time being**, and Linux is untested:

- The scene, the strip and the Spotify band use only Claude Code itself, so they should look the same everywhere, but they have only been checked on Windows.
- Remembering your Spotify sign-in between sessions uses each system's own secret store: DPAPI on Windows (tested), the login Keychain on macOS and the system keyring (`secret-tool`) on Linux (both untested). If that fails, the mod keeps the sign-in in memory for the session and you run `/spotify-login` again next time.

If something looks off on your system, please open an issue.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sakura-hanami --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
/plugin install sakura-spotify --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
/plugin install sakura-desk --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
/plugin install sakura-apple-music --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope.

From a shell instead:

```
claude plugin install sakura-hanami --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
claude plugin install sakura-spotify --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
claude plugin install sakura-desk --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
claude plugin install sakura-apple-music --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

In the desktop app, where `/plugin` doesn't run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**.

The scene draws in the desktop app (light and dark mode); a terminal shows the strip above the prompt.

## Spotify setup (once, about 5 minutes)

Each person uses their own Spotify app, so nobody's keys are shared:

1. At [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), create an app. Tick **Web API** only, and add the redirect URI `http://127.0.0.1:8763/callback` exactly.
2. Copy the app's **Client ID** from its Settings. The client secret is never used: sign-in is PKCE.
3. In Claude Code, run `/spotify-login <client-id>` and open the link it gives.
4. After you approve, the browser goes to `http://127.0.0.1:8763/callback?code=…` and says it can't connect. That's expected. Copy the whole address and run `/spotify-login <that address>`.

Commands:

- `/sp next`, `/sp prev`, `/sp pause`, `/sp play`, `/sp seek 1:30`, `/sp like`, `/sp vol 40`: control Spotify without leaving the keyboard.
- `/sp queue <song>` plays a song next, `/sp device <name>` moves playback to another device, `/sp soundtrack save` keeps this session's songs as a private playlist, and `/sp panel` opens the side panel. `/sp help` lists every word.
- `/spotify` shows the connection; `/spotify-logout` disconnects and deletes the stored sign-in.

Pause, skip, seek, queue, moving devices and volume need Spotify Premium; without it the band just shows the song. Saving a soundtrack and the panel's recently played ask for `/spotify-login` once more the first time, to grant their permissions. The ♡ like button works on any account and adds the song to your Liked Songs (a ♥ shows after liked songs). Some devices (many phones and speakers) refuse outside volume changes, and the volume bars then hide.

## Settings

The mods have settings you change with no code to edit: in the desktop app with `/sakura` (for example `/sakura still`, `/sakura sound off`, and `/sakura` alone to see them all), and in a terminal also from each mod's entry in `/plugin`. `/sakura preview bare` shows the nearly-bare branch and its 🧹 button for three minutes, to try them out:

- **sakura-hanami:** film grain, light circles, the paper boat, motion (`gentle`, or `still` for a calmer scene), the strip above the prompt, the ambient sound, and the daily greetings. See [its README](sakura-hanami/README.md#settings).
- **sakura-spotify:** the band, the hover controls, joining the sakura strip or keeping its own row, and the sign-in hint, each changed with `/sp <setting> on|off` (`/sp settings` lists them). See [its README](sakura-spotify/README.md#settings).
- **sakura-desk:** each part of the glance (git, checks, activity, the timer), the chime, and joining the strip, each changed with `/desk <part> on|off` (`/desk settings` lists them). See [its README](sakura-desk/README.md#settings).

## Privacy

- No keys or tokens are in this repository. Your Spotify sign-in stays on your computer: on Windows the refresh token is encrypted with DPAPI for your account and kept in the mod's store under your Claude config folder. On macOS it goes in your login Keychain, and on Linux in the system keyring; the mod's store keeps only a marker saying where. Where none of these works, it is kept in memory only, so you sign in again each session.
- sakura-desk runs `git` and `gh` on your computer in the session's folder and talks to no service itself. Its notes are kept per project under a fingerprint of the folder, never its path.
- The Spotify mod talks only to `accounts.spotify.com`, `api.spotify.com` and, for the side panel's album art, `i.scdn.co`. It polls gently: every 15 s at most while a song plays, less when paused or idle, backing off when offline.

## License

MIT, see [LICENSE](LICENSE).
