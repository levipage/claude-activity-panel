import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  Action,
  AgentRow,
  BgTask,
  BgTime,
  Device,
  DeviceUse,
  FileTouch,
  InPlay,
  Limit,
  Prefs,
  Snap,
  Subchat,
  SubchatState,
  Summary,
  Waiting,
} from '../types'
import {
  fileLabel,
  fiveHourShare,
  footerLimits,
  helpersText,
  taskDetail,
  tokensPhrase,
  activeHelpersIn,
  agentTokensText,
  applyPlan,
  bgEnded,
  bgStartedId,
  checkPart,
  connectorName,
  currentStep,
  describeCall,
  EDIT_TOOLS,
  etaText,
  firstLine,
  fmt,
  hasFiveHour,
  iconFor,
  inFlightText,
  workEndedAt,
  workFrom,
  reopenTask,
  slashCommand,
  isCodePath,
  isHelperActive,
  isMachine,
  isPastReset,
  isStepStopped,
  isTempPath,
  kTokens,
  limitDetail,
  limitName,
  limitUse,
  lines,
  liveText,
  messageTitle,
  modeName,
  modelName,
  pctText,
  plural,
  redact,
  relPath,
  reportLine,
  shortPath,
  stepMoves,
  stoppedLabel,
  str,
  stripCd,
  shortTempPaths,
  withShortCommands,
  taskCost,
  testCounts,
  tickOff,
  unresolvedKeys,
  usd,
  verifyKind,
  withContext,
} from './core'
import type { VerifyKind } from './core'
import { briefKey, fromHistory, fromTranscript, mergeFound, messagedId, parseNotes, parseStarted, prune, findSelf, START_TOOL, stateOf, utf8Length } from './subchats'
import type { Briefs, Scan, States } from './subchats'
import { adbCandidates, adbLabel, adbTargets, adbUse, agoText, applyList, DEVICE_WORD, devicesSummary, takeLists } from './devices'

// Observe-only by design: every tool call goes ahead first and is recorded
// beside it. Nothing here denies, rewrites or delays what Claude does.

const PANE = 'activity'
const TITLE = 'Activity'

const EMPTY: Snap = {
  steps: [],
  actions: [],
  files: [],
  inPlay: [],
  waiting: [],
  agents: [],
  usage: { limits: [], tokens: 0, cachedTokens: 0, mainTokens: 0 },
}

const DEFAULT_PREFS: Prefs = {
  showEarlier: false,
  showDone: false,
  toggled: [],
  flipped: [],
}

const snap = atom({ plugin: 'activity-panel', key: 'snap' } as const, EMPTY, { shape: 'snap-1' })
const prefs = atom({ plugin: 'activity-panel', key: 'prefs' } as const, DEFAULT_PREFS, {
  shape: 'prefs-3',
})
const recent = atom({ plugin: 'activity-panel', key: 'recent' } as const, [] as Summary[], {
  shape: 'recent-1',
})
const nowAtom = atom({ plugin: 'activity-panel', key: 'now' } as const, 0)
const paneOpen = atom({ plugin: 'activity-panel', key: 'paneOpen' } as const, false)
const subchatsAtom = atom({ plugin: 'activity-panel', key: 'subchats' } as const, [] as Subchat[], { shape: 'subchats-2' })
const selfAtom = atom({ plugin: 'activity-panel', key: 'self' } as const, '')
const devicesAtom = atom({ plugin: 'activity-panel', key: 'devices' } as const, [] as Device[])
const deviceUseAtom = atom({ plugin: 'activity-panel', key: 'deviceUse' } as const, [] as DeviceUse[])

type Durations = Record<string, { ms: number; n: number }>

// Each helper's latest run (its turn id), so a late or repeated end of an earlier run
// never stands as the outcome of the current one.
const runOf = new Map<string, string>()

// ---------- module state (rebuilt from $.store at each load) ----------

let cwd = ''
let durations: Durations = {}
let lastAgentPoll = 0
let lastRefresh = 0
let lastTick = 0
// How many images the last message carried when it had no text (0 otherwise), and
// when it was sent: the turn it starts follows at once, so an older one is stale (a
// message that never started a turn must not make a later continuation a new task).
let imagesOnly = 0
let imagesAt = 0
const IMAGES_FRESH_MS = 10_000

// ---------- Debug file (only where a `debug` folder sits in the mod's folder) ----------
// What the engine last told this mod, raw, so a wrong-looking panel can be checked
// against real data. Off unless `<mod folder>/debug/` exists: that folder is kept
// out of Git, so a copy installed from GitHub never writes anything.

type DebugRaw = { agents?: unknown; background?: unknown; state?: unknown }
const debugRaw: DebugRaw = {}
let debugDir: string | null | undefined // undefined: not looked up yet
let lastDebugJson = ''
let lastDebugAt = 0

async function findDebugDir($: EngineInterface): Promise<string | null> {
  if (debugDir !== undefined) return debugDir
  try {
    const root = ((await $.process.hookEnv()).CLAUDE_PLUGIN_ROOT ?? '').replace(/[\\/]+$/, '')
    const dir = root ? `${root}/debug` : ''
    debugDir = dir && (await $.fs.exists(dir)) ? dir : null
  } catch {
    debugDir = null
  }

  return debugDir
}

// Writes this chat's raw data (masked like the panel), at most every 5 s and only
// when it changed. One file per chat, named by its session (transcript) id.
async function writeDebug($: EngineInterface, force = false) {
  try {
    const dir = await findDebugDir($)
    if (!dir) return
    const t = await $.clock.now()
    if (!force && t - lastDebugAt < 5000) return
    const s = await read($, snap)
    const body = {
      title: s.title,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      shown: { agents: s.agents.map(a => ({ id: a.id, name: a.name, status: a.status, endedAt: a.endedAt })), background: s.background ?? [], waiting: s.waiting },
      raw: debugRaw,
    }
    const json = redact(JSON.stringify(body, null, 2))
    if (json === lastDebugJson) return
    lastDebugJson = json
    lastDebugAt = t
    const id = await $.session.id()
    await $.fs.write(`${dir}/${id}.json`, `${JSON.stringify({ savedAt: new Date(t).toISOString() })}\n${json}\n`)
  } catch {
    // debugging aid only
  }
}
const toasted = new Set<string>()
// Each helper's last recorded action, kept across tasks (a task's own list starts empty).
const lastActionOf = new Map<string, string>()
const startedById = new Map<string, Promise<unknown>>()

function toastOnce($: EngineInterface, key: string, text: string) {
  if (toasted.has(key)) return
  toasted.add(key)
  $.ui.toast(text)
}

// Each main-loop model request: count it, and note the model and effort it ran at.
async function noteStep($: EngineInterface, model: string, effort?: string | number) {
  await update($, snap, s =>
    s.startedAt === undefined || s.endedAt !== undefined || s.isDemo
      ? s
      : {
          ...s,
          mainModel: model || s.mainModel,
          mainEffort: effort !== undefined ? String(effort) : s.mainEffort,
          usage: { ...s.usage, requests: (s.usage.requests ?? 0) + 1 },
        },
  )
}

// The demo's three views: two helpers with one waiting on you (multi), Main alone
// at work (single), and a finished task (done).
type DemoKind = 'multi' | 'single' | 'done'

function buildDemoKind(real: Snap, t: number, kind: DemoKind): Snap {
  const base = buildDemo(real, t)
  if (kind === 'multi') return base
  if (kind === 'single') {
    // Main alone: no helpers, nothing waiting on you; its current step is at work.
    return { ...base, agents: [], agentSteps: {}, waiting: [] }
  }
  // Done: every step finished, helpers finished, nothing running or waiting.
  const end = t - 20_000

  return {
    ...base,
    endedAt: end,
    waiting: [],
    steps: base.steps.map((st, i, all) => ({
      ...st,
      status: 'completed' as const,
      startedAt: st.startedAt ?? (all[i - 1]?.endedAt ?? end - 60_000),
      endedAt: st.endedAt ?? (i === all.length - 1 ? end : end - (all.length - 1 - i) * 30_000),
    })),
    agents: base.agents.map(a => ({ ...a, status: 'done' as const, endedAt: a.endedAt ?? end - 40_000 })),
    actions: base.actions.map(a => (a.status === 'running' ? { ...a, status: 'ok' as const, endedAt: end - 25_000 } : a)),
  }
}

// Sample data for /activity-demo: a task mid-way with one agent waiting on you,
// a failure, files and steps. Usage stays real (it is the session's own).
function buildDemo(real: Snap, t: number): Snap {
  const ago = (s: number) => t - s * 1000
  const act = (id: string, step: number, icon: string, label: string, key: string, start: number, took: number | undefined, status: Action['status'], extra: Partial<Action> = {}): Action => ({
    id: `demo-${id}`,
    tool: ({ '⌕': 'Grep', '◦': 'Read', '✎': 'Edit', '›': 'Bash' } as Record<string, string>)[icon] ?? 'Bash',
    icon,
    label,
    key,
    startedAt: ago(start),
    endedAt: took === undefined ? undefined : ago(start) + took * 1000,
    status,
    step,
    failStreak: 0,
    ...extra,
  })

  return {
    ...EMPTY,
    isDemo: true,
    title: 'Fix login redirect',
    startedAt: ago(374),
    mainModel: real.mainModel ?? 'claude-opus-5-5',
    // The session's own settings, never made up: absent ones are left out.
    mainEffort: real.mainEffort,
    permissionMode: real.permissionMode,
    // Sample tokens per agent (they add up to the task's); the limits stay the real ones,
    // and the task "started" 12 points lower on the 5-hour window, for its share.
    usage: {
      ...real.usage,
      tokens: 131_000,
      cachedTokens: 311_000,
      mainTokens: 48_000,
      requests: 7,
      agentTokens: { main: 48_000, 'demo-reviewer': 22_000, 'demo-explore': 31_000, 'demo-explore-2': 18_000, 'demo-explore-3': 12_000 },
    },
    limitsAtStart: real.usage.limits.map(l => (/five|5h|session/i.test(l.kind) ? { ...l, pct: Math.max(0, l.pct - 12) } : l)),
    steps: [
      { title: 'Find where the redirect is set', status: 'completed', startedAt: ago(374), endedAt: ago(283) },
      { title: 'Fix session handling', status: 'completed', startedAt: ago(283), endedAt: ago(143) },
      { title: 'Run and fix tests', status: 'in_progress', startedAt: ago(143) },
      { title: 'Review the change', status: 'pending' },
      { title: 'Summarise for you', status: 'pending' },
    ],
    actions: [
      act('1', 0, '⌕', 'Search "redirectTo"', 'grep:redirectTo', 370, 1, 'ok'),
      act('2', 0, '◦', 'Read src/auth/session.ts', 'read:session', 360, 1, 'ok'),
      // Lint fails three times within about a minute and a half, with two edits to the
      // same file between: the repeated-failure line under Unresolved.
      act('3a', 1, '›', 'npm run lint', 'sh:npm run lint', 270, 6, 'error', { errorText: "src/auth/session.ts:42 'token' is defined but never used", failStreak: 1 }),
      act('3', 1, '✎', 'Edit src/auth/session.ts', 'edit:src/auth/session.ts', 250, 1, 'ok'),
      act('3b', 1, '›', 'npm run lint', 'sh:npm run lint', 235, 6, 'error', { errorText: "src/auth/session.ts:42 'token' is defined but never used", failStreak: 2 }),
      act('3c', 1, '✎', 'Edit src/auth/session.ts', 'edit:src/auth/session.ts', 220, 1, 'ok'),
      act('4', 1, '›', 'npm run lint', 'sh:npm run lint', 200, 6, 'error', { errorText: "src/auth/session.ts:42 'token' is defined but never used", failStreak: 3 }),
      act('5', 2, '›', 'npm run build', 'sh:npm run build', 130, 8, 'fixed', { errorText: "Cannot find module './config'" }),
      act('6', 2, '✎', 'Edit src/routes/login.tsx', 'edit:login', 110, 1, 'ok'),
      act('7', 2, '›', 'npm run build', 'sh:npm run build', 100, 8, 'ok'),
      act('8', 2, '›', 'npm test -- auth', 'sh:npm test -- auth', 42, undefined, 'running'),
      // The helpers' own actions, as a real session records them (their live line).
      act('9', 0, '⌕', 'Search "redirectTo("', 'grep:redirectTo(', 290, 2, 'ok', { agentId: 'demo-explore' }),
      // The Reviewer edits a file Main also edited: Files shows "Edited by Main and Reviewer".
      act('9b', 2, '✎', 'Edit src/auth/session.ts', 'edit:src/auth/session.ts', 120, 1, 'ok', { agentId: 'demo-reviewer' }),
      act('10', 2, '›', 'git diff main', 'sh:git diff main', 38, undefined, 'running', { agentId: 'demo-reviewer' }),
    ],
    files: [
      { path: 'src/auth/session.ts', isChanged: true, added: 6, removed: 2 },
      { path: 'src/routes/login.tsx', isChanged: true, added: 3, removed: 1 },
      { path: 'src/middleware.ts', isChanged: false, added: 0, removed: 0 },
      { path: 'src/config.ts', isChanged: false, added: 0, removed: 0 },
    ],
    inPlay: [{ kind: 'skill', name: 'code-review', by: ['demo-reviewer'] }, { kind: 'skill', name: 'mod-lessons', by: ['main', 'demo-explore'] }],
    waiting: [{ agentId: 'demo-reviewer', who: 'Reviewer', what: 'approve git diff main', since: ago(38) }],
    // As a real session records it: the step Main was on when it started each helper.
    // Three Explore helpers in the first step: the plan shows "3 agents" there.
    agentSteps: { 'demo-reviewer': 2, 'demo-explore': 0, 'demo-explore-2': 0, 'demo-explore-3': 0 },
    agents: [
      { id: 'demo-reviewer', name: 'Reviewer', model: 'claude-sonnet-5-5', status: 'waiting', startedAt: ago(130), tokens: 22_000, color: 1, task: 'Review the session fix' },
      { id: 'demo-explore', name: 'Explore', model: 'claude-haiku-5-5', status: 'done', startedAt: ago(300), endedAt: ago(238), tokens: 31_000, color: 2, task: 'Find callers of redirectTo' },
      { id: 'demo-explore-2', name: 'Explore', model: 'claude-haiku-5-5', status: 'done', startedAt: ago(280), endedAt: ago(242), tokens: 18_000, color: 3, task: 'Find where sessions are stored' },
      { id: 'demo-explore-3', name: 'Explore', model: 'claude-haiku-5-5', status: 'done', startedAt: ago(250), endedAt: ago(221), tokens: 12_000, color: 4, task: 'Find the login routes' },
    ],
    // The first line of each finished helper's report (the Reviewer's shows once it is done).
    results: {
      'demo-reviewer': 'No blocking issues. One nit: the session timeout is still hard-coded.',
      'demo-explore': 'Found 4 callers. Two omit the return URL.',
      'demo-explore-2': 'Sessions are stored in Redis with a 30-minute TTL.',
      'demo-explore-3': 'Both login routes use the same redirect handler.',
    },
  }
}

type UsageCounts = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

// One request's tokens. "New" is what it added; cache reads are the conversation
// re-read. Some reports count cache reads and writes inside input_tokens too:
// take only the part of the input that is neither.
async function noteUsage($: EngineInterface, u: UsageCounts, agentId?: string) {
  const read_ = u.cache_read_input_tokens ?? 0
  const made = u.cache_creation_input_tokens ?? 0
  const input = u.input_tokens ?? 0
  const uncached = input >= read_ + made ? input - read_ - made : input
  const fresh = uncached + (u.output_tokens ?? 0) + made
  const who = agentId ?? 'main'
  // Counted after Main's reply too: helpers left running in the background (and Main's
  // turns on their results) are still this task's work, until the next task starts.
  await update($, snap, s =>
    s.startedAt === undefined || s.isDemo
      ? s
      : {
          ...s,
          usage: {
            ...s.usage,
            tokens: s.usage.tokens + fresh,
            cachedTokens: s.usage.cachedTokens + read_,
            mainTokens: s.usage.mainTokens + (agentId === undefined ? fresh : 0),
            agentTokens: { ...s.usage.agentTokens, [who]: (s.usage.agentTokens?.[who] ?? 0) + fresh },
          },
        },
  )
}

async function noteCutOff($: EngineInterface, who: string) {
  await update($, snap, s =>
    s.startedAt === undefined || (s.cutOff ?? []).includes(who) ? s : { ...s, cutOff: [...(s.cutOff ?? []), who] },
  )
  const s = await read($, snap)
  const name = who === 'main' ? 'Claude' : s.agents.find(a => a.id === who)?.name ?? 'An agent'
  toastOnce($, `cut:${who}`, `${name} ran out of output room and may have stopped partway`)
}

async function noteMode($: EngineInterface, mode?: string, effort?: { level?: string }, agentId?: string) {
  if (agentId) return
  const level = effort?.level
  if (!mode && !level) return
  await update($, snap, s =>
    (mode && mode !== s.permissionMode) || (level && level !== s.mainEffort)
      ? { ...s, permissionMode: mode ?? s.permissionMode, mainEffort: level ?? s.mainEffort }
      : s,
  )
}

// Opening it is the person's wish to see it: remembered, so the next session opens it too.
// Fold choices belong to each chat; the store only keeps the latest choice per section,
// for chats that start later (read once, at session start). A chat never reads them back
// while it runs: live syncing between chats lost clicks to races.
// Saves one choice, leaving the others as they are: another chat may have saved newer
// ones since this chat started, and writing this chat's whole set would undo them.
// Only the choices are saved: view state (filters, "show earlier") stays the chat's own.
async function saveChoice($: EngineInterface, id: string, open: boolean) {
  const stored = (await $.store.get('prefs')) as Prefs | undefined
  const chosen = stored && typeof stored === 'object' && stored.chosen && typeof stored.chosen === 'object' ? stored.chosen : {}
  await $.store.set('prefs', { chosen: { ...chosen, [id]: open } })
}

// A click on a section's arrow: shown at once, saved for later chats afterwards (the
// store is shared and its lock can be slow). A failed save only means later chats
// don't start with it; this chat keeps the click.
async function chooseNow($: EngineInterface, id: string, open: boolean) {
  await update($, prefs, x => ({ ...x, chosen: { ...(x.chosen ?? {}), [id]: open } }))
  void saveChoice($, id, open).catch(() => undefined)
}

async function openPane($: EngineInterface) {
  const r = await $.ui.open({ id: PANE, title: TITLE })
  await update($, paneOpen, () => true)
  await $.store.set('paneClosed', false)

  return r
}



// ---------- Git: what actually changed ----------
// The edit tools are not the only way files change (scripts, formatters, generators,
// a branch switch), so in a Git repository the task's changed files come from Git:
// each changed file's content hash at the task's start, compared with now. Outside a
// repository (or without git) this gives null, and the count stays the edit tools'.

type GitState = { root: string; files: Record<string, string> }
// The Git state when the current task started, tied to that task (its startedAt), so a
// check can never compare a newer task with an older task's baseline. Taken without
// holding the turn: a check waits for it instead.
let gitBase: { startedAt: number; state: Promise<GitState | null> } | null = null
let lastGitCheck = 0

async function gitState($: EngineInterface): Promise<GitState | null> {
  try {
    const top = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { timeoutMs: 10_000 })
    if (top.exitCode !== 0) return null
    const root = top.stdout.trim()
    // --no-optional-locks: a status run beside Claude's own git commands must never take
    // the index lock, or Claude's `git add` / `commit` could fail on index.lock.
    const st = await $.process.run(['git', '--no-optional-locks', '-c', 'core.quotepath=off', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], {
      cwd: root,
      timeoutMs: 20_000,
    })
    if (st.exitCode !== 0) return null
    // Entries: "XY path", NUL-separated; a rename or copy is followed by its old path.
    const entries = st.stdout.split('\0').filter(Boolean)
    const files: Record<string, string> = {}
    const present: string[] = []
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] as string
      const code = entry.slice(0, 2)
      const path = entry.slice(3)
      if (code[0] === 'R' || code[0] === 'C') i++
      if (code.includes('D')) files[path] = 'deleted'
      else present.push(path)
    }
    if (present.length) {
      const h = await $.process.run(['git', 'hash-object', '--stdin-paths'], { cwd: root, stdin: `${present.join('\n')}\n`, timeoutMs: 20_000 })
      const hashes = h.stdout.split('\n').filter(Boolean)
      if (h.exitCode === 0 && hashes.length === present.length) {
        present.forEach((p, k) => {
          files[p] = hashes[k] ?? '?'
        })
      } else {
        // One path git can't hash (a submodule's folder, a file gone since `status`)
        // stops the batch, and every path after it would read as unchanged: hash them
        // one by one instead, the unhashable ones by name only. Capped, as each is a run.
        for (const [k, p] of present.entries()) {
          if (k >= 300) {
            files[p] = '?'
            continue
          }
          const one = await $.process.run(['git', 'hash-object', '--', p], { cwd: root, timeoutMs: 10_000 }).catch(() => undefined)
          files[p] = one && one.exitCode === 0 ? one.stdout.trim() : `unhashable:${p}`
        }
      }
    }

    return { root, files }
  } catch {
    return null
  }
}

// A new task's Git baseline, taken in the background (see gitBase).
function startGitBase($: EngineInterface, startedAt: number) {
  const state = gitState($)
  gitBase = { startedAt, state }
  try {
    $.session.waitUntil(state, { label: 'activity-panel git baseline' })
  } catch {
    // only matters for a headless run's exit
  }
}

