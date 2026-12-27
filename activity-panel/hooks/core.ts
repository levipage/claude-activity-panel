// The Activity Panel's pure logic: formatting, masking, parsing commands and plans,
// limit and cost maths, timeline positions. No engine access ($), no atoms, no JSX, no
// module state: each function's result depends only on its arguments, so tests can call
// them directly (tests/core.test.ts). Hooks and drawing live in register.tsx.

import type { Action, AgentRow, Limit, Snap, Step, Summary, Usage } from '../types'

// ---------- small helpers ----------

export const fmt = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')

  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export const kTokens = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`

export const lines = (text: unknown): number =>
  typeof text === 'string' && text.length > 0 ? text.split('\n').length : 0

// Masks passwords, keys and tokens before anything is shown or saved.
// Best effort: known key formats plus `name=value` forms with a secret-ish name.
// Each pattern is a plain scan with no nested repetition, so it runs in linear time.
// A masked value keeps its quotes, so `"password": "x"` reads `"password": "•••"`.
export const maskValue = (_: string, name: string, sep: string, value: string): string => {
  const q = value[0] === '"' || value[0] === "'" ? value[0] : ''

  return `${name}${sep}${q}•••${q}`
}

export const SECRET_PATTERNS: [RegExp, string | ((...m: string[]) => string)][] = [
  // Anthropic's own keys first: the general sk- form below would leave only "sk-•••".
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, 'sk-ant-•••'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '$1-•••'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, 'gh•_•••'],
  [/\bgithub_pat_[A-Za-z0-9_]{16,}/g, 'github_pat_•••'],
  [/\bxox[abprs]-[A-Za-z0-9-]{8,}/g, 'xox•-•••'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA•••'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza•••'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '•••jwt•••'],
  // An auth header's credential: the scheme as written in headers, followed by a long
  // token-like string with a digit in it, so "basic validation" or "token counting"
  // in plain words stays as written.
  [/\b(Authorization:\s*[A-Za-z]+\s+)[^\s"']+/gi, '$1•••'],
  [/\b([Bb]earer|Basic|Token)\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{12,}/g, '$1 •••'],
  [/(:\/\/[^\s:/@]+):[^\s@/]+@/g, '$1:•••@'],
  // `name=value`, `name: value` and JSON's `"name": "value"` with a secret-ish name.
  // (Not a bare space: that would mask words like "password reset". Not plural "tokens",
  // as in `max_tokens: 4096`, nor a bare "auth", as in "auth: handle expiry".)
  [/\b([A-Za-z_-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|credentials?))("?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, maskValue],
  // Command-line options that carry a secret. (`-p` is left alone: it is `mkdir -p`,
  // `ssh -p 22`, `docker run -p 80:80` far more often than a password.)
  // The value may be quoted and hold spaces: all of it is masked.
  [/(--(?:pass(?:word)?|token|api[_-]?key|secret|client[_-]?secret))([= ])("[^"]*"|'[^']*'|\S+)/gi, '$1$2•••'],
  // `-u name:password` (curl, wget's --user): the name stays, the password goes. Not two
  // numbers, as in `docker run -u 1000:1000`.
  [/((?:^|\s)(?:-u|--user)[= ]\s*["']?)(?!\d+:\d+(?:\s|["']|$))([^\s:"']+):[^\s"']+/g, '$1$2:•••'],
  // `sshpass -p secret`, and a password stuck to mysql's `-p` (`mysql -pSecret`).
  [/\b(sshpass\s+-p\s*)("[^"]*"|'[^']*'|\S+)/g, '$1•••'],
  [/\b((?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n|;&]*?\s-p)([^\s-]\S*)/g, '$1•••'],
]

export const redact = (text: string): string => {
  let out = text
  for (const [re, to] of SECRET_PATTERNS) out = out.replace(re, to as never)

  return out
}

export const firstLine = (text: string, max: number): string => {
  const one = text.trim().split('\n')[0] ?? ''

  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

// The line of a helper's report shown under it once it is done: the first meaningful
// line, as the helper wrote it. Skipped: blank lines, code blocks, table rows, rules,
// lone tags and bare headings ("Summary", "Findings"); dropped: markdown markers
// (#, >, bullets, bold, backticks) and control characters. Never reworded: a line
// taken out of its place could say something the report doesn't. '' when none.
export const BARE_HEADING = /^(summary|findings?|results?|report|overview|answer|conclusions?|tl;?dr|short answer|details|notes)\s*:?$/i
export const reportLine = (answer: string): string => {
  let isCode = false
  for (const raw of answer.split(/\r?\n/)) {
    // eslint-disable-next-line no-control-regex
    let l = raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim()
    if (/^(```|~~~)/.test(l)) {
      isCode = !isCode
      continue
    }
    if (isCode || !l || l.startsWith('|') || /^[-*_=#>+\s]+$/.test(l) || /^<\/?[\w-]+[^>]*>$/.test(l)) continue
    l = l
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/^(?:[-*+•]|\d+[.)])\s+/, '')
      .replace(/\*\*|__/g, '')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
    if (!l || BARE_HEADING.test(l)) continue

    return redact(l).slice(0, 300)
  }

  return ''
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')

// "claude-opus-5-5" reads as "Opus 5.5".
export const modelName = (id?: string): string => {
  if (!id) return ''
  const m = /(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i.exec(id)
  if (!m || !m[1]) return id
  const name = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()

  return m[3] && m[3].length <= 2 ? `${name} ${m[2]}.${m[3]}` : `${name} ${m[2]}`
}

export const MODES: Record<string, string> = {
  default: 'asks before acting',
  acceptEdits: 'accepts edits',
  plan: 'plan mode',
  auto: 'auto mode',
  bypassPermissions: 'bypasses permissions',
  dontAsk: "doesn't ask",
}

export const modeName = (mode?: string): string => (mode ? MODES[mode] ?? mode : '')

// A bar of `width` cells, filled to the nearest cell.
export const gauge = (pct: number, width: number): string => {
  const full = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))

  return '▰'.repeat(full) + '▱'.repeat(width - full)
}

