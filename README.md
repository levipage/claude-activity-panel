# Claude Activity Panel

A side panel for Claude Code that shows what every task costs, whether the work was really checked, and how far along it is.

Runs in the Claude desktop app (Code tab). See [Install](#install).

<img src="docs/screenshots/finished-task.png" width="590" alt="A finished task: ~96k tokens, 3% of the 5-hour limit, tests, build and lint passed, five files changed">

*A finished task: what it used, each agent's share, the checks that ran, and the files it changed.*

## What you get

### See what every task costs

Each task's tokens and its share of your 5-hour limit, split by agent. Recent tasks keeps the chat's history: open one for when it ran, the model and effort, its files, checks and helpers.

<img src="docs/screenshots/recent-tasks.png" width="590" alt="Recent tasks with one opened: 212k tokens, 6% of the 5-hour limit, files, checks, helpers">

### Know the work was checked

Tests, build and lint are picked up from the commands Claude runs, with their results. A failure shows in red, and code changed after the tests passed is flagged.

<img src="docs/screenshots/verification.png" width="590" alt="Verification: tests running, build passed, lint failed">

### Follow the progress

The plan with a progress bar and time left, what Claude is doing right now, and what each helper found.

<img src="docs/screenshots/progress.png" width="590" alt="Working: task plan 2 of 4 complete, about 1–2 minutes left, Main editing, an Explore helper done with its finding">

### Several agents at once

Every helper in its own colour, with its job, model, time, tokens and the first line of its report, and which plan step it's working on.

<img src="docs/screenshots/several-agents.png" width="590" alt="A task with five agents, three subchats, a task plan, and verification with lint failed">

### Every action, as it happens

Each command, search and edit with how long it took and how it went. A failure that was fixed later says so; one that keeps failing is counted.

<img src="docs/screenshots/all-actions.png" width="590" alt="All actions: edits, a test run that failed and was fixed, lint">

### Subchats

When a chat starts other chats to work alongside it, the panel lists them under Agents (see the picture above): what each is doing, when one is waiting on you, and each one's report once it finishes. Open a subchat in the sidebar to answer it.

### Phones, TVs and emulators

Once a chat uses adb, Devices lists what adb has connected to your computer. A device the chat is working on reads **In use** with a running clock, and under each device it has used is the last command it ran there. When a device asks you to tap Allow, or goes offline, the heading says so. Devices starts folded.

<img src="docs/screenshots/devices.png" width="590" alt="Devices: a Pixel 11 in use by an adb install, a Chromecast last used for a screenshot 2 minutes ago, and an emulator connected">

### Your limits, always in view

The footer keeps context, the 5-hour window and the weekly limit in sight, with when each resets.

## Install

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `levipage/claude-activity-panel`, then **Add plugin**.

From a shell:

```
claude plugin install activity-panel --marketplace levipage/claude-activity-panel
```

Or at the prompt of a terminal Claude Code session:

```
/plugin install activity-panel --marketplace levipage/claude-activity-panel
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

### Updates

Every push to this repository is an update. Claude doesn't fetch them on its own for marketplaces like this one, so either turn on auto-update (run `/plugin`, open **Marketplaces**, pick `claude-activity-panel`, turn on auto-update) or update by hand:

```
claude plugin update activity-panel@claude-activity-panel
```

Then reload plugins, or start a new session.

## Use

- `/activity` opens the panel; closing its tab hides it until you open it again.
- Sections you open or fold stay that way across tasks and sessions; `/activity reset` puts them all back to their defaults.
- `/activity clear` empties this chat's Recent tasks.
- `/activity-demo` shows sample data with several agents; `/activity-demo single` one agent; `/activity-demo done` a finished task. Run `/activity-demo` again to clear it.

## What it runs and keeps

Everything stays on your computer. The panel sends nothing over the network and calls no outside service.

- **Reads:** what Claude Code tells it about the current chat (the task, its plan, tool calls, helpers, token use and your usage limits), to draw the panel. Passwords, tokens and keys in commands are masked before they're shown. When a chat starts, it also reads that chat's own transcript file (the last 64 MB at most, and only what's new after that) to find subchats it started earlier.
- **Runs:** read-only `git` commands (`rev-parse`, `status`, `hash-object`) in the chat's folder, to spot files that changed. Without git, or outside a repository, it skips this. Only once a chat has run adb: it looks in the process list for adb's server (PowerShell's `Get-Process adb`, or `pgrep adb`), then runs that same adb's `track-devices -l` (or, on an older adb, `devices -l` after each of the chat's adb commands) to list the connected devices (and `adb version`, to find adb, only when the server's path can't be read). It never starts, stops or replaces adb's server, never runs other adb commands and never sends anything to a device.
- **Keeps,** in Claude Code's local plugin storage: your last 10 finished tasks for Recent tasks (the first line of your message as the name, when it ran, the model, token use, the first few changed file names, check results, helpers, skills and connectors; `/activity clear` deletes them), which sections you opened or folded, typical command run times, and your last usage limits. When a chat starts other chats (subchats), it also keeps the opening of each one's instructions, and each subchat keeps its current state there for the chat that started it; each chat also keeps the subchats found in its transcript and how far it read; all of these are dropped after two days. For Devices it keeps, for that chat only, the devices adb listed (name, serial, how connected) and the last command the chat ran on each.
- **Debug files:** only if you create a folder named `debug` inside the plugin folder; then it also saves each chat's panel data there, for troubleshooting. Without that folder it writes nothing.

See [PRIVACY.md](PRIVACY.md) for more.

## Support

Report a problem or ask a question in [Issues](https://github.com/levipage/claude-activity-panel/issues). Report a security problem privately: see [SECURITY.md](SECURITY.md). Pull requests aren't accepted, but you're welcome to fork it.

## License

[PolyForm Shield 1.0.0](LICENSE.md): anyone, companies included, may use and change it for any purpose, including paid work, but not to offer a product that competes with it (selling it or a modified copy, or giving one away as a substitute).

## Develop

- `activity-panel/SPEC.md` is the design source of truth; `design-references/` holds the reference renderings.
- Check and test from `activity-panel/`: `claude plugin validate .` and `claude plugin test .`
- The README pictures are staged scenes in `tools/preview/showcase.js`, drawn with the app's own renderer at 2× by the mod-preview tool: `node <mod-lessons skill>/mod-preview/preview.js tools/preview/showcase.js 1180 shipped recent progress multi working devices`. Copy the results from `tools/preview/out/` to `docs/screenshots/` (`verification.png` is a crop of `multi`; `devices.png` is the Agents and Devices part of `devices`, whose scene stands in for adb's device list).