// Marks every file Git shows changed since the task that started at `startedAt` began
// (counts unknown: 0/0). Only into that task, and only against its own baseline.
async function noteGitChanges($: EngineInterface, startedAt: number | undefined) {
  const base = gitBase
  if (!base || startedAt === undefined || base.startedAt !== startedAt) return
  const start = await base.state
  if (!start) return
  const now = await gitState($)
  if (!now || now.root !== start.root) return
  let paths = [...new Set([...Object.keys(start.files), ...Object.keys(now.files)])].filter(p => start.files[p] !== now.files[p])
  // A file that was changed at the start and is clean now was committed (or restored),
  // not necessarily edited: it changed only if its content differs from the start's.
  const gone = paths.filter(p => now.files[p] === undefined && start.files[p] !== undefined)
  if (gone.length) {
    const same = new Set<string>()
    for (const p of gone.slice(0, 300)) {
      const was = start.files[p]
      const h = await $.process.run(['git', 'hash-object', '--', p], { cwd: now.root, timeoutMs: 10_000 }).catch(() => undefined)
      if (!h) continue
      // A deletion committed: still gone. Otherwise, the same content as at the start.
      if (was === 'deleted' ? h.exitCode !== 0 : h.exitCode === 0 && h.stdout.trim() === was) same.add(p)
    }
    paths = paths.filter(p => !same.has(p))
  }
  if (!paths.length) return
  await update($, snap, s => {
    if (s.startedAt !== startedAt || s.isDemo) return s
    let files = s.files
    for (const p of paths) {
      const path = relPath(`${now.root}/${p}`, cwd)
      const at = files.findIndex(f => f.path === path)
      if (at < 0) files = [...files, { path, isChanged: true, added: 0, removed: 0 }]
      else if (!files[at]?.isChanged) files = files.map((f, i) => (i === at ? { ...f, isChanged: true } : f))
    }

    return files === s.files ? s : { ...s, files }
  })
}

// Work after Main's reply (background helpers, Main's turns on their results) adds to
// the finished task's figures: its Recent entry takes them too.
async function patchRecentUsage($: EngineInterface) {
  const s = await read($, snap)
  if (s.startedAt === undefined || s.endedAt === undefined || !s.summary || s.isDemo) return
  const use = limitUse(s)
  const fresh = { tokens: s.usage.tokens, costUsd: taskCost(s), limitPct: use?.pct, limitKind: use?.kind }
  const list = await read($, recent)
  const at = list.findIndex(r => r.startedAt === s.startedAt)
  const old = at >= 0 ? list[at] : undefined
  if (!old || (old.tokens === fresh.tokens && old.limitPct === fresh.limitPct && old.costUsd === fresh.costUsd)) return
  const startedAt = s.startedAt
  await update($, snap, x => (x.startedAt === startedAt && x.summary ? { ...x, summary: { ...x.summary, ...fresh } } : x))
  await saveRecent($, { ...old, ...fresh })
}

// The first three changed files, folder and name, for an opened Recent tasks row.
const changedNames = (s: Snap): string[] =>
  s.files
    .filter(f => f.isChanged && !isTempPath(f.path))
    .slice(0, 3)
    .map(f => fileLabel(relPath(f.path, cwd)))

// What an opened Recent tasks row shows beyond the counts: the model and effort, the chat,
// which files, each check's last result, what was left unresolved, who helped, and the
// skills and connectors used. Bounded: three files, two unresolved names.
function taskDetails(s: Snap, chat: string | undefined): Partial<Summary> {
  const VERIFY: Record<string, string> = { tests: 'Tests', types: 'Type check', build: 'Build', lint: 'Lint' }
  const checks = (['tests', 'types', 'build', 'lint'] as const).flatMap(k => {
    const run = s.actions.filter(a => a.verify?.kind === k && !a.verify.inBackground && a.status !== 'running').at(-1)

    return run ? [{ kind: VERIFY[k] ?? k, ok: run.status !== 'error' }] : []
  })
  const helpers = helpersText(s.agents.map(a => a.name))

  return {
    model: s.mainModel,
    effort: s.mainEffort,
    chat,
    fileNames: changedNames(s),
    checks: checks.length ? checks : undefined,
    helpers: helpers || undefined,
    skills: s.inPlay.filter(p => p.kind === 'skill').map(p => p.name).slice(0, 5),
    connectors: s.inPlay.filter(p => p.kind === 'connector').map(p => p.name).slice(0, 5),
  }
}

// The finished task's Recent entry takes the changed-file count Git found after it.
async function patchRecentFiles($: EngineInterface, startedAt: number | undefined) {
  const s = await read($, snap)
  if (startedAt === undefined || s.startedAt !== startedAt) return
  const files = s.files.filter(f => f.isChanged).length
  const list = await read($, recent)
  const at = list.findIndex(r => r.startedAt === startedAt)
  if (at < 0 || list[at]?.files === files) return
  const fileNames = changedNames(s)
  const entry = { ...(list[at] as Summary), files, fileNames }
  await update($, snap, x => (x.startedAt === startedAt && x.summary ? { ...x, summary: { ...x.summary, files, fileNames } } : x))
  await saveRecent($, entry)
}

// A reply that did not end normally: stopped by the person, an API error, or a refusal.
type EndReason = NonNullable<Snap['endReason']>

// When Main's current turn started (for ticking off a turn's own steps after an
// automated message, which isn't a task of its own).
let mainTurnAt = 0

// The person's finished tasks: this chat's newest one merged into the list every chat
// shares (read now, not at session start), so another chat's tasks are kept. Each chat
// shows only its own (RECENT_PER_CHAT of them); the others' stay for telling when tasks
// overlapped. The oldest go past RECENT_KEPT in all.
const RECENT_PER_CHAT = 10
const RECENT_KEPT = 200
async function saveRecent($: EngineInterface, one: Summary) {
  const stored = (await $.store.get('recent').catch(() => undefined)) as Summary[] | undefined
  const base = Array.isArray(stored) ? stored : await read($, recent)
  const perChat = new Map<string, number>()
  const list = [one, ...base.filter(r => !(r.startedAt === one.startedAt && r.title === one.title))]
    .filter(r => {
      const n = (perChat.get(r.chat ?? '') ?? 0) + 1
      perChat.set(r.chat ?? '', n)

      return n <= RECENT_PER_CHAT
    })
    .slice(0, RECENT_KEPT)
  await $.store.set('recent', list).catch(() => undefined)
  await update($, recent, () => list)
}

// Typical command durations: only the ones this chat learned are written, into the
// stored set, so another chat's are kept.
const durationsLearned = new Set<string>()
async function saveDurations($: EngineInterface) {
  if (!durationsLearned.size) return
  const stored = (await $.store.get('durations').catch(() => undefined)) as Durations | undefined
  const merged: Durations = stored && typeof stored === 'object' ? { ...stored } : {}
  for (const k of durationsLearned) if (durations[k]) merged[k] = durations[k] as Durations[string]
  await $.store.set('durations', merged)
  durationsLearned.clear()
  durations = { ...merged, ...durations }
}

async function finishTask($: EngineInterface, reason?: EndReason) {
    const t = await $.clock.now()
    const chat = await $.session.id().catch(() => undefined)
    let summary: Summary | undefined
    let hadWork = false
    await update($, snap, s => {
      // A compaction still running ends when it does, not with the turn. Sample data
      // from /activity-demo is never finished or saved.
      if (s.startedAt === undefined || s.endedAt !== undefined || s.compactingSince !== undefined || s.isDemo) return s
      // This task's own work: helpers carried over from an earlier task's plan don't
      // make a follow-up question a task worth keeping.
      const started = s.startedAt
      hadWork = s.actions.length > 0 || s.agents.some(a => a.startedAt >= started)
      const unresolved = unresolvedKeys(s.actions).size
      const fixed = s.actions.filter(a => a.status === 'fixed').length
      summary = {
        title: s.title ?? 'Task',
        startedAt: s.startedAt,
        endedAt: t,
        idleMs: s.idleMs,
        files: s.files.filter(f => f.isChanged && !isTempPath(f.path)).length,
        agents: s.agents.length,
        tokens: s.usage.tokens,
        costUsd: taskCost(s),
        isBilled: hasFiveHour(s.usage.limits) ? undefined : true,
        limitPct: limitUse(s)?.pct,
        limitKind: limitUse(s)?.kind,
        unresolved,
        fixed,
        used: s.inPlay.map(p => `${p.kind} ${p.name}`),
        // A reply that failed stays failed when a later turn reopened the task.
        failed: reason === 'error' || reason === 'refusal' || s.summary?.failed || undefined,
        ...taskDetails(s, chat),
      }

      // Only a reply that ended normally ticks its steps off. One that was stopped, or
      // ended on an API error or a refusal, leaves them as they were; their clocks stop
      // (each keeps the time it ran), unless a helper started in it still runs.
      const ticked = reason
        ? {
            steps: s.steps.map((st, i) =>
              st.status === 'in_progress' && st.endedAt === undefined && !(s.heldSteps ?? []).includes(i) && !activeHelpersIn(s, i).length
                ? { ...st, endedAt: t }
                : st,
            ),
            heldSteps: s.heldSteps,
          }
        : tickOff(s, t, s.reopenedAt)

      return {
        ...s,
        endedAt: t,
        endReason: reason,
        waiting: [],
        steps: ticked.steps,
        heldSteps: ticked.heldSteps,
        // Helpers are left as they are: a background agent can still be working after
        // Main's reply ends; polling marks it done when it really finishes.
        actions: s.actions.map((a): Action => (a.status === 'running' ? { ...a, status: 'ok', endedAt: t } : a)),
        summary,
      }
    })
    if (summary && hadWork) await saveRecent($, summary)
    await saveDurations($).catch(() => undefined)
}

// Main's turn ended outside an open task (an automated message, e.g. a helper's
// <task-notification>, after the task ended): steps Main started in that turn are
// ticked off as at the end of any reply, so none is left "Working" under Done.
async function finishAutomatedTurn($: EngineInterface, reason?: EndReason) {
  if (reason) return
  const t = await $.clock.now()
  const since = mainTurnAt
  await update($, snap, s => {
    if (s.startedAt === undefined || s.endedAt === undefined || s.isDemo) return s
    const ticked = tickOff(s, t, since)

    return ticked.steps.some((st, i) => st !== s.steps[i]) || ticked.heldSteps?.length !== s.heldSteps?.length ? { ...s, ...ticked } : s
  })
}

async function refreshUsage($: EngineInterface) {
    try {
      const u = await $.session.usage()
      const reported = u.rateLimits.map((r): Limit => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt }))
      saveLimits($, reported)
      await update($, snap, s => ({
        ...s,
        usage: {
          ...withContext(s, u.context.percent, u.context.tokens, u.context.window),
          limits: keepLimits(reported, s.usage.limits),
          costUsd: u.cost?.usd,
        },
      }))
    } catch {
      // usage is a nice-to-have
    }
}

// The usage limits (5-hour, weekly, a spending cap) belong to the account, not to a chat,
// and the app reports none until a chat's first reply. So the last figures any chat saw
// are kept in the store: a chat that opens shows them until its own first reply brings
// fresh ones. (A figure past its reset time already shows 0%: see isPastReset.)
// Saved only when they change, without waiting (the store is shared and can be slow).
let savedLimits = ''
function saveLimits($: EngineInterface, reported: Limit[]) {
  if (!reported.length) return
  const before = savedLimits ? (JSON.parse(savedLimits) as Limit[]) : []
  const limits = keepLimits(reported, before)
  const json = JSON.stringify(limits)
  if (json === savedLimits) return
  savedLimits = json
  void $.store.set('limits', limits).catch(() => undefined)
}

// A report brings fresh figures for the limits it names; any it leaves out keep the ones
// already shown. The engine leaves out a window with nothing in it (a 5-hour window that
// reset and hasn't started again), which would otherwise drop that limit from the footer;
// kept, its reset time has passed, so it shows 0% (see isPastReset). No report at all
// (before a chat's first reply) keeps every limit shown.
// A report of only one sort drops kept limits of the other: a Claude gateway reports a
// spending cap and never the 5-hour or Weekly windows, so after switching accounts the
// old account's figures would otherwise stay for good. (A report with both keeps both.)
const isSpendKind = (l: Limit) => /spend/i.test(l.kind)
const keepLimits = (reported: Limit[], current: Limit[]): Limit[] => {
  if (!reported.length) return current
  const hasSpend = reported.some(isSpendKind)
  const hasWindow = reported.some(l => !isSpendKind(l))
  const fits = (c: Limit) => (isSpendKind(c) ? hasSpend : hasWindow)

  return [...reported, ...current.filter(c => fits(c) && !reported.some(r => r.kind === c.kind))]
}

// ---------- subchats (see subchats.ts) ----------

// A subchat publishes its state when it changes, at most every 3 s, and every 30 s anyway
// (another subchat's write may have crossed with it). The main chat reads every 3 s.
let lastPublished = ''
let lastPublishAt = 0
let lastChatsRead = 0
// Main's report at the end of its last reply (its first meaningful line).
let mainReport = ''

async function publishSelf($: EngineInterface, force = false) {
  const self = await read($, selfAtom)
  if (!self) return
  const t = await $.clock.now()
  const st = stateOf(await read($, snap), mainReport, t)
  if (!st) return
  const json = JSON.stringify({ ...st, at: 0 })
  if (!force && json === lastPublished && t - lastPublishAt < 30_000) return
  if (!force && json !== lastPublished && t - lastPublishAt < 3000) return
  lastPublished = json
  lastPublishAt = t
  const stored = (await $.store.get('subchat-states').catch(() => undefined)) as States | undefined
  const states = prune(stored && typeof stored === 'object' ? stored : {}, t)
  await $.store.set('subchat-states', { ...states, [self]: st }).catch(() => undefined)
}

async function readSubchats($: EngineInterface) {
  const list = await read($, subchatsAtom)
  if (!list.length) return
  const states = (await $.store.get('subchat-states').catch(() => undefined)) as States | undefined
  if (!states || typeof states !== 'object') return
  await update($, subchatsAtom, l => {
    let changed = false
    const next = l.map(c => {
      const st = states[c.id]
      if (!st || (c.state && c.state.at >= st.at)) return c
      changed = true

      return { ...c, state: st }
    })

    return changed ? next : l
  })
}

// start_session's result: a subchat started. Its brief goes to the store, so the subchat
// can tell it was this one (see findSelf).
async function recordStarted($: EngineInterface, input: Record<string, unknown>, said: string) {
  const started = parseStarted(said)
  if (!started) return
  const t = await $.clock.now()
  const brief = briefKey(str(input.prompt))
  const title = started.title || str(input.title) || 'Subchat'
  await update($, subchatsAtom, l => [...l.filter(c => c.id !== started.id), { id: started.id, title, startedAt: t, ...(brief ? { brief } : {}) }])
  if (!brief) return
  const stored = (await $.store.get('subchat-briefs').catch(() => undefined)) as Briefs | undefined
  const briefs = prune(stored && typeof stored === 'object' ? stored : {}, t)
  await $.store.set('subchat-briefs', { ...briefs, [started.id]: { brief, at: t } }).catch(() => undefined)
}

// Main sent a subchat a message (see messagedId): it is at work again, timed from now,
// with what Main asked as its line. Without this, a subchat that doesn't publish its own
// state kept its last "finished a turn" note (Done) until the next one arrived.
async function recordMessaged($: EngineInterface, id: string, input: Record<string, unknown>) {
  const t = await $.clock.now()
  const summary = redact(firstLine(str(input.summary), 200))
  await update($, subchatsAtom, l =>
    l.map(c =>
      c.id === id
        ? { ...c, state: { ...(c.state ?? {}), status: 'working' as const, since: t, at: t, endedAt: undefined, line: summary || c.state?.line || '' } }
        : c,
    ),
  )
}

// At session start: subchats this chat started before the panel watched it (an older
// version, or before a reload), from its own conversation. Only ones the panel doesn't
// list yet are added, and a state only where it has none: what it saw live is newer.
async function subchatsFromHistory($: EngineInterface) {
  const rows = await $.session.messages()
  if (!Array.isArray(rows)) return
  const found = fromHistory(rows)
  if (found.length) await update($, subchatsAtom, l => mergeFound(l, found))
}

// The engine's rows stop at the last compaction; the transcript file goes further back,
// with times. Read in the background, 4 MiB at a time (the most one read gives), and at
// most the last 64 MiB (a long chat's file runs to hundreds), from where the last read of
// this chat stopped (store `subchat-scans`, by chat), so a chat is read through once.
const SCAN_CHUNK = 4 * 1024 * 1024
const SCAN_MAX = 64 * 1024 * 1024

async function subchatsFromTranscript($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return
  const chat = await $.session.id()
  const { size } = await $.fs.stat(transcriptPath)
  const t = await $.clock.now()
  const stored = (await $.store.get('subchat-scans').catch(() => undefined)) as Record<string, Scan> | undefined
  const scans = stored && typeof stored === 'object' ? stored : {}
  const prev = scans[chat]
  // A file shorter than where the last read stopped was rewritten: read it again.
  let scan: Scan = prev && prev.offset <= size ? prev : { offset: 0, startIds: [], chats: [], at: t }
  // Saved before 'replied' existed, a note's "waiting on the user" read 'waiting'.
  scan = { ...scan, chats: scan.chats.map(c => (c.state?.status === 'waiting' ? { ...c, state: { ...c.state, status: 'replied' } } : c)) }
  if (scan.offset >= size) return
  // The first byte of the line after the one `from` is in, by bytes (a text read's
  // offsets can be off where it cuts a character); the end of the file if none.
  const nextLine = async (from: number): Promise<number> => {
    for (let at = from; at < size; at += 1024 * 1024) {
      const { base64 } = await $.fs.read(transcriptPath, { as: 'bytes', offset: at, length: Math.min(1024 * 1024, size - at) })
      const i = atob(base64).indexOf('\n')
      if (i >= 0) return at + i + 1
    }

    return size
  }
  let offset = Math.max(scan.offset, size - SCAN_MAX)
  // Starting mid-file, the first line is cut: skip to the next line's first byte.
  if (offset > scan.offset) offset = await nextLine(offset)
  while (offset < size) {
    const text = await $.fs.read(transcriptPath, { offset, length: Math.min(SCAN_CHUNK, size - offset) })
    const end = text.lastIndexOf('\n')
    // The end of the file without a line break: a line still being written, left for the
    // next read. One line longer than a read (a huge tool result) is passed over.
    if (end < 0 && offset + SCAN_CHUNK >= size) break
    if (end < 0) {
      offset = await nextLine(offset + SCAN_CHUNK)
      continue
    }
    const whole = text.slice(0, end + 1)
    scan = { ...scan, ...fromTranscript(whole.split('\n'), scan) }
    offset += utf8Length(whole)
  }
  scan = { ...scan, offset, at: t }
  const latest = (await $.store.get('subchat-scans').catch(() => undefined)) as Record<string, Scan> | undefined
  await $.store.set('subchat-scans', { ...prune(latest && typeof latest === 'object' ? latest : {}, t), [chat]: scan }).catch(() => undefined)
  if (scan.chats.length) await update($, subchatsAtom, l => mergeFound(l, scan.chats))
}

// Each message Main gets: the app's notes about subchats ending a turn; and, until this
// chat knows, whether it is itself a subchat (its message holds a brief).
async function subchatsOnTurn($: EngineInterface, text: string, t: number) {
  const notes = parseNotes(text, t)
  if (notes.length) {
    await update($, subchatsAtom, l => {
      let next = l
      for (const n of notes) {
        const c = next.find(x => x.id === n.id)
        if (c?.state && c.state.at >= n.state.at) continue
        // Its reply ended (the note) while its background jobs run: it says so itself, and
        // publishes Done with its report once they end. The note would read Done too soon.
        if (c?.state?.status === 'running' && !c.state.byNote) continue
        // The row already shows that turn finished, with its real times (the subchat
        // published them): the app's note, read later (Main was busy), brings only its
        // report and how it ended, never a later end or a lost start.
        const old = c?.state
        if (c && old && !old.byNote && old.status !== 'working' && old.status !== 'waiting' && old.since > 0 && old.endedAt !== undefined) {
          const kept: SubchatState = { ...old, status: n.state.status, line: n.state.line || old.line, at: n.state.at }
          next = next.map(x => (x.id === n.id ? { ...x, state: kept } : x))
          continue
        }
        // The turn the note ends began when Main messaged it (a working state), or, with
        // no state yet, when it was started. A turn after an earlier note whose start the
        // panel didn't see has no time (since 0), never one counted from the subchat's
        // first start, days back. One found in the conversation has none either.
        const since = !c ? t : c.isUntimed ? 0 : !c.state ? c.startedAt : c.state.status === 'working' || c.state.status === 'running' || c.state.status === 'waiting' ? (c.state.since ?? 0) : 0
        const state: SubchatState = { ...(c?.state ?? {}), ...n.state, since, endedAt: t, byNote: true }
        next = c ? next.map(x => (x.id === n.id ? { ...x, state } : x)) : [...next, { id: n.id, title: n.title || 'Subchat', startedAt: t, state }]
      }

      return next
    })
  }
  if (!(await read($, selfAtom)) && text) {
    const briefs = (await $.store.get('subchat-briefs').catch(() => undefined)) as Briefs | undefined
    const self = briefs && typeof briefs === 'object' ? findSelf(text, briefs, t) : undefined
    if (self) await update($, selfAtom, () => self)
  }
}

// At session start: the last limits any chat saw, if this chat has none yet.
async function loadSavedLimits($: EngineInterface) {
  const stored = (await $.store.get('limits').catch(() => undefined)) as Limit[] | undefined
  if (!Array.isArray(stored) || !stored.length) return
  savedLimits = JSON.stringify(stored)
  await update($, snap, s => (s.usage.limits.length ? s : { ...s, usage: { ...s.usage, limits: stored } }))
}

const COMPACT_TITLE = /^\/compact\b/i

// A compaction is starting. Mid-task (an automatic one) it is noted on the task;
// otherwise it is a task of its own, timed from now (or from the /compact prompt).
async function startCompaction($: EngineInterface) {
  const t = await $.clock.now()
  await update($, snap, s => {
    const isOpen = s.startedAt !== undefined && s.endedAt === undefined && !s.isDemo
    const isCompactPrompt = isOpen && COMPACT_TITLE.test(s.title ?? '')
    if (isOpen && !isCompactPrompt) return { ...s, compactingSince: t }

    return {
      ...EMPTY,
      title: 'Compacting conversation',
      startedAt: isCompactPrompt ? s.startedAt : t,
      compactingSince: t,
      isCompaction: true,
      mainModel: s.mainModel,
      mainEffort: s.mainEffort,
      permissionMode: s.permissionMode,
      usage: s.usage,
      costAtStart: s.usage.costUsd,
      ctxStaleAbove: s.ctxStaleAbove,
      // Background work outlives a compaction, as it does a message.
      background: s.isDemo ? undefined : s.background,
      bgTimes: s.isDemo ? undefined : s.bgTimes,
    }
  })
  await update($, nowAtom, () => t)
}

