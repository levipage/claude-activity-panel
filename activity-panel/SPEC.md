# Activity panel: spec

Source of truth: the Working / Done / Idle reference renderings and implementation brief
(from the ChatGPT redesign).

## Priorities

1. Does anything require my attention?
2. How far along is the task?
3. What are the agents doing?
4. Failing checks (Verification).
5. Files and commands.
6. Session and account usage.

## Layout, top to bottom

| Region | Content |
|---|---|
| Header | Title-size status: Working (blue) · Compacting (blue) · N approval(s) needed / N question(s) need answering / N requests need you (amber) · Running in background (blue) · ✓ Done (sage) · Idle (gray). Right: "m:ss elapsed" (subdued monospace) while running and when done (until the last helper or background job ended, if later than Main's reply), or what is still going ("1 agent · 1 command") and the task's clock, still ticking, while running in background. Idle adds "No task running". |
| Request boxes | Borderless, a shade lighter than the panel. Agent (identity colour), "Step N · Waiting m:ss", the request; a right-aligned primary button (Review / Answer / Go to it). |
| Title | Task title on its own line under the header, regular weight, up to 2 lines. Done: an outcome line (files changed), then a usage line; none for a compaction. |
| Task plan | Header: "N of M complete · ~a–b min left" and a blue progress bar from completed steps. **Single-agent** (only Main): step descriptions with a status + time group; no numbers, headings or Agent column. **Multi-agent** (any helper has joined this task; stays until the next task): headings Agent step · Status ("Agent step": the labels name the agents, the rows their steps; was "Step"), and above each run of steps by the same agents one label naming them (no Agent column: beside it most steps wrapped, and long names were cut off). Steps are one line with "…", except the step at work, which may wrap to two (other fields align with its first line). Status is as wide as the longest status word shown in the plan, Agents, Subchats and Background together (they share it), plus three cells; the time area likewise is as wide as the longest time shown in any of the four, so every status and every time sits in one column down the panel. Under the steps, "N actions outside the plan" is an italic gray note, a little apart from the last step (a note on the plan, not one more step); not clickable. An issue shows inline as "Done · N issue" (only the issue part red); the Status column widens only while some step has one. |
| Agents | Stacked entries, 2 lines. Line 1: Name · Assignment · Model (trimmed with "…" if long, the model first) left; the name is always the one the project gave the agent type, never renamed by the panel (people who want other names ask Claude for them); the assignment is the job Claude gave this instance, which tells agents of one type apart; status (the plan's status width) and the duration (subdued monospace, right-aligned in the time column the plan, Subchats and Background share, as wide as the longest time in any of them): live while working, total runtime while waiting, final when done; no "elapsed" or "Finished in". Line 2: the live action, from the agent's recorded tool calls: one still running in the present ("Reading RemoteMessage.cs", "Running npm test", "Searching for …"), else the last action in gray ("Read …"); never a guess: a helper with none reads "No actions yet", and A helper that finished normally shows instead the first meaningful line of its report (see "Finished helpers' reports"). Main follows the same rule (between commands, the last action in gray ("…")); only before its first action does it show its current step, or the task's title without a plan. Falling back to the step or title between commands made the line flip on every command. Helpers' actions keep being recorded after Main's reply ends. Trimmed with "…"; it runs under the status and time, up to the agent's token count (the room the timeline bars used). No estimates under Agents: the only estimate is the Task plan's, for the whole task (Main's would repeat it, and a helper's from past runs of that agent is only a guess). Time spent waiting on the person stays in the request box. Folded only while it repeats the plan (Main alone, with a plan); otherwise open. See Defaults. |
| Verification | Between Agents and Files. From the commands seen: tests, type checks, builds, lint (by the command), passed or failed (by the result), with counts only where the output states them ("63 tests passed"; else "Tests passed"). Summary: "Tests running"; "2 tests failed" (red, open); code edited after the latest passing run: "Changed since tests" (gray, folded) while working, "Changes after tests" (amber, open) once done, with the files and a Show changes button (opens Files); "63 tests passed" (sage, folded); code changed with no run seen: "No verification observed" (folded). Hidden when nothing ran and no code changed (docs and pictures aren't code). A later passing run makes it fresh again. The fold is kept per situation (verification / verification-alert). |
| Files | Changed files (middle-trimmed paths, +green −red), then the files only read. |
| All actions | Subdued monospace; type mark, label, duration, result (✓ / ✗ / "fixed" in gray). |
| Recent tasks | One line per task: a small ▸ (▾ open; rows sit a level below the sections' ⯈ ⯆), the title (no mark on a normal task: a ✓ on every row said nothing; a reply that failed, an error or a refusal, reads "✗ title" all in red, as All actions marks a failure; a task the person stopped gets no mark), its tokens and its duration, in fixed columns. Only this chat's own tasks, its last 10 (a subchat is a chat of its own and lists its own); `/activity clear` empties this chat's. Opened: details under the title (see "Recent tasks details"). The section's open/folded choice is remembered (each chat keeps its own; new chats start with the latest); which rows are open is not. |
| Footer | Divider (1 px, #404040); settings (model · effort · mode, #929292); three equal metric columns (Context, 5-hour, Weekly), 4 cells apart (3, then 2, when narrow). Context always shows: 0% with an empty meter and no token line until the engine first reports it (after a chat's first response), in the band too; a new chat showed no Context at all, which read as missing (the person, 24 Dec 2026). Each column is a third of the footer even when fewer are reported (Context alone, or Context and Spend), so a percentage stays beside its label. A spending cap (the engine's `spend_limit`, reported by a Claude gateway as a percentage only, past 100 once exceeded) shows as "Spend" with its reset. Room for two limits: normally 5-hour then Weekly. Beside the windows (extra usage on a subscription) Spend shows only while it is being drawn on, once a window is at 100%: that window, then Spend (Weekly when both are full, as the 5-hour reset alone wouldn't help). With no window at all (a gateway account), Spend alone. With no limit at all, the finished task's outcome line shows its estimated cost ("~$0.13"). "Balanced Blue", two rows per metric: label (#D0D0D0, regular) left, and right the percentage (#CCCCCC, regular, body size, never wraps) with a miniature meter one cell after it; then details (footnote size, #979797): for a limit, "Resets in 2h 6m" (rounded up, never "0m"); once its reset time has passed, the window reads as reset, 0% with an empty meter and "Reset at 3:00 PM" ("Reset Mon 3:00 PM" on an earlier day), until the next response reports the new window (limits come only with responses). A window a response leaves out before its reset time no longer applies (a plan change dropped it, as Ultra has no 5-hour window) and goes from the footer. One kept at 0% after its reset goes too once a whole window length (5 hours, or a week) has passed since its reset with no report of it. The limits are the account's, and the app reports none until a chat's first reply, so the last figures any chat saw are kept in the store: a chat that opens shows them (Context alone otherwise), and a report keeps any limit it leaves out (the app leaves out a 5-hour window with nothing in it, which then shows 0% from its passed reset rather than vanishing). A report of only a spending cap drops kept 5-hour and Weekly figures, and one of only those windows drops a kept spending cap, so switching accounts doesn't leave the old account's limits behind. Every chat saves the figures each reply brings, so the shared copy is the latest report any chat had; its version goes up with every save, and every chat reads it every 20 seconds and takes it once the version moved (seen: 9% in one chat beside 14% in another, jumping to 16% only when that chat was sent a message). The version decides, not the time each figure carries (`at`), as chats on an older panel save figures with no time (seen: reloaded BJJ chats kept 5% beside a shared 28%). A shared figure older than this chat's own, by their times where both have one, doesn't replace it. The engine's figures carry no time: they count as of this chat's last response since the panel loaded, or as new once they differ from what the engine held when the panel loaded; until then (a reload, a chat just opened) they are of unknown age, replace no figure shown and are never saved, so a reloading chat neither shows nor saves its old figure over the shared one. (So after a plan or account change, a chat that opens shows the old figures until its first reply.) A task's share of the 5-hour limit is measured only from figures reported during it, never from saved ones. The panel redraws once a minute outside a task, and at once when a reset passes. Miniature meter: SVG, 32 × 12 px, rounded track (#424242, radius 4) with a 2 px inset fill up to 28 × 8 (radius 2, #6A94C1), at least 2 px above 0%; never stretched; left out when a column is under 16 cells. Terminal (no SVG): a 4-cell text meter. Claude's own two ranges (its usage meters' "warning" and "critical"): under 75% neutral · 75–89% soft orange #D9A75A · 90% and up red #FF8986, the percentage and the meter's fill alike (a blue fill beside an orange figure didn't go together). Each metric on its own. The status bar's Context uses the same colours. |

## Status bar (above the message box)

Three groups, about 2 cells apart inside and 4 between (2 when narrow):
`[Status  Elapsed]    [Step n/m  Description…]    [Context n%  Panel]`

- **Status:** Working (blue) · "1 approval needed" and so on (amber) · ✓ Done (sage). Clicking it opens the panel, like Panel.
- **Description:** the current step. When a request is waiting, the description is left out. Done shows "N files changed".
- **Context:** gray under 75%, amber 75–89%, red from 90%. Earlier than the footer on purpose; this is the glance surface.
- **Narrow:** under 60 cells the description goes; under 44 the step progress goes. Status, Context and Panel always stay.

## Finished work

Done steps and agents recede: text #969696, Done #95AA98, identity colours softened (lightness ×0.90, chroma ×0.72 in OKLCH; e.g. lavender #A399B8). Main's orange softens the same way (#D7AE8E to #B69982). (Tried and dropped: Main white, then gray once finished; no gray both balanced with the finished helpers, lightness 70, and stood apart from the #969696 step text below it, so Main took a colour.) Active, waiting and failed items keep full strength. A clock still running is white (#ECEBE8): the plan's step at work, Agents, Subchats, Background, Verification, a request's waiting time and the elapsed time at the top; a finished time is gray (#A8A8A7). All actions keeps its blue running row; the status bar keeps its own quieter colours.

## Defaults by state

|              | Working   | Done      | Idle     |
|--------------|-----------|-----------|----------|
| Task plan    | open      | folded    | hidden   |
| Agents       | open unless it repeats the plan | open unless it repeats the plan | hidden |
| Files        | folded    | open      | hidden   |
| Tools & devices | folded | folded | hidden |
| All actions  | folded    | folded    | hidden   |
| Recent tasks | folded    | folded    | folded   |
| Footer       | shown     | shown     | shown    |

Agents, working or done: folded only while it repeats the plan, that is Main worked alone and there is a plan. Open whenever it shows something the plan doesn't: a helper took part (running or finished), a reply was cut off, or there is no plan (a question, a single-agent job), where Agents is the only place the work shows. It follows who took part, not who is still running, so it doesn't fold when the last helper finishes. The person's fold is saved per situation (`agents-solo` while it repeats the plan, `agents-shown` otherwise), so folding it as a repeat never hides a running helper or plan-less work. The older single `agents` choice is no longer read.

Recent tasks shows in every state, last, with one open/folded choice for all three (folded until opened): hiding it while working made it come and go with every message.

Recent tasks and typical command durations are shared the same way: this chat's new entry is merged into what the store holds now, never its whole copy written back. The store keeps up to 10 tasks per chat (200 in all, the oldest going first); each chat shows only its own, and the others' are there to tell when another chat's task overlapped (the "~" on a 5-hour share). A task saved before tasks recorded their chat shows in none.

Fold choices belong to each chat: a click changes only that chat, and nothing another chat does changes it while it runs. Each click is also saved to the store, one section at a time (read it, change that one section, write it back; saving a chat's whole set would undo newer choices saved by other chats). A new chat reads them once at start, so it opens with the latest choice for each section, possibly from different chats. A save that fails only means later chats don't start with that choice. `/activity reset` clears this chat's choices and the saved ones; other open chats keep theirs. `/activity clear` empties this chat's Recent tasks, in the store and here; other chats' tasks stay. Only the choices go in the store: filters and "show earlier" are each chat's own. (Until Dec 2026 chats also read the choices back from each other every few seconds; the races that made clicks look ignored or come undone led to dropping that.)

Open and closed choices are stored as the person's own choice (open or closed) and always win over defaults. They last across tasks, demo runs and sessions, until the person clicks again; defaults apply only to sections never opened or folded. `/activity reset` forgets every choice, so all sections follow their defaults again.

## Plan steps at the end of a reply

- The plan is Main's task list only: a helper's own TodoWrite or update_plan is left out.
- A new task keeps the session's effort and permission mode (reported by the prompt's hook just before it), so the footer's settings line doesn't lose them on a reply without tool calls. Recent tasks keeps a task only for its own work (actions, or helpers started during it), not for helpers carried over from an earlier plan.

- The model leaves its last plan step "in progress" and the app ticks it off when the reply ends; no tool call reports that. So when Main's reply ends normally (`reason` answer), any step still in progress is marked done. A reply that was stopped, or ended on an API error or a refusal, leaves its steps as they were: each step it left in progress reads "Stopped" (gray, no highlight), its time frozen at the reply's end.
- Steps Claude never started read "Not reported" (gray) once its reply ended normally and nothing started in the plan is still at work: Claude may have done them without marking them (seen: a reply did steps 2 and 3, sent no update, and ended), or not at all, and nothing tells which. "Pending" there read as work still coming. While working, and after a person's Stop, an error or a refusal, they stay Pending. The status column widens to fit while any step reads it, and the Agents, Subchats and Background columns widen with it.
- An API error or a refusal is not Done: the header and status bar read "Stopped (error)" / "Stopped (refused)" in red, and Recent tasks shows ✗. (A person's Stop still reads ✓ Done.)
- A turn from an automated message (a helper's `<task-notification>`, a subchat's note, …) after the task ended is not a new task, but Main is at work: the task it follows opens again. The header and Main read Working, Main's line is its live action, and its actions are recorded; when the turn ends the task is Done again, as any reply. Who started the turn doesn't show: Claude at work looks the same either way. (Not a compaction: that keeps its own title and time.) Steps a stopped or failed reply left stay Stopped through it: only steps started in that turn are ticked off when it ends, and a failed task stays ✗ in Recent tasks. A subchat publishes the same work-only time.
- Its time is work only: the gap between the task's work ending and that turn (none while a helper or background job still ran) is left out of the header, Main's row, the status bar and Recent tasks (`idleMs`).
- After a compaction such a turn starts a task titled "Continuing" (the compaction keeps its own title and time), so Main is still seen at work. With no task yet, or demo data, it is left out (the app sends such notes on its own, e.g. as mods load).
- A slash command the person types (a skill's, `/compact`) reaches the turn in the app's tags (`<command-message>`, `<command-name>`, `<command-args>`) but is the person's message: it starts a task titled by the command and its arguments ("/code-review high"), never reopens the last one.
- A backstop for an end that never arrived (a reload mid-turn, a Stop during a compaction): when the app reports the session idle (`session.state`; no turn and no background agent) for 5 seconds while a task is open, the task is closed as stopped (its steps aren't claimed done), so it doesn't read Working for good or take in the next message. A load checks the session's state at once, as it starts idle without saying so. Any turn or model request clears the idle mark.
- A whole new list (update_plan items, TodoWrite) is matched to the old one by step title: helpers, held steps, actions and step times follow their step when steps are inserted, dropped or moved.
- Except a step with a helper started in it still running: it stays Working (held) and is marked done when its last helper finishes. A held step isn't Main's: Main's current step, advance and start leave it out.

## The plan follows the work

- Claude makes a plan per request that does real work (edits files or runs more than one command), not per message; a question gets none. So a new message does not by itself end the plan.
- When a new message starts a task while a helper started in one of the last plan's steps is still running, the new task keeps that plan, its helper links and those helpers. The title is the new message; Main's line shows the new message, not the held step.
- The next whole plan Claude sends (update_plan items, or TodoWrite) replaces the carried one: its helper links and held steps go; helpers still running stay listed under Agents.
- Once nothing from the plan is running, the next message without a plan shows none. Background commands don't keep a plan: which plan started one isn't reported, and a server left running would keep an old plan up for good.

## Which agents are listed

- The task's own helpers, plus any helper still running from an earlier message (a background agent outlives the message that started it). Helpers that finished before the task began are left out.
- Agents are polled every 2 s while one runs, every 5 s otherwise (also after Main's reply ends), and once at session start, so agents already running are found right after a reload.
- **Background** section, under Agents (and Subchats, when there are any), above Tools & devices: shell commands, monitors and workflows still in flight, as the engine reports them at the end of each of Main's replies (`classic.Stop`'s `background_tasks`; subagents left out, Agents shows them). Labelled "As of Claude's last reply", since that is the only time the list is reported; carried over to the next task. Open by default while any. A job an earlier task left running (a dev server) stays listed but doesn't keep the new task "Running in background" or add to its time (`bgCarried`); only the task's own jobs do.
- **Running in background** (blue) is a state of its own, between Working and Done: Main has replied (the person can keep chatting) but helper agents or background commands it started are still going. Header: "Running in background" with what is going on its right ("1 agent · 1 command"), then the task's clock, still ticking (white, as every running clock); status bar: "Running in background" with the same clock ticking, then the same counts. The task runs from the person's message until the last helper or background job it started ends: once all have, ✓ Done, and the header's and status bar's time stop at that end, not at Main's reply. (Before, both showed only Main's finished reply, which said nothing about the work still going.)
- An agent's own `waiting` status means held on background work it owns (or a plan's approval, or an agent it called), not on the person: it shows as Working and never makes a request box. Requests for the person come only from `session.state` (permission prompts, questions).
- Main's reply ending does not mark helpers done. While any helper is still working or waiting, the mod keeps polling (every 2 s) after the reply ends, and marks each done when it really finishes.

## Agents and steps (no guessing)

- A helper's step is the plan step Main was on when it started the helper (the step its Agent call was recorded in).
- Main's step is the current step.
- The plan's labels: above the first of each run of steps by the same agents (the helpers started in that step, finished ones too; else Main, as the plan is Main's own list), semibold like names in Agents. The steps under a label sit two cells in from it, so the label reads as the heading of its steps (the step text gives up those two cells before its "…"). Tried and dropped: faint lines above and below each label (busy with several labels), and no label when one agent did every step (the plan would look different depending on who did the work). The helpers by name, each in its colour (softened once finished); helpers sharing a name as one entry, "3 Explore", in the first one's colour ("Explore, Explore" said nothing); up to two entries, then "+N more" for the helpers left. Commas and "+N more" in the secondary gray (#A8A8A7), as "· Opus" after a name in Agents. A label ends at the Status column with "…" in the colour and weight of the last name shown (the one it cuts); "+N more" stays. Main's label is its orange while one of its steps is at work, else the softened orange, before its steps start too (who did it doesn't change; Pending and the gray step text say it hasn't started). A run's label sits inside its first step's row, so it shares that row's highlight.
- When a request is waiting from Main or a helper of the current step, that step reads "Waiting".

## Colour

- **Status:** amber waiting, blue working, sage done, red failed, gray pending.
- **Identity:** colours of equal lightness and chroma (OKLCH L 78%, C 0.065, about 30° apart; 8.5–9.1:1 on #191919). Main is apricot #D7AE8E. Helpers take ten, in this order, which puts contrasting hues next to each other: teal #89C6B9, dusty rose #DBA7B6, steel blue #92BEDD, sand #C7B688, lavender #BDAFDB, seafoam #9AC4A2, cyan #86C3CE, orchid #D0A9CB, pistachio #B2BE8F, periwinkle #A7B6E2. Each helper instance (by id, never by name: same-named agents differ) takes the next as it joins and keeps it for the whole task, whatever its status, order or section; none repeats before all ten are used, then they cycle. A new task starts again at the first; helpers carried over with a plan keep theirs. The same colour is used in Agents, the plan's labels, request boxes, Files' "Edited by" and Tools & devices. Subchats' names are white (gray once ended); background jobs in the text colour. Tried and dropped: soft coral #DEA89F as a helper colour (it read as Main's orange); colouring by kind, every agent orange and every subchat lavender (the helpers lost their personality, and the panel looked too colourful). Status colours (Working #7DBDFF, Waiting #FFBE58, Failed #FF8986, Done #95AA98) are separate.
- **Section summaries:** the summary right of a heading is secondary gray. It takes a status colour only when the whole summary is the alert (Verification's "2 failed" red, "Changes after tests" amber); a normal count is never coloured, and one summary never mixes two colours.
- **Theme:** the colours are the dark-theme reference values, as hex.

## Rendering rules

- Widths are character cells. The desktop font is proportional and bold is wider, so columns get slack.
- No double-width emoji, no oversized dots. Arrows ⯈ ⯆ (▸ ▾ in the terminal) only on sections that expand: solid, even triangles like the mockup's, a size up from ▸ ▾ (too small) and ⏵ ⏷ (thin); ▶ ▼ were as tall as the heading's capitals. Commands in All actions start with a prompt sign `λ` (as in Cmder), not `>`, which read as one more fold arrow.
- Monospace only for clocks, numbers, commands and paths.
- Live clocks are their own small components, so the panel doesn't redraw every second.
- Narrow: the plan's steps and labels end in "…" sooner; status and time keep their place.

## Which messages start a task

- Every message the person sends starts a new task, typed or not: a message with only an image (a screenshot) reaches `turn.start` with no text, as a continuation does, so `prompt.submit` (attachments, no text, no command, not mid-turn) marks it. Its title is "Sent an image" ("Sent N images"). A continuation with no message still doesn't start one.
- Messages the app or a background job sends start with one of its own tags (`<task-notification>`, `<system-reminder>`, `<local-command-…>`, `<agent-message>`, `<…-event>`…) and are not tasks; only those tags count, so a typed message starting with something tag-like ("<Button> looks wrong") is a task. A screenshot-only message counts only for the turn that follows it within 10 s. Pasted text arrives wrapped in `<pasted_content>`, but it is the person's own message: it starts a task, titled by the paste's first line (without the wrapper or a leading "#").
- The app also puts notes of its own, in `<system-reminder>` blocks, before the person's message: in a chat with no folder ("The user started this session without choosing a project folder…"), after they started a suggested task, after a move. What follows those blocks is the person's message and titles the task; the app's own messages hold nothing after them, or another tag of the app's. A picture the person sent makes the message theirs whatever notes come with it. (Until Dec 2026 any message starting with a tag was the app's: 37 of the person's messages in 14 days showed no task, a no-folder chat read Idle while working.) The replay checks every message the app marks as typed by the person (`origin.kind` human) and every task notification.

## Compaction

- `session.compact` (main conversation; not `precompute`) is timed by the mod itself: from when it starts to when it ends, however long the summary takes. A turn ending meanwhile does not finish it; the /compact prompt arriving just after it does not start a new task.
- Between tasks (or /compact) it is a task of its own: "Compacting conversation", then "Conversation compacted". Mid-task (automatic) the task keeps running; the status reads Compacting meanwhile.
- Afterwards Context shows the compacted size (`tokensAfter`, else a free local estimate). The engine keeps reporting the old figure until the next model request, so readings near the pre-compaction size are ignored until then.

## Section headings

- Heading-size, semibold labels. The small gray ⯈/⯆ before each is the button (the desktop draws a Button natively and ignores text size inside it, so the label sits beside it as plain heading-size text).
- Every bar (plan progress, footer meters) is sized by percentage. Desktop/phones: two Boxes, fill and track, each 0.15 of a row tall (about 3 px; xs was about 6 px, too thick), with an xs gap above and below; a run of ━ there is redrawn in the app's own colour, so its colour never showed. Terminal: a run of ━ clipped to each share.
- Footer percentages: body size, regular weight.

## Type hierarchy

- Four levels, each a step down: the status title (title size, semibold, status colour); section headings (heading size, semibold); rows within a section, agent names included (body size; an agent's name semibold in its colour); sub-labels (body size, semibold gray: the plan's Step / Agent / Status, Files' Changed / Read only, the Recent tasks detail labels).
- Agent names were heading size, the same as section headings, so the Agents section read as a stack of headings.
- Sub-labels are set apart by weight, never by a colour of their own: a coloured label reads as a status or an agent (a lavender "Changed" was close to helper colour lavender #BDAFDB).
- In the plan, the agent labels keep their identity colours (softened once finished); the steps under them carry the state: receded when done, gray when pending, bright only at work.
- Tried and dropped: a darker gray for finished and pending work (#7A7A7A, 4.1:1 on the panel, below the 4.5:1 normal text needs; a gray that passes is too close to today's to show). Pending steps stay readable: they are what comes next.

## Task plan rows (final)

- No blank rows between steps (spacing is whole rows only; a full blank row is too loose).
- A step that is Working (not Waiting) gets a #222222 row background, across description (both lines), agent, status and time. Every row has paddingX 1 and marginX -1, so the highlight reaches one cell past the text on each side and no column moves. No vertical padding, border or other row backgrounds.
- Agent, status and time stay body size (as in the Option B reference): footnote size would sit top-aligned beside body text, not on its baseline.
- Bars stay thin (one glyph line); accepted. Task plan: the blue progress bar sits directly under its heading, then a blank line. It stays once the task is done: full when every step was completed, part-filled when the task stopped partway (hidden after the reply, it seemed to come and go, and a finished task is when the panel is most often looked at). Status and time are pinned to the right edge, time right-aligned.

## Opening and closing the panel

- The Activity pane is the mod's own pane; the desktop app decides where it sits. It does not replace or change the app's session sidebar (Environment, Context, Connectors, Changes, Background tasks); a mod cannot edit that sidebar.
- Opened at session start, unless the person closed it last time (remembered either way).
- Closed by the ✕ on the app's own tab; the panel has no close control of its own.
- The status bar ends with a panel icon ◨ after Context. It only opens the panel (or brings it forward), never closes it: closing is the tab's ✕, after which the app shows its session sidebar; a close made by the mod leaves the app's tab chooser instead. Full strength while open, dim while closed. Clicking the status text also opens it, as does /activity.

## Extra vertical room (desktop)

- Spacing is whole rows only. Tried: a zero-width character at a larger size inside a line (plan rows) and alone (status bar); neither grew anything: the desktop fixes each line's height, and a zero-width character is dropped.
- Task plan rows: no spacer. Tried a heading-size blank as its own Text: rows did not grow (heading's line height matches body's there), and its width shifted the columns off the headings.
- Status bar: the app's own height, no strut. Until Claude Code 2.1.345 a title-size non-breaking space as its own Text made the bar taller; from that version the app's bar is taller by itself and the strut made it too tall, so it was removed (Dec 14, 2026). If a later version shrinks the bar again, put it back at the end of the stretching middle group (its own gap cancelled with a negative margin), not at the far right: there its width, with a one-cell padding after the icon, made the right gap about 36 px against the left's 20. No padding of the mod's own at either end; the status and the icon are both native buttons, so the gaps match. (A zero-width character is dropped as empty; a blank inside a line does nothing.)

## Opening the pane

- Opened at session start only when a surface is attached ($.session.surfaces()); otherwise when one attaches (session.attach). Avoids the ui.open no-surface notice after a reload.

## Demo


- /activity-demo shows sample data exactly as a real task looks: no banner, no Exit control, no "(demo)" in the title. Running /activity-demo again, or starting a task, clears it.

## Spacing steps (desktop)

- Box spacing also takes steps (xs, sm, md, lg, xl), which the desktop draws at its own finer scale; the terminal draws xs/sm down as 0. So sub-row spacing is possible on the desktop. Task plan rows use rowGap xs.
- Status column width: "Working" + 2 (no "Done · N issue" marker).

## Changed files

- The baseline is tied to its task (its start time) and taken in the background, so the turn's first request doesn't wait on git; checks of that task wait for it. A compaction or a newer task never compares against an older task's baseline. At a reply's end, git is checked after the reply (it no longer holds it), and the finished task and its Recent entry take the count.
- `git status` runs with `--no-optional-locks`, so it never takes the index lock beside Claude's own git commands.
- Every git call runs with `-c core.fsmonitor=false`, and `hash-object` with `--no-filters`: a repository's own config (a cloned one) can name programs for status (fsmonitor) and hashing (clean filters) to run. The hashes only compare with each other, so files are hashed as they are.

- In a Git repository, a task's changed files come from Git: each changed file's content hash at the task's start vs. at its end (and every 15 s while it runs). Any file changed by any means counts; files already changed before the task count only if they change again. Files found only by Git show no line counts. A file changed before the task and clean at its end was committed (or restored): it counts only if its content differs from the start's, so a commit alone changes nothing.
- Outside a repository: files changed by the edit tools (Edit, Write, MultiEdit, NotebookEdit), with line counts.
- A zero line count is left out: a new file shows "+38", not "+38 −0", and a file with lines only removed shows just "−5". The two columns keep their place, so the counts still line up.
- Task plan rows: rowGap 0.2 of a row (xs came out about 10 px, too loose).
- Options: /activity-demo (several agents, one waiting on you), /activity-demo single (Main alone, at work), /activity-demo done (a finished task). With no option while the demo shows, it clears; an option always shows that view.

## Debug file

- Only when a `debug` folder exists inside the mod's folder (`CLAUDE_PLUGIN_ROOT`, looked up again at each session start). The folder is ignored by Git, so a copy installed from GitHub never writes anything.
- One file per chat, `debug/<session id>.json` (the session id is the transcript file's name), rewritten when its content changes, at most every 5 s (at once after each reply):
  - `raw.agents`: what `$.agent.list()` reported (id, name, type, kind, status, taskStatus, startTime, description).
  - `raw.background`: `classic.Stop`'s `background_tasks` (id, type, status, description).
  - `raw.state`: the last `session.state`.
  - `shown`: what the panel made of it (agents and their status, background, requests).
- Masked like the panel. Read it when the panel looks wrong, and turn a real case into a test.

## Failures and masking

- A later success fixes an earlier failure only for the same thing: the whole command (its `cd` included) or the file's full path. The labels still show the short forms.
- Masking: known key formats, `Authorization:` headers, `name=value` / `name: value` / JSON `"name": "value"` with a secret-ish name, and `--password`/`--token`/`--api-key`/`--secret` options. Ordinary text is left alone: `mkdir -p`, `ssh -p 22`, `docker run -p 80:80`, `max_tokens: 4096`, "basic validation", "token breakdown".

## Agents (more)

- An agent the engine stops listing while last seen at work has finished (teammates are dropped as they end): it is marked done, so its held step is released and the task can read Done.
- A failed or killed agent reads Failed, whatever its loop status last said.
- A helper that asks for approval after Main's reply ended shows as a request ("1 approval needed", amber), named when only one helper is at work.
- A usage-limit warning (80%, 95%) is given once per session, not again with each message.

## Files (more)

- Files leaves out temporary files (the system's temp folder, e.g. scratch scripts); other files outside the project are the task's work and stay, by full path.
- Each path's folder is gray and its file name is in the text colour, so the names scan down the list. The headings "Changed" and "Read only" are semibold gray, like every sub-label (see Type hierarchy): their weight keeps them apart from the gray folders below them. Tried and dropped: lavender headings (#B8B2D0, shipped briefly; close to a helper's identity colour, and the only coloured sub-label), pale blue folders with gray headings (shipped briefly), white headings (they read like another file row), gray folders with bold names, blue names (blue means Working/Running), files grouped under folder lines (odd to read), name first with folder after, and slate, sand, teal and lavender folders.

## Failed commands (no Unresolved list)

- A failed command shows in All actions only: its ✗ and label red until the same command (or an edit of the same file) succeeds, then gray "fixed"; " · failed 3×" after it when it failed several times in a row. No Unresolved section, no count in the header, the status bar or the outcome line, no "Done · N issue" on plan steps, no unresolved line in Recent tasks details, no toast after repeated failures.
- Why: most failed commands are Claude finding its way (a tool not installed, a search with no match, a path that didn't exist); it works around them, and listing each in red as "unresolved" asked the person to act on things they couldn't act on, until the red meant nothing. When a failure matters, Claude says so in its reply. The panel can't tell which do: a repeat is only known for the exact same command (`python`, then `python3`, then `py` are three commands), and some commands report an error on an ordinary result.
- What stays red: a check (tests, build, type check, lint) whose last run failed, in Verification and the header ("Lint failed"): the one failure the panel can confirm on its own, and one Claude's reply doesn't always mention.

## Verification (more)

- What a command checks is read from the command whenever the panel draws, so every recorded run counts; counts still come only from its output.
- A failed check outranks a running one in the summary ("Lint failed" while tests run).
- "Changes after tests" (amber) waits until every helper has stopped too; while one is still at work it stays "Changed since tests" (gray).
- A check sent to the background (its result reads "Command running in background with ID …") has no result yet: its row says "in background" with no time, it never counts as a pass or failure, and with nothing else seen the summary reads "Tests in background".
- A row names the part of a chained command that ran the check: "grep … ; npm test" shows "Tests · npm test", not the grep.
- Only the parts of a command that run count: text in quotes and heredoc bodies is data, so a script or commit message mentioning "npm run lint" is no Lint run (one showed up as "Lint · passed"). A shell started with -c, -Command or /c runs what is in its quotes, so that still counts.

## Agents (approvals)

- A command is recorded as soon as Claude asks to run it. While the person's approval for that agent is pending, its line reads "Awaiting approval for git diff main", not "Running …".
- A changed file that two or more agents edited (by instance, from their recorded edits; never guessed from the file itself) gets a gray line under it: "Edited by Main and Reviewer", each name in its identity colour (softened once finished), Main's orange included. One agent alone adds nothing. Not a conflict or failure, and no notification. Worktrees have their own paths, so they stay apart.
- Not built (decided against): recently changed files highlighted for 30 s, completion notifications, "Mark reviewed", and scope warnings. The Agents section's live line already shows what was just changed; the app already notifies when a job finishes; review and scope are better served by the app's diff view and permission rules.

## Agents (held, unnamed) and Background labels

- An agent the engine reports waiting (held on background work it started, its own task done) still reads Working; its second line says "Waiting on work it started" when no action of its runs, not "No actions yet".
- A helper's last action is remembered across tasks (a task's own action list starts empty), so one still at work from an earlier message shows the last action in gray ("…").
- An agent with no name of its own and no telling type takes its whole assignment as its name (the width trims it), and line 1 doesn't repeat it.
- Background rows show a command without its leading `cd …&&`, as All actions does.
- In every command shown (All actions, an agent's action line, Background), a path in the system's temp folder reads as `…/Temp/` and its file name (`node "…/Temp/sim.js"`), so the line shows what runs rather than a long scratch folder. Shortened as the panel draws, so commands recorded earlier read short too; what is stored, and the key that tells commands apart, keep the whole path.
- Background rows have the Agents' status and time columns. The time runs from the command that sent the job to the background (its result "Command running in background with ID: X" gives the job's id) until the app's `<task-notification>` for that id: then the row reads Done (sage), Failed or Stopped (red), with the fixed duration and the label gray, until the next reply's list drops it. A job the panel didn't see start (an earlier chat, or before a reload) has no time, never a guessed one. Times are kept per job id (`bgTimes`), carried over like the list, and dropped with the job.

## Long lists and fold clicks

- Long lists start short: Changed shows 10 files, Read only 5, then a plain "Show N more" button (the style of "Show earlier"); open, it reads "Show fewer". Never "Show 1 more": one extra row is just shown. Kept per task, like "Show earlier" (a new task starts short). All actions already shows its last 8 with "Show N earlier", and Agents folds finished helpers past 3.
- A click on a section's arrow redraws at once and is saved to the store afterwards. Waiting for the store first made clicks feel ignored while it was slow. Chats no longer read choices back from each other while running, so nothing can undo a click.
- Checked in the panel preview (`tools/preview/config.js`, view `long`).

## Finished helpers' reports

- When a helper finishes normally, its second line shows the first meaningful line of its report (the turn's `answer`: for a helper that hands its report back, the report itself), in place of the last action in gray ("…"). No "Result:" label, one line, "…" when long. (Its colour is the finished agent's, see below; it was once #B4B4B4, a shade brighter than a past action.)
- The line is taken as written, never reworded: skipped are blank lines, code blocks, table rows, rules, lone tags and bare headings ("Summary", "Findings", "Results"…); dropped are markdown markers (#, >, bullets, bold, backticks), control characters and runs of spaces. Secrets are masked; only that line is kept (300 characters at most), never the whole report.
- No readable line, an empty answer, or a run that was interrupted or failed: the last action in gray ("…") as before. Failed and Cut off agents, and Main, are unchanged.
- Kept whether or not Main's reply has ended (background helpers finish later). A helper's new run (resumed) clears its report until that run ends; an end of an earlier run that arrives late is ignored (each helper's latest run is known by its turn id). Agents sharing a name are told apart by id.
- Checked against 130 real helper runs: 126 handed back a report; about two-thirds of first lines state the finding ("I found no confirmed bugs…", "Recommendation: option B…"), the rest describe the report ("I wrote the review to …", "Source: …"). No rule skips those: a smarter pick risks quoting a line out of context.

## Agent timelines (removed)

- Each agent once had a thin bar under its status and time showing when it ran, on one time axis. Removed: a part-filled bar read as progress (Main's half bar looked like "half done" under a real progress bar), the bars sat two lines of text apart so they couldn't be compared, and the colours seemed to mean something of their own. Helpers usually start together, so the bars mostly looked alike anyway. The duration says how long an agent ran; its status, whether it still runs.

## Past actions

- An agent's last action shows as All actions words it ("npm test", "Read session.ts"), with no "Last action ·" prefix: a live action always reads in the present ("Running npm test", "Reading session.ts", from the panel's own fixed list), so anything else is past.
- The line under an agent's (or subchat's) name takes its colour from the agent's state, in three even steps of lightness (OKLCH about 94, 83, 72): running an action now, or waiting, white #ECEBE8; at work between actions (showing its last one) light gray #C8C8C8; finished, a report or a last action alike, Main included, #A8A8A8. Before, the colour followed the kind of text (a past action #969696, a report #B4B4B4), so a helper still at work between commands read dimmer than finished ones, and finished Main differed from finished helpers. Past-tense verbs were considered and dropped: MCP and app tools only have a raw tool name, so they couldn't all be conjugated.

## What a task used

- **Each agent's tokens:** on its second row, right-aligned under its time, after its timeline: the new tokens it used in this task (as the summary counts them: fresh input, cache writes and output, not re-reads of cached context), counted per model request by agent id. A bare count ("842", "6.1k", "22k"): read as tokens, as everywhere in Claude. They add up to the task's total. Shown in the terminal and narrow panels too, where timelines are hidden; none for an agent with no reading.
- **The task's line:** under "N files changed", its own line: "Used ~131k tokens · 12% of your 5-hour limit"; exact below 1,000 ("Used 152 tokens"; "~0k" said nothing), and "under 1%" below a point (the limit is reported in whole points, so a small task usually moves it by none). The share is the 5-hour window's percentage now against when the task started, written out (no + or −: both made people stop to work out the sign). Weekly left out: one task rarely moves it a point; the footer has it. On a plan billed in dollars (no 5-hour window reported): "~$4.20", and "· 0.6% of your spending limit" when a spending cap is reported. Dollars never show on a plan with a 5-hour window.
- **Recent tasks:** each row shows the task's tokens ("18k", "1.2M"), not "5h 12%": the limit share read as unexplained and was mostly "0%" or "1%". The share and the cost are in the opened details.
- **"~":** on the 5-hour share only (in the task's line and its details): another chat's task overlapped this one, and the limits are the account's. Tokens are this chat's own, so never marked.
- **No figure** when the window reset during the task (its reset time moved), or a reading is missing: never a guess.
- **After Main's reply:** tokens keep counting until the next task (background helpers, Main's turns on their results); the finished task's line and its Recent entry take the new figures when a background helper ends or an automated turn finishes (one that reopened the task saves its Recent entry again, with that turn's actions and time).
- Output tokens alone were considered and dropped: most of a task's work is input, so they understate it and don't track limits. A per-agent share of the limit ("~9%") was dropped too: "9% of what?", and it could only be estimated.

## Where the code lives

- **`hooks/core.ts`:** the pure logic: formatting, masking (`redact`), report lines, command and plan parsing, verification, limit and cost maths (`limitUse`, `taskCost`), and timeline positions (`agentRuns`, `timelineAxis`, `timelineBars`). No `$`, no atoms, no JSX, no module state: results depend only on arguments. Unit-tested directly in `tests/core.test.ts`.
- **`hooks/register.tsx`:** everything that reads or writes engine state (hooks, atoms, polls, Git, the debug file) and the drawing. It imports from `core.ts`; a new calculation goes in `core.ts` with a test there.
- **`tests/panel.test.tsx`:** behaviour through a mounted pane, as a person sees it.

## Recent tasks details

- A row opens with its ▸ to show, under the title, one fact per row as label and value, each row left out when it has nothing to say: When ("Today 2:14 PM"; no "this chat": every row is this chat's); Model ("Opus · max effort"); Used ("~388k tokens · 9% of your 5-hour limit", or the cost on a dollar plan); Files ("6 changed: hooks/register.tsx, …" always folder and name, "auth/index.ts" (a name alone only for a file at the top of the project), so the list keeps one shape; three names then "+3 more"); Checks ("Tests passed · Lint failed"); Helpers ("3 Explore, Reviewer"); Skill(s); Connector(s).
- One rule a reader can learn: the label is semibold gray, in a fixed column as wide as the task's longest label; the value is in the text colour; only a check's result has a colour of its own, "passed" sage and "failed" red, as in Verification. Tried and dropped: gray sentences with the figures and names picked out in white (no clear rule for what was white), red token counts (red means failed everywhere else). No blue or amber: they mean working and waiting.
- Saved with the task when it finishes: model, effort, chat, three file names, each check kind's last result, helpers grouped by name, skills and connectors. A task saved before these details existed shows what it has (when, tokens, file count).
- Which rows are open is this chat's alone and never saved: opening a task is a quick look, not a preference, and saving it would bring back the cross-chat syncing that lost clicks.
- Below 44 columns the token column goes, so titles stay readable; the details still have it. The duration column has a fixed width (the longest shown), so every token count lines up.
- Left out: full commands, diffs and error text (long, may hold secrets; they belong in the chat).

## Tools & devices

- A section under Agents, Subchats and Background, folded by default in every state, hidden when the task used no skill or connector and adb lists no ready device. One place for what the work used. (Devices was a section of its own, holding one or two rows most of the time; merged in at the person's request.) Named "Tools & devices", not "Skills & tools": Claude's built-in tools (Read, Edit, Bash) are in All actions, not here.
- **One line per kind:** a sub-label (Skills, Connectors, Devices; semibold gray, like Files' "Changed"), then the names in white, separated by commas in the same white (as in the panel's other lists). A long line wraps between names, never inside one. A kind with nothing in it has no line. Chosen over one row each (name · kind · who, then each device with its state): a typical task now takes three lines, not five or more. One comma list for all kinds was rejected: "Chrome" could be a connector or a device.
- **Skills and connectors:** each once (a connector by its service, however many of its tools were called). Plugins aren't listed: a plugin's skill already is. Only what was loaded or called in the task. Who used each isn't shown here (it was, in the agents' colours); All actions has it per call.
- **Devices:** those adb says are ready to use (state `device`, recovery, sideload or rescue), by name: the model, underscores as spaces; "Emulator 5554", "TV emulator 5556". **No state words.** A device waiting for its Allow tap, offline or gone isn't listed: it can't be used, and the chat's own adb command reports it ("unauthorized"). Showing a word only for the odd one out read as a special case; showing Connected on every row said nothing. (Connected, Tap Allow, Offline and Dropped were built, then removed for this.)
- **Not shown: which chat uses which device.** adb doesn't say, and the only ways to tell were guessing from a chat's commands (scripts, helpers, builds and variables have endless forms: it kept missing them and could never be finished) or watching the computer's processes every second (costly, and still missing quick calls). An In use word, a clock and the last command were built and removed for that reason. Keeping a chat on the right device is for the project itself (a hook that checks the device a command names).
- **Summary:** a plain gray count of the names listed ("5"), never an alert. The fold choice is kept as before (`skills`).
- **How the list is read.** The whole computer's devices, from adb's own server: `adb track-devices -l` writes the list each time it changes, so nothing polls while it runs. **The panel never starts, restarts or replaces adb's server.** Any adb command starts a server when none runs, and an adb of another version kills the running server and starts its own ("server version doesn't match this client"), dropping every Wi-Fi connection. So when a task starts, and once a minute while a task shows, the panel looks for adb's server in the process list (`Get-Process adb`, else `pgrep -x adb`; asking starts nothing) and runs the server's own program (its path from the process list, `/proc` on Linux, `ps` on macOS). When its path can't be read (a server started with more rights, or only a bare name, as Linux's `ps` gives), no adb runs and no devices are listed: another adb, off the PATH or an SDK folder, could be another version, which would stop that server and start its own. With no server the list clears. When the stream ends it's looked for again at once. An adb without `track-devices -l` (it says so) is asked `adb devices -l` at each check instead. A stray line on its stdout is skipped, not read as a length. On Windows adb writes `\r\n` but counts `\n` in its length prefixes; the reader allows for it. Nothing about a chat's commands is read for it.
- Code: `hooks/devices.ts` (parsing, pure; `tests/devices.test.ts`); the watch and the section in `register.tsx`. The demo shows a phone and a TV.

## Subchats

- Chats this chat started with the app's `start_session` (each a chat of its own, not a helper). A section right under Agents, above Background, shown only when this chat started one; open while any is working, running, replied or not yet heard from, the person's fold kept per situation (`subchats-active` / `subchats`). Heading summary as Agents: a count while the task runs, else "N running · R replied · M done", each part left out at 0 ("M done" alone when nothing else).
- Rows are agent rows: the name (body size, semibold) on the first line, status and time on the right; under it what Main last asked it, what is running in its background, or, once its turn ended, its report. Names are white like Main's own chat (each is the main agent of its own chat), the finished-work gray once ended (lavender was tried: with the helpers' colours it was too colourful); the report in the finished agents' line gray (#A8A8A8). Statuses: Working (blue), Running (blue: see below), Replied (text colour), Done (sage), Failed and Stopped (red), and Started (gray, "No update from it yet") until it is heard from. Time: running from its current turn's start; once ended (Replied included), that turn's length. Only from a start the panel saw: Main starting it, or Main messaging it; a later turn whose start it didn't see shows no time (it once counted from the subchat's first start, days back: 69:25:18). Order as Agents: working and running, replied, then finished, newest first; more than three finished fold into one line (replied ones never fold).
- **Replied, not Waiting.** The app's note "finished a turn and then reported that it was waiting on the user" means its reply ended asking something, with nothing open in it; the app shows that chat as idle. Shown as amber Waiting with a live clock, it read as a prompt left waiting for hours (Wild Tricks: "Waiting 8:37:34"), so it is Replied: neutral, the clock stopped at the reply's end, the report (usually the question) under it. Amber keeps one meaning across the panel. The section stays open while any subchat has replied, and its heading says so ("1 replied · 2 done"). A prompt open inside a subchat can't be seen from here (nothing the app reports says so), so there is no Waiting for subchats.
- **Running.** A subchat whose turn ended (the app's note) while background jobs it started still run reads Running, not Done: blue (the word Background uses for a live job), its row white and its clock going like a working one, its line what runs (the job's description, "Run the end-to-end tests"; for several, "2 commands · 1 task in background"). It counts as running in the heading and keeps the section open. Once its last job ends it reads as the note said, ended when that job did. The app itself shows such a chat as idle, so the jobs come from the subchat's own record (below). A job its record shows no end for runs while the record was written to in the last 12 hours (or the job started then): one killed without a word as the app closed (seen once in 564 jobs over 30 days: an emulator) would otherwise hold the row Running for good, while a server that a chat still at work started days ago does run (seen: 3 days, its process alive). A job of a chat idle for longer that is still running reads as ended.
- No request box at the top for a subchat's request: its Review button would answer here, and a subchat's request can only be answered in that subchat. The app gives a mod no way to switch to another chat (links open `https://` only), so rows aren't clickable.
- How the main chat knows, only from what already exists (nothing of the panel's own making is saved for it): `start_session`'s result names the new chat ("session_id: local_…") and the title. The app's note when a subchat ends a turn ("… you started (local_…) finished a turn [and then reported that it was waiting on the user]. Its Claude Code session is <id>. It reported …: "…"") gives how it ended, its report, and its record: the transcript the subchat writes (`<id>.jsonl`, in this chat's projects folder, or another one beside it for a subchat started in another folder). When Main sends a subchat a message (`SendMessage`, or the app's `send_message`, to its `local_…` id), its row reads Working from that moment, with the message's summary as its line, until its next note. A subchat in a worktree gets a branch in its note ("finished a turn (branch "claude/…")"), and one stopped mid-turn gets "was stopped before its turn finished" with no report: Stopped. Notes in either form went unread until Dec 2026, so such a subchat stayed Working (Med Reminder's Compose chats).
- **Detached or archived.** A subchat this chat moves to the top level with the app's `detach_session` ("Session local_… is now a top-level session"), or archives with `archive_session` ("Archived session local_… (…)."), is no longer its subchat: the app sends no more notes about it, so it would read Started or Working for good (Game Ideas Orchestrator: the Clue Game chat, 18 hours). It leaves the section, seen live, in the conversation and in the transcript read; its record is no longer read. One moved or archived from the sidebar instead leaves no trace in this chat: the next rules catch it.
- **No word for 6 hours.** A subchat at work (Started, or Working after Main messaged it) that sends no note for 6 hours leaves the section; its note, if one comes later, brings it back as it said. In 113 real turns (a start or a message until its note) the longest ran 2.6 hours and none over 4, while about 20 started or messaged chats never sent a note back. One found with no time and no note (its start beyond what was read) is left out too. The replay counts real turns over 6 hours as misses.
- **Finished, 12 hours.** One that has reported (Done, Replied, Stopped, Failed) shows for 12 hours after its turn ended, to read what it said, then leaves (a Done row from the day before stayed for good once archived from the sidebar: Game Ideas Orchestrator, "Clue Game: build prototype version 2"). Not while a background job of its runs (it reads Running), nor while its end time isn't known (found only in the conversation, before the transcript read gives one). Main messaging it, or a new note, shows it again. 6 hours is how long a chat at work can go silent before it is surely gone (a measured margin); 12 is how long a true report stays worth reading (a choice).
- **Masked and the app's own:** subchat titles and their jobs' labels are masked like every command shown (`redact`). A note inside a message another session or a helper relayed (`<cross-session-message>`, `<agent-message>`, `<teammate-message>`) is that sender's words, never the app's note, even when it quotes or imitates one: it would make the panel read another chat's record (security review, 24 Dec 2026).
- **The subchat's record**, read only for subchats this chat started, and only for their background jobs (a call sent to the background, the result that names its job, the app's `<task-notification>` as one ends, whether queued, delivered as a message or into a turn already running (an `attachment` row), a job's `task_status` once it isn't running, TaskStop's result; never what the subchat said or did otherwise). Read at each new note, and on session start for each subchat heard from in the last 12 hours, from its last 16 MiB (a job still running started near its end; records run to hundreds of MiB); then, while a job of its runs, its size every 3 s and only the new lines. A helper's lines (`isSidechain`), the record's copies of requests, and a tool's result quoting a notification are left out. Until Dec 2026 a subchat recognised itself from a copy of its brief the main chat saved, and published its state; the copies expired or were out of reach in long chats (Brainstorming's transcript is 415 MB; Wild Tricks was started at its 30 MB mark), so a subchat with jobs running read Done. That was dropped, and the saved `subchat-briefs` and `subchat-states` are deleted at start. Cloud subchats keep no record on this computer: only the notes reach them.
- Subchats started before the panel watched this chat (an older version, or before a reload) are found at session start, two ways:
  - The chat's conversation as the engine gives it (`$.session.messages()`): each `start_session` result, then the app's later notes. It stops at the last compaction, and its rows hold no times.
  - Then, in the background, the chat's transcript file (`$.session.info().transcriptPath`), which goes back past compactions and has times. A start counts only as the result of a real `start_session` call (this project's own transcripts quote start results in files and edits), notes only in the app's own messages, and a helper's lines (`isSidechain`) are left out. It is read in ranges of 4 MiB (the most one read gives), at most the last 64 MiB (long chats' files run to hundreds), from where the last read of that chat stopped (store `subchat-scans`, by chat id, dropped after two days). A line still being written waits for the next read; one longer than a read is passed over.
  - Only subchats not yet listed are added. A known one takes a real start time where it had none, and a found state only when newer than its own. Time runs from the start to its latest note. A subchat whose start wasn't found (only a note) shows no time, as plan steps that arrive done; such rows sort after timed ones. A transcript read before notes gave records, or before detaching was read, is read again once, for them.
  - Found in a real chat: three subchats started before a compaction; the engine's rows had one (its later notes), the transcript all three.
- Idle (no task yet, as after a reload), Subchats shows above Recent tasks when there are any.
- `/activity-demo` (several agents) shows three sample subchats: Running, Working and Done.
- Code: the pure parts (parsing notes and starts, a record's jobs, the state shown) in `hooks/subchats.ts`, tested in `tests/subchats.test.ts`.
