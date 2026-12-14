# Privacy

The Claude Activity Panel is a plugin for Claude Code. It runs only on your computer.

## What leaves your computer

Nothing. The panel makes no network requests, calls no outside service, and has no analytics or tracking. The author never receives any of your data.

## What it reads

What Claude Code reports about the chat the panel is open in: the task you gave, Claude's plan, the tools it calls (commands and file paths), helpers it starts, token use and your usage limits. It uses these only to draw the panel. Passwords, tokens and keys that appear in commands are masked before they're shown or kept.

It also runs read-only `git` commands in the chat's folder to see which files changed.

## What it keeps

In Claude Code's own plugin storage on your computer:

- your last 10 finished tasks, for Recent tasks: the first line of your message as the task's name, when it ran, the model and effort, token use and share of your usage limit, the first few changed file names, check results, helpers, skills and connectors;
- which panel sections you opened or folded;
- how long commands usually take, to show progress;
- your last usage limits, so a new chat shows them right away;
- for chats that one chat starts (subchats): the opening of the instructions it gave each one, and each subchat's current state (its status, plan step, model, what it's doing or its last report line, token use), so the starting chat can show them. These are dropped after two days.

None of this is used to build a profile of you or to change how Claude behaves.

Recent tasks keeps only the newest 10; older ones are replaced. `/activity clear` deletes them all. `/activity reset` clears the section choices. Uninstalling the plugin stops all of it.

Debug files are written only if you create a folder named `debug` inside the plugin folder yourself; without it, nothing else is written.

## Contact

Questions: [Issues](https://github.com/levipage/claude-activity-panel/issues). Security problems: see [SECURITY.md](SECURITY.md).
