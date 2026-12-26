# Activity panel: working on it

The mod lives in `activity-panel/` (the only folder the plugin installs). This file, `.claude/` and `tools/` are for working on the panel and never ship to people who install it.

## Visual language

Check every look change against this before any mockup, and say in the message which rules it follows and where it breaks one. Details are in `activity-panel/SPEC.md` (Colour, Type hierarchy, Rendering rules, Section headings).

- **Colour means status, and only status words carry it.** Blue #7DBDFF working or running (live). Sage #95AA98 done or fine. Amber #FFBE58 waiting on the person or needs a look. Red #FF8986 failed, stopped, cut off. Gray pending or finished.
- **Identity colours are for names only.** Main is apricot #D7AE8E; helpers take the ten muted colours in turn. Never use them for a state, and never a status colour for a name.
- **Text:** white #ECEBE8 for what matters now; secondary gray #A8A8A7 for sub-lines and details ("· Opus", "As of Claude's last reply"); finished rows dim to #969696. Sub-labels (Status, Changed) differ by weight, never by colour.
- **Section summaries** (right of a heading) are secondary gray. A summary takes a status colour only when the whole summary is the alert ("2 failed" red, "Changes after tests" amber); never colour a normal count, and never mix two colours in one summary.
- **Columns:** a row's state goes in the shared Status column (left-aligned, the same place as Working, Done, Running), and times in the time column after it. Keep state words short: the Status column widens for every section to fit the longest.
- **Type:** the app's font everywhere; monospace (Consolas) only for clocks, numbers, commands and paths. Four levels: status title, section headings (heading size, semibold), rows (body), sub-labels (body, semibold gray).
- **Marks:** no emoji, no dots or outlines around things, fold arrows ⯈ ⯆ only on sections that expand. One icon is allowed: the outline cloud after a cloud subchat's name, in secondary gray (the person's choice, 25 Dec 2026; "· Cloud" in the terminal). It is not a reason to add others.
- **New colours** need a reason and go into the palette in `hooks/register.tsx` and the list in `tests/style.test.tsx`; the style tests fail on any colour not listed.

## Mockups

- Draw mockups with the preview tool so existing sections look exactly as they do: `node D:/Claude/Skills/skills/mod-lessons/mod-preview/preview.js tools/preview/showcase.js 1180 [view ...]`. For a section that isn't built yet, render a scratch copy of the mod with a stub section; don't hand-draw the panel in HTML.
- Show the whole panel with the sections around the change open, so it can be compared.
- Open the result in Chrome and wait for an OK before touching the mod's code.

## Before calling a change done

Tests and reviews check the code against the same idea it was written from. Most bugs here have been that idea being wrong about what real chats do, so check against real chats too.

- **Replay real chats.** After changing anything that reads what a chat does (subchats, their notes and how a subchat recognises itself), run `node tools/replay/replay.js` (`--days N`, `--all`). Treat every miss it lists as a bug. When adding something new that reads chats, add a check for it to the replay in the same change.
- **Prefer what the app or a tool reports over reading commands.** Working out what a command does from its text (which device, which script) has no end of forms to chase and is never reliable; Devices tried it and dropped it. Show only what a reliable source says, and leave out what it doesn't.
- **Try it in one real chat** that uses the feature before asking to commit: look in `~/.claude/projects` for one, or use the chat the user named. Say what was checked in the real app and what wasn't.
- **Each chat loads the panel itself.** `/reload-plugins` reloads it only in the chat where it's typed, and a chat resumed after a restart starts with nothing in memory. Check that a feature still works after both.

## Fixing bugs

Use the `skills:fix-bug` skill. For this project:
- **Tests:** from `activity-panel/`, `claude plugin validate .` and `claude plugin test .`; then the replay above for anything
  that reads chats. A bug from a real chat gets a test in `tests/` and, if it's about reading chats, a check in the replay.
