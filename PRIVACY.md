# Privacy

The Claude Activity Panel is a plugin for Claude Code. It runs only on your computer.

## What leaves your computer

Nothing. The panel makes no network requests, calls no outside service, and has no analytics or tracking. The author never receives any of your data.

## What it reads

What Claude Code reports about the chat the panel is open in: the task you gave, Claude's plan, the tools it calls (commands and file paths), helpers it starts, token use and your usage limits. It uses these only to draw the panel. Passwords, tokens and keys that appear in commands are masked before they're shown or kept.

It also runs read-only `git` commands in the chat's folder to see which files changed (with the repository's fsmonitor and file filters turned off, so a downloaded repository can't make them run a program of its own), and when a chat starts it reads that chat's own transcript file (the last 64 MB at most, then only what's new) to find the subchats it started earlier. Only those subchats' names, start times and the app's short notes about them are taken from it. For each subchat a chat started, it reads that subchat's own transcript file (its last 16 MB, then only what's new, and only while one of its background jobs runs or a new note arrives), taking only the lines about its background jobs: which started (with their short description, passwords and keys masked) and which ended. A note that only quotes or imitates the app's, inside a message another chat or a helper sent, is ignored, so another chat can't point the panel at some other chat's file. Nothing else in it is read or kept.

While a task shows, once a minute, it looks in the process list for adb's server (adb is Android's device tool; `Get-Process adb` in PowerShell, or `pgrep adb`). Only when one runs, it runs that same adb's `track-devices -l` (or `devices -l` at each check, on an older adb), to list the phones, TVs and emulators connected to your computer. If it can't tell which adb program the server is, it runs none and lists no devices. It never starts, stops or replaces adb's server, never runs other adb commands, sends nothing to a device, and reads nothing from a chat's commands for this.

## What it keeps

In Claude Code's own plugin storage on your computer:

- each chat's last 10 finished tasks, for Recent tasks: which chat it was, the first line of your message as the task's name, when it ran, the model and effort, token use and share of your usage limit, the first few changed file names, check results, helpers, skills and connectors;
- which panel sections you opened or folded, and which chats you closed the panel in (for 30 days);
- how long commands usually take, to show progress: the text of up to 1,500 recent commands (passwords and keys masked) with each one's usual time;
- your last usage limits, so a new chat shows them right away;
- for chats that one chat starts (subchats): per chat, the subchats found in its transcript (name, start time, the app's last note about each) and how far it was read. These are dropped after two days. Their background jobs are kept only in memory, while the panel runs. For a subchat started in the cloud, the panel asks the app's own reader of your cloud sessions what it last did (every 2 minutes while it works, every 15 once its turn ended), through the app's connection, and keeps only its state and the first line of its last message, masked like commands.
- for Tools & devices, per chat: the devices adb listed (name, serial, how connected).

None of this is used to build a profile of you or to change how Claude behaves.

Recent tasks keeps only each chat's newest 10, and 200 in all; older ones are replaced. `/activity clear` deletes the current chat's. `/activity reset` clears the section choices. Uninstalling the plugin stops all of it.

Debug files are written only if you create a folder named `debug` inside the plugin folder yourself; without it, nothing else is written.

## Contact

Questions: [Issues](https://github.com/levipage/claude-activity-panel/issues). Security problems: see [SECURITY.md](SECURITY.md).
