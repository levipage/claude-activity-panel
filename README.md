# Claude Activity Panel

A Claude Code mod that shows what Claude is doing while it works:

- **A side panel** with what needs you (approvals and questions), the task plan with progress and time left, each agent's work and model, unresolved failures, changed files, every action, and session usage (context, 5-hour and weekly limits).
- **A status bar** above the message box: status, elapsed time, the current step, unresolved failures and context use. The ◨ icon opens the panel.

## Install

At the prompt of a terminal Claude Code session:

```
/plugin install activity-panel --marketplace levipage/claude-activity-panel
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install activity-panel --marketplace levipage/claude-activity-panel
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `levipage/claude-activity-panel`, then **Add plugin**.

This repository is private: installing works only for people who can read it on GitHub and whose computer already has a Git credential for github.com (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Use

- `/activity` opens the panel; closing its tab hides it until you open it again.
- Sections you open or fold stay that way across tasks and sessions; `/activity reset` puts them all back to their defaults.
- `/activity-demo` shows sample data with several agents; `/activity-demo single` one agent; `/activity-demo done` a finished task. Run `/activity-demo` again to clear it.

## License

[PolyForm Shield 1.0.0](LICENSE.md): anyone, companies included, may use and change it for any purpose, including paid work, but not to offer a product that competes with it (selling it or a modified copy, or giving one away as a substitute).

## Develop

- `activity-panel/SPEC.md` is the design source of truth; `design-references/` holds the reference renderings.
- Check and test from `activity-panel/`: `claude plugin validate .` and `claude plugin test .`
