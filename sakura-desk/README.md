# sakura-desk

A quiet glance at your work in the sakura strip above the prompt, a few dim characters at a time, with a handful of commands for the rest. Optional: it pairs with `sakura-hanami`, joining its strip, and keeps a row of its own without it. While a `sakura-spotify` song is in the strip, the glance sits in a dim row just above it, so the song keeps its room.

```
⎇ main ●3 ↑2  ✓          the branch: files changed, commits to push; the pull request's checks
◷ 18m                    a focus timer
· running the tests 1m   what Claude is doing while a reply runs
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sakura-desk --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods
```

Answer `y` to add the marketplace, then press Enter for the user scope. From a shell: `claude plugin install sakura-desk --marketplace robbiegothub/Claude-Sakura-Dreamscape-mods`. In the desktop app: **+** next to the prompt box, **Plugins**, **Add marketplace** with `robbiegothub/Claude-Sakura-Dreamscape-mods`, then **Add plugin**.

## What it shows

- **Git:** the branch, then `●` files changed, `↑` commits to push and `↓` to pull, each only when not zero. Read with `git status` when you send a prompt, when a reply ends, a few seconds after Claude edits files or runs a command, and once a minute.
- **Pull request checks:** beside the branch, `✓` all passed, `◌` running, `✗2` failing, read with the GitHub CLI (`gh`, signed in) only while the branch has an open pull request, every 3 minutes, resting when gh can't answer. Nothing shows without gh or a pull request.
- **What Claude is doing:** while a reply runs, the tool at work in plain words (`· editing scene.ts 24s`, `· reading 3 files`, `· waiting on helpers`, `· thinking`) and how long the reply has run. It clears when the reply ends. Subagents' work is left out.
- **Helpers at work:** `⚘ 3 helpers` while subagents run, background ones included (they can outlive the reply that started them), counted from the app's own list when one starts or ends. Part of the `activity` setting.
- **Done chime:** a soft two-bell chime when a reply that took over a minute finishes, a little after the theme's own done bell, higher and quieter, so the two never sound doubled.
- **Hover** the glance for the details: `main · 3 changed, 2 to push · PR #12: 1 check failing`, with buttons that put "commit these changes" or "fix the failing check" in the prompt box for you to send.

## Commands

- `/timer 25` starts a focus timer (`50m`, `1h`, `/timer break 5`, `/timer stop`, and `/timer` alone for what's left). The strip shows `◷ 18m`, and one toast says when it's done. It survives a reload and shows in your other open sessions.
- `/snip save <name> <text>` keeps a prompt under a short name; `{}` in the text takes everything typed after the name, `{1}` `{2}` one word each. `/snip <name> [args]` puts it in the prompt box to read over and send (it never sends by itself). `/snip list`, `/snip show <name>`, `/snip delete <name>`. Kept across sessions and projects.
- `/desk notes` opens a pane beside the chat with this project's notes (add from its field, ✓ to remove) and this session's bookmarks. `/desk note <text>` adds a note without opening it.
- `/mark [name]` bookmarks the current spot in the conversation; pressing it in the pane scrolls back there.
- `/desk git` shows the full git and pull request status. `/desk` alone lists its words.

## Settings

`/desk settings` lists them, and `/desk <part> on|off` changes one, in the desktop app too: `git`, `ci`, `activity`, `chime`, `focus` and `join` (joining the sakura strip). Each is on by default. Off, a part does nothing at all: with `ci` off, `gh` is never run.

## What it keeps, and where

- Notes are kept per project in the mod's store under your Claude config folder, under a fingerprint of the folder, never its path. Snippets and a running timer are kept there too. Bookmarks last for the session.
- It runs `git` and `gh` on your computer, in the session's folder, never through a shell; it talks to no service itself. `gh` uses your own GitHub sign-in.