export const EFFORT_CELLS: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }

export const usd = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)
// A share of a limit: whole points from 1 up, one decimal below ("0.6"), "0" for none.
export const pctText = (p: number): string => (p >= 1 ? `${Math.round(p)}` : p > 0 ? p.toFixed(1) : '0')
// A token count for one agent: exact below 1,000 ("842"), one decimal below 10k ("6.1k").
export const agentTokensText = (n: number): string => (n < 1000 ? `${n}` : n < 10_000 ? `${(n / 1000).toFixed(1)}k` : kTokens(n))

export const limitShort = (kind: string): string =>
  /five|5h|session/i.test(kind) ? '5h' : /seven|week|7d/i.test(kind) ? '7d' : kind.slice(0, 6)

// "3h 10m": how long until a limit window resets. Rounded up, so it never reads "0m"
// while the window is still running. Only for a time still ahead (see limitDetail).
export const resetIn = (iso: string, now: number): string => {
  const ms = Math.max(1, Date.parse(iso) - now)
  const m = Math.ceil(ms / 60000)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  // A space between units reads faster: "2h 6m", "4d 10h".
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`

  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`
}

// A limit window whose reset time has passed: the figure shown is the ended window's
// (the engine reports limits only with each response), so it reads as reset.
export const isPastReset = (l: Limit, now: number): boolean => {
  const at = l.resetsAt ? Date.parse(l.resetsAt) : NaN

  return Number.isFinite(at) && at <= now
}

// When a set of limits was reported: its newest stamp, 0 when none has one (age unknown).
export const reportedAt = (ls: Limit[]): number => ls.reduce((m, l) => Math.max(m, l.at ?? 0), 0)