// A compaction ended: show the context as it now is, and end its task.
async function endCompaction($: EngineInterface, out: { tokensBefore?: number; tokensAfter?: number; skip?: string } | undefined) {
  const t = await $.clock.now()
  const isDone = out !== undefined && out.skip === undefined
  let after = isDone ? out.tokensAfter : undefined
  let window: number | undefined
  if (isDone && after === undefined) {
    // Not recorded by the engine: estimate the compacted conversation locally (free).
    const u = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
    const b = u?.context.breakdown
    if (b && b.totalTokens > 0) {
      after = b.totalTokens
      window = b.rawMaxTokens || undefined
    }
  }
  await update($, snap, s => {
    if (s.compactingSince === undefined) return s
    let usage = s.usage
    let stale = s.ctxStaleAbove
    if (isDone && after !== undefined) {
      const win = window ?? s.usage.contextWindow
      usage = { ...usage, contextTokens: after, contextPct: win ? (after / win) * 100 : usage.contextPct, contextWindow: win }
      stale = out?.tokensBefore ?? s.usage.contextTokens ?? stale
    }
    const base: Snap = { ...s, compactingSince: undefined, usage, ctxStaleAbove: stale }
    if (!s.isCompaction) return base

    return { ...base, title: isDone ? 'Conversation compacted' : 'Compaction skipped', endedAt: t }
  })
  await update($, nowAtom, () => t)
}

async function pollAgents($: EngineInterface) {
    const list = await $.agent.list()
    const t = await $.clock.now()
    // For the debug file: the fields the panel's decisions rest on, as reported.
    debugRaw.agents = list.map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      kind: a.kind,
      status: a.status,
      taskStatus: a.taskStatus,
      startTime: a.startTime,
      description: firstLine(a.description || a.label || '', 100),
    }))
    await update($, snap, s => {
      if (s.startedAt === undefined || s.isDemo) return s
      const rows = s.agents.slice()
      // Identity colours go out in turn, one per agent instance (its id, never its name),
      // and are kept for the whole task: never reused while the task lasts, even for an
      // agent that has since left the list, until all twelve have gone round.
      let nextColor = Math.max(s.nextColor ?? 1, ...rows.map(r => r.color + 1))
      for (const a of list) {
        // An agent's own "waiting" means held on background work it owns (or a plan's
        // approval, or an agent it called), not waiting on the person: it still counts
        // as at work. Requests for the person arrive through session.state instead.
        // The live loop status wins over the task's: a background agent's task reads
        // "completed" once a turn ends, though the agent is still waiting on its own job.
        // A failed or killed agent has ended, whatever its loop last read.
        const isLive = a.status === 'running' || a.status === 'waiting' || a.status === 'pending'
        const hasFailed = a.taskStatus === 'failed' || a.taskStatus === 'killed' || a.status === 'failed' || a.status === 'killed'
        const status: AgentRow['status'] = hasFailed ? 'failed' : isLive ? 'working' : 'done'
        const at = rows.findIndex(r => r.id === a.id)
        // This task's agents, plus any still running from earlier (a background agent
        // outlives the message that started it). Ones that finished before this task
        // began belong to an earlier task and stay out.
        const isActive = status === 'working'
        if (at < 0 && !isActive && a.startTime < s.startedAt - 1000) continue
        const prev = at >= 0 ? rows[at] : undefined
        const isEnded = status === 'done' || status === 'failed'
        const row: AgentRow = {
          id: a.id,
          // No name and no telling type: its assignment, whole (the panel trims it to fit).
          name: a.name ?? (a.type && a.type !== 'general-purpose' ? a.type : redact(firstLine(a.description || a.label || 'Agent', 100))),
          model: a.model ?? a.lastRequest?.model,
          status,
          startedAt: a.startTime,
          endedAt: isEnded ? prev?.endedAt ?? t : undefined,
          tokens: a.tokenCount,
          color: prev?.color ?? nextColor++,
          task: redact(firstLine(a.description || a.label || '', 100)) || undefined,
          // The engine's own "waiting": held on background work it started (or an agent
          // it called), not on the person.
          isHeld: a.status === 'waiting' || undefined,
        }
        if (at >= 0) rows[at] = row
        else rows.push(row)
      }
      // The engine drops an agent from its list once its task ends (a teammate as it
      // ends or seconds after): one last seen at work that is no longer listed has
      // finished, though no poll saw it so.
      const listed = new Set(list.map(a => a.id))
      for (const [i, r] of rows.entries()) {
        if (!listed.has(r.id) && isHelperActive(r)) rows[i] = { ...r, status: 'done', endedAt: t }
      }

      // A step held open by its helpers is done once the last of them finishes.
      const next: Snap = { ...s, agents: rows, nextColor }
      const stillHeld = (s.heldSteps ?? []).filter(i => activeHelpersIn(next, i).length > 0)
      if (stillHeld.length === (s.heldSteps ?? []).length) return next
      const released = new Set((s.heldSteps ?? []).filter(i => !stillHeld.includes(i)))

      return {
        ...next,
        heldSteps: stillHeld.length ? stillHeld : undefined,
        steps: s.steps.map((st, i) => (released.has(i) && st.status === 'in_progress' ? { ...st, status: 'completed' as const, endedAt: t } : st)),
      }
    })
    await writeDebug($)
}

// ---------- Devices (adb) ----------
// Watched only once this chat has used adb. The panel never starts, restarts or replaces
// adb's server: it waits for the server the chat's command runs and uses that same adb
// program (another version would kill that server and start its own, dropping Wi-Fi
// connections). `adb track-devices -l` then writes the list each time it changes, so
// nothing polls; an adb without it is asked `adb devices -l` after each of the chat's adb
// commands instead. When the server stops, the list clears until the chat uses adb again.
let adbHint = '' // an adb path the chat's commands named ('' for none)
let devWanted = false // the chat used adb since the watch last started
let devWaitUntil = 0 // how long to wait for the chat's command to start the server
let devRunning = false
let devPolling = false
let devLastTry = 0
// A command that couldn't be matched to a device yet (the list was still empty).
let pendingUse: { cmd: string; use: Omit<DeviceUse, 'serial'> } | undefined
const DEV_WAIT_MS = 20_000
const DEV_CHECK_MS = 2000

// The folders adb usually lives in, from the computer's environment (Windows, then Unix).
async function adbEnv($: EngineInterface) {
  const parts = async (argv: string[]) => {
    const r = await $.process.run(argv, { timeoutMs: 5000 }).catch(() => undefined)
    return r?.exitCode === 0 ? r.stdout.trim().split(';').map(v => (v.includes('%') ? '' : v.trim())) : undefined
  }
  const [localAppData, androidHome, sdkRoot, home] =
    (await parts(['cmd', '/d', '/c', 'echo %LOCALAPPDATA%;%ANDROID_HOME%;%ANDROID_SDK_ROOT%;%USERPROFILE%'])) ??
    (await parts(['sh', '-c', 'printf "%s" ";$ANDROID_HOME;$ANDROID_SDK_ROOT;$HOME"'])) ??
    []

  return { localAppData, androidHome, sdkRoot, home }
}

async function findAdb($: EngineInterface, hint: string): Promise<string> {
  for (const p of adbCandidates(hint, await adbEnv($))) {
    const r = await $.process.run([p, 'version'], { timeoutMs: 5000 }).catch(() => undefined)
    if (r?.exitCode === 0) return p
  }

  return ''
}

// adb's server, if one runs: the program's path ('' when it can't be read), undefined when
// none runs. Read from the process list, so asking starts nothing.
async function runningAdb($: EngineInterface): Promise<string | undefined> {
  const ask = async (argv: string[]) => {
    const r = await $.process.run(argv, { timeoutMs: 10_000 }).catch(() => undefined)
    return r?.exitCode === 0 ? r.stdout : undefined
  }
  const out =
    (await ask(['powershell', '-NoProfile', '-NonInteractive', '-Command', "$p = Get-Process adb -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { 'running:' + $p.Path }"])) ??
    (await ask(['sh', '-c', 'p=$(pgrep -x adb | head -n 1); [ -n "$p" ] && echo "running:$(readlink /proc/$p/exe 2>/dev/null || ps -o comm= -p $p)"; true']))
  const m = out?.match(/running:(.*)/)

  return m ? m[1]!.trim() : undefined
}

async function applyDevices($: EngineInterface, list: string) {
  const t = await $.clock.now()
  await update($, devicesAtom, d => applyList(d, list, t))
  // The command that ran before the list came: matched now.
  const p = pendingUse
  if (!p) return
  pendingUse = undefined
  const targets = adbTargets(p.cmd, await read($, devicesAtom))
  if (targets.length) await update($, deviceUseAtom, l => [...l.filter(u => !targets.includes(u.serial)), ...targets.map((serial): DeviceUse => ({ ...p.use, serial }))])
}

async function watchDevices($: EngineInterface) {
  if (!devWanted || devRunning) return
  const started = await $.clock.now()
  if (started - devLastTry < DEV_CHECK_MS) return
  devRunning = true
  devLastTry = started
  try {
    const server = await runningAdb($)
    if (server === undefined) {
      // No server yet: the chat's command may still be starting it. Check again soon, for a
      // while; never start one.
      if (started > devWaitUntil) devWanted = false
      return
    }
    devWanted = false
    const adb = server || (await findAdb($, adbHint))
    if (!adb) return
    if (devPolling) {
      const r = await $.process.run([adb, 'devices', '-l'], { timeoutMs: 10_000 })
      if (r.exitCode === 0) await applyDevices($, r.stdout)
      return
    }
    let buf = ''
    let errors = ''
    let gotList = false
    for await (const piece of $.process.spawn({ argv: [adb, 'track-devices', '-l'] })) {
      if (piece.stream !== 'stdout') {
        errors = (errors + piece.text).slice(-2000)
        continue
      }
      const { lists, rest } = takeLists(buf + piece.text)
      buf = rest
      for (const l of lists) {
        gotList = true
        await applyDevices($, l)
      }
    }
    // An adb without track-devices -l says so: ask after each adb command instead.
    if (!gotList && /unknown|usage|not supported|invalid/i.test(errors)) {
      devPolling = true
      devWanted = true
      return
    }
    // The stream ended. The server went away: the list is gone with it until the chat uses
    // adb again. Still running (the stream broke): watch it again.
    if ((await runningAdb($)) === undefined) await update($, devicesAtom, () => [])
    else devWanted = true
  } catch {
    // adb couldn't run: tried again on the chat's next adb command
  } finally {
    devRunning = false
  }
}

// The demo's devices: a phone, and a TV waiting for its Allow tap while the task runs.
const demoDevices = (isDone: boolean): Device[] => [
  { serial: '192.168.1.20:5555', name: 'Pixel 11', how: 'Wi-Fi', state: 'on' },
  { serial: '192.168.1.31:5555', name: 'Living room TV', how: 'Wi-Fi', state: isDone ? 'on' : 'ask' },
]
// The phone has an install running (finished once the demo task is done).
const demoDeviceUse = (t: number, isDone: boolean): DeviceUse[] => [
  { serial: '192.168.1.20:5555', label: 'adb install app-debug.apk', actionId: 'demo-adb', ...(isDone ? { startedAt: t - 70_000, endedAt: t - 40_000 } : { startedAt: t - 12_000 }) },
]

// A tool call that used adb (re)starts the watch, or, polling, asks for the list again.
async function sawAdb($: EngineInterface, hint: string) {
  if (hint) adbHint = hint
  devWanted = true
  devWaitUntil = (await $.clock.now()) + DEV_WAIT_MS
  devLastTry = 0
  void watchDevices($).catch(() => undefined)
}

// After a reload: watch again if this chat used adb (as far back as the engine's rows go);
// otherwise what was listed is stale.
async function devicesFromHistory($: EngineInterface) {
  const rows = (await $.session.messages()) as { toolUses?: { tool: string; input?: Record<string, unknown> }[] }[]
  let hint: string | undefined
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const use of row.toolUses ?? []) {
      const h = adbUse(use.tool, use.input)
      if (h !== undefined && (hint === undefined || h)) hint = h
    }
  }
  // A command that was running when the panel reloaded: its end won't be seen.
  const t = await $.clock.now()
  await update($, deviceUseAtom, l => (l.some(u => u.endedAt === undefined && !u.bgId) ? l.map(u => (u.endedAt === undefined && !u.bgId ? { ...u, endedAt: t } : u)) : l))
  if (hint === undefined) await update($, devicesAtom, () => [])
  else await sawAdb($, hint)
}

// When the app last said the session went idle (cleared when it is busy or waiting).
let idleSince: number | undefined
const IDLE_CLOSE_MS = 5000

async function tick($: EngineInterface) {
    const t = await $.clock.now()
    const s = await read($, snap)
    // Outside a running task the panel still redraws once a minute, and at once when a
    // limit window's reset time passes, so the footer's "Resets in" stays current.
    const isTaskRunning = s.startedAt !== undefined && s.endedAt === undefined && !s.isDemo
    const resetPassed = s.usage.limits.some(l => isPastReset(l, t) && !isPastReset(l, lastTick))
    lastTick = t
    // Subchats: this chat's state out (if it is one), the ones it started in.
    if (t - lastChatsRead >= 3000) {
      lastChatsRead = t
      await publishSelf($).catch(() => undefined)
      await readSubchats($).catch(() => undefined)
    }
    // Devices: the watch the chat's adb use asked for (it waits for adb's server).
    if (devWanted && !devRunning) void watchDevices($).catch(() => undefined)
    if (!isTaskRunning && (resetPassed || t - lastRefresh >= 60_000)) {
      lastRefresh = t
      await update($, nowAtom, () => t)
    }
    if (s.startedAt === undefined || s.isDemo) return
    // A backstop: the app has said the session is idle (no turn, no background agent) for
    // a few seconds, yet the task is still open. Its end never reached the panel (a reload
    // mid-turn, a Stop during a compaction), so it would read Working for good and take in
    // the person's next message. Close it as stopped: its steps aren't claimed done.
    if (s.endedAt === undefined && idleSince !== undefined && t - idleSince >= IDLE_CLOSE_MS) {
      idleSince = undefined
      await update($, snap, x => (x.compactingSince !== undefined ? { ...x, compactingSince: undefined } : x))
      await finishTask($, 'aborted').catch(() => undefined)
      await publishSelf($, true).catch(() => undefined)

      return
    }
    if (s.endedAt !== undefined) {
      // Main's reply is done, but background agents may still be at work, or start
      // (or be found after a reload): keep checking. Every 2 s while one runs, else 5 s.
      const isActive = s.agents.some(a => a.status === 'working' || a.status === 'waiting')
      if (t - lastAgentPoll > (isActive ? 2000 : 5000)) {
        lastAgentPoll = t
        await pollAgents($)
        if (isActive) await update($, nowAtom, () => t)
      }

      return
    }
    // Clocks tick by themselves; the panel itself refreshes only every 5 s
    // (for "ago" and time-left texts, and surfaces that can't run a clock).
    if (t - lastRefresh >= 5000) {
      lastRefresh = t
      await update($, nowAtom, () => t)
    }
    if (t - lastAgentPoll > 2000) {
      lastAgentPoll = t
      await pollAgents($)
    }
    // While a task runs, ask Git every 15 s, so the count moves as work happens.
    if (gitBase?.startedAt === s.startedAt && t - lastGitCheck >= 15_000) {
      lastGitCheck = t
      await noteGitChanges($, s.startedAt).catch(() => undefined)
    }
    for (const a of s.actions) {
      if (a.status !== 'running' || a.isStalled || !a.key.startsWith('sh:')) continue
      const typical = durations[a.key]?.ms
      const ran = t - a.startedAt
      const isStall = typical ? ran > Math.max(typical * 3, typical + 30_000) : ran > 300_000
      if (!isStall) continue
      await update($, snap, x => ({
        ...x,
        actions: x.actions.map(y => (y.id === a.id ? { ...y, isStalled: true } : y)),
      }))
      toastOnce(
        $,
        `stall:${a.id}`,
        typical
          ? `${firstLine(a.label, 40)} has run ${fmt(ran)}, ${Math.round(ran / typical)}× longer than usual`
          : `${firstLine(a.label, 40)} has been running ${fmt(ran)}`,
      )
    }
}

