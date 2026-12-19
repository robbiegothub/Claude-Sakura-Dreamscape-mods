# sakura-clawd

Clawd, the little orange crab, moves into the sakura dreamscape.

- **Crabs in the scene**: on the shore, in the water, on the paper boat and in the sky. Click them.
- **A pet Clawd** that follows your mouse around the backdrop and sends up hearts when you click.
- **A Clawd bar** above the message box, in place of the sakura strip: Clawd beside the model and your meters (chat full, 5-hour limit, weekly limit, how long the session has run).
- **Moments**: he types along while you type, carries parcels while Claude works, dances when it's done, and naps or strolls his little playground while you rest.
- **Music**: with `sakura-spotify` playing, he puts on headphones and bops (the pet bops too), and the bar shows the song, what's up next, and ⏮ ⏸ ⏭ ♡ and volume buttons.

It needs `sakura-hanami`, the dreamscape theme, which installing it brings along from this marketplace. Use this marketplace's `sakura-hanami` (0.9.0 or later): with it the crabs draw whichever plugin loads first, with no settings to change. `sakura-spotify` is optional.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sakura-clawd --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

From a shell instead:

```
claude plugin install sakura-clawd --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**.

## With sakura-spotify

Clawd's bar draws the song and its buttons itself, so turn off sakura-spotify's own band so the song doesn't show twice:

```
/sp band off
```

The buttons go straight to Spotify through the Spotify connector when your Claude account has it connected, so nothing shows in the chat. Without the connector they fall back to sakura-spotify's `/sp` (those lines are kept out of the chat).

## Commands

- `/clawd off` hides the crabs; `/clawd on` brings them back.
- `/clawd pet off` rests the pet Clawd and leaves the crabs in the scene; `/clawd pet on` brings him back. Try it if the scene stands still on your computer.
- `/clawd lite on` lightens the scene for a slower computer: three crabs walk the shore and the rest keep still. `/clawd lite off` brings back the full scene. Each computer keeps its own choice.