// The footer's line under a limit: "Resets in 2h 6m" while the window runs; once its
// reset time has passed, when it reset ("Reset at 3:00 PM", or "Reset Mon 3:00 PM" on
// an earlier day), until the next response reports the new window.
export const limitDetail = (l: Limit, now: number): string => {
  if (!l.resetsAt) return ''
  const at = Date.parse(l.resetsAt)
  if (!Number.isFinite(at)) return ''
  if (at > now) return `Resets in ${resetIn(l.resetsAt, now)}`
  const when = new Date(at)
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const sameDay = when.toDateString() === new Date(now).toDateString()

  return sameDay ? `Reset at ${time}` : `Reset ${when.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

// Work still going after Main's reply ended: helper agents at work, and background
// commands, monitors or workflows. "1 agent · 2 commands", or '' when none.
export const inFlightText = (s: Snap): string => {
  const agents = s.agents.filter(a => a.status === 'working' || a.status === 'waiting').length
  // A job the app has reported ended no longer counts, though its row stays until the next
  // reply. Nor does one an earlier task left running (a dev server): it is still listed
  // under Background, but it doesn't keep this task open.
  const carried = new Set(s.bgCarried ?? [])
  const other = (s.background ?? []).filter(b => s.bgTimes?.[b.id]?.endedAt === undefined && !carried.has(b.id))
  const commands = other.filter(b => b.type === 'shell').length
  const rest = other.length - commands

  return [agents ? plural(agents, 'agent') : '', commands ? plural(commands, 'command') : '', rest ? plural(rest, 'task') : ''].filter(Boolean).join(' · ')
}

// When the task's work ended: Main's reply, or later the last helper or background job
// it started. Undefined while any of it is still going.
export const workEndedAt = (s: Snap): number | undefined => {
  if (s.startedAt === undefined || s.endedAt === undefined || inFlightText(s)) return undefined
  const from = s.startedAt
  const carried = new Set(s.bgCarried ?? [])
  const listed = new Set((s.background ?? []).map(b => b.id).filter(id => !carried.has(id)))
  const helperEnds = s.agents.map(a => a.endedAt ?? 0)
  // Only this task's jobs: times carried over from an earlier task don't count.
  const jobEnds = Object.entries(s.bgTimes ?? {})
    .filter(([id, x]) => !carried.has(id) && (listed.has(id) || x.startedAt >= from))
    .map(([, x]) => x.endedAt ?? 0)

  return Math.max(s.endedAt, ...helperEnds, ...jobEnds)
}

// Where the task's clocks count from: its start, moved on by the time nothing was at work
// between its turns, so the time shown is work only.
export const workFrom = (s: Snap): number => (s.startedAt ?? 0) + (s.idleMs ?? 0)

// A turn the app started for Main after the task ended (a subchat's or helper's note):
// Main is at work again, so the task opens again and shows it. The gap since its work last
// ended (none while a helper or job still ran) is left out of its time.
export const reopenTask = (s: Snap, t: number): Snap => {
  // A compaction isn't reopened: its title and time are the compaction's own.
  if (s.startedAt === undefined || s.endedAt === undefined || s.isDemo || s.isCompaction || s.compactingSince !== undefined) return s
  const gap = Math.max(0, t - (workEndedAt(s) ?? t))

  // Steps a stopped reply left stay Stopped (their own end marks them): only steps started
  // from now on are ticked off when this turn ends (`reopenedAt`).
  return { ...s, endedAt: undefined, endReason: undefined, idleMs: (s.idleMs ?? 0) + gap, reopenedAt: t }
}

// Paths keep their file name: home becomes ~, and long ones keep their last two parts.
export const shortPath = (path: string): string => {
  const p = path
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:\/Users\/[^/]+/i, '~')
    .replace(/^\/(home|Users)\/[^/]+/, '~')
  if (p.length <= 44) return p
  const parts = p.split('/').filter(Boolean)

  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : p
}

// "cd <somewhere> && npm test" reads as "npm test".
export const stripCd = (cmd: string): string => {
  let c = cmd.trim()
  for (let i = 0; i < 3; i++) c = c.replace(/^cd\s+("[^"]*"|'[^']*'|\S+)\s*(&&|;)\s*/, '')

  return c
}

// Messages the app or a background job sends start with one of its own tags. Only those
// count: a message the person types may start with something tag-like ("<Button> looks
// wrong"), and text they paste is wrapped in <pasted_content> but is their own.
export const PASTED = /<\/?pasted_content\b[^>]*>/gi
export const MACHINE_TAG =
  /^\s*<(task-notification|system-reminder|local-command-[a-z]+|command-(?:name|message|args)|agent-message|teammate-message|cross-session-message|user-prompt-submit-hook|bash-(?:input|stdout|stderr)|[a-z-]+-event)[\s>]/i
// The app puts its own notes before the person's message, in <system-reminder> blocks:
// in a chat with no folder ("The user started this session without choosing a project
// folder…"), after the person started a suggested task, after a move. Seen on 37 of the
// person's messages in 14 days (Dec 2026), each one read as the app's. What follows
// those blocks is the message; the app's own messages have nothing after them, or
// another tag of the app's.
const LEADING_REMINDERS = /^(?:\s*<system-reminder>[^]*?<\/system-reminder>)+\s*/i
export const ownText = (text: string): string => text.replace(LEADING_REMINDERS, '')
export const isMachine = (text: string): boolean => {
  const plain = text.replace(PASTED, '')
  const rest = plain.replace(LEADING_REMINDERS, '')

  return rest !== plain ? rest.trim() === '' || MACHINE_TAG.test(rest) : MACHINE_TAG.test(plain)
}

// A command sent to the background answers at once with its job's id ("Command running
// in background with ID: bqj74pz4c. Output is being written to: …").
export const bgStartedId = (said: string): string | undefined => /^\s*Command running in background with ID:\s*([A-Za-z0-9_-]+)/.exec(said)?.[1]

// The app's message when background jobs end: one <task-notification> per job, with its
// id and how it ended (completed, failed, killed, stopped). Only the app's own messages.
export const bgEnded = (text: string): { id: string; status: string }[] => {
  if (!isMachine(text)) return []
  const out: { id: string; status: string }[] = []
  for (const m of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const id = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(m[1] ?? '')?.[1]
    const status = /<status>\s*([a-z_]+)\s*<\/status>/i.exec(m[1] ?? '')?.[1]?.toLowerCase()
    if (id && status) out.push({ id, status })
  }

  return out
}

// A message's title: its first line of text, the paste's own words when it is a paste
// (without the wrapper or a leading Markdown heading mark).
// A slash command the person typed (a skill's, /compact) reaches the turn as the app's
// tags: <command-message>code-review</command-message><command-name>/code-review</command-name>
// <command-args>…</command-args>. It is the person's message: "/code-review …", or
// undefined for any other text.
export const slashCommand = (text: string): string | undefined => {
  const plain = text.replace(PASTED, '')
  if (!/^\s*<command-(?:name|message|args)>/i.test(plain)) return undefined
  const name = /<command-name>\s*([^<]*?)\s*<\/command-name>/i.exec(plain)?.[1] ?? /<command-message>\s*([^<]*?)\s*<\/command-message>/i.exec(plain)?.[1]
  if (!name) return undefined
  const args = /<command-args>([^<]*)<\/command-args>/i.exec(plain)?.[1]?.trim()

  return [name.startsWith('/') ? name : `/${name}`, args].filter(Boolean).join(' ')
}

export const messageTitle = (text: string): string => {
  const plain = ownText(text).replace(PASTED, '')
  const line = plain.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''

  return line.replace(/^#+\s*/, '')
}

export const connectorName = (server: string): string | undefined => {
  if (server.startsWith('ccd_') || server === 'plugin-authoring') return undefined
  const known: Record<string, string> = {
    'claude-in-chrome': 'Chrome',
    Claude_Browser: 'Browser',
    'computer-use': 'Computer use',
    'claude-artifacts': 'Artifacts',
    visualize: 'Visualizer',
    'mcp-registry': 'Connectors',
    'scheduled-tasks': 'Scheduled tasks',
    terminal: 'Terminal',
  }
  if (known[server]) return known[server]
  if (/^[0-9a-f]{8}-[0-9a-f-]+$/i.test(server)) return 'Docs'

  return server.replace(/^plugin_[^_]+_/, '').replace(/[-_]+/g, ' ')
}

export const relPath = (path: string, cwd: string): string => {
  const p = path.replace(/\\/g, '/')
  const c = cwd.replace(/\\/g, '/').replace(/\/$/, '')

  return c && p.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? p.slice(c.length + 1) : p
}

// What makes two runs "the same command" (a later success fixes an earlier failure, and
// they share a typical duration): the whole command, `cd` included, spaces evened out.
// Never a shortened form: `pytest a.py` and `pytest b.py` are different commands.
export const commandKey = (cmd: string): string => cmd.trim().replace(/\s+/g, ' ').slice(0, 400)

export const unresolvedKeys = (actions: Action[]): Set<string> => {
  const latest = new Map<string, Action>()
  for (const a of actions) if (a.status !== 'running') latest.set(a.key, a)
  const out = new Set<string>()
  for (const [k, a] of latest) if (a.status === 'error') out.add(k)

  return out
}

// Main's current step: the one in progress, leaving out steps held open only by
// helpers still running after Main's reply ended (Main has moved on from those).
// The step at work: in progress, not held for a helper, and not one a stopped reply left
// (that has an end; a plan update that starts it again clears it).
export const currentStep = (steps: Step[], held: number[] = []): number =>
  steps.findIndex((s, i) => s.status === 'in_progress' && s.endedAt === undefined && !held.includes(i))

// A step left in progress by a reply that was stopped or failed: its clock stopped
// when the reply ended (it has an end but isn't completed), and nothing runs in it. It
// stays Stopped when a later turn the app started reopens the task.
export const isStepStopped = (s: Snap, i: number): boolean => {
  const st = s.steps[i]

  return st?.status === 'in_progress' && st.endedAt !== undefined && !(s.heldSteps ?? []).includes(i)
}

// "Stopped (error)" or "Stopped (refused)" for a reply that ended on an API error or a
// refusal; '' otherwise (a person's Stop keeps reading as done, as before).
export const stoppedLabel = (s: Snap): string =>
  s.endReason === 'error' ? 'Stopped (error)' : s.endReason === 'refusal' ? 'Stopped (refused)' : ''

// A helper started in a plan step that is still at work.
export const isHelperActive = (a: AgentRow): boolean => a.status === 'working' || a.status === 'waiting'
export const activeHelpersIn = (s: Snap, step: number): AgentRow[] =>
  s.agents.filter(a => (s.agentSteps ?? {})[a.id] === step && isHelperActive(a))

// ---------- Repeated failures ----------

export const REPEAT_WINDOW_MS = 5 * 60_000
export const EDIT_TOOLS = ['Edit', 'MultiEdit', 'NotebookEdit', 'Write']

// "4 failed runs in 3m · 3 edits to LoginRedirect.cs": the same command failing at least
// three times for the same agent within five minutes, and, when one file was edited at
// least twice between the first and last of those failures, that file. Only what the
// recorded history shows: no claim that the edits caused or fixed anything. '' when
// there's no such pattern.
export const repeatPattern = (actions: Action[], a: Action): string => {
  const end = a.endedAt ?? a.startedAt
  const fails = actions.filter(
    x => x.key === a.key && x.agentId === a.agentId && x.status === 'error' && end - (x.endedAt ?? x.startedAt) <= REPEAT_WINDOW_MS && x.startedAt <= a.startedAt,
  )
  const first = fails[0]
  if (fails.length < 3 || !first) return ''
  const span = end - first.startedAt
  const spanText = span < 60_000 ? `${Math.max(1, Math.round(span / 1000))}s` : `${Math.round(span / 60_000)}m`
  const edits = new Map<string, number>()
  for (const x of actions) {
    if (x.agentId !== a.agentId || !EDIT_TOOLS.includes(x.tool) || x.status !== 'ok' || x.startedAt < first.startedAt || x.startedAt > end) continue
    const path = x.key.replace(/^(edit|write):/, '')
    edits.set(path, (edits.get(path) ?? 0) + 1)
  }
  const [file, count] = [...edits].sort((p, q) => q[1] - p[1])[0] ?? ['', 0]
  const editText = count >= 2 ? ` · ${count} edits to ${file.split('/').at(-1)}` : ''

  return `${fails.length} failed runs in ${spanText}${editText}`
}

// ---------- Verification: tests, builds, type checks and lint seen in commands ----------

export type VerifyKind = NonNullable<Action['verify']>['kind']

// The parts of a command that run. Text in quotes and heredoc bodies is data: `node -e
// "…'npm run lint'…"` or `echo 'npm test failed'` runs no check (a script whose text
// said "npm run lint" once showed up as a Lint run). A shell started with -c, -Command
// or /c runs what is in its quotes, so that is kept.
export const runnableText = (cmd: string): string =>
  cmd
    .replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n\s*\3[ \t]*(?=\n|$)/g, '$1')
    .replace(/\b(?:bash|sh|zsh|pwsh|powershell|cmd)(?:\.exe)?\s+(?:-c|-command|\/c)\s+(["'])((?:\\.|(?!\1)[^\\])*)\1/gi, (_m, _q, inner: string) => ` ${inner} `)
    .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, ' ')

// What a command verifies, from the command alone; undefined when it verifies nothing.
// Tests first: `npm run test:build` is a test run.
export const verifyKind = (cmd: string): VerifyKind | undefined => {
  // Each chained part is judged by itself (`cargo fmt && ls build/` is no build), and a
  // pipe's first command is the one that ran the check.
  const parts = runnableText(stripCd(cmd))
    .toLowerCase()
    .split(/&&|\|\||;|\n/)
    .map(p => (p.split('|')[0] ?? '').trim())
  const has = (re: RegExp) => parts.some(p => re.test(p))
  // Gradle names its checks as tasks: `gradlew testDebugUnitTest`, `:app:assembleDebug`.
  if (has(/\b(pytest|jest|vitest|mocha|rspec|phpunit|unittest|ctest|playwright test|cypress run)\b|\b(go|cargo|dotnet|swift|mix|deno|bun|plugin) test\b|\b(npm|pnpm|yarn)( run)? test\b|\bnode --test\b|\bgradlew?(\.bat)?\b.*\s:?([\w-]+:)*(test\w*|connected\w*test|check)\b|\bmvn\b.*\b(test|verify)\b/)) return 'tests'
  if (has(/\b(tsc|mypy|pyright|cargo check)\b|\bplugin validate\b|\b(npm|pnpm|yarn)( run)? (typecheck|type-check|check-types)\b/)) return 'types'
  if (has(/\b(eslint|ruff|flake8|pylint|clippy|stylelint|golangci-lint|rubocop)\b|\b(npm|pnpm|yarn)( run)? lint\b|\bprettier --check\b|\bdotnet format --verify|\bgradlew?(\.bat)?\b.*\s:?([\w-]+:)*(lint\w*|ktlint\w*|detekt)\b/)) return 'lint'
  if (has(/\b(npm|pnpm|yarn)( run)? build\b|\b(dotnet|cargo|go|swift) build\b|\b(msbuild|xcodebuild)\b|\bcmake --build\b|\bgradlew?(\.bat)?\b.*\s:?([\w-]+:)*(build|assemble\w*|bundle\w*|install\w*|compile\w*)\b|\bmvn\b.*\b(package|install|compile)\b|^make\b|\bvite build\b|\bnext build\b/)) return 'build'

  return undefined
}

// The part of a chained command that ran the check ("grep … ; plugin test ." shows
// "plugin test ."), so the row names the check rather than whatever came first.
export const checkPart = (cmd: string, kind: VerifyKind): string =>
  cmd.split(/\s*(?:&&|\|\||;|\n)\s*/).find(part => verifyKind(part) === kind) ?? cmd

// Passed and failed counts, only where the output states them in a form test runners
// use ("63 passed", "Tests: 2 failed", " 63 pass / 0 fail", "Passed: 63", "# pass 63").
// The last statement wins (a summary comes at the end). Nothing found: no counts.
export const testCounts = (out: string): { passed?: number; failed?: number } => {
  const last = (re: RegExp): number | undefined => {
    let n: number | undefined
    for (const m of out.matchAll(re)) n = Number(m[1])

    return n
  }
  const passed = last(/(\d+)\s+(?:tests?\s+)?(?:passed|passing|pass)\b/gi) ?? last(/\bPassed:\s*(\d+)/g) ?? last(/^# pass (\d+)/gm)
  const failed = last(/(\d+)\s+(?:tests?\s+)?(?:failed|failing|fail)\b/gi) ?? last(/\bFailed:\s*(\d+)/g) ?? last(/^# fail (\d+)/gm)

  return { ...(passed !== undefined ? { passed } : {}), ...(failed !== undefined ? { failed } : {}) }
}

// A path in the system's temp folder inside a command reads as "…/Temp/" and its file
// name: 'node "C:/Users/me/AppData/Local/Temp/claude/s/3499/sim.js"' becomes
// 'node "…/Temp/sim.js"', so a line shows what runs, not a long scratch folder.
export const shortTempPaths = (cmd: string): string =>
  cmd.replace(
    /(?:[A-Za-z]:|[\\/][A-Za-z](?=[\\/]Users))?[\\/](?:Users[\\/][^\\/\s"']+[\\/]AppData[\\/]Local[\\/]Temp|(?:private[\\/])?var[\\/]folders[\\/][^\\/\s"']+[\\/][^\\/\s"']+[\\/]T)((?:[\\/][^\\/\s"']+)*)[\\/]?/gi,
    (_, rest: string) => {
      const last = rest.split(/[\\/]/).filter(Boolean).pop()

      return last ? `…/Temp/${last}` : '…/Temp'
    },
  )

// Applied when the panel draws, not when an action is recorded, so commands recorded
// before (or by an older version) read short too.
export const withShortCommands = (s: Snap): Snap => ({
  ...s,
  actions: s.actions.map(a => (a.tool === 'Bash' || a.tool === 'PowerShell' ? { ...a, label: shortTempPaths(a.label) } : a)),
})

// A file in the system's temp folder (a scratch script), not the task's work.
// Only the system's own folders: a project's `tmp/` or `src/tmp/` holds its work.
export const isTempPath = (path: string): boolean => {
  const p = path.replace(/\\/g, '/')

  return /(^|\/)AppData\/Local\/Temp\//i.test(p) || /^(\/|[A-Za-z]:\/)(tmp|temp)\//i.test(p) || /^\/(private\/)?(var\/folders|tmp)\//.test(p)
}

// Files whose changes call for verification: code, not docs or pictures.
export const isCodePath = (path: string): boolean => !/\.(md|mdx|markdown|txt|rst|adoc|png|jpe?g|gif|svg|webp|ico|pdf)$/i.test(path)

// A connector's (or any other tool's) call, told apart by what it was asked for: opening
// page B is not opening page A again, so its success doesn't fix A's failure.
const CALL_ARGS = ['url', 'uri', 'query', 'q', 'path', 'file_path', 'id', 'ref', 'name', 'command', 'selector', 'text', 'action']
export const callKey = (tool: string, input: Record<string, unknown>): string => {
  const arg = CALL_ARGS.map(k => str(input[k])).find(Boolean)

  return arg ? `${tool}:${arg.replace(/\s+/g, ' ').slice(0, 200)}` : tool
}

export const describeCall = (
  tool: string,
  input: Record<string, unknown>,
  cwd: string,
): { icon: string; label: string; key: string; skip?: boolean } => {
  // The label shows a short path; the key keeps the whole one, so two files that
  // shorten alike ("…/Button/index.tsx") stay apart.
  const full = relPath(str(input.file_path) || str(input.notebook_path), cwd)
  const file = shortPath(full)
  switch (tool) {
    case 'Bash':
    case 'PowerShell': {
      const cmd = str(input.command)

      return { icon: '›', label: firstLine(shortTempPaths(stripCd(cmd)), 120), key: `sh:${commandKey(cmd)}` }
    }
    case 'Read':
      return { icon: '◦', label: `Read ${file}`, key: `read:${full}` }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { icon: '✎', label: `Edit ${file}`, key: `edit:${full}` }
    case 'Write':
      return { icon: '✎', label: `Write ${file}`, key: `write:${full}` }
    case 'Grep':
      return { icon: '⌕', label: `Search "${firstLine(str(input.pattern), 50)}"`, key: `grep:${str(input.pattern)}` }
    case 'Glob':
      return { icon: '⌕', label: `Find ${str(input.pattern)}`, key: `glob:${str(input.pattern)}` }
    case 'WebSearch':
      return { icon: '⌕', label: `Web search "${firstLine(str(input.query), 50)}"`, key: `ws:${str(input.query)}` }
    case 'WebFetch':
      return { icon: '↓', label: `Fetch ${str(input.url)}`, key: `wf:${str(input.url)}` }
    case 'Skill':
      return { icon: '✦', label: `Loaded skill ${str(input.skill)}`, key: `skill:${str(input.skill)}` }
    case 'Agent':
    case 'Task':
      return { icon: '☺', label: `Started agent: ${firstLine(str(input.description), 60)}`, key: `agent:${str(input.description)}` }
    case 'ToolSearch':
    case 'TodoWrite':
    case 'mcp__ccd_turn__update_plan':
      return { icon: '', label: '', key: tool, skip: true }
  }
  if (tool.startsWith('mcp__')) {
    const [, server = '', name = ''] = tool.split('__')
    if (server.startsWith('ccd_')) return { icon: '', label: '', key: tool, skip: true }

    return {
      icon: '⇄',
      label: `${connectorName(server) ?? server}: ${name.replace(/_/g, ' ')}`,
      key: callKey(tool, input),
    }
  }

  return { icon: '•', label: tool, key: callKey(tool, input) }
}

// An action still running, in the present: "Reading RemoteMessage.cs", "Running npm
// test", 'Searching for "SendText"'. Built from its recorded (masked) label.
export const liveText = (a: Action): string => {
  const rest = (word: string) => (a.label.startsWith(`${word} `) ? a.label.slice(word.length + 1) : a.label)
  switch (a.tool) {
    case 'Read':
      return `Reading ${rest('Read')}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editing ${rest('Edit')}`
    case 'Write':
      return `Writing ${rest('Write')}`
    case 'Grep':
      return `Searching for ${rest('Search')}`
    case 'Glob':
      return `Finding ${rest('Find')}`
    case 'WebSearch':
      return `Searching the web for ${rest('Web search')}`
    case 'WebFetch':
      return `Fetching ${rest('Fetch')}`
    case 'Skill':
      return `Loading skill ${rest('Loaded skill')}`
    case 'Agent':
    case 'Task':
      return `Starting agent: ${a.label.replace(/^Started agent: /, '')}`
    case 'Bash':
    case 'PowerShell':
      return `Running ${a.label}`
  }

  return a.tool.startsWith('mcp__') ? `Using ${a.label}` : a.label
}

// One-cell symbols only, so every row's label starts in the same column.
export const iconFor = (tool: string): string => {
  // A shell prompt's λ (as in Cmder): a > read as a fold arrow beside the sections' arrows.
  if (tool === 'Bash' || tool === 'PowerShell') return 'λ'
  if (tool === 'Read') return '·'
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') return '+'
  if (tool === 'Grep' || tool === 'Glob' || tool === 'WebSearch') return '?'
  if (tool === 'Agent' || tool === 'Task') return '@'
  if (tool === 'Skill') return '*'
  if (tool === 'WebFetch' || tool.startsWith('mcp__')) return '~'

  return '-'
}

// The task list: this app's update_plan, or the terminal's TodoWrite.
// Held steps (open only for helpers still running) are not Main's: advance and start
// leave them alone, as the app already counts them done.
// Where each old step went in a whole new list: matched by title (each old step used
// once, in order), so a step inserted or moved keeps its helpers, issues and times.
// -1: the step is gone.
export const stepMoves = (old: Step[], next: Step[]): number[] => {
  const taken = new Set<number>()

  return old.map(o => {
    const at = next.findIndex((n, j) => !taken.has(j) && n.title === o.title)
    if (at >= 0) taken.add(at)

    return at
  })
}

export const applyPlan = (steps: Step[], tool: string, input: Record<string, unknown>, now: number, held: number[] = []): Step[] | undefined => {
  // `prevOf` gives a step's earlier self, whose start and end times it keeps.
  // `keepStopped`: a step a stopped reply left (in progress, with an end) stays Stopped
  // through an update that doesn't touch it; only starting it again (`restarted`) or a
  // whole new list clears its end.
  const mark = (list: Step[], prevOf: (i: number) => Step | undefined = i => steps[i], keepStopped = false, restarted = -1): Step[] =>
    list.map((s, i) => {
      const prev = prevOf(i)
      // A step that arrives already done (a plan sent with finished work in it) was never
      // seen running: it has no start, so it shows no time (not "0:00") and stays out
      // of the time-left estimate.
      const startedAt = s.status === 'pending' ? undefined : s.status === 'completed' && prev?.startedAt === undefined ? undefined : prev?.startedAt ?? now
      const staysStopped = keepStopped && i !== restarted && s.status === 'in_progress' && prev?.status === 'in_progress' && !held.includes(i)
      const endedAt = s.status === 'completed' ? prev?.endedAt ?? now : staysStopped ? prev?.endedAt : undefined

      return { ...s, startedAt, endedAt }
    })
  const whole = (items: Record<string, unknown>[]): Step[] => {
    const list = items.map(t => ({
      title: str(t.content),
      status: (str(t.status) as Step['status']) || 'pending',
    }))
    const moves = stepMoves(steps, list)

    return mark(list, i => steps[moves.indexOf(i)])
  }

  if (tool === 'TodoWrite' && Array.isArray(input.todos)) return whole(input.todos as Record<string, unknown>[])
  if (tool !== 'mcp__ccd_turn__update_plan') return undefined
  if (Array.isArray(input.items)) return whole(input.items as Record<string, unknown>[])
  let list: Step[] = steps.map(s => ({ ...s }))
  const set = (i: number, status: Step['status']) => {
    const one = list[i]
    if (one) list[i] = { ...one, status }
  }
  if (input.advance === true) {
    set(currentStep(list, held), 'completed')
    set(list.findIndex(s => s.status === 'pending'), 'in_progress')
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done as number[]) set(n - 1, 'completed')
  }
  if (typeof input.start === 'number') {
    list = list.map((s, i) => (s.status === 'in_progress' && !held.includes(i) ? { ...s, status: 'pending' as const } : s))
    set(input.start - 1, 'in_progress')
  }

  return mark(list, i => steps[i], true, typeof input.start === 'number' ? input.start - 1 : -1)
}

export const etaText = (steps: Step[], now: number): string | undefined => {
  const done = steps.filter(s => s.status === 'completed' && s.startedAt !== undefined && s.endedAt !== undefined)
  const left = steps.filter(s => s.status !== 'completed').length
  if (done.length < 2 || left === 0) return undefined
  const avg = done.reduce((n, s) => n + ((s.endedAt ?? now) - (s.startedAt ?? now)), 0) / done.length
  const lo = Math.max(1, Math.round((avg * left * 0.6) / 60000))
  const hi = Math.max(lo + 1, Math.round((avg * left * 1.4) / 60000))

  return `about ${lo}–${hi} min left`
}

// The app ticks off the step still in progress when a reply ends normally (the model
// leaves the last one in progress for it), but no tool call says so: do it here too.
// A step with a helper still running stays in progress (held) until its last helper
// finishes. `since`: only steps started at or after it (a turn's own steps).
export function tickOff(s: Snap, t: number, since = -Infinity): { steps: Step[]; heldSteps?: number[] } {
  const held = new Set(s.heldSteps ?? [])
  const steps = s.steps.map((st, i) => {
    if (st.status !== 'in_progress' || held.has(i) || (st.startedAt ?? -Infinity) < since) return st
    if (activeHelpersIn(s, i).length) {
      held.add(i)

      return st
    }

    return { ...st, status: 'completed' as const, endedAt: st.endedAt ?? t }
  })

  return { steps, heldSteps: held.size ? [...held] : undefined }
}

// ---------- Limits, cost and context ----------

// spend_limit: a spending cap (an organisation's, through a Claude gateway), reported
// as a percentage only, from the gateway's own estimate; past 100 once exceeded.
export function limitName(kind: string): string {
  return /five|5h|session/i.test(kind) ? '5-hour' : /seven|week|7d/i.test(kind) ? 'Weekly' : /spend/i.test(kind) ? 'Spend' : kind
}

// How much of a limit the task used, in percentage points: the 5-hour window, else a
// spending cap, as reported now against when the task started. Undefined when either
// reading is missing, or when the window reset meanwhile (the two can't be compared).
export const limitUse = (s: Snap): { kind: string; pct: number } | undefined => {
  const pick = (ls: Limit[]) => ls.find(l => /five|5h|session/i.test(l.kind)) ?? ls.find(l => /spend/i.test(l.kind))
  const now = pick(s.usage.limits)
  const was = now && (s.limitsAtStart ?? []).find(l => l.kind === now.kind)
  if (!now || !was) return undefined
  const a = was.resetsAt ? Date.parse(was.resetsAt) : NaN
  const b = now.resetsAt ? Date.parse(now.resetsAt) : NaN
  if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > 60_000) return undefined
  const d = now.pct - was.pct
  if (d < 0) return undefined

  return { kind: now.kind, pct: Math.round(d * 10) / 10 }
}

// A plan with a 5-hour window measures a task in it; dollars are for plans billed by
// spend (no 5-hour window reported), never mixed in where one is.
export const hasFiveHour = (ls: Limit[]): boolean => ls.some(l => /five|5h|session/i.test(l.kind))

// The footer's two limit columns, after Context. Normally 5-hour then Weekly. A spending
// cap beside them (extra usage on a subscription) shows only while it is being drawn on,
// that is once a window is at 100%: then that window, then Spend (Weekly when both are
// full, as the 5-hour reset alone wouldn't help). With no window at all (a gateway
// account), Spend alone. A window past its reset counts as 0%.
export const footerLimits = (ls: Limit[], now: number): Limit[] => {
  const pctOf = (l: Limit) => (isPastReset(l, now) ? 0 : l.pct)
  const five = ls.find(l => /five|5h|session/i.test(l.kind))
  const week = ls.find(l => /seven|week|7d/i.test(l.kind))
  const spend = ls.find(l => /spend/i.test(l.kind))
  const windows = [five, week].filter((l): l is Limit => !!l)
  const others = ls.filter(l => l !== five && l !== week && l !== spend)
  if (!spend) return [...windows, ...others].slice(0, 2)
  if (!windows.length) return [spend, ...others].slice(0, 2)
  const full = [week, five].find(l => l && pctOf(l) >= 100)

  return full ? [full, spend] : [...windows, ...others].slice(0, 2)
}

// The task's cost so far, as /cost estimates it; undefined where the host keeps none.
export const taskCost = (s: Snap): number | undefined =>
  s.usage.costUsd !== undefined && s.costAtStart !== undefined ? Math.max(0, s.usage.costUsd - s.costAtStart) : undefined

// A context reading applied to the usage, unless it is the stale pre-compaction
// figure the engine keeps reporting until the next model request.
// The engine's percent is against the model's whole window (1M), but a session can
// compact sooner (the person's 400K limit); the app's meter measures against that, so
// the reading is too whenever it is smaller.
export function withContext(s: Snap, pct: number | undefined, tokens: number | undefined, window: number | undefined, compactWindow: number | undefined = s.usage.compactWindow): Usage {
  const full = window ?? s.usage.contextWindow
  const tok = tokens ?? (pct !== undefined && full ? (pct * full) / 100 : undefined)
  const kept = compactWindow || undefined
  if (s.ctxStaleAbove !== undefined && tok !== undefined && tok >= s.ctxStaleAbove * 0.9) return { ...s.usage, compactWindow: kept }
  const win = kept && (!full || kept < full) ? kept : full
  // No reading at all (the engine's didn't come): the figure shown stays.
  const p = tok !== undefined && win ? (tok / win) * 100 : pct ?? s.usage.contextPct

  return { ...s.usage, contextPct: p, contextTokens: tokens ?? s.usage.contextTokens, contextWindow: win, compactWindow: kept }
}

// ---------- task details (Recent tasks, the finished task's line) ----------

// A file as the details name it: its folder and name, always ("auth/index.ts"); a file
// at the top of the project, its name alone.
export const fileLabel = (path: string): string => path.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/')

// A token count for a line of text: exact below 1,000 ("152 tokens"), else rounded
// ("~6.1k tokens", "~131k tokens").
export const tokensPhrase = (n: number): string => (n < 1000 ? `${n} tokens` : `~${agentTokensText(n)} tokens`)

// A share of the 5-hour window: whole points; "under 1%" below one (the limit is
// reported in whole points, so a small task usually moves it by none).
export const fiveHourShare = (pct: number): string => (pct < 1 ? 'under 1%' : `${Math.round(pct)}%`)

// When a task ran: "Today 2:14 PM", "Yesterday 9:05 PM", "Mon 9:05 PM" within the week,
// else "Dec 3 9:05 PM".
export const whenText = (at: number, now: number): string => {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000)
  if (days <= 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`

  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`
}

// Helpers that took part, grouped by name in order of first appearance: "3 Explore, Reviewer".
export const helpersText = (names: string[]): string => {
  const counts = new Map<string, number>()
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1)

  return [...counts].map(([n, c]) => (c > 1 ? `${c} ${n}` : n)).join(', ')
}

// One row of an opened task's details: a label (drawn gray, in a fixed column) and its
// value (drawn in the text colour). Only a check's result has a colour of its own:
// 'good' (passed, sage) or 'bad' (failed, red), as in Verification.
export type DetailPart = { text: string; tone?: 'good' | 'bad' }
export type DetailRow = { label: string; parts: DetailPart[] }
const row = (label: string, text: string): DetailRow => ({ label, parts: [{ text }] })

// The rows an opened Recent tasks row shows, each left out when it has nothing to say:
// when and where, the model, what it used, which files, its checks (failed ones in red;
// failed commands are no "unresolved" list: Claude says in its reply when one matters),
// its helpers, skills and connectors. A task saved before these details existed shows
// what it has. `overlapped`: another chat's task ran at the same time (its use is in the
// 5-hour share).
export const taskDetail = (r: Summary, ctx: { now: number; overlapped: boolean }): DetailRow[] => {
  const rows: DetailRow[] = []
  // No "this chat": each chat lists only its own tasks.
  rows.push(row('When', whenText(r.startedAt, ctx.now)))
  const model = modelName(r.model).split(' ')[0] ?? ''
  const modelText = [model, r.effort ? `${r.effort} effort` : ''].filter(Boolean).join(' · ')
  if (modelText) rows.push(row('Model', modelText))
  const use = [
    r.tokens ? tokensPhrase(r.tokens) : '',
    r.limitPct !== undefined && r.limitKind && !/spend/i.test(r.limitKind) ? `${ctx.overlapped ? '~' : ''}${fiveHourShare(r.limitPct)} of your 5-hour limit` : '',
    r.isBilled && r.costUsd !== undefined ? `~${usd(r.costUsd)}` : '',
    r.limitPct !== undefined && r.limitKind && /spend/i.test(r.limitKind) ? `${pctText(r.limitPct)}% of your spending limit` : '',
  ].filter(Boolean)
  if (use.length) rows.push(row('Used', use.join(' · ')))
  if (r.files > 0) {
    const names = r.fileNames ?? []
    const more = r.files - names.length
    rows.push(row('Files', `${r.files} changed${names.length ? `: ${names.join(', ')}${more > 0 ? ` +${more} more` : ''}` : ''}`))
  }
  const checks: DetailPart[] = []
  for (const c of r.checks ?? []) {
    checks.push({ text: `${checks.length ? ' · ' : ''}${c.kind} ` }, { text: c.ok ? 'passed' : 'failed', tone: c.ok ? 'good' : 'bad' })
  }
  if (checks.length) rows.push({ label: 'Checks', parts: checks })
  if (r.helpers) rows.push(row('Helpers', r.helpers))
  if (r.skills?.length) rows.push(row(r.skills.length > 1 ? 'Skills' : 'Skill', r.skills.join(', ')))
  if (r.connectors?.length) rows.push(row(r.connectors.length > 1 ? 'Connectors' : 'Connector', r.connectors.join(', ')))

  return rows
}

// Typical command durations, by command. `at`: when the command last ran (older saves
// have none). Every chat reads and rewrites the whole store, and an uncapped set had
// grown to 14,000 commands (4 MB) by Dec 2026, so it keeps the newest DURATIONS_KEPT.
export type Durations = Record<string, { ms: number; n: number; at?: number }>
export const DURATIONS_KEPT = 1500

// The newest `keep` commands, by when they last ran, then by how often.
export function capDurations(d: Durations, keep = DURATIONS_KEPT): Durations {
  const keys = Object.keys(d)
  if (keys.length <= keep) return d
  const kept = keys.sort((a, b) => (d[b]!.at ?? 0) - (d[a]!.at ?? 0) || d[b]!.n - d[a]!.n).slice(0, keep)

  return Object.fromEntries(kept.map(k => [k, d[k]!]))
}

// The line on top of the pane when a drawing doesn't finish. Too slow (a busy PC) is
// quiet, as it passes by itself: over the last drawing, or alone before there is one.
// A real error says so, as it won't pass.
export function paneNote(kind: 'throw' | 'timeout' | undefined, hasLast: boolean): { text: string; isQuiet: boolean } {
  if (kind === 'timeout')
    return {
      text: hasLast ? 'Catching up: this PC is busy, so the panel may be a few seconds behind.' : 'Activity panel is catching up. This PC is busy right now; it will appear as soon as it can.',
      isQuiet: true,
    }

  return { text: "The activity panel couldn't draw its latest update. Claude keeps working normally; tell Claude what you were doing so it can fix the panel.", isQuiet: false }
}

// Whether two values hold the same data. An object's own fields first by reference (cheap
// for a long task, where most parts carry over untouched), then what differs as JSON,
// which leaves out undefined fields, as the store does.
export const isSame = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>]
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!Object.is(x[k], y[k]) && JSON.stringify(x[k]) !== JSON.stringify(y[k])) return false
  }

  return true
}

// Keeps buttons from one drawing to the next. The engine gives each Button built a number
// (its handle) and answers only those of the newest drawing, so a click landing as the
// panel redrew was lost: the app logged "ui_press not handled". A Button reused keeps its
// number. `sig` names all that a button shows and does, so one that would differ in
// anything is built anew. Drawings overlap when the PC is busy, so a new one is shared the
// moment it is built: two drawings each building their own left the one on screen dead.
// A drawing that finishes lets go of what neither it nor a newer one used.
export function makeKeeper<T>() {
  const sites = new Map<string, Map<string, { el: T; usedBy: number }>>()
  let drawings = 0

  return (site: string) => {
    const kept = sites.get(site) ?? new Map<string, { el: T; usedBy: number }>()
    sites.set(site, kept)
    const drawing = (drawings += 1)

    return {
      keep: (sig: unknown[], build: () => T): T => {
        const id = JSON.stringify(sig)
        const was = kept.get(id)
        const el = was ? was.el : build()
        kept.set(id, { el, usedBy: Math.max(drawing, was?.usedBy ?? 0) })

        return el
      },
      done: () => {
        for (const [id, { usedBy }] of kept) if (usedBy < drawing) kept.delete(id)
      },
    }
  }
}
