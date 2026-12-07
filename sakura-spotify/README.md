# sakura-spotify

Shows what's playing on Spotify in a quiet band above the prompt (`♪ drifting by: track — artist`), with pause, skip, five volume bars and a ♡ like button when you hover it. With the `sakura-hanami` mod on, the song joins that mod's strip as one band, a paper boat carrying the title crosses the scene's water over the length of the song, and each new song tints the light and sends one slow gust of petals. Turn it off in `/plugin` without touching the theme.

## Setup (once)

1. At developer.spotify.com/dashboard, create an app. Tick **Web API** only, and add the redirect URI `http://127.0.0.1:8763/callback` exactly.
2. Copy the app's **Client ID** from its Settings. The client secret is never used: sign-in is PKCE.
3. In Claude Code, run `/spotify-login <client-id>` and open the link.
4. After you approve, the browser goes to `http://127.0.0.1:8763/callback?code=…` and says it can't connect. That's expected. Copy the whole address and run `/spotify-login <that address>`.

## Commands

- `/spotify-login`: sign in (again); the Client ID is remembered.
- `/spotify-logout`: disconnect and delete the stored sign-in.
- `/spotify`: connection, song, next poll and where the sign-in is kept.

## What it keeps, and where

- The refresh token is encrypted with Windows DPAPI for your account and kept in this mod's store under your Claude config folder, never in the mod's own folder. The access token is held in memory only.
- It polls gently: every 15 s at most while a song plays (sooner only as a song ends), 30 s paused, 1–2 min when nothing plays, backing off to 5 min when offline, and as long as Spotify asks when it rate-limits.
- The ♡ adds the song to your Liked Songs (no Premium needed); liked songs show a ♥. A sign-in made before the like button existed needs `/spotify-login` once more, to grant the library permission.
- Pause, skip and volume need Spotify Premium. Without it, the buttons hide after the first try and the band just shows the song. Some devices (many phones and speakers) refuse outside volume changes; the bars then hide.
