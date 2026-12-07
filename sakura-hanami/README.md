# sakura-hanami

A pastel sakura dreamscape for the Claude Code desktop app. Behind the conversation a sakura branch blooms and sheds as the context fills toward auto-compaction, the sun (or the moon, in dark mode) crosses the sky with the 5-hour limit, seven festival lanterns go out with the weekly limit, and a paper slip on the branch takes the shape of the model. Hills, a pagoda and a far ferris wheel fade into mist over still water.

Above the prompt, the Engawa strip sums it up in one line (hover it for the exact figures), and `/omikuji` draws a fortune slip with every figure spelled out. The first session of each day offers that day's omikuji in a short toast, and when your 5-hour limit resets, a new morning is greeted once (`/sakura greetings off` silences both). When the branch is nearly bare, close to auto-compaction, the strip shows a **🧹 compact** button that runs `/compact` for you (pressed mid-reply, it runs once the reply ends). With the sibling mod `sakura-spotify`, the song playing tints the light and sails across the water on a paper boat, which glides to its new place when you seek within the song.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sakura-hanami --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope.

From a shell instead:

```
claude plugin install sakura-hanami --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

In the desktop app, where `/plugin` doesn't run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**. The optional `sakura-spotify` installs the same way and pairs with it.

## Settings

In the desktop app, change these with `/sakura` (the Code tab has no `/plugin` config menu); in a terminal, `/sakura` or the `/plugin` config menu both work:

- `/sakura` shows every setting, whether the app took the sound, and the branch's stage.
- `/sakura still` or `/sakura gentle` sets the motion.
- `/sakura grain on`, `/sakura sound off`: any of `grain`, `bokeh`, `boat`, `strip`, `sound` or `greetings`, then `on` or `off`.
- `/sakura preview bare` shows the nearly-bare branch, and the 🧹 compact button, for three minutes without touching your context, so you can try it. It also takes `fresh`, `buds`, `opening`, `bloom`, `falling` (or 0–5), and `/sakura preview off` ends it early.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `grain` | on / off | on | A faint film grain over the scene. |
| `bokeh` | on / off | on | Soft circles of light rising through the scene. |
| `boat` | on / off | on | The paper boat that carries the `sakura-spotify` song across the water. With it off, the song still tints the light. |
| `motion` | `gentle` / `still` | `gentle` | `still` rests everything decorative in place: no falling petals, and the clouds, mist, bokeh, ferris wheel and water shimmer stay put. The boat still crosses with the song. |
| `strip` | on / off | on | The Engawa strip above the prompt. With it off, the `sakura-spotify` band still shows. |
| `sound` | on / off | on | The garden's sound (below). Off, the look is silent even with the speaker on. |
| `greetings` | on / off | on | The day's omikuji at the first session of each day, and "🌅 A new morning" once when the 5-hour limit resets. Each shows in one session only. |

## Sound

The desktop app plays the look's sound only after you press the speaker in the session's title bar. It's made from numbers by the app, with no audio files, and is kept quiet enough to leave on for hours:

- **Ambience:** a soft breeze that swells and settles, and now and then a wind chime from the engawa, a little left or right.
- **Cues:** a small chime when you send a message, a soft low bell when Claude finishes, a breath of air like lifting petals on compaction, a gentle rising pair for a question or permission prompt, and a soft falling pair for an error.

The app lets you turn the ambience off and keep the cues.
