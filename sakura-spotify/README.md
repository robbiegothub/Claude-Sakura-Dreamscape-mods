# sakura-spotify

Shows what's playing on Spotify in a quiet band above the prompt (`♪ drifting by: track — artist`), with pause, skip, five volume bars and a ♡ like button when you hover it. With the `sakura-hanami` mod on, the song joins that mod's strip as one band, a paper boat carrying the title crosses the scene's water over the length of the song, and each new song tints the light and sends one slow gust of petals. Turn it off in `/plugin` without touching the theme.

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
  - `/sp next` (or `skip`): skip to the next song.
  - `/sp pause`, `/sp play` (or `resume`).
  - `/sp like`: add the song to your Liked Songs, or remove it if it's already there, like the ♡.
  - `/sp vol 40` (or `volume 40`): set the volume, 0–100.
  - `/sp` alone, or an unknown word, shows a short help.

  It says so plainly when you're not signed in, nothing is playing, no Spotify device is active, or the control needs Premium.

## Settings

Change these from the config menu (`/config`, or the mod's entry in `/plugin`), with no code to edit; a change applies at once. Each is on by default, which is how the mod has always behaved.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `band` | boolean | `true` | Show the now-playing band. Off, no band is drawn, but the mod still follows Spotify for the sakura scene's boat and tint, and `/sp` and `/spotify` still work. |
| `controls` | boolean | `true` | Show pause, skip, ♡ and volume above the song when you hover the band. Off, the band shows the song alone. |
| `joinStrip` | boolean | `true` | With `sakura-hanami` on, show the song in its strip as one band. Off, the song keeps a row of its own. |
| `signInHint` | boolean | `true` | While signed out, show the `/spotify-login` hint in the band. Off, nothing shows until you sign in. |

## What it keeps, and where

- The refresh token is kept in your system's own secret store, so you stay signed in across sessions:
  - **Windows:** encrypted with DPAPI for your account, and the encrypted blob kept in this mod's store under your Claude config folder, never in the mod's own folder.
  - **macOS:** a generic password in your login Keychain (service `claude-sakura-spotify`, account `refresh-token`), written with the `security` tool.
  - **Linux:** an item in your keyring through libsecret's `secret-tool` (attributes `service claude-sakura-spotify`, `account refresh-token`). Needs `secret-tool` installed (often the `libsecret-tools` package) and a running keyring such as GNOME Keyring or KWallet.

  On macOS and Linux the mod's store holds only a marker saying where the token is. The token is always handed to these tools on standard input, never on a command line where other programs could see it, and it is read back once to check it was saved. If the tool is missing or refuses, the token is held in memory for that session only and you sign in again next time. `/spotify-logout` deletes it everywhere, Keychain or keyring item included.
- The access token is held in memory only.
- It polls gently: every 15 s at most while a song plays (sooner only as a song ends), 30 s paused, 1–2 min when nothing plays, backing off to 5 min when offline, and as long as Spotify asks when it rate-limits.
- The ♡ adds the song to your Liked Songs (no Premium needed); liked songs show a ♥. A sign-in made before the like button existed needs `/spotify-login` once more, to grant the library permission.
- Pause, skip and volume need Spotify Premium. Without it, the buttons hide after the first try and the band just shows the song. Some devices (many phones and speakers) refuse outside volume changes; the bars then hide.