// ---------- the module ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const out = await next(e)
    cwd = e.cwd ?? ''
    // Look for the debug folder afresh (it may have been made or removed since).
    debugDir = undefined
    lastDebugJson = ''
    try {
      await $.command.register({
        name: 'activity',
        description: 'Open the activity panel; "reset" puts every section back to its default open or folded state; "clear" forgets Recent tasks',
        argumentHint: '[reset | clear]',
      })
      await $.command.register({
        name: 'activity-demo',
        description: 'Show the activity panel with sample data: several agents, or single / done (run again to clear)',
        argumentHint: '[single | done]',
      })
      const stored = (await $.store.get('durations')) as Durations | undefined
      if (stored && typeof stored === 'object') durations = stored
      const storedPrefs = (await $.store.get('prefs')) as Prefs | undefined
      // A new chat starts with the latest saved choice for each section (read once, never
      // again while it runs). Only the open/folded choices (chosen) carry over; the view
      // state (filters, "show earlier") is each chat's own, even where an older version
      // saved it to the store. A click made before this read finished wins.
      if (storedPrefs && typeof storedPrefs === 'object' && storedPrefs.chosen && typeof storedPrefs.chosen === 'object') {
        const chosen = storedPrefs.chosen
        await update($, prefs, (p): Prefs => ({ ...p, chosen: { ...chosen, ...(p.chosen ?? {}) } }))
      }
      const storedRecent = (await $.store.get('recent')) as Summary[] | undefined
      if (Array.isArray(storedRecent)) {
        const kept = storedRecent.filter(r => !isMachine(r.title))
        await update($, recent, () => kept)
      }
      // A load starts idle without saying so: if the session is idle now, a task left open
      // (a reload mid-turn) is closed by the backstop in tick.
      const info = await $.session.info().catch(() => undefined)
      if (info?.state?.status === 'idle') idleSince = await $.clock.now()
      $.clock.every(1000, () => {
        void tick($).catch(() => undefined)
      })
      // Open the pane unless the person closed it last time.
      const isUp = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE)
      await update($, paneOpen, () => isUp)
      // Open it unless the person closed it last time, and only once something can draw
      // it (a reload can run before the app reattaches; session.attach opens it then).
      const canDraw = (await $.session.surfaces()).length > 0
      if (canDraw && (await $.store.get('paneClosed')) !== true) void openPane($).catch(() => undefined)
      // Saved limits first, so a report that leaves one out keeps the saved figure.
      await loadSavedLimits($)
      await refreshUsage($)
      // After a reload, find agents already running instead of waiting for a message.
      await pollAgents($).catch(() => undefined)
      // Subchats started before the panel watched this chat.
      await subchatsFromHistory($).catch(() => undefined)
      // Devices, if this chat has used adb.
      await devicesFromHistory($).catch(() => undefined)
      // And further back, from the transcript file, without holding the session's start.
      void subchatsFromTranscript($).catch(() => undefined)
    } catch {
      // the panel is optional; never get in the session's way
    }

    return out
  })

  on('command.run', { command: 'activity-demo' }, async ($, e) => {
    const s = await read($, snap)
    const arg = (e.args ?? '').trim().toLowerCase()
    // No option while the demo shows: clear it. An option always shows that view.
    if (!arg && s.isDemo) {
      // Clear the sample task, but keep the session's own facts (model, effort,
      // mode, usage): they are real, and the next view shows them again.
      await update($, snap, x => ({ ...EMPTY, mainModel: x.mainModel, mainEffort: x.mainEffort, permissionMode: x.permissionMode, usage: { ...EMPTY.usage, contextPct: x.usage.contextPct, contextTokens: x.usage.contextTokens, contextWindow: x.usage.contextWindow, limits: x.usage.limits, costUsd: x.usage.costUsd } }))

      return { text: 'Activity panel demo cleared.' }
    }
    const kind: DemoKind | undefined = !arg || arg === 'multi' ? 'multi' : arg === 'single' ? 'single' : arg === 'done' ? 'done' : undefined
    if (!kind) return { text: `Unknown option "${arg}". Use /activity-demo, /activity-demo single or /activity-demo done.` }
    const t = await $.clock.now()
    await update($, snap, x => buildDemoKind(x, t, kind))
    await update($, nowAtom, () => t)
    // Like a new task: fresh view state, but the person's open/folded choices stay.
    await update($, prefs, (p): Prefs => ({ ...p, showEarlier: false, showDone: false, showAll: [], toggled: [], filterAgent: undefined, filterStep: undefined, flipped: [] }))
    await openPane($)

    const view = kind === 'single' ? 'one agent' : kind === 'done' ? 'a finished task' : 'several agents'

    return { text: `Activity panel is showing sample data (${view}). Run /activity-demo again, or start a task, to clear it.` }
  })

  on('command.run', { command: 'activity' }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    if (arg === 'reset') {
      // Forget the person's open/folded choices: every section follows its default again,
      // here and in chats started later (other open chats keep theirs).
      await $.store.set('prefs', { chosen: {} }).catch(() => undefined)
      await update($, prefs, (p): Prefs => ({ ...p, chosen: {} }))
      await openPane($)

      return { text: 'Activity panel sections are back to their defaults.' }
    }
    if (arg === 'clear') {
      // Forget this chat's finished tasks; other chats keep theirs.
      const chat = await $.session.id().catch(() => undefined)
      const stored = (await $.store.get('recent').catch(() => undefined)) as Summary[] | undefined
      const kept = (Array.isArray(stored) ? stored : await read($, recent)).filter(r => r.chat !== chat)
      await $.store.set('recent', kept).catch(() => undefined)
      await update($, recent, () => kept)
      await openPane($)

      return { text: 'Recent tasks cleared.' }
    }
    if (arg) return { text: `Unknown option "${arg}". Use /activity, /activity reset or /activity clear.` }
    await openPane($)

    return { text: 'Activity panel opened.' }
  })

  // A message the person sends with images and no text: noted for the turn it starts.
  // Observe only. (Not a slash command, not one the person doesn't see as typed, and
  // not one delivered into a turn already running.)
  on('prompt.submit', async ($, e, next) => {
    // Noted before the prompt enters: its turn (and turn.start, which reads this)
    // starts inside `next(e)`.
    const isImagesOnly = e.text.trim() === '' && !e.command && !e.isMeta && !e.turnId && (e.attachments?.length ?? 0) > 0
    if (isImagesOnly) {
      imagesOnly = e.attachments?.length ?? 0
      imagesAt = await $.clock.now().catch(() => 0)
    }
    const out = await next(e)
    if (isImagesOnly && 'drop' in out) imagesOnly = 0

    return out
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    const out = await next(e)
    if (e.agentId !== undefined) {
      // A new run of a helper (a resumed one too): its last report is no longer its outcome.
      const id = e.agentId
      runOf.set(id, e.turnId)
      await update($, snap, s => {
        if (s.isDemo || !s.results?.[id]) return s
        const { [id]: _gone, ...results } = s.results

        return { ...s, results }
      }).catch(() => undefined)
      // A helper agent just started: list it soon rather than at the next poll, without
      // holding its first request (which waits on these hooks).
      void pollAgents($).catch(() => undefined)

      return out
    }
    // Main is at work: an idle report from before doesn't close this task.
    idleSince = undefined
    // A message with only an image (a screenshot) reaches turn.start with no text, as a
    // continuation does; prompt.submit noted whether the person sent one. Taken once.
    const noted = imagesOnly
    imagesOnly = 0
    try {
      const t = await $.clock.now()
      mainTurnAt = t
      // Notes about subchats come as the app's own messages, so before those are left out.
      await subchatsOnTurn($, e.text, t).catch(() => undefined)
      // The app's message that background jobs ended stops their clocks (only jobs the
      // panel saw start have one).
      const ended = bgEnded(e.text)
      if (ended.length) {
        await update($, snap, s => {
          const times = { ...(s.bgTimes ?? {}) }
          let isChanged = false
          for (const x of ended) {
            const b = times[x.id]
            if (!b || b.endedAt !== undefined) continue
            times[x.id] = { ...b, endedAt: t, ended: x.status }
            isChanged = true
          }

          return isChanged ? { ...s, bgTimes: times } : s
        }).catch(() => undefined)
        // A device's background job ended: free from then.
        await update($, deviceUseAtom, l =>
          l.some(u => u.bgId && u.endedAt === undefined && ended.some(x => x.id === u.bgId))
            ? l.map(u => (u.bgId && u.endedAt === undefined && ended.some(x => x.id === u.bgId) ? { ...u, endedAt: t } : u))
            : l,
        ).catch(() => undefined)
      }
      const images = noted && t - imagesAt <= IMAGES_FRESH_MS ? noted : 0
      const s = await read($, snap)
      // A compaction owns its own timing: a turn during it, or the /compact prompt
      // arriving just after it finished, is part of it, not a new task.
      if (s.compactingSince !== undefined) return out
      // A message the app or a background job sent (<task-notification>, a subchat's
      // note, ...) is not a new task, but Main is at work on it: the task it follows opens
      // again, so the panel shows Main working and records what it does.
      // After a compaction (which keeps its own title and time) it starts a task titled
      // "Continuing" instead, so Main is still seen at work. With no task yet, or demo
      // data, it is left out (the app sends such notes on its own, e.g. as mods load).
      // A slash command the person typed comes in the app's tags but is theirs: a message
      // like any other, titled by the command.
      const command = slashCommand(e.text)
      const text = command ?? e.text
      const isApp = command === undefined && isMachine(e.text)
      if (isApp) {
        if (s.startedAt === undefined || s.isDemo) return out
        if (!(s.isCompaction && s.endedAt !== undefined)) {
          await update($, snap, x => reopenTask(x, t))

          return out
        }
      }
      if (!isApp && s.isCompaction && s.endedAt !== undefined && t - s.endedAt < 15_000 && COMPACT_TITLE.test(text)) return out
      // A new task replaces the last one, and always replaces demo data.
      const isMessage = isApp || text !== '' || images > 0
      if (s.startedAt === undefined || s.isDemo || (s.endedAt !== undefined && isMessage)) {
        let model: string | undefined
        try {
          model = await $.session.model()
        } catch {
          model = undefined
        }
        const u = await $.session.usage().catch(() => undefined)
        // A new task's warnings start afresh; a usage limit's stay once given (they
        // would otherwise come back with every message while the limit is high).
        for (const k of [...toasted]) if (!k.startsWith('limit')) toasted.delete(k)
        // Built from the snap as it is now, not as read above (other hooks may have
        // written meanwhile).
        await update($, snap, s => {
        // The plan stays with the work it started: while a helper started in one of its
        // steps is still running, the new task keeps showing
        // it, with those helpers, until Claude sends a plan of its own. (Background
        // commands don't count: which plan started one isn't reported, and a dev server
        // left running would keep an old plan up for good.)
        const links = s.agentSteps ?? {}
        const planHelpers = s.agents.filter(a => links[a.id] !== undefined)
        const carry = !s.isDemo && s.steps.length > 0 && planHelpers.some(isHelperActive)

        return {
          ...EMPTY,
          ...(carry
            ? {
                steps: s.steps,
                planNote: s.planNote,
                agentSteps: links,
                heldSteps: s.heldSteps,
                agents: planHelpers,
                // The carried helpers keep their colours; new ones continue after them.
                nextColor: s.nextColor,
                planCarried: true,
              }
            : {}),
          // Where the title is cut is the panel's job: it wraps to two lines at the
          // pane's current width and ends in "…" only past that. 300 characters is
          // only a safety net for a very long first message, never the visible limit.
          title: redact(firstLine((isApp ? '' : messageTitle(text)) || (images ? `Sent ${images === 1 ? 'an image' : `${images} images`}` : 'Continuing'), 300)),
          // Background work outlives the message that started it: carry it over.
          background: s.isDemo ? undefined : s.background,
          bgTimes: s.isDemo ? undefined : s.bgTimes,
          // ...but it doesn't keep this task open.
          bgCarried: s.isDemo || !s.background?.length ? undefined : s.background.map(b => b.id),
          startedAt: t,
          mainModel: model,
          // The session's settings stay: the prompt's hook reported them just before this
          // (and a reply with no tool call reports them nowhere else).
          mainEffort: s.isDemo ? undefined : s.mainEffort,
          permissionMode: s.isDemo ? undefined : s.permissionMode,
          costAtStart: u?.cost?.usd,
          limitsAtStart: (u?.rateLimits ?? []).map((r): Limit => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt })),
          ctxStaleAbove: s.ctxStaleAbove,
          usage: {
            ...EMPTY.usage,
            ...(() => {
              // The new task keeps the post-compaction figure while the engine's is stale.
              const c = withContext(s, u?.context.percent, u?.context.tokens, u?.context.window)

              return { contextPct: c.contextPct, contextTokens: c.contextTokens, contextWindow: c.contextWindow }
            })(),
            // Shown limits stay until a report brings some (none before the first reply).
            // The task's share is still measured from real reported figures only
            // (limitsAtStart above), never from saved ones.
            limits: keepLimits((u?.rateLimits ?? []).map((r): Limit => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt })), s.usage.limits),
            costUsd: u?.cost?.usd,
          },
        }
        })
        await update($, nowAtom, () => t)
        // What Git shows changed before the task: only changes after this count as its
        // own. Taken in the background (git can take seconds, and this turn's first
        // request waits on this hook); checks of this task wait for it.
        startGitBase($, t)
        lastGitCheck = t
        // A new task starts with fresh view state (filters, "show earlier"); the person's
        // open/folded choices stay until they click again. Defaults apply only to
        // sections they have never opened or folded.
        await update($, prefs, (p): Prefs => ({ ...p, showEarlier: false, showDone: false, showAll: [], toggled: [], filterAgent: undefined, filterStep: undefined, flipped: [] }))
      }
    } catch {
      // ignore
    }

    return out
  })

  // Effort and permission mode ride on the classic hook events. Observe only:
  // each hook passes the event on unchanged and records beside it.
  // A model request: observe it and pass the stream through untouched.
  // A reply that stopped at max_tokens ran out of output room: flag that agent.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      idleSince = undefined
      await noteStep($, e.model, e.effort).catch(() => undefined)
    }
    const response = yield* next(e)
    // Count tokens as each request answers, so the figures move while a task runs.
    const used = (response as { usage?: UsageCounts } | undefined)?.usage
    if (used) await noteUsage($, used, e.agentId).catch(() => undefined)
    // A main request has now measured the context afresh: readings are current again.
    if (e.agentId === undefined && used) {
      const s = await read($, snap).catch(() => undefined)
      if (s?.ctxStaleAbove !== undefined && s.compactingSince === undefined) {
        await update($, snap, x => ({ ...x, ctxStaleAbove: undefined })).catch(() => undefined)
        await refreshUsage($)
      }
    }
    if ((response as { stopReason?: string } | undefined)?.stopReason === 'max_tokens') {
      await noteCutOff($, e.agentId ?? 'main').catch(() => undefined)
    }

    return response
  })

  // A helper agent starting: note which plan step Main was on when it started it
  // (the step its Agent call was recorded in). A recorded fact, never a guess.
  on('agent.spawn', async ($, e, next) => {
    const out = await next(e)
    try {
      const id = 'agentId' in out ? out.agentId : undefined
      if (id && !e.parentAgentId) {
        await update($, snap, s => {
          const call = s.actions.find(a => a.id === e.tool_use_id)
          const step = call ? call.step : currentStep(s.steps, s.heldSteps)
          if (step < 0) return s

          return { ...s, agentSteps: { ...(s.agentSteps ?? {}), [id]: step } }
        })
      }
    } catch {
      // observe only
    }

    return out
  }).catch(($, e, next) => next(e))

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const out = await next(e)
    await noteMode($, e.permission_mode, e.effort, e.agent_id).catch(() => undefined)

    return out
  }).catch(($, e, next) => next(e))

  on('classic.PostToolUse', async ($, e, next) => {
    const out = await next(e)
    await noteMode($, e.permission_mode, e.effort, e.agent_id).catch(() => undefined)

    return out
  }).catch(($, e, next) => next(e))

  // At the end of each of Main's replies the engine lists the work still in flight
  // (background commands, monitors, workflows, subagents). Keep all but subagents,
  // which the Agents list follows itself. Observe only.
  on('classic.Stop', async ($, e, next) => {
    const out = await next(e)
    try {
      const tasks = (e as { background_tasks?: { id: string; type: string; status: string; description: string; command?: string; name?: string }[] }).background_tasks ?? []
      const background: BgTask[] = tasks
        .filter(x => x.type !== 'subagent' && x.status !== 'completed' && x.status !== 'failed' && x.status !== 'killed')
        .map(x => ({ id: x.id, type: x.type, label: redact(firstLine(x.description || x.name || x.command || x.type, 100)) }))
      // Times are kept only for the jobs still listed.
      await update($, snap, s => {
        if (s.isDemo) return s
        const bgTimes: Record<string, BgTime> = {}
        for (const b of background) {
          const x = s.bgTimes?.[b.id]
          if (x) bgTimes[b.id] = x
        }

        return { ...s, background, bgTimes }
      })
      debugRaw.background = tasks.map(x => ({ id: x.id, type: x.type, status: x.status, description: firstLine(x.description || x.name || x.command || '', 100) }))
      await writeDebug($, true)
    } catch {
      // observe only
    }

    return out
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    try {
      const u = e.usage
      const before = await read($, snap)
      const isOpen = before.startedAt !== undefined && before.endedAt === undefined
      // How the reply ended: only 'answer' is a normal end. (isAborted alone misses an
      // API error or a refusal, which must not tick steps off or read as Done.)
      const why = (e as { reason?: string }).reason ?? ((e as { isAborted?: boolean }).isAborted ? 'aborted' : 'answer')
      const reason: EndReason | undefined = why === 'aborted' || why === 'error' || why === 'refusal' ? why : undefined
      // Main's report, for the main chat if this chat is a subchat.
      if (e.agentId === undefined) mainReport = why === 'answer' ? reportLine(e.answer ?? '') : ''
      // A helper's report: kept (its first meaningful line) for the line under it once it
      // is done, whether or not Main's reply has ended (background helpers finish later).
      // Only a normal end of its latest run; an interrupted or failed run leaves none.
      if (e.agentId !== undefined && !before.isDemo) {
        const id = e.agentId
        const latest = runOf.get(id)
        if (latest === undefined || latest === e.turnId) {
          const line = why === 'answer' ? reportLine(e.answer ?? '') : ''
          await update($, snap, s => {
            const { [id]: _old, ...rest } = s.results ?? {}

            return { ...s, results: line ? { ...rest, [id]: line } : rest }
          })
        }
        // Show it Done soon rather than at the next poll.
        void pollAgents($).catch(() => undefined)
        // A background helper ending after Main's reply: the finished task's figures grow.
        if (before.endedAt !== undefined) void refreshUsage($).then(() => patchRecentUsage($)).catch(() => undefined)
      }
      if (!isOpen) {
        // A turn outside any task (an automated message): refresh the meters, and tick
        // off the steps Main started in it.
        if (e.agentId === undefined) {
          await refreshUsage($)
          // Helpers' latest status first, so a step whose helper has finished isn't held.
          await pollAgents($).catch(() => undefined)
          await finishAutomatedTurn($, reason).catch(() => undefined)
          await patchRecentUsage($).catch(() => undefined)
          await publishSelf($, true).catch(() => undefined)
          await readSubchats($).catch(() => undefined)
        }

        return out
      }
      // Tokens are counted per request at turn.step; here only the model name.
      if (u && e.agentId === undefined && u.model) {
        await update($, snap, s => ({ ...s, mainModel: u.model || s.mainModel }))
      }
      if (e.agentId === undefined) {
        await refreshUsage($)
        await pollAgents($).catch(() => undefined)
        const startedAt = before.startedAt
        await finishTask($, reason)
        // What Git shows changed, checked after the reply rather than holding its end
        // (git can take seconds). The finished task and its Recent entry get the count.
        const checked = noteGitChanges($, startedAt).then(() => patchRecentFiles($, startedAt)).catch(() => undefined)
        try {
          $.session.waitUntil(checked, { label: 'activity-panel git check' })
        } catch {
          // only matters for a headless run's exit
        }
        await publishSelf($, true).catch(() => undefined)
        await readSubchats($).catch(() => undefined)
      }
    } catch {
      // ignore
    }

    return out
  })

  on('session.measure', async ($, e, next) => {
    const out = await next(e)
    try {
      const limits = e.rateLimits.map((r): Limit => ({ kind: r.kind, pct: r.percentUsed, resetsAt: r.resetsAt }))
      saveLimits($, limits)
      await update($, snap, s => ({
        ...s,
        usage: {
          ...withContext(s, e.context.percent, e.context.tokens, e.context.window),
          limits: keepLimits(limits, s.usage.limits),
          costUsd: e.cost?.usd ?? s.usage.costUsd,
        },
      }))
      for (const l of limits) {
        if (l.pct >= 95) toastOnce($, `limit95:${l.kind}`, `${limitName(l.kind)} limit at ${Math.round(l.pct)}%`)
        else if (l.pct >= 80) toastOnce($, `limit80:${l.kind}`, `${limitName(l.kind)} limit at ${Math.round(l.pct)}%`)
      }
    } catch {
      // ignore
    }

    return out
  })

  // Compacting (/compact, or automatic): time it for as long as it really runs,
  // and show the context it leaves. Observe only; the compaction itself is untouched.
  // (No .catch fallback here: that would run the compaction a second time.)
  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined || e.trigger === 'precompute') return next(e)
    await startCompaction($).catch(() => undefined)
    let out: Awaited<ReturnType<typeof next>> | undefined
    try {
      out = await next(e)
    } finally {
      await endCompaction($, out).catch(() => undefined)
    }

    return out
  })

  on('session.attach', async ($, e, next) => {
    const out = await next(e)
    try {
      const isUp = (await $.ui.panes()).some(p => p.id === PANE)
      if (!isUp && (await $.store.get('paneClosed')) !== true) await openPane($)
    } catch {
      // the panel is optional
    }

    return out
  })

  on('ui.close', async ($, e, next) => {
    const out = await next(e)
    try {
      if (e.id === PANE) {
        // Closed by anyone (its tab's ✕ included): the icon shows it closed.
        await update($, paneOpen, () => false)
        if (e.origin.kind === 'person') await $.store.set('paneClosed', true)
      }
    } catch {
      // observe only
    }

    return out
  })

  on('session.state', async ($, e, next) => {
    const out = await next(e)
    try {
      const t = await $.clock.now()
      debugRaw.state = { status: e.status, waitingFor: e.status === 'waiting' ? e.waitingFor : undefined, at: new Date(t).toISOString() }
      idleSince = e.status === 'idle' ? t : undefined
      if (e.status !== 'waiting') {
        // The session moved on, so its requests are answered. Demo data is left alone.
        await update($, snap, s => (s.waiting.length && !s.isDemo ? { ...s, waiting: [] } : s))

        return out
      }
      const s = await read($, snap)
      if (s.startedAt === undefined || s.isDemo) return out
      if (s.endedAt !== undefined) {
        // Main has replied, but a helper still at work may ask for approval: that needs
        // the person as much as any request (its own actions aren't recorded after the
        // reply, so it is named only when one helper is at work).
        const active = s.agents.filter(isHelperActive)
        if (e.waitingFor !== 'permission prompt' || !active.length) return out
        const one = active.length === 1 ? active[0] : undefined
        const w: Waiting = { agentId: one?.id, who: one?.name ?? 'A helper', what: 'approve an action', since: t }
        await update($, snap, x => ({ ...x, waiting: [w] }))
        toastOnce($, `wait:bg:${t}`, `${w.who} needs you: approve an action`)

        return out
      }
      const pending = s.actions.filter(a => a.status === 'running').at(-1)
      const agent = pending?.agentId ? s.agents.find(a => a.id === pending.agentId) : undefined
      const who = agent?.name ?? 'Claude'
      const what =
        e.waitingFor === 'input needed'
          ? 'answer a question'
          : e.waitingFor === 'permission prompt' && pending
            ? `approve ${firstLine(pending.label, 60)}`
            : e.waitingFor ?? 'needs your input'
      const w: Waiting = { agentId: pending?.agentId, who, what, since: t }
      await update($, snap, x => ({ ...x, waiting: [w] }))
      toastOnce($, `wait:${pending?.id ?? t}`, `${who} needs you: ${what}`)
    } catch {
      // ignore
    }

    return out
  })

  on('tool.call', async ($, e, next) => {
    // Let the call go ahead first; record beside it.
    const ran = next(e)
    try {
      const input = e as unknown as Record<string, unknown>
      const tool = String(e.tool)
      const t = await $.clock.now()
      const id = e.tool_use_id ?? `${tool}:${t}`
      const before = await read($, snap)
      const adb = adbUse(tool, input)
      if (adb !== undefined) {
        // The device(s) it works on: in use from now until it ends. Masked like every
        // command the panel shows.
        const cmd = str(input.command)
        const known = await read($, devicesAtom)
        const targets = adbTargets(cmd, known)
        const label = redact((cmd ? adbLabel(cmd) : tool.replace(/^mcp__/, '')) + (input.run_in_background === true ? ' (in background)' : ''))
        const use = { label, actionId: id, startedAt: t }
        if (targets.length) {
          await update($, deviceUseAtom, l => [...l.filter(u => !targets.includes(u.serial)), ...targets.map((serial): DeviceUse => ({ ...use, serial }))])
        } else if (!known.some(d => d.state !== 'gone')) {
          // No list yet (the chat's first adb command): matched once the list comes.
          pendingUse = { cmd, use }
        }
        await sawAdb($, adb)
      }
      // A whole list sent in a task that shows an earlier task's plan is Claude's new
      // plan: it replaces the carried one, which takes its helper links and held steps
      // with it. (Helpers still running stay listed under Agents.)
      const isWhole = Array.isArray(input.items) || (tool === 'TodoWrite' && Array.isArray(input.todos))
      // Only Main's task list is the plan: a helper's own list is its business. Sample
      // data from /activity-demo is never changed by real work.
      const isPlanCall = e.agentId === undefined && !before.isDemo && applyPlan([], tool, input, t) !== undefined
      if (isPlanCall) {
        // Built from the snap as it is now (not as read above), so a write made
        // meanwhile isn't undone.
        await update($, snap, s => {
          if (s.isDemo) return s
          if (s.planCarried === true && isWhole) {
            return {
              ...s,
              steps: applyPlan([], tool, input, t) ?? [],
              planNote: undefined,
              planCarried: undefined,
              heldSteps: undefined,
              agentSteps: {},
              agents: s.agents.filter(a => isHelperActive(a) || (s.startedAt !== undefined && a.startedAt >= s.startedAt)),
            }
          }
          const plan = applyPlan(s.steps, tool, input, t, s.heldSteps)
          if (!plan) return s
          const grew = s.steps.length > 0 && plan.length > s.steps.length
          const note = grew ? `Plan grew from ${s.steps.length} to ${plan.length} steps` : s.planNote
          if (!isWhole) return { ...s, steps: plan, planNote: note }
          // A whole new list may insert, drop or move steps: helpers, held steps and
          // actions follow their step to its new place (or out of the plan).
          const moves = stepMoves(s.steps, plan)
          const moved = (i: number) => (i >= 0 ? moves[i] ?? -1 : i)
          const agentSteps = Object.fromEntries(
            Object.entries(s.agentSteps ?? {})
              .map(([id, i]): [string, number] => [id, moved(i)])
              .filter(([, i]) => i >= 0),
          )
          const held = (s.heldSteps ?? []).map(moved).filter(i => i >= 0)

          return {
            ...s,
            steps: plan,
            planNote: note,
            agentSteps,
            heldSteps: held.length ? held : undefined,
            actions: s.actions.map(a => (a.step >= 0 && moved(a.step) !== a.step ? { ...a, step: moved(a.step) } : a)),
          }
        })
      }
      const d = describeCall(tool, input, cwd)
      if (!d.skip) {
        const isSkill = tool === 'Skill'
        const skillName = str(input.skill)
        const play: InPlay[] = []
        if (isSkill && skillName) {
          const [owner, name] = skillName.includes(':') ? skillName.split(':') : ['', skillName]
          play.push({ kind: 'skill', name: name || skillName })
          if (owner && owner !== 'anthropic-skills') play.push({ kind: 'plugin', name: owner })
        }
        if (tool.startsWith('mcp__')) {
          const c = connectorName(tool.split('__')[1] ?? '')
          if (c) play.push({ kind: 'connector', name: c })
        }
        const kind = tool === 'Bash' || tool === 'PowerShell' ? verifyKind(str(input.command)) : undefined
        const started = update($, snap, s => {
          if (s.startedAt === undefined || s.isDemo) return s
          // After Main's reply ends, helpers still at work keep being recorded (their live
          // action, failures); Main's own later turns (automated messages) are not a task.
          if (s.endedAt !== undefined && e.agentId === undefined) return s
          // A helper works in the step Main started it in; Main in its current step.
          const helperStep = e.agentId !== undefined ? (s.agentSteps ?? {})[e.agentId] : undefined
          const action: Action = {
            id,
            agentId: e.agentId,
            tool,
            icon: d.icon,
            label: redact(d.label),
            key: redact(d.key),
            startedAt: t,
            status: 'running',
            step: helperStep ?? currentStep(s.steps, s.heldSteps),
            failStreak: 0,
            ...(kind ? { verify: { kind } } : {}),
          }
          // Each skill or connector once, with everyone who used it.
          const who = e.agentId ?? 'main'
          const inPlay = s.inPlay.map(x => {
            if (!play.some(p => p.kind === x.kind && p.name === x.name) || (x.by ?? []).includes(who)) return x

            return { ...x, by: [...(x.by ?? []), who] }
          })
          for (const p of play) if (!inPlay.some(x => x.kind === p.kind && x.name === p.name)) inPlay.push({ ...p, by: [who] })

          return { ...s, actions: [...s.actions, action].slice(-400), inPlay }
        })
        startedById.set(id, started)
        if (e.agentId !== undefined) lastActionOf.set(e.agentId, redact(d.label))
      }
    } catch {
      // ignore
    }

    const result = await ran
    // Main started a subchat: note it (a helper's would be its own business).
    if (String(e.tool) === START_TOOL && e.agentId === undefined && !('deny' in result && result.deny !== undefined)) {
      const said = 'text' in result ? str(result.text) : ''
      await recordStarted($, e as unknown as Record<string, unknown>, said).catch(() => undefined)
    }
    // Main sent one of its subchats a message: it is at work again.
    const messaged = e.agentId === undefined && !('deny' in result && result.deny !== undefined) ? messagedId(String(e.tool), e as unknown as Record<string, unknown>) : undefined
    if (messaged) await recordMessaged($, messaged, e as unknown as Record<string, unknown>).catch(() => undefined)
    try {
      const id = e.tool_use_id
      const started = id ? startedById.get(id) : undefined
      if (id && started) {
        startedById.delete(id)
        await started
        const t = await $.clock.now()
        const input = e as unknown as Record<string, unknown>
        const tool = String(e.tool)
        const isDenied = 'deny' in result && result.deny !== undefined
        const isError = isDenied || ('isError' in result && result.isError === true)
        const said = isDenied ? str(result.deny) : 'text' in result ? str(result.text) : ''
        // The error's first meaningful line, so the panel can say what went wrong.
        const errorText = isError ? redact(firstLine(said.replace(/^\s*(<[^>]+>\s*)+/, '') || 'failed (no message)', 160)) : undefined
        let streak = 0
        let label = ''
        let key = ''
        await update($, snap, s => {
          const a = s.actions.find(x => x.id === id)
          if (!a) return s
          key = a.key
          label = a.label
          const prior = s.actions.filter(x => x.key === a.key && x.id !== id && x.status !== 'running')
          const last = prior.at(-1)
          streak = isError ? (last?.status === 'error' ? last.failStreak + 1 : 1) : 0
          const actions = s.actions.map(x => {
            if (x.id === id) {
              // A verification run's counts, only where its output states them.
              // A run sent to the background answers at once ("Command running in
              // background with ID …"): no result yet, so neither a pass nor a failure.
              const isSentAway = /^Command running in background\b/.test(said.trim())
              const verify = x.verify ? (isSentAway ? { ...x.verify, inBackground: true as const } : { ...x.verify, ...testCounts(said) }) : undefined

              return { ...x, endedAt: t, status: isDenied ? 'denied' : isError ? 'error' : 'ok', failStreak: streak, errorText, ...(verify ? { verify } : {}) } as Action
            }
            if (!isError && x.key === a.key && x.status === 'error') return { ...x, status: 'fixed' } as Action

            return x
          })
          // A command sent to the background: its job's clock starts when the command ran.
          const jobId = isError ? undefined : bgStartedId(said)
          const bgTimes = jobId ? { ...(s.bgTimes ?? {}), [jobId]: { startedAt: a.startedAt } } : s.bgTimes
          let files = s.files
          const rawPath = str(input.file_path) || str(input.notebook_path)
          const path = relPath(rawPath, cwd)
          // Temporary files (scratch scripts in the system's temp folder) aren't the
          // task's work; other files outside the project are, and keep their full path.
          if (path && !isError && !isTempPath(rawPath)) {
            const add = tool === 'Write' ? lines(input.content) : tool === 'Edit' ? lines(input.new_string) : 0
            const rem = tool === 'Edit' ? lines(input.old_string) : 0
            const isChange = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)
            const at = files.findIndex(f => f.path === path)
            const prev: FileTouch = files[at] ?? { path, isChanged: false, added: 0, removed: 0 }
            const nextF: FileTouch = {
              path,
              isChanged: prev.isChanged || isChange,
              added: prev.added + add,
              removed: prev.removed + rem,
            }
            files = at >= 0 ? files.map((f, i) => (i === at ? nextF : f)) : [...files, nextF]
          }

          return { ...s, actions, files, bgTimes }
        })
        // A device it worked on: free now, or in use until its background job ends.
        const jobOf = isError ? undefined : bgStartedId(said)
        if (pendingUse?.use.actionId === id) pendingUse = { ...pendingUse, use: jobOf ? { ...pendingUse.use, bgId: jobOf } : { ...pendingUse.use, endedAt: t } }
        await update($, deviceUseAtom, l =>
          l.some(u => u.actionId === id) ? l.map(u => (u.actionId !== id ? u : jobOf ? { ...u, bgId: jobOf } : { ...u, endedAt: t })) : l,
        ).catch(() => undefined)
        if (!isError && key.startsWith('sh:')) {
          const s = await read($, snap)
          const a = s.actions.find(x => x.id === id)
          if (a?.endedAt) {
            const ms = a.endedAt - a.startedAt
            const prev = durations[key]
            durations[key] = prev ? { ms: (prev.ms * prev.n + ms) / (prev.n + 1), n: Math.min(prev.n + 1, 20) } : { ms, n: 1 }
            durationsLearned.add(key)
          }
        }
      }
      // A subchat's new action reaches the main chat (at most every 3 s).
      await publishSelf($).catch(() => undefined)
    } catch {
      // ignore
    }

    return result
  }).catch(($, e, next) => next(e))

  // ---------- drawing ----------
  // The redesign (see SPEC.md): task first, session usage in a footer.
  //   header (what needs me) · request boxes · title + elapsed · Task plan · Agents
  //   · Unresolved · Files · All actions · (Recent tasks) · divider · session footer
  // Two colour systems: status (amber waiting, blue working, sage done, red failed,
  // gray pending) and muted identity colours for helper agents (Main stays neutral).

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Client =
      e.surface === 'desktop' || e.surface === 'terminal' ? $.ui.resolve(e as typeof e & { surface: 'desktop' }).Client : undefined
    // Vector drawings: every surface but the terminal.
    const Svg = e.surface !== 'terminal' ? $.ui.resolve(e as typeof e & { surface: 'desktop' }).Svg : undefined
    // Commands' temp paths shortened as drawn, whenever they were recorded.
    const s = withShortCommands(await read($, snap))
    const p = await read($, prefs)
    const chatsKept = await read($, subchatsAtom)
    // Devices adb sees (sample ones in the demo); one dropped before this task began is
    // no longer shown.
    const devices = (s.isDemo ? demoDevices(s.endedAt !== undefined) : await read($, devicesAtom)).filter(
      d => d.state !== 'gone' || (d.goneAt ?? 0) >= (s.startedAt ?? 0),
    )
    const uses = s.isDemo ? demoDeviceUse(await $.clock.now(), s.endedAt !== undefined) : await read($, deviceUseAtom)
    await read($, nowAtom) // redraw on the slow refresh, for "ago" and time-left texts
    const t = Math.max(await $.clock.now(), s.endedAt ?? 0, s.startedAt ?? 0)
    const placement = (e.props as { placement?: string }).placement
    const cols = Math.max(24, (e.props as { bodyColumns?: number }).bodyColumns ?? 60)
    // This chat's view state only. Open/folded choices go through chooseNow, which also
    // saves each one for chats started later.
    const setPrefs = (fn: (x: Prefs) => Prefs) => async () => {
      await update($, prefs, fn)
    }
    // Long lists show their first rows, then "Show N more"; open, "Show fewer". Never
    // "Show 1 more": one row more is shown instead. Kept per task, like "Show earlier".
    const isAll = (k: string) => (p.showAll ?? []).includes(k)
    const firstOf = <T,>(k: string, list: T[], n: number): T[] => (isAll(k) || list.length <= n + 1 ? list : list.slice(0, n))
    const moreButton = (k: string, total: number, n: number) =>
      total <= n + 1 ? null : (
        <Box key={`more-${k}`}>
          <Button
            key={`more-${k}`}
            plain
            dimColor
            label={isAll(k) ? 'Show fewer' : `Show ${total - n} more`}
            onPress={setPrefs(x => ({ ...x, showAll: isAll(k) ? (x.showAll ?? []).filter(y => y !== k) : [...(x.showAll ?? []), k] }))}
          />
        </Box>
      )

    // ---- palette (dark-theme reference colours from the design) ----
    const C = {
      box: '#252524',
      // A working step's row: lighter than the panel, quieter than a request box.
      activeRow: '#222222',
      text: '#ECEBE8',
      sub: '#A8A8A7',
      inactive: '#999999',
      blue: '#7DBDFF',
      amber: '#FFBE58',
      red: '#FF8986',
      sage: '#A1B9A3',
      track: '#3B3B3B',
      divider: '#404040',
    }
    // Muted identity colours, one per helper; none reads as a status colour. Colours of
    // equal lightness and chroma (OKLCH L 78%, C 0.065, about 30° of hue apart; 8.5–9.1:1
    // on the panel), in an order that puts contrasting hues next to each other. Main has
    // the orange; helpers take the other ten in turn and repeat only after ten. (Soft
    // coral #DEA89F was dropped: it read as Main's orange. Coloured by kind instead, every
    // agent orange, lost the helpers' personality.)
    const HELPER = ['#89C6B9', '#DBA7B6', '#92BEDD', '#C7B688', '#BDAFDB', '#9AC4A2', '#86C3CE', '#D0A9CB', '#B2BE8F', '#A7B6E2']
    const MAIN_COLOR = '#D7AE8E'
    // The same order, softened for finished work (lightness ×0.90, chroma ×0.72).
    const HELPER_DONE = ['#80AAA0', '#B9949E', '#85A4BA', '#AA9E7E', '#A399B8', '#8BA890', '#7DA7AF', '#B195AD', '#9BA483', '#949EBD']
    const MAIN_DONE = '#B69982'
    const identity = (a: AgentRow | undefined) => (!a || a.id === 'main' ? MAIN_COLOR : HELPER[(Math.max(1, a.color) - 1) % HELPER.length] ?? C.text)
    const identityDone = (a: AgentRow | undefined) => (!a || a.id === 'main' ? MAIN_DONE : HELPER_DONE[(Math.max(1, a.color) - 1) % HELPER_DONE.length] ?? DONE.text)
    // Finished work recedes: dimmer text and a softer sage.
    const DONE = { text: '#969696', status: '#95AA98' }
    // The line under an agent's (or subchat's) name follows its state, three even steps
    // of lightness (OKLCH about 94, 83, 72): running now white; at work between commands
    // (its last action) a light gray; finished, report or last action alike, one gray.
    // (By kind of text, a working helper between commands was dimmer than finished ones.)
    const LINE = { live: C.text, between: '#C8C8C8', finished: '#A8A8A8' }

    // A running clock ticks by itself where the surface allows; else it is text. A clock
    // still moving reads white (C.text) where a finished time would be gray (C.sub), so
    // live and finished times look different; other colours (a blue running action) stay.
    const clock = (key: string, from: number, until?: number, opts: { color?: string; bold?: boolean; dim?: boolean; suffix?: string; mono?: boolean } = {}) => {
      const color = until === undefined && opts.color === C.sub ? C.text : opts.color

      return until === undefined && Client ? (
        <Client
          key={`clk-${key}`}
          module="./clock.tsx"
          props={{ from, now: t, color: color ?? null, bold: !!opts.bold, dim: !!opts.dim, suffix: opts.suffix ?? null, mono: opts.mono !== false }}
        />
      ) : (
        <Text mono={opts.mono !== false} color={color} bold={opts.bold} dimColor={opts.dim}>
          {fmt((until ?? t) - from)}
          {opts.suffix ?? ''}
        </Text>
      )
    }
    // A bar sized by percentage. On the desktop (and phones): two coloured Boxes, the
    // fill and the track, each an `xs`-tall strip (padding only, no content), so the
    // colours are real and the bar is thin. A run of line glyphs there is redrawn in
    // the app's own colour. In the terminal, a run of the glyph clipped to each share.
    const RUN = '━'.repeat(400)
    const BAR_H = 0.15 // of a row: about 3 px on the desktop
    const isGraphical = e.surface === 'desktop' || e.surface === 'mobile'
    const bar = (value: number, max: number, fill: string, track: string) => {
      const pct = Math.max(0, Math.min(100, Math.round((value / Math.max(1, max)) * 100)))
      if (isGraphical) {
        // About 3 px thick (a fraction of a row), with a small gap above and below.
        return (
          <Box width="100%" marginY="xs">
            {pct > 0 && <Box width={`${pct}%`} height={BAR_H} flexShrink={0} backgroundColor={fill} />}
            {pct < 100 && <Box flexGrow={1} flexShrink={1} height={BAR_H} backgroundColor={track} />}
          </Box>
        )
      }

      return (
        <Box width="100%" overflow="hidden">
          {pct > 0 && (
            <Box width={`${pct}%`} flexShrink={0} overflow="hidden">
              <Text color={fill} wrap="clip">
                {RUN}
              </Text>
            </Box>
          )}
          {pct < 100 && (
            <Box flexGrow={1} flexShrink={1} overflow="hidden">
              <Text color={track} wrap="clip">
                {RUN}
              </Text>
            </Box>
          )}
        </Box>
      )
    }

    // Folding sections: a default per state; a click records the person's own choice,
    // which then wins over any default (so a default that changes, e.g. Agents opening
    // when a helper joins, never undoes it). Choices last across tasks and sessions.
    const isOpen = (id: string, dflt: boolean) => p.chosen?.[id] ?? dflt
    const choose = (id: string, open: boolean) => () => chooseNow($, id, open)
    // Fold arrows: the desktop draws a Button natively and ignores text size, so a bigger
    // arrow takes a bigger glyph: ⯈ ⯆, solid even triangles like the mockup's (⏵ ⏷ were
    // thin, ▶ ▼ as tall as the heading's capitals). Terminal fonts may lack them.
    const [shutArrow, openArrow] = e.surface === 'terminal' ? ['▸', '▾'] : ['⯈', '⯆']
    // `choice` names the saved choice when one section keeps separate ones per situation
    // (Agents); otherwise it is the section's id.
    // `summaryColor` colours only the summary on the right (the heading stays as it is).
    const fold = (id: string, label: string, summary: string, dflt: boolean, body: () => unknown, color?: string, isTight = false, choice = id, summaryColor?: string) => {
      const open = isOpen(choice, dflt)

      return (
        <Box key={`fold-${id}`} flexDirection="column" paddingTop={1}>
          <Box justifyContent="space-between" gap={2}>
            <Box gap={1} alignItems="center" flexShrink={0}>
              <Button key={`sec-${id}`} plain dimColor={!color} label={open ? openArrow : shutArrow} onPress={choose(choice, !open)} />
              <Text size="heading" weight="semibold" bold color={color ?? C.text}>
                {label}
              </Text>
            </Box>
            <Box flexShrink={1} minWidth={0}>
              <Text color={color ?? summaryColor ?? C.sub} bold={!!color} wrap="truncate-end">
                {summary}
              </Text>
            </Box>
          </Box>
          {open && (
            <Box flexDirection="column" paddingLeft={2} paddingTop={isTight ? 0 : 1}>
              {body() as never}
            </Box>
          )}
        </Box>
      )
    }

    // ---- state ----
    const isRunning = s.startedAt !== undefined && s.endedAt === undefined
    const isDone = s.startedAt !== undefined && s.endedAt !== undefined
    // Main has replied, but work it started is still going: not Done yet.
    const inFlight = isDone ? inFlightText(s) : ''
    const isBackground = inFlight !== ''
    const stepAt = currentStep(s.steps, s.heldSteps)
    const doneSteps = s.steps.filter(x => x.status === 'completed').length
    const eta = isRunning ? etaText(s.steps, t) : undefined
    const etaShort = eta ? `~${eta.replace(/^about /, '').replace(/ min left$/, '')} min left` : ''

    const mainRow: AgentRow | undefined =
      s.startedAt !== undefined
        ? {
            id: 'main',
            name: 'Main',
            model: s.mainModel,
            status: !isRunning ? 'done' : s.waiting.some(w => !w.agentId) ? 'waiting' : 'working',
            // Its time is work only, as the task's.
            startedAt: workFrom(s),
            endedAt: s.endedAt,
            tokens: s.usage.mainTokens,
            color: 0,
          }
        : undefined
    const all = [...(mainRow ? [mainRow] : []), ...s.agents]
    const stepOf = (a: AgentRow): number | undefined =>
      a.id === 'main' ? (stepAt >= 0 ? stepAt : undefined) : (s.agentSteps ?? {})[a.id]
    const waiting: Waiting[] = [
      ...s.waiting,
      ...s.agents
        .filter(a => a.status === 'waiting' && !s.waiting.some(w => w.agentId === a.id))
        .map(a => ({ agentId: a.id, who: a.name, what: 'Waiting for you', since: t })),
    ].sort((a, b) => a.since - b.since)

    const unresolved = unresolvedKeys(s.actions)
    const openFailures = [...unresolved]
      .map(k => s.actions.filter(x => x.key === k && x.status !== 'running').at(-1))
      .filter((a): a is Action => a !== undefined)
    const openIds = new Set(openFailures.map(a => a.id))
    // Temporary files are never the task's work, even ones recorded by an older version.
    const changed = s.files.filter(f => f.isChanged && !isTempPath(f.path))
    const readOnly = s.files.filter(f => !f.isChanged && !isTempPath(f.path))

    if (placement === 'widget') {
      return (
        <Box flexDirection="column" paddingX={1}>
          <Text bold color={waiting.length ? C.amber : isRunning || isBackground ? C.blue : isDone ? C.sage : C.inactive}>
            {waiting.length ? `${waiting.length} need you` : isRunning ? 'Working' : isBackground ? 'In background' : isDone ? 'Done' : 'Idle'}
          </Text>
          {s.startedAt !== undefined && clock('widget', workFrom(s), s.endedAt)}
        </Box>
      )
    }

    // ---- 1. header: does anything need me? ----
    // A reply that ended on an API error or a refusal is not Done: its work stopped.
    const stoppedText = isDone ? stoppedLabel(s) : ''
    const kinds = waiting.map(w => (/^approve/i.test(w.what) ? 'approval' : /question|answer/i.test(w.what) ? 'question' : 'request'))
    const n = waiting.length
    const headline = !n
      ? s.compactingSince !== undefined
        ? 'Compacting'
        : isRunning
        ? 'Working'
        : isBackground
          ? 'Running in background'
          : stoppedText
            ? stoppedText
            : isDone
              ? '✓ Done'
              : 'Idle'
      : kinds.every(k => k === 'approval')
        ? `${n} approval${n === 1 ? '' : 's'} needed`
        : kinds.every(k => k === 'question')
          ? `${n} question${n === 1 ? ' needs' : 's need'} answering`
          : `${n} request${n === 1 ? ' needs' : 's need'} you`
    const headColor = n ? C.amber : isRunning || isBackground ? C.blue : stoppedText ? C.red : isDone ? C.sage : C.inactive
    const header = (
      <Box flexDirection="column">
        {/* No demo banner: /activity-demo looks exactly like a real task. Run it again, or
            start a task, to clear it. */}
        {/* Centred: the large status and the small right-hand texts share a middle line. */}
        <Box justifyContent="space-between" alignItems="center" gap={2}>
          {/* The headline stays whole on one line; the small texts beside it give way. */}
          <Box flexShrink={0}>
            <Text size="title" weight="semibold" bold color={headColor} wrap="truncate-end">
              {headline}
            </Text>
          </Box>
          <Box gap={2} flexShrink={1} minWidth={0} alignItems="center">
            {/* In the background, what is still going, then the task's clock, still
                ticking: the task runs until its last helper or background job ends. */}
            {isBackground ? (
              <Box flexShrink={1} minWidth={0} gap={2}>
                <Box flexShrink={1} minWidth={0}>
                  <Text color={C.sub} wrap="truncate-end">
                    {inFlight}
                  </Text>
                </Box>
                <Box flexShrink={0}>{clock('task-bg', s.startedAt !== undefined ? workFrom(s) : t, undefined, { color: C.sub })}</Box>
              </Box>
            ) : s.startedAt !== undefined ? (
              clock(isDone ? 'task-done' : 'task', workFrom(s), isDone ? workEndedAt(s) ?? s.endedAt : undefined, { color: C.sub, suffix: ' elapsed' })
            ) : (
              ''
            )}
          </Box>
        </Box>
        {s.startedAt === undefined && <Text color={C.sub}>No task running</Text>}
      </Box>
    )

    // ---- 2. request boxes: borderless, a shade lighter than the panel ----
    const requests = n > 0 && (
      <Box flexDirection="column" gap={1} paddingTop={1}>
        {waiting.map((w, i) => {
          const agent = all.find(a => a.id === (w.agentId ?? 'main'))
          const verb = /^approve/i.test(w.what) ? 'Review' : /question|answer/i.test(w.what) ? 'Answer' : 'Go to it'

          return (
            <Box key={`ask-${i}`} backgroundColor={C.box} paddingX={2} paddingY={1} justifyContent="space-between" alignItems="center" gap={2}>
              <Box flexDirection="column" flexShrink={1} minWidth={0}>
                <Box gap={1}>
                  <Text bold color={identity(agent)}>
                    {w.who}
                  </Text>
                  <Text color={C.sub}>
                    Waiting
                  </Text>
                  {clock(`ask-${i}`, w.since, undefined, { color: C.sub })}
                </Box>
                <Text color={C.text} wrap="truncate-end">
                  {shortTempPaths(w.what.charAt(0).toUpperCase() + w.what.slice(1))}
                </Text>
              </Box>
              {w.agentId ? (
                <Button key={`go-${i}`} label={verb} variant="primary" onPress={() => void $.ui.view({ agentId: w.agentId as string })} />
              ) : (
                <Text color={C.sub}>in the chat</Text>
              )}
            </Box>
          )
        })}
      </Box>
    )

    // A command running far past its usual time: the one command-level thing shown.
    const stalled = isRunning ? s.actions.filter(a => a.status === 'running' && a.isStalled) : []
    const stall = stalled.length > 0 && (
      <Box paddingTop={1}>
        <Text color={C.amber} wrap="truncate-end">
          A step's command is running {(() => {
            const a = stalled[0] as Action
            const usual = durations[a.key]?.ms

            return usual ? `${Math.max(2, Math.round((t - a.startedAt) / usual))}× longer than usual` : 'a long time'
          })()}
        </Text>
      </Box>
    )

    // ---- 3. title + elapsed ----
    const title = s.startedAt !== undefined && (
      <Box paddingTop={1}>
        <Text color={C.text} wrap="wrap" maxLines={2}>
          {s.title}
        </Text>
      </Box>
    )
    const outcome = isDone && !s.isCompaction && (
      <Text color={C.sub} wrap="truncate-end">
        {plural(changed.length, 'file')} changed
      </Text>
    )
    // What the task used, on a line of its own: its new tokens (all agents', background
    // ones after the reply too), then how much of the 5-hour limit that was; on a plan
    // billed in dollars, the estimated cost and its share of a spending cap. No + or -:
    // the share is written out. "~" when another chat's task overlapped this one (the
    // limits are the account's, so that task's use is in the figure too).
    const recentNow = await read($, recent)
    const overlaps = (from: number, to: number) => recentNow.some(r => r.startedAt !== from && r.startedAt < to && r.endedAt > from)
    const use = isDone && !s.isCompaction ? limitUse(s) : undefined
    const costNow = isDone && !s.isCompaction ? taskCost(s) : undefined
    const approx = s.startedAt !== undefined && overlaps(s.startedAt, s.endedAt ?? t) ? '~' : ''
    const isSpend = use !== undefined && /spend/i.test(use.kind)
    const usageParts = [
      // "152 tokens" exact below 1,000 ("~0k" said nothing); "under 1%" below a point
      // (the 5-hour limit is reported in whole points, so a small task moves it by none).
      s.usage.tokens ? `Used ${tokensPhrase(s.usage.tokens)}` : '',
      use && !isSpend ? `${approx}${fiveHourShare(use.pct)} of your 5-hour limit` : '',
      !hasFiveHour(s.usage.limits) && costNow !== undefined ? `~${usd(costNow)}` : '',
      use && isSpend ? `${approx}${pctText(use.pct)}% of your spending limit` : '',
    ].filter(Boolean)
    const usageLine = isDone && !s.isCompaction && usageParts.length > 0 && (
      <Text color={C.sub} wrap="truncate-end">
        {usageParts.join(' · ')}
      </Text>
    )

    // ---- 4. Task plan: adapts to whether helpers are involved ----
    // Single-agent (only Main): no numbers, no headings, no Agent column; the room
    // goes to the descriptions. Multi-agent (any helper has joined this task, even if
    // it has since finished): headings "Step  Agent  Status" and an Agent column.
    // Status and time form one compact group in every row; descriptions wrap to two
    // lines at most, and the other fields line up with the first line.
    const helpersIn = (i: number) => s.agents.filter(a => (s.agentSteps ?? {})[a.id] === i)
    const stepWaiting = (i: number) =>
      waiting.some(w => (w.agentId ? (s.agentSteps ?? {})[w.agentId] === i : stepAt === i))
    // Steps never started read "Not reported" once Claude's reply has ended normally and
    // nothing started in the plan is still at work. After a person's Stop or an error
    // they stay Pending: the work really was left.
    const isUnreported = s.endedAt !== undefined && !s.endReason && !(s.heldSteps ?? []).length && !s.agents.some(a => (s.agentSteps ?? {})[a.id] !== undefined && isHelperActive(a))
    const stepStatus = (i: number): { text: string; color: string } => {
      const st = s.steps[i]
      if (!st) return { text: '', color: C.inactive }
      if (st.status === 'completed') return { text: 'Done', color: DONE.status }
      if (isStepStopped(s, i)) return { text: 'Stopped', color: C.inactive }
      if (st.status === 'in_progress') return stepWaiting(i) ? { text: 'Waiting', color: C.amber } : { text: 'Working', color: C.blue }
      // Claude's reply ended normally without starting this step: it may have done it
      // without saying so, or not at all. "Pending" would say work is still coming.
      if (isUnreported) return { text: 'Not reported', color: C.inactive }

      return { text: 'Pending', color: C.inactive }
    }
    const longest = (xs: string[]) => Math.max(0, ...xs.map(x => x.length))

    const isMulti = s.agents.length > 0
    const inner = Math.max(20, cols - 6) // the room inside a section (panel padding, section indent)
    // Who did a step: its helpers, or Main. With helpers in the task, a label above each
    // run of steps by the same agents takes the place of an Agent column: steps get the
    // width (beside the column most wrapped to two lines) and names show in full.
    const runKey = (i: number) => helpersIn(i).map(a => a.id).join(',') || 'main'
    const isRunStart = (i: number) => isMulti && (i === 0 || runKey(i) !== runKey(i - 1))
    const runLabel = (i: number) => {
      let end = i
      while (end + 1 < s.steps.length && runKey(end + 1) === runKey(i)) end++
      const isAtWork = s.steps.slice(i, end + 1).some((x, k) => x.status === 'in_progress' && !isStepStopped(s, i + k))
      const helpers = helpersIn(i)
      // Helpers sharing a name are one entry, "3 Explore" (as Recent tasks lists them),
      // in the first one's colour: "Explore, Explore" would say nothing. Up to two
      // entries, then "+N more" for the helpers left.
      const groups: { name: string; agents: AgentRow[] }[] = []
      for (const a of helpers) {
        const g = groups.find(x => x.name === a.name)
        if (g) g.agents.push(a)
        else groups.push({ name: a.name, agents: [a] })
      }
      const shownGroups = groups.slice(0, 2)
      const shown = shownGroups.map(g => g.agents[0] as AgentRow)
      const more = groups.slice(2).reduce((n, g) => n + g.agents.length, 0)
      // Main's label is its orange while one of its steps is at work, else the softened
      // orange (finished, or not started yet: who did it doesn't change). A helper's
      // follows the helper. Commas and "+N more" in the secondary gray, as "· Opus" is
      // after a name in Agents.
      const nameColor = (a: AgentRow | undefined) =>
        !a ? (isAtWork ? identity(undefined) : identityDone(undefined)) : a.status === 'done' || a.status === 'failed' ? identityDone(a) : identity(a)
      const last = shown.at(-1)

      return (
        // Ends at the Status column with "…"; "+N more" stays. The "…" takes the colour
        // and weight of the last name shown, the one it cuts.
        <Box width={descW} gap={1}>
          <Box flexShrink={1} minWidth={0}>
            <Text weight="semibold" bold color={nameColor(last)} wrap="truncate-end">
              {helpers.length === 0
                ? 'Main'
                : shownGroups.map((g, k) => (
                    <Text key={`sa-${i}-${g.agents[0]?.id}`}>
                      {k > 0 ? (
                        <Text weight="regular" bold={false} color={C.sub}>
                          ,{' '}
                        </Text>
                      ) : (
                        ''
                      )}
                      <Text color={nameColor(g.agents[0])}>{g.agents.length > 1 ? `${g.agents.length} ${g.name}` : g.name}</Text>
                    </Text>
                  ))}
            </Text>
          </Box>
          {more > 0 ? (
            <Box flexShrink={0}>
              <Text color={C.sub}>+{more} more</Text>
            </Box>
          ) : (
            ''
          )}
        </Box>
      )
    }
    // Status + time. The status area is as wide as the longest status word shown in the
    // plan, Agents, Subchats and Background together (they share it, so every status
    // lines up), plus about three cells of slack for the proportional font: narrow when
    // all read "Done", wider for "Working" or "Not reported". Set once those sections'
    // statuses are known (below); the bodies that use it run after.
    // (No "Done · N issue": a failed command isn't a step's problem unless Claude says so.)
    let statusW = 10
    // The time area: first the plan's own; once Agents, Subchats and Background are known
    // (below), the longest time in any of them, so every section's times share one column.
    let timeW =Math.max(5, longest(s.steps.map(x => (x.startedAt !== undefined ? fmt((x.endedAt ?? t) - x.startedAt) : '')))) + 1
    let descW = Math.max(10, inner - statusW - timeW - 3)

    const statusGroup = (i: number) => {
      const st = s.steps[i]
      const status = stepStatus(i)
      const took = st?.startedAt !== undefined && st.status !== 'pending' ? fmt((st.endedAt ?? t) - st.startedAt) : ''
      // A clock still moving reads white, as every running clock does; a finished time gray.
      const isTicking = st?.status === 'in_progress' && st.endedAt === undefined

      return (
        <Box flexShrink={0}>
            <Box width={statusW} flexShrink={0}>
              <Text color={status.color} wrap="truncate-end">
                {status.text}
              </Text>
            </Box>
            <Box width={timeW} flexShrink={0} justifyContent="flex-end">
              <Text mono color={isTicking ? C.text : C.sub}>
                {took}
              </Text>
            </Box>
        </Box>
      )
    }
    const planBody = () => (
      <Box flexDirection="column">
        {/* Kept once the task is done too: full when every step was completed, part-filled
            when it stopped partway. Hidden after the reply, it seemed to come and go,
            and a finished task is when the panel is most often looked at. */}
        {s.steps.length > 0 && (
          <Box paddingBottom={1} overflow="hidden">
            {bar(doneSteps, s.steps.length, C.blue, C.track)}
          </Box>
        )}
        {s.planNote && <Text color={C.sub}>{s.planNote}</Text>}
        {/* A small gap between rows, a fraction of a row (about 4 px on the desktop).
            The `xs` step came out about 10 px there: too loose. */}
        <Box flexDirection="column" rowGap={0.2}>
        {isMulti && (
          <Box gap={2} justifyContent="space-between" paddingX={1} marginX={-1}>
            <Box width={descW} flexShrink={0}>
              {/* "Agent step": each label below names the agent, the rows its steps. */}
              <Text weight="semibold" bold color={C.sub}>Agent step</Text>
            </Box>
            <Box width={statusW + timeW} flexShrink={0}>
              <Text weight="semibold" bold color={C.sub}>Status</Text>
            </Box>
          </Box>
        )}
        {s.steps.map((st, i) => {
          const isCurrent = st.status === 'in_progress' && !isStepStopped(s, i)
          const descColor = isCurrent ? C.text : st.status === 'completed' ? DONE.text : st.status === 'pending' ? C.sub : C.text
          const hasLabel = isRunStart(i)

          return (
            // Every row runs one cell past the text on each side (padding inside, a
            // matching negative margin outside), so a working row's background reaches
            // past its text while every row's columns stay exactly where they were. A
            // run's label sits inside its first step's row, so it shares the highlight.
            <Box
              key={`step-${i}`}
              flexDirection="column"
              paddingX={1}
              marginX={-1}
              {...(hasLabel && i > 0 ? { marginTop: 0.3 } : {})}
              {...(isCurrent && !stepWaiting(i) ? { backgroundColor: C.activeRow } : {})}
            >
              {hasLabel && runLabel(i)}
              <Box gap={2} alignItems="flex-start" justifyContent="space-between">
                {/* With labels, the steps sit two cells in from them, so a label reads as
                    the heading of the steps under it (no lines: they made it busy). */}
                <Box width={descW} flexShrink={0} paddingLeft={isMulti ? 2 : 0}>
                  {/* One line with "…", so the plan scans evenly; the step at work may
                      wrap to two, as it is the one read. */}
                  {isCurrent ? (
                    <Text bold color={descColor} wrap="wrap" maxLines={2}>
                      {st.title}
                    </Text>
                  ) : (
                    <Text color={descColor} wrap="truncate-end">
                      {st.title}
                    </Text>
                  )}
                </Box>
                {statusGroup(i)}
              </Box>
            </Box>
          )
        })}
        </Box>
        {/* Italic, a little apart: a note on the plan, not one more step. */}
        {s.actions.some(a => a.step === -1) && (
          <Box marginTop={0.3}>
            <Text italic color={C.sub}>
              {plural(s.actions.filter(a => a.step === -1).length, 'action')} outside the plan
            </Text>
          </Box>
        )}
      </Box>
    )

    const planSummary = `${doneSteps} of ${s.steps.length} complete${isRunning && etaShort ? ` · ${etaShort}` : ''}`

    // ---- 5. Agents: stacked entries, two lines each ----
    const cut = new Set(s.cutOff ?? [])
    const statusOfAgent = (a: AgentRow): { text: string; color: string } =>
      cut.has(a.id)
        ? { text: 'Cut off', color: C.red }
        : a.status === 'waiting'
          ? { text: 'Waiting', color: C.amber }
          : a.status === 'working'
            ? { text: 'Working', color: C.blue }
            : a.status === 'failed'
              ? { text: 'Failed', color: C.red }
              : { text: 'Done', color: DONE.status }
    // The second line: what the agent is doing now, as its recorded actions show it.
    // An action still running reads in the present ("Reading RemoteMessage.cs"); with
    // none running, the last one, gray ("Read …"). Never a guess: with no
    // action recorded, a helper reads "No actions yet" (or nothing once it ended), and
    // Main its current step, as before. No step numbers: name and colour tie it to the plan.
    // A helper that finished normally (not failed, not cut off) and left a report.
    const resultOf = (a: AgentRow): string | undefined => (a.id !== 'main' && a.status === 'done' && !cut.has(a.id) ? s.results?.[a.id] : undefined)
    // `isPast`: an action that already ended, shown gray and worded as in All actions
    // (no "Last action ·" prefix: a live action always reads in the present, "Running …").
    const workOf = (a: AgentRow): { text: string; isPast?: boolean } => {
      const mine = s.actions.filter(x => (a.id === 'main' ? x.agentId === undefined : x.agentId === a.id))
      const running = mine.filter(x => x.status === 'running').at(-1)
      // A command is recorded as soon as Claude asks to run it: while the person's
      // approval for this agent is pending, it hasn't run yet.
      const isAwaiting = waiting.some(w => (a.id === 'main' ? !w.agentId : w.agentId === a.id) && /^approve/i.test(w.what))
      if (running && isAwaiting) return { text: `Awaiting approval for ${running.label}` }
      if (running) return { text: liveText(running) }
      if (a.isHeld && a.status === 'working') return { text: 'Waiting on work it started' }
      // A finished helper: what its report says (its first meaningful line).
      const result = resultOf(a)
      if (result) return { text: result }
      // Its last action, in this task or (for a helper still at work from earlier) the last
      // one this chat saw it take. Main too: falling back to its step (or the task's title)
      // between commands made the line flip on every command.
      const last = mine.at(-1)?.label ?? (a.id === 'main' ? undefined : shortTempPaths(lastActionOf.get(a.id) ?? '') || undefined)
      if (last) return { text: last, isPast: true }
      // Main before its first action: its current step, else the task's title.
      if (a.id === 'main') {
        const step = stepOf(a)

        return { text: (step !== undefined ? s.steps[step]?.title : undefined) ?? s.title ?? '' }
      }

      return { text: a.status === 'working' || a.status === 'waiting' ? 'No actions yet' : '' }
    }
    // Agents' timing columns: the plan's status width, and a duration area wide enough
    // for the longest one shown (an hour and more included), so all line up.
    const agentTimeW = Math.max(timeW, ...all.map(a => fmt((a.endedAt ?? t) - a.startedAt).length + 1))
    // Two lines: name · model, then status and the duration (running, total while
    // waiting, final when done); then the work. No estimates here: the only one is the
    // Task plan's, for the whole task. The time spent waiting on the person stays in
    // the request box.
    // Each agent's new tokens in this task (Main's included), as counted per request.
    const tokensOf = (a: AgentRow): number | undefined => s.usage.agentTokens?.[a.id] ?? (a.id === 'main' && s.usage.mainTokens ? s.usage.mainTokens : undefined)
    const agentTokW = Math.max(4, ...all.map(a => (tokensOf(a) !== undefined ? agentTokensText(tokensOf(a) ?? 0).length : 0)))
    // A blank line separates rows; the last row has none, so the next heading follows as
    // closely as after any other section.
    const agentEntry = (a: AgentRow, isLast: boolean) => {
      const st = statusOfAgent(a)
      const ended = a.status === 'done' || a.status === 'failed'
      const model = modelName(a.model).split(' ')[0]
      const work = workOf(a)

      return (
        <Box key={`ag-${a.id}`} flexDirection="column" paddingBottom={isLast ? 0 : 1}>
          <Box justifyContent="space-between" gap={2} alignItems="center">
            <Box flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">
                {/* Body size, semibold, in its colour: an agent is a row of the Agents
                    section, not a heading of its own. */}
                <Text weight="semibold" bold color={ended ? identityDone(a) : identity(a)}>
                  {a.name}
                </Text>
                {/* The project's own name stays; the job Claude gave this one follows it,
                    so agents of one type can be told apart. Trimmed with "…" first. */}
                {a.task && a.task !== a.name ? <Text color={C.sub}> · {a.task}</Text> : ''}
                {model ? <Text color={C.sub}> · {model}</Text> : ''}
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Box width={statusW} flexShrink={0}>
                <Text color={st.color}>{st.text}</Text>
              </Box>
              <Box width={timeW} flexShrink={0} justifyContent="flex-end">
                {ended ? (
                  <Text mono color={C.sub}>
                    {fmt((a.endedAt ?? t) - a.startedAt)}
                  </Text>
                ) : (
                  clock(`ag-${a.id}`, a.startedAt, a.id === 'main' ? s.endedAt : undefined, { color: C.sub })
                )}
              </Box>
            </Box>
          </Box>
          {/* The work runs under the status and time, up to the agent's token count:
              only the count's width is kept on the right. */}
          <Box justifyContent="space-between" gap={2}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              {/* By the agent's state, not the kind of text (see LINE). */}
              <Text color={ended ? LINE.finished : work.isPast ? LINE.between : LINE.live} wrap="truncate-end">
                {work.text}
              </Text>
            </Box>
            {/* The agent's new tokens, right-aligned under its time: a bare count ("22k")
                reads as tokens, as everywhere in Claude. None shown for an agent with no
                reading (heard only before a reload). (Timeline bars here were dropped:
                they read as progress bars, and rows apart they couldn't be compared.)
                Only the count's width is kept: the action or report line runs up to it. */}
            <Box flexShrink={0} justifyContent="flex-end">
              <Box width={agentTokW} flexShrink={0} justifyContent="flex-end">
                {tokensOf(a) !== undefined ? (
                  <Text mono color={C.sub}>
                    {agentTokensText(tokensOf(a) ?? 0)}
                  </Text>
                ) : (
                  ''
                )}
              </Box>
            </Box>
          </Box>
        </Box>
      )
    }
    const rank = (a: AgentRow) => (a.status === 'waiting' ? 0 : a.status === 'working' ? 1 : 2)
    const ordered = all.slice().sort((a, b) => rank(a) - rank(b) || (a.id === 'main' ? -1 : b.id === 'main' ? 1 : 0))
    const finished = ordered.filter(a => rank(a) === 2)
    const foldFinished = finished.length > 3 && !p.showDone
    const agentsBody = () => (
      <Box flexDirection="column">
        {ordered
          .filter(a => rank(a) < 2 || !foldFinished)
          .map((a, i, shown) => agentEntry(a, i === shown.length - 1 && !foldFinished))}
        {foldFinished && (
          <Button key="done-fold" plain dimColor onPress={setPrefs(x => ({ ...x, showDone: true }))}>
            {shutArrow} {plural(finished.length, 'finished agent')}: {finished.map(a => `${a.name} ${fmt((a.endedAt ?? t) - a.startedAt)}`).join(', ')}
          </Button>
        )}
      </Box>
    )
    // Main alone with a plan: Agents would only repeat what the plan says.
    const agentsRepeatPlan = s.agents.length === 0 && cut.size === 0 && s.steps.length > 0
    // Helpers still at work after Main's reply ended (background agents).
    const stillRunning = s.agents.filter(a => a.status === 'working' || a.status === 'waiting').length
    const agentsSummary = isRunning ? String(all.length) : stillRunning ? `${stillRunning} running · ${finished.length} done` : `${finished.length} done`

    // ---- Subchats: chats this chat started, drawn exactly as agent rows ----
    // The several-agents demo shows samples; a real chat, the ones it started.
    const ago = (sec: number) => t - sec * 1000
    const chats: Subchat[] =
      s.isDemo && s.agents.length >= 2
        ? [
            { id: 'demo-c1', title: 'Fix checkout flow', startedAt: ago(761), state: { status: 'waiting', model: 'Opus', step: { n: 3, of: 5 }, line: 'Awaiting approval for npm run e2e', tokens: 48_000, since: ago(761), at: t } },
            { id: 'demo-c2', title: 'Write API docs', startedAt: ago(362), state: { status: 'working', model: 'Sonnet', step: { n: 2, of: 4 }, line: 'Editing docs/api/orders.md', tokens: 21_000, since: ago(362), at: t } },
            { id: 'demo-c3', title: 'Migrate settings store', startedAt: ago(1400), state: { status: 'done', model: 'Opus', line: 'Moved settings to the new store; tests pass.', tokens: 63_000, since: ago(1400), endedAt: ago(820), at: t } },
          ]
        : s.isDemo
          ? []
          : chatsKept
    // No word from it yet (just started, or a chat that publishes nothing): shown as started.
    const chatActive = (c: Subchat) => !c.state || c.state.status === 'working' || c.state.status === 'running' || c.state.status === 'waiting'
    const chatStatus = (c: Subchat): { text: string; color: string } => {
      switch (c.state?.status) {
        case undefined:
          return { text: 'Started', color: C.sub }
        case 'waiting':
          return { text: 'Waiting', color: C.amber }
        // Its reply ended asking something; nothing is open in it: neutral, not amber.
        case 'replied':
          return { text: 'Replied', color: C.text }
        case 'working':
          return { text: 'Working', color: C.blue }
        // Its reply ended; background jobs it started still run.
        case 'running':
          return { text: 'Running', color: C.blue }
        case 'failed':
          return { text: 'Failed', color: C.red }
        case 'stopped':
          return { text: 'Stopped', color: C.red }
        default:
          return { text: 'Done', color: DONE.status }
      }
    }
    const chatSince = (c: Subchat) => c.state?.since ?? c.startedAt
    // One found in the conversation has no time until it publishes its own state.
    // With a state, only one whose turn start is known (since > 0): a later turn the
    // panel didn't see begin shows no time rather than one from the subchat's first start.
    const chatTimed = (c: Subchat) => (c.state ? (c.state.since ?? 0) > 0 : !c.isUntimed)
    const chatTime = (c: Subchat) => (chatTimed(c) ? fmt((c.state?.endedAt ?? t) - chatSince(c)) : '')
    const chatTimeW = Math.max(agentTimeW, ...chats.map(c => chatTime(c).length + 1))
    const chatTokW = Math.max(4, ...chats.map(c => (c.state?.tokens ? agentTokensText(c.state.tokens).length : 0)))
    const chatEntry = (c: Subchat, isLast: boolean) => {
      const st = chatStatus(c)
      const ended = !chatActive(c)
      const line = c.state?.line || (c.state ? '' : 'No update from it yet')

      return (
        <Box key={`sc-${c.id}`} flexDirection="column" paddingBottom={isLast ? 0 : 1}>
          <Box justifyContent="space-between" gap={2} alignItems="center">
            <Box flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">
                {/* White (each is the main agent of its own chat); gray once ended. */}
                <Text weight="semibold" bold color={ended ? DONE.text : C.text}>
                  {c.title}
                </Text>
                {c.state?.step && !ended ? <Text color={C.sub}> · Step {c.state.step.n} of {c.state.step.of}</Text> : ''}
                {c.state?.model ? <Text color={C.sub}> · {c.state.model}</Text> : ''}
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Box width={statusW} flexShrink={0}>
                <Text color={st.color}>{st.text}</Text>
              </Box>
              <Box width={timeW} flexShrink={0} justifyContent="flex-end">
                {!chatTimed(c) ? (
                  ''
                ) : ended ? (
                  <Text mono color={C.sub}>
                    {chatTime(c)}
                  </Text>
                ) : (
                  clock(`sc-${c.id}`, chatSince(c), undefined, { color: C.sub })
                )}
              </Box>
            </Box>
          </Box>
          <Box justifyContent="space-between" gap={2}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text color={ended ? LINE.finished : c.state ? LINE.live : C.sub} wrap="truncate-end">
                {line}
              </Text>
            </Box>
            <Box flexShrink={0} justifyContent="flex-end">
              <Box width={chatTokW} flexShrink={0} justifyContent="flex-end">
                {c.state?.tokens ? (
                  <Text mono color={C.sub}>
                    {agentTokensText(c.state.tokens)}
                  </Text>
                ) : (
                  ''
                )}
              </Box>
            </Box>
          </Box>
        </Box>
      )
    }
    // As Agents: waiting first, then working, then finished; newest first within each.
    // Then the ones that replied (their reply asks something of the person), then the rest.
    const chatRank = (c: Subchat) => (c.state?.status === 'waiting' ? 0 : chatActive(c) ? 1 : c.state?.status === 'replied' ? 2 : 3)
    const chatsOrdered = chats.slice().sort((a, b) => chatRank(a) - chatRank(b) || b.startedAt - a.startedAt)
    const chatsEnded = chatsOrdered.filter(c => chatRank(c) >= 2)
    // Only finished ones fold away: a reply that asks something stays in view.
    const chatsFinished = chatsOrdered.filter(c => chatRank(c) === 3)
    const foldChatsEnded = chatsFinished.length > 3 && !p.showDoneChats
    const chatsBody = () => (
      <Box flexDirection="column">
        {chatsOrdered
          .filter(c => chatRank(c) < 3 || !foldChatsEnded)
          .map((c, i, shown) => chatEntry(c, i === shown.length - 1 && !foldChatsEnded))}
        {foldChatsEnded && (
          <Button key="chats-fold" plain dimColor onPress={setPrefs(x => ({ ...x, showDoneChats: true }))}>
            {shutArrow} {plural(chatsFinished.length, 'finished subchat')}: {chatsFinished.map(c => (chatTimed(c) ? `${c.title} ${chatTime(c)}` : c.title)).join(', ')}
          </Button>
        )}
      </Box>
    )
    const chatsActive = chats.filter(chatActive).length
    const chatsReplied = chats.filter(c => c.state?.status === 'replied').length
    // Open while any is at work, waiting, or replied asking something.
    const chatsNeedLook = chatsActive + chatsReplied > 0
    const chatsFold = () => fold('subchats', 'Subchats', chatsSummary, chatsNeedLook, chatsBody, undefined, false, chatsNeedLook ? 'subchats-active' : 'subchats')
    const chatsDone = chatsEnded.length - chatsReplied
    const chatsSummary = isRunning
      ? String(chats.length)
      : [chatsActive ? `${chatsActive} running` : '', chatsReplied ? `${chatsReplied} replied` : '', chatsDone || !(chatsActive || chatsReplied) ? `${chatsDone} done` : ''].filter(Boolean).join(' · ')
    const bg = s.background ?? []
    // A job's time runs from the command that started it until the app reports it ended;
    // a job started where the panel didn't see it has none. Status and time sit in the
    // Agents' columns.
    const bgTimeOf = (b: { id: string }) => s.bgTimes?.[b.id]
    const bgStatus = (ended?: string): { text: string; color: string } =>
      ended === undefined
        ? { text: 'Running', color: C.blue }
        : ended === 'completed'
          ? { text: 'Done', color: DONE.status }
          : ended === 'failed'
            ? { text: 'Failed', color: C.red }
            : { text: 'Stopped', color: C.red }
    const bgTimeW = Math.max(agentTimeW, ...bg.map(b => {
      const x = bgTimeOf(b)

      return x ? fmt((x.endedAt ?? t) - x.startedAt).length + 1 : 0
    }))
    const bgBody = () => (
      <Box flexDirection="column">
        {bg.map(b => {
          const x = bgTimeOf(b)
          const st = bgStatus(x?.ended)

          return (
            <Box key={`bg-${b.id}`} gap={2} justifyContent="space-between">
              <Box flexShrink={1} minWidth={0}>
                <Text color={x?.ended ? DONE.text : C.text} wrap="truncate-end">
                  {shortTempPaths(stripCd(b.label))}
                </Text>
              </Box>
              <Box flexShrink={0}>
                <Box width={statusW} flexShrink={0}>
                  <Text color={st.color}>{st.text}</Text>
                </Box>
                <Box width={timeW} flexShrink={0} justifyContent="flex-end">
                  {!x ? (
                    ''
                  ) : x.endedAt !== undefined ? (
                    <Text mono color={C.sub}>
                      {fmt(x.endedAt - x.startedAt)}
                    </Text>
                  ) : (
                    clock(`bg-${b.id}`, x.startedAt, undefined, { color: C.sub })
                  )}
                </Box>
              </Box>
            </Box>
          )
        })}
        <Text color={C.sub}>As of Claude's last reply</Text>
      </Box>
    )

    // ---- 6. Files, Skills & connectors, All actions, Recent tasks (bodies; the order is set where the sections are listed) ----
    // Each agent (by instance) whose edit of this file succeeded, in the order they first
    // edited it. Only from recorded edits; a file found changed by Git alone has none.
    const editorsOf = (path: string): AgentRow[] => {
      const key = redact(path)
      const ids: string[] = []
      for (const a of s.actions) {
        if (!EDIT_TOOLS.includes(a.tool) || a.status !== 'ok' || a.key.replace(/^(edit|write):/, '') !== key) continue
        const id = a.agentId ?? 'main'
        if (!ids.includes(id)) ids.push(id)
      }

      return ids.map(id => all.find(r => r.id === id) ?? { id, name: 'an agent', status: 'done', startedAt: 0, tokens: 0, color: 0 })
    }
    // A file's folder in gray and its name in the text colour, so the names stand out down
    // the list. The list headings (Changed, Read only) are semibold gray, like every
    // sub-label: their weight keeps them apart from the gray folders below them.
    const FOLDER = C.sub
    const pathText = (path: string, key: string) => {
      const p = shortPath(path)
      const cut = p.lastIndexOf('/') + 1

      return (
        <Text key={key} mono color={C.text} wrap="truncate-middle">
          {cut > 0 && <Text color={FOLDER}>{p.slice(0, cut)}</Text>}
          {p.slice(cut)}
        </Text>
      )
    }
    const countW = Math.max(3, ...changed.map(f => String(f.added).length + 1), ...changed.map(f => String(f.removed).length + 1)) + 1
    const filesBody = () => (
      <Box flexDirection="column" gap={1}>
        {changed.length > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold" bold color={C.sub}>Changed</Text>
            {firstOf('changed', changed, 10).map(f => {
              const editors = editorsOf(f.path)

              return (
              <Box key={`f-${f.path}`} flexDirection="column">
              <Box gap={2}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  {pathText(f.path, `fp-${f.path}`)}
                </Box>
                {/* Line counts only where known: a file Git found changed by other
                    means (a script, a formatter) has none. A zero is left out (a new
                    file shows "+38", not "+38 −0"); the columns keep their place. */}
                <Box width={countW} flexShrink={0} justifyContent="flex-end">
                  <Text mono color={C.sage}>
                    {f.added ? `+${f.added}` : ''}
                  </Text>
                </Box>
                <Box width={countW} flexShrink={0} justifyContent="flex-end">
                  <Text mono color={C.red}>
                    {f.removed ? `−${f.removed}` : ''}
                  </Text>
                </Box>
              </Box>
              {/* Two or more agents changed this file (from their recorded edits, never
                  guessed from the file itself): who, in their own colours. Not a
                  conflict, just worth knowing. */}
              {editors.length > 1 && (
                <Box paddingLeft={2}>
                  <Text color={C.sub} wrap="truncate-end">
                    Edited by{' '}
                    {editors.map((a, k) => (
                      <Text key={`ed-${f.path}-${a.id}`}>
                        {k === 0 ? '' : k === editors.length - 1 ? ' and ' : ', '}
                        <Text color={a.status === 'done' || a.status === 'failed' ? identityDone(a) : identity(a)}>{a.name}</Text>
                      </Text>
                    ))}
                  </Text>
                </Box>
              )}
              </Box>
              )
            })}
            {moreButton('changed', changed.length, 10)}
          </Box>
        )}
        {readOnly.length > 0 && (
          <Box flexDirection="column">
            <Text weight="semibold" bold color={C.sub}>Read only</Text>
            {firstOf('read', readOnly, 5).map(f => pathText(f.path, `r-${f.path}`))}
            {moreButton('read', readOnly.length, 5)}
          </Box>
        )}
      </Box>
    )
    const filterName = p.filterAgent ? all.find(a => a.id === p.filterAgent)?.name : undefined
    const filterStep = p.filterStep !== undefined && s.steps[p.filterStep] ? p.filterStep : undefined
    const shown = s.actions.filter(
      a =>
        (!filterName || (p.filterAgent === 'main' ? a.agentId === undefined : a.agentId === p.filterAgent)) &&
        (filterStep === undefined || a.step === filterStep),
    )
    const LIMIT = 8
    // One result column for every row: wide only when a row says fixed, dismissed or denied.
    const resultW = s.actions.some(a => a.status === 'fixed' || a.status === 'dismissed' || a.status === 'denied') ? 10 : 4
    const actionsBody = () => {
      const hidden = p.showEarlier ? 0 : Math.max(0, shown.length - LIMIT)

      return (
        <Box flexDirection="column">
          {filterStep !== undefined && (
            <Box gap={2}>
              <Text color={C.blue}>Only actions in step {filterStep + 1}</Text>
              <Button key="show-all" plain dimColor label="Show all" onPress={setPrefs(x => ({ ...x, filterAgent: undefined, filterStep: undefined }))} />
            </Box>
          )}
          {hidden > 0 && (
            <Button key="earlier-all" plain dimColor onPress={setPrefs(x => ({ ...x, showEarlier: true }))}>
              Show {hidden} earlier
            </Button>
          )}
          {shown.slice(hidden).map(a => {
            const isOpenFail = openIds.has(a.id)
            const result =
              a.status === 'running'
                ? { text: '…', color: C.blue }
                : a.status === 'ok'
                  ? { text: '✓', color: C.sage }
                  : a.status === 'fixed'
                    ? { text: 'fixed', color: C.sub }
                    : a.status === 'dismissed'
                      ? { text: 'dismissed', color: C.sub }
                      : a.status === 'denied'
                        ? { text: 'denied', color: isOpenFail ? C.red : C.sub }
                        : { text: '✗', color: isOpenFail ? C.red : C.sub }

            return (
              <Box key={`ac-${a.id}`} gap={1}>
                <Box width={2} flexShrink={0}>
                  <Text mono color={C.sub}>
                    {iconFor(a.tool)}
                  </Text>
                </Box>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text mono color={isOpenFail ? C.red : C.sub} wrap="truncate-end">
                    {a.label}
                    {/* A command that failed again and again: how many times in a row. */}
                    {a.status === 'error' && a.failStreak >= 2 ? ` · failed ${a.failStreak}×` : ''}
                  </Text>
                </Box>
                <Box flexShrink={0}>
                  {a.endedAt !== undefined ? (
                    <Text mono color={C.sub}>
                      {fmt(a.endedAt - a.startedAt)}
                    </Text>
                  ) : (
                    clock(`ac-${a.id}`, a.startedAt, undefined, { color: C.blue })
                  )}
                </Box>
                <Box width={resultW} flexShrink={0} justifyContent="flex-end">
                  <Text color={result.color}>{result.text}</Text>
                </Box>
              </Box>
            )
          })}
        </Box>
      )
    }
    // ---- Skills & connectors: what the task loaded or called, and who did ----
    // One row per skill or connector (a connector by its service, once however many of its
    // tools were called): name · kind · who, each agent in its colour. Plugins aren't
    // listed: a plugin's skill already is. Folded by default; hidden when there are none.
    const used = s.inPlay.filter(x => x.kind !== 'plugin')
    const whoRow = (id: string): AgentRow | undefined => (id === 'main' ? mainRow : s.agents.find(a => a.id === id))
    const usedBody = () => (
      <Box flexDirection="column" rowGap={0.2}>
        {used.map(x => (
          <Text key={`use-${x.kind}-${x.name}`} wrap="truncate-end">
            <Text color={C.text}>{x.name}</Text>
            <Text color={C.sub}> · {x.kind} · </Text>
            {(x.by ?? []).map((id, i) => {
              const a = whoRow(id)

              return (
                <Text key={`useby-${i}`} color={a ? identity(a) : C.sub}>
                  {i ? ', ' : ''}
                  {a?.name ?? 'a helper'}
                </Text>
              )
            })}
          </Text>
        ))}
      </Box>
    )

    // Only this chat's own tasks (a subchat is a chat of its own, with its own list).
    const thisChat = await $.session.id().catch(() => undefined)
    const allRecent = await read($, recent)
    const recentList = allRecent.filter(r => thisChat === undefined || r.chat === thisChat).slice(0, RECENT_PER_CHAT)
    // Each row: a small arrow (▸ ▾: rows sit a level below the sections' ⯈ ⯆), ✓ or ✗,
    // the title, its tokens and its duration, in fixed columns so every row lines up.
    // Opened, the details below the title (taskDetail). Which rows are open is this chat's
    // alone and never saved: opening a task is a quick look, not a preference. The token
    // column goes below 44 columns, so titles stay readable; the details still have it.
    // Another chat's task that ran at the same time counts too.
    const overlapped = (r: Summary) => allRecent.some(o => o.startedAt !== r.startedAt && o.startedAt < r.endedAt && o.endedAt > r.startedAt)
    const showTaskTokens = cols >= 44
    const taskTokW = Math.max(0, ...recentList.map(r => (r.tokens ? agentTokensText(r.tokens).length : 0)))
    // A task's time is work only: gaps before a later turn the app started are left out.
    const taskMs = (r: Summary) => r.endedAt - r.startedAt - (r.idleMs ?? 0)
    const taskTimeW = Math.max(4, ...recentList.map(r => fmt(taskMs(r)).length))
    const openTasks = new Set(p.openTasks ?? [])
    const recentBody = () => (
      <Box flexDirection="column">
        {recentList.length === 0 && <Text color={C.sub}>No finished tasks yet.</Text>}
        {recentList.map((r, i) => {
          const isOpen = openTasks.has(r.startedAt)

          return (
            // The arrow and mark stay level with the title when the details open below it.
            <Box key={`r-${i}`} gap={1} alignItems="flex-start">
              <Button
                key={`rt-${r.startedAt}`}
                plain
                dimColor
                label={isOpen ? '▾' : '▸'}
                onPress={setPrefs(x => {
                  const open = new Set(x.openTasks ?? [])
                  if (open.has(r.startedAt)) open.delete(r.startedAt)
                  else open.add(r.startedAt)

                  return { ...x, openTasks: [...open] }
                })}
              />
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                <Box gap={2}>
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    {/* No mark on a normal task (a ✓ on every row said nothing); a reply that
                        failed (an error or a refusal) reads "✗ title", all in red, as All
                        actions marks a failure. A command that failed along the way doesn't
                        make the task a failed one. */}
                    <Text color={r.failed ? C.red : C.text} wrap="truncate-end">
                      {r.failed ? `✗ ${r.title}` : r.title}
                    </Text>
                  </Box>
                  {showTaskTokens && taskTokW > 0 ? (
                    <Box width={taskTokW + 1} flexShrink={0} justifyContent="flex-end">
                      <Text mono color={C.sub} wrap="clip">
                        {r.tokens ? agentTokensText(r.tokens) : ''}
                      </Text>
                    </Box>
                  ) : null}
                  <Box width={taskTimeW + 1} flexShrink={0} justifyContent="flex-end">
                    <Text mono color={C.sub} wrap="clip">
                      {fmt(taskMs(r))}
                    </Text>
                  </Box>
                </Box>
                {isOpen ? (
                  <Box key={`rd-${r.startedAt}`} flexDirection="column" paddingBottom={0.4}>
                    {/* Label / value rows: the label gray in a fixed column (as wide as
                        this task's longest label), the value in the text colour; only a
                        check's result has a colour (sage passed, red failed). */}
                    {(() => {
                      const rows = taskDetail(r, { now: t, overlapped: overlapped(r) })
                      const labelW = Math.max(...rows.map(x => x.label.length)) + 2

                      return rows.map((x, j) => (
                        <Box key={`rdl-${r.startedAt}-${j}`}>
                          <Box width={labelW} flexShrink={0}>
                            <Text weight="semibold" bold color={C.sub}>{x.label}</Text>
                          </Box>
                          <Box flexGrow={1} flexShrink={1} minWidth={0}>
                            <Text color={C.text} wrap="truncate-end">
                              {x.parts.map((part, k) =>
                                part.tone ? (
                                  <Text key={`rdp-${k}`} color={part.tone === 'bad' ? C.red : C.sage}>
                                    {part.text}
                                  </Text>
                                ) : (
                                  part.text
                                ),
                              )}
                            </Text>
                          </Box>
                        </Box>
                      ))
                    })()}
                  </Box>
                ) : null}
              </Box>
            </Box>
          )
        })}
      </Box>
    )

    // ---- 7. session footer: settings, then three metric groups ----
    const settings = [modelName(s.mainModel), s.mainEffort, s.permissionMode ? modeName(s.permissionMode) : ''].filter(Boolean).join(' · ')
    // The footer is for passive monitoring, so it stays quiet: soft grays, and the same
    // thresholds as Claude and the status bar's Context:
    //   < 75 neutral · 75–89 soft orange % and bar · ≥ 90 red % and bar
    // "Balanced Blue": two rows per metric, a miniature meter after each percentage
    // like Claude's own context indicator. The blue is quieter than Working's.
    const F = { label: '#D0D0D0', pct: '#CCCCCC', fill: '#6A94C1', track: '#424242', detail: '#979797', settings: '#929292', divider: '#404040', mutedAmber: '#D9A75A' }
    // Claude's own two ranges for usage: orange from 75%, red from 90% (its usage meters'
    // "warning" and "critical"). Number and bar take the same colour.
    const footPct = (pct: number) => (pct >= 90 ? C.red : pct >= 75 ? F.mutedAmber : F.pct)
    const footBar = (pct: number) => (pct >= 90 ? C.red : pct >= 75 ? F.mutedAmber : F.fill)
    // The miniature meter: 32 × 12 px, a rounded dark track with a 2 px inset fill (up
    // to 28 × 8, radius 2), drawn as SVG where the surface has it. Never stretched.
    // At least 2 px of fill above 0%, so a low figure stays visible. The terminal
    // gets a 4-cell text meter instead.
    const miniMeter = (pct: number, label: string) => {
      const p = Math.max(0, Math.min(100, pct))
      const fill = footBar(p)
      if (Svg) {
        const w = p <= 0 ? 0 : Math.max(2, Math.round((28 * p) / 100))
        const source =
          '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="12" viewBox="0 0 32 12">' +
          `<rect width="32" height="12" rx="4" fill="${F.track}"/>` +
          (w ? `<rect x="2" y="2" width="${w}" height="8" rx="2" fill="${fill}"/>` : '') +
          '</svg>'

        return <Svg key={`mm-${label}`} source={source} alt={`${label} ${Math.round(p)}%`} width={32} height={12} />
      }
      const cells = Math.round((4 * p) / 100)

      return (
        <Text>
          <Text color={fill}>{'█'.repeat(cells)}</Text>
          <Text color={F.track}>{'█'.repeat(4 - cells)}</Text>
        </Text>
      )
    }
    const metrics: { key: string; label: string; pct: number; detail: string }[] = [
      ...(s.usage.contextPct !== undefined
        ? [
            {
              key: 'ctx',
              label: 'Context',
              pct: s.usage.contextPct,
              detail: s.usage.contextTokens !== undefined && s.usage.contextWindow ? `${kTokens(s.usage.contextTokens)} / ${kTokens(s.usage.contextWindow)}` : '',
            },
          ]
        : []),
      // A window past its reset time has reset: 0% until a response reports the new one.
      // Room for two: see footerLimits for which, and in what order.
      ...footerLimits(s.usage.limits, t).map(l => ({
          key: l.kind,
          label: limitName(l.kind),
          pct: isPastReset(l, t) ? 0 : l.pct,
          detail: limitDetail(l, t),
        })),
    ]
    // Three equal columns with a clear gap between them (4 cells, fewer when narrow).
    // Each column, two rows: label left with percentage + miniature meter right, then
    // the supporting text. Too narrow for the meter: label and percentage keep the room.
    const metricGap = cols >= 60 ? 4 : cols >= 44 ? 3 : 2
    // Always a third of the footer: with fewer metrics (no 5-hour or Weekly reported) the
    // columns keep their width, so a percentage stays beside its label.
    const groupW = Math.max(10, Math.floor((cols - 4 - metricGap * 2) / 3))
    const isFull = metrics.length >= 3
    const showMeter = groupW >= 16
    const footer = (settings || metrics.length > 0) && (
      <Box flexDirection="column" paddingTop={1}>
        {/* The divider: a 1 px strip on the desktop (a run of ━ there is drawn in the
            app's own colour), the glyph run in the terminal. */}
        {isGraphical ? (
          <Box width="100%" height={0.05} backgroundColor={F.divider} />
        ) : (
          <Box overflow="hidden">
            <Text color={C.divider} wrap="clip">
              {'━'.repeat(Math.max(10, cols))}
            </Text>
          </Box>
        )}
        {settings ? (
          <Box paddingTop={1}>
            <Text color={F.settings} wrap="truncate-end">
              {settings}
            </Text>
          </Box>
        ) : (
          ''
        )}
        {metrics.length > 0 && (
          <Box gap={metricGap} paddingTop={1}>
            {metrics.map(m => (
              // Equal widths that still grow to fill the footer.
              <Box key={`mt-${m.key}`} flexDirection="column" width={groupW} flexGrow={isFull ? 1 : 0} flexShrink={1} minWidth={0}>
                <Box justifyContent="space-between" gap={1}>
                  <Box flexShrink={1} minWidth={0}>
                    <Text color={F.label} wrap="truncate-end">
                      {m.label}
                    </Text>
                  </Box>
                  {/* Percentage and meter stay together at the right edge, about one
                      cell apart; never wrapped or trimmed ("100%" included). */}
                  <Box flexShrink={0} gap={1} alignItems="center">
                    <Text color={footPct(m.pct)}>{Math.round(m.pct)}%</Text>
                    {showMeter ? miniMeter(m.pct, m.label) : ''}
                  </Box>
                </Box>
                <Text size="footnote" color={F.detail} wrap="truncate-end">
                  {m.detail}
                </Text>
              </Box>
            ))}
          </Box>
        )}
      </Box>
    )

    // ---- Verification: has the work as it now stands been checked? ----
    // From the commands seen (tests, builds, type checks, lint) and their results; never
    // a pass without one. "Fresh" means no code was edited after the latest passing run.
    const VERIFY_ORDER: VerifyKind[] = ['tests', 'types', 'build', 'lint']
    const VERIFY_LABEL: Record<VerifyKind, string> = { tests: 'Tests', types: 'Type check', build: 'Build', lint: 'Lint' }
    const VERIFY_NOUN: Record<VerifyKind, string> = { tests: 'tests', types: 'the type check', build: 'the build', lint: 'lint' }
    // What a command checks is read from the command itself whenever the panel draws, so
    // every recorded run counts (the counts still come only from its output).
    const checked = s.actions.map((a): Action => {
      if (a.verify || !a.key.startsWith('sh:')) return a
      const kind = verifyKind(a.key.slice(3))

      return kind ? { ...a, verify: { kind } } : a
    })
    // A run sent to the background has no result here: it is shown, but never judged.
    const latestRun = (k: VerifyKind, withBackground = false) =>
      checked.filter(a => a.verify?.kind === k && (withBackground || !a.verify.inBackground)).at(-1)
    const runs = VERIFY_ORDER.map(k => latestRun(k)).filter((a): a is Action => a !== undefined)
    const shownRuns = VERIFY_ORDER.map(k => latestRun(k, true)).filter((a): a is Action => a !== undefined)
    const awayRun = shownRuns.find(a => a.verify?.inBackground)
    const isRunFailed = (a: Action) => a.status === 'error' || a.status === 'dismissed'
    const isRunPassed = (a: Action) => a.status === 'ok' || a.status === 'fixed'
    // Code edits this task made (not docs or pictures, not temporary files).
    const EDIT_PREFIX: Record<string, string> = { Edit: 'edit:', MultiEdit: 'edit:', NotebookEdit: 'edit:', Write: 'write:' }
    const editPath = (a: Action) => a.key.slice((EDIT_PREFIX[a.tool] ?? '').length)
    const codeEdits = s.actions.filter(a => EDIT_PREFIX[a.tool] && a.status === 'ok' && isCodePath(editPath(a)) && !isTempPath(editPath(a)))
    const hasCodeChange = codeEdits.length > 0 || changed.some(f => isCodePath(f.path) && !isTempPath(f.path))
    const runningRun = runs.find(a => a.status === 'running')
    const failedRun = runs.find(isRunFailed)
    // The run freshness is judged against: the most telling kind that passed.
    const passRun = runs.find(isRunPassed)
    const staleEdits = passRun ? codeEdits.filter(a => (a.endedAt ?? a.startedAt) > passRun.startedAt) : []
    const staleNames = [...new Set(staleEdits.map(a => editPath(a).split('/').at(-1) ?? ''))]
    const countText = (a: Action, word: 'passed' | 'failed') => {
      const n = word === 'passed' ? a.verify?.passed : a.verify?.failed
      if (n === undefined || a.verify?.kind !== 'tests') return `${VERIFY_LABEL[a.verify?.kind ?? 'tests']} ${word}`

      return `${n} test${n === 1 ? '' : 's'} ${word}`
    }
    const isAllStopped = isDone && !s.agents.some(a => a.status === 'working')
    const verification: { text: string; color: string; isAlert: boolean } | undefined =
      !shownRuns.length && !hasCodeChange
        ? undefined
        : // A failure comes first: a check running elsewhere doesn't make it go away.
          failedRun
          ? { text: countText(failedRun, 'failed'), color: C.red, isAlert: true }
          : runningRun
            ? { text: `${VERIFY_LABEL[runningRun.verify?.kind ?? 'tests']} running`, color: C.sub, isAlert: false }
            : passRun && staleEdits.length
              ? // Amber only once all work has stopped: a helper still at work may yet rerun them.
                isAllStopped
                ? { text: `Changes after ${VERIFY_NOUN[passRun.verify?.kind ?? 'tests']}`, color: C.amber, isAlert: true }
                : { text: `Changed since ${VERIFY_NOUN[passRun.verify?.kind ?? 'tests']}`, color: C.sub, isAlert: false }
              : passRun
                ? { text: countText(passRun, 'passed'), color: C.sage, isAlert: false }
                : awayRun
                  ? { text: `${VERIFY_LABEL[awayRun.verify?.kind ?? 'tests']} in background`, color: C.sub, isAlert: false }
                  : { text: 'No verification observed', color: C.sub, isAlert: false }
    const runResult = (a: Action): string => {
      if (a.status === 'running') return 'running'
      const v = a.verify
      if (v?.inBackground) return 'in background'
      const parts = [v?.passed !== undefined ? `${v.passed} passed` : '', v?.failed ? `${v.failed} failed` : ''].filter(Boolean)
      if (parts.length) return parts.join(' · ')

      return isRunFailed(a) ? 'failed' : a.status === 'denied' ? 'not run' : 'passed'
    }
    const verifyBody = () => (
      <Box flexDirection="column">
        {shownRuns.map(a => (
          <Box key={`vr-${a.id}`} gap={2} justifyContent="space-between">
            <Box flexShrink={1} minWidth={0}>
              <Text color={C.text} wrap="truncate-end">
                {VERIFY_LABEL[a.verify?.kind ?? 'tests']} <Text color={C.sub}>· {a.key.startsWith('sh:') && a.verify ? redact(checkPart(a.key.slice(3), a.verify.kind)) : a.label}</Text>
              </Text>
            </Box>
            <Box gap={2} flexShrink={0}>
              <Text color={isRunFailed(a) ? C.red : a.status === 'running' ? C.blue : C.sub}>{runResult(a)}</Text>
              {a.verify?.inBackground ? null : a.endedAt !== undefined ? (
                <Text mono color={C.sub}>
                  {fmt(a.endedAt - a.startedAt)}
                </Text>
              ) : (
                clock(`vr-${a.id}`, a.startedAt, undefined, { color: C.sub })
              )}
            </Box>
          </Box>
        ))}
        {!shownRuns.length && <Text color={C.sub}>Code changed; no tests, build, type check or lint seen.</Text>}
        {passRun && staleNames.length > 0 && !failedRun && !runningRun && (
          <Box flexDirection="column">
            <Text color={isAllStopped ? C.amber : C.sub} wrap="wrap">
              {staleNames.slice(0, 2).join(', ')}
              {staleNames.length > 2 ? ` and ${staleNames.length - 2} more` : ''} changed after {VERIFY_NOUN[passRun.verify?.kind ?? 'tests']} ran.
            </Text>
            <Box>
              <Button key="verify-show-changes" plain dimColor label="Show changes" onPress={choose('files', true)} />
            </Box>
          </Box>
        )}
      </Box>
    )

    // A device's row: In use (blue, its name white, a live clock) while one of this chat's
    // commands on it runs (or its background job does); else its state, and under it what
    // this chat last did to it and when, in gray.
    const deviceRow = (d: Device) => {
      const use = uses.find(u => u.serial === d.serial)
      const job = use?.bgId ? s.bgTimes?.[use.bgId] : undefined
      const isLive =
        !!use &&
        use.endedAt === undefined &&
        d.state === 'on' &&
        // Until its command ends (a reload closes what it can no longer see end), or its
        // background job does.
        (s.isDemo || !use.bgId || (!!job && job.endedAt === undefined))
      const word = isLive ? 'In use' : DEVICE_WORD[d.state]
      const color = isLive ? C.blue : { on: DONE.status, ask: C.amber, dead: C.amber, gone: DONE.text }[d.state]
      const lastAt = use ? (use.endedAt ?? job?.endedAt ?? use.startedAt) : 0

      return { use, isLive, word, color, lastAt }
    }

    // The shared status width (see statusW): the longest status word shown in the plan,
    // Agents, Subchats and Background, plus three cells of slack.
    const statusWords = [
      ...s.steps.map((_, i) => stepStatus(i).text),
      ...(all.length ? all.map(a => statusOfAgent(a).text) : []),
      ...chats.map(c => chatStatus(c).text),
      ...bg.map(b => bgStatus(bgTimeOf(b)?.ended).text),
      ...(s.startedAt !== undefined ? devices.map(d => deviceRow(d).word) : []),
    ]
    statusW = Math.max(7, longest(statusWords) + 3)
    // One time width for all four (each already counts the plan's and Agents').
    timeW = Math.max(agentTimeW, chatTimeW, bgTimeW)
    descW =Math.max(10, inner - statusW - timeW - 3)

    // Recent tasks shows in every state (working, done, idle), last; folded until the
    // person opens it, and one choice for all three.
    const recentFold = () => fold('recent', 'Recent tasks', String(recentList.length), false, recentBody)

    // Devices: what adb sees on this computer, once this chat has used adb. Each device's
    // state in the Status column: Connected (sage), Tap Allow or Offline (amber: the person
    // has to act), Dropped (finished gray, kept until the task ends). The summary is the
    // count in gray, or "1 needs you" alone in amber, which shows on the heading folded.
    // Folded by default in every state; the person's choice is kept.
    const devicesFold = () => {
      if (!devices.length) return ''
      const sum = devicesSummary(devices)
      const body = () => (
        <Box flexDirection="column">
          {devices.map((d, i) => {
            const r = deviceRow(d)

            return (
              <Box key={`dev-${d.serial}`} flexDirection="column" paddingBottom={r.use && i < devices.length - 1 ? 1 : 0}>
                <Box gap={2} justifyContent="space-between">
                  <Box flexShrink={1} minWidth={0}>
                    <Text color={d.state === 'gone' ? DONE.text : r.isLive ? C.text : C.sub} wrap="truncate-end">
                      {d.name}
                      {d.how !== 'Emulator' ? <Text color={C.sub}>{` · ${d.how}`}</Text> : ''}
                    </Text>
                  </Box>
                  <Box flexShrink={0}>
                    <Box width={statusW} flexShrink={0}>
                      <Text color={r.color}>{r.word}</Text>
                    </Box>
                    <Box width={timeW} flexShrink={0} justifyContent="flex-end">
                      {r.isLive && r.use ? clock(`dev-${d.serial}`, r.use.startedAt, undefined, { color: C.text }) : ''}
                    </Box>
                  </Box>
                </Box>
                {r.use ? (
                  <Text color={d.state === 'gone' ? DONE.text : C.sub} wrap="truncate-end">
                    {shortTempPaths(r.use.label) + (r.isLive ? '' : ` · ${agoText(t - r.lastAt)}`)}
                  </Text>
                ) : (
                  ''
                )}
              </Box>
            )
          })}
        </Box>
      )

      return fold('devices', 'Devices', sum.text, false, body, undefined, false, 'devices', sum.isAlert ? C.amber : undefined)
    }

    // ---- assemble per state (Working / Done / Idle) ----
    const sections =
      s.startedAt === undefined
        ? [
            // Idle (a chat just reloaded): the chats it started, then Recent tasks.
            chats.length ? chatsFold() : '',
            recentFold(),
          ]
        : [
            s.steps.length ? fold('plan', 'Task plan', planSummary, isRunning, planBody, undefined, isRunning) : '',
            // Agents repeats the plan only when Main works alone and there is a plan: folded
            // then. Open whenever it shows something the plan doesn't: a helper took part
            // (running or finished), a reply was cut off, or there is no plan at all.
            // The person's fold is remembered per situation, so folding it while it
            // repeats the plan never hides a running helper or plan-less work.
            all.length
              ? fold('agents', 'Agents', agentsSummary, !agentsRepeatPlan, agentsBody, undefined, false, agentsRepeatPlan ? 'agents-solo' : 'agents-shown')
              : '',
            // Chats this chat started: open while any is at work, waiting or replied.
            chats.length ? chatsFold() : '',
            // Then background commands, monitors and workflows still running
            // (open while any), then what the agents used.
            bg.length ? fold('background', 'Background', String(bg.length), true, bgBody) : '',
            devicesFold(),
            used.length ? fold('skills', 'Skills & connectors', String(used.length), false, usedBody) : '',
            // Verification: folded unless it needs a look (a failure, or code changed after
            // the last passing run once the task is done). The person's fold is kept per
            // situation, so folding a passing summary never hides a failure.
            verification
              ? fold('verification', 'Verification', verification.text, verification.isAlert, verifyBody, undefined, false, verification.isAlert ? 'verification-alert' : 'verification', verification.color)
              : '',
            // Unresolved opens by default: it shows only when something failed, and
            // folded it would hide what failed. Files opens once the task is done:
            // what changed is then the thing to check.
            changed.length + readOnly.length ? fold('files', 'Files', `${changed.length} changed · ${readOnly.length} read`, isDone, filesBody) : '',
            s.actions.length ? fold('actions', 'All actions', String(s.actions.length), false, actionsBody) : '',
            recentFold(),
          ]

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1}>
        {header}
        {requests}
        {stall}
        {title}
        {outcome}
        {usageLine}
        <Box flexDirection="column">{sections}</Box>
        {footer}
      </Box>
    )
  }).catch(($, e, next) => {
    // If drawing ever fails, say so in the pane instead of leaving it blank.
    const { Box, Text } = $.ui.resolve(e)
    const why = next.error?.kind === 'timeout' ? 'it took too long' : 'something went wrong'

    return (
      <Box flexDirection="column" paddingX={1}>
        <Text color="error">The activity panel couldn't draw ({why}).</Text>
        <Text dimColor>Claude keeps working normally. Tell Claude what you were doing so it can fix the panel.</Text>
      </Box>
    )
  })


  // ---------- the status bar above the message box ----------
  //   [Status] [Elapsed] [Step 3/6] [Description, grows]        [Context 74%]
  // Left group says what's happening; the right group stays put at the right edge.
  // Context here is the at-a-glance warning: amber from 75%, red from 90%
  // (deliberately earlier than the panel footer).
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snap)
    const isPaneOpen = await read($, paneOpen)
    if ((e.props as { hasSurvey?: boolean }).hasSurvey || s.startedAt === undefined) return next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Client =
      e.surface === 'desktop' || e.surface === 'terminal' ? $.ui.resolve(e as typeof e & { surface: 'desktop' }).Client : undefined
    const B = {
      working: '#7DBDFF',
      attention: '#FFBE58',
      red: '#FF8986',
      done: '#95AA98',
      elapsed: '#BBBBBB',
      muted: '#AAAAAA',
      panel: '#D4D4D4',
    }
    const t = Math.max(await $.clock.now(), s.endedAt ?? 0, s.startedAt)
    const cols = (e.props as { bodyColumns?: number }).bodyColumns ?? 100
    const isRunning = s.endedAt === undefined
    // Main has replied but work it started is still going ("1 agent · 1 command").
    const bandInFlight = isRunning ? '' : inFlightText(s)

    // Requests waiting on the person, worded by kind.
    const whats = [
      ...s.waiting.map(w => w.what),
      ...s.agents.filter(a => a.status === 'waiting' && !s.waiting.some(w => w.agentId === a.id)).map(() => 'Waiting for you'),
    ]
    const n = whats.length
    const kinds = whats.map(w => (/^approve/i.test(w) ? 'approval' : /question|answer/i.test(w) ? 'question' : 'request'))
    const status = n
      ? {
          text: kinds.every(k => k === 'approval')
            ? `${n} approval${n === 1 ? '' : 's'} needed`
            : kinds.every(k => k === 'question')
              ? `${n} question${n === 1 ? ' needs' : 's need'} answering`
              : `${n} request${n === 1 ? ' needs' : 's need'} you`,
          color: B.attention,
        }
      : s.compactingSince !== undefined
        ? { text: 'Compacting', color: B.working }
        : isRunning
          ? { text: 'Working', color: B.working }
          : bandInFlight
            ? { text: 'Running in background', color: B.working }
            : stoppedLabel(s)
              ? { text: stoppedLabel(s), color: B.red }
              : { text: '✓ Done', color: B.done }

    const stepAt = currentStep(s.steps, s.heldSteps)
    const stepNo = stepAt >= 0 ? stepAt + 1 : s.steps.filter(x => x.status === 'completed').length
    const stepTitle = stepAt >= 0 ? s.steps[stepAt]?.title : undefined
    const changed = s.files.filter(f => f.isChanged && !isTempPath(f.path)).length
    const ctx = s.usage.contextPct
    // The same two ranges and colours as the footer's meters (Claude's): soft orange from
    // 75%, red from 90%. (B.attention, the brighter orange, is for requests.)
    const ctxColor = ctx === undefined ? B.muted : ctx >= 90 ? B.red : ctx >= 75 ? '#D9A75A' : B.muted

    // Narrow: drop the description first, then compact the step progress.
    const showDescription = cols >= 60
    const showStep = cols >= 44
    // While someone is waiting, the request comes first: no task description.
    const description = n
      ? ''
      : s.compactingSince !== undefined
        ? 'Compacting conversation'
        : s.isCompaction
          ? s.title ?? ''
          : isRunning
            ? stepTitle ?? s.title ?? ''
            : bandInFlight || `${plural(changed, 'file')} changed`
    // The task's time ticks while Main works and while its helpers or background jobs
    // still run; once all have ended, it stops at the last one's end.
    const elapsed =
      (isRunning || bandInFlight) && Client ? (
        <Client key="clk-band" module="./clock.tsx" props={{ from: workFrom(s), now: t, color: B.elapsed, bold: false, dim: false, suffix: null }} />
      ) : (
        <Text mono color={B.elapsed}>
          {fmt((isRunning || bandInFlight ? t : workEndedAt(s) ?? s.endedAt ?? t) - workFrom(s))}
        </Text>
      )

    // Three groups, so it doesn't read as one cramped sentence:
    //   status + elapsed  ····  step · unresolved · description  ····  Context
    // About two cells between items in a group, four between groups (less when narrow).
    const inGroup = 2
    const betweenGroups = cols >= 70 ? 4 : 2

    return (
      // Every box that holds the description may shrink below its text's width
      // (minWidth 0), so a long description ends in "…" and Context and the panel
      // icon always keep their place. No padding of the mod's own at either end: the
      // status and the icon are both native buttons, so the gaps match (about 20 px).
      <Box alignItems="center" width="100%">
      <Box gap={betweenGroups} justifyContent="space-between" alignItems="center" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box gap={inGroup} flexShrink={0}>
          {/* The status is clickable too: it opens the activity panel. */}
          <Button key="band-status" plain onPress={() => void openPane($)}>
            <Text bold color={status.color}>
              {status.text}
            </Text>
          </Button>
          {/* While running in background the task's time keeps ticking: the task runs
              until the last helper or background job it started ends. */}
          <Box flexShrink={0}>{elapsed}</Box>
        </Box>
        <Box gap={inGroup} flexShrink={1} flexGrow={1} minWidth={0} overflow="hidden">
          {isRunning && showStep && s.steps.length > 0 && (
            <Box flexShrink={0}>
              <Text color={B.muted}>
                Step {Math.max(1, stepNo)}/{s.steps.length}
              </Text>
            </Box>
          )}
          {showDescription && description ? (
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text color={B.muted} wrap="truncate-end">
                {firstLine(description, 120)}
              </Text>
            </Box>
          ) : (
            ''
          )}
          {/* No strut: the app's own bar became tall enough (Claude Code 2.1.345); a
              title-size blank here made it taller still. */}
        </Box>
        <Box gap={inGroup} flexShrink={0}>
          {ctx !== undefined && <Text color={ctxColor}>Context {Math.round(ctx)}%</Text>}
          {/* The panel icon opens the panel (or brings it forward); it never closes it.
              Closing is the tab's ✕, after which the app shows its sidebar again;
              a close by the mod would leave the app's tab chooser instead.
              Full strength while the panel is open, dim while it is closed. */}
          <Button key="open-panel" plain dimColor={!isPaneOpen} label="◨" onPress={() => void openPane($)} />
        </Box>
      </Box>
      </Box>
    )
  })
}
