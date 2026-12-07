# sakura-hanami

A pastel sakura dreamscape for the Claude Code desktop app. Behind the conversation a sakura branch blooms and sheds as the context fills toward auto-compaction, the sun (or the moon, in dark mode) crosses the sky with the 5-hour limit, seven festival lanterns go out with the weekly limit, and a paper slip on the branch takes the shape of the model. Hills, a pagoda and a far ferris wheel fade into mist over still water.

Above the prompt, the Engawa strip sums it up in one line (hover it for the exact figures), and `/omikuji` draws a fortune slip with every figure spelled out. When the branch is nearly bare, close to auto-compaction, the strip shows a **🧹 compact** button that runs `/compact` for you (pressed mid-reply, it runs once the reply ends). With the sibling mod `sakura-spotify`, the song playing tints the light and sails across the water on a paper boat.

## Settings

Change these from the `/plugin` config menu. A change reloads the mod.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `grain` | on / off | on | A faint film grain over the scene. |
| `bokeh` | on / off | on | Soft circles of light rising through the scene. |
| `boat` | on / off | on | The paper boat that carries the `sakura-spotify` song across the water. With it off, the song still tints the light. |
| `motion` | `gentle` / `still` | `gentle` | `still` rests everything decorative in place: no falling petals, and the clouds, mist, bokeh, ferris wheel and water shimmer stay put. The boat still crosses with the song. |
| `strip` | on / off | on | The Engawa strip above the prompt. With it off, the `sakura-spotify` band still shows. |
| `sound` | on / off | on | The garden's sound (below). Off, the look is silent even with the speaker on. |

## Sound

The desktop app plays the look's sound only after you press the speaker in the session's title bar. It's made from numbers by the app, with no audio files, and is kept quiet enough to leave on for hours:

- **Ambience:** a soft breeze that swells and settles, and now and then a wind chime from the engawa, a little left or right.
- **Cues:** a small chime when you send a message, a soft low bell when Claude finishes, a breath of air like lifting petals on compaction, a gentle rising pair for a question or permission prompt, and a soft falling pair for an error.

The app lets you turn the ambience off and keep the cues.
