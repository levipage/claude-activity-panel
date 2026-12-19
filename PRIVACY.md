# Privacy

The Claude Activity Panel is a plugin for Claude Code. It runs only on your computer.

## What leaves your computer

Nothing. The panel makes no network requests, calls no outside service, and has no analytics or tracking. The author never receives any of your data.

## What it reads

What Claude Code reports about the chat the panel is open in: the task you gave, Claude's plan, the tools it calls (commands and file paths), helpers it starts, token use and your usage limits. It uses these only to draw the panel. Passwords, tokens and keys that appear in commands are masked before they're shown or kept.

It also runs read-only `git` commands in the chat's folder to see which files changed, and when a chat starts it reads that chat's own transcript file (the last 64 MB at most, then only what's new) to find the subchats it started earlier. Only those subchats' names, start times and the app's short notes about them are taken from it.

Only after a chat has run adb (Android's device tool), it looks in the process list for adb's server (`Get-Process adb` in PowerShell, or `pgrep adb`) and runs that same adb's `track-devices -l` (or `devices -l` after each of the chat's adb commands, on an older adb; and `adb version`, only when the server's path can't be read), to list the phones, TVs and emulators connected to your computer. It never starts, stops or replaces adb's server, never runs other adb commands and sends nothing to a device. Which device a command worked on is read from that chat's own commands.

## What it keeps

In Claude Code's own plugin storage on your computer:

- each chat's last 10 finished tasks, for Recent tasks: which chat it was, the first line of your message as the task's name, when it ran, the model and effort, token use and share of your usage limit, the first few changed file names, check results, helpers, skills and connectors;
- which panel sections you opened or folded;
- how long commands usually take, to show progress;
- your last usage limits, so a new chat shows them right away;
- for chats that one chat starts (subchats): the opening of the instructions it gave each one, and each subchat's current state (its status, plan step, model, what it's doing or its last report line, token use), so the starting chat can show them; and, per chat, the subchats found in its transcript and how far it was read. These are dropped after two days.
- for Devices, only for the chat that used adb: the devices adb listed (name, serial, how connected) and the last command that chat ran on each.

None of this is used to build a profile of you or to change how Claude behaves.

Recent tasks keeps only each chat's newest 10, and 200 in all; older ones are replaced. `/activity clear` deletes the current chat's. `/activity reset` clears the section choices. Uninstalling the plugin stops all of it.

Debug files are written only if you create a folder named `debug` inside the plugin folder yourself; without it, nothing else is written.

## Contact

Questions: [Issues](https://github.com/levipage/claude-activity-panel/issues). Security problems: see [SECURITY.md](SECURITY.md).
