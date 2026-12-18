export type ActionStatus = 'running' | 'ok' | 'error' | 'fixed' | 'denied' | 'dismissed'

export type Action = {
  id: string
  agentId?: string
  tool: string
  icon: string
  label: string
  key: string
  startedAt: number
  endedAt?: number
  status: ActionStatus
  step: number
  failStreak: number
  isStalled?: boolean
  /** First line of what the tool or the refusal said, for a failed action. */
  errorText?: string
  /**
   * A command that verifies the work (tests, a build, a type check, lint), with the
   * passed and failed counts its output stated, when it stated them.
   */
  verify?: { kind: 'tests' | 'build' | 'types' | 'lint'; passed?: number; failed?: number; inBackground?: true }
}

export type Step = {
  title: string
  status: 'pending' | 'in_progress' | 'completed'
  startedAt?: number
  endedAt?: number
}

export type FileTouch = {
  path: string
  isChanged: boolean
  added: number
  removed: number
}

/** A skill, connector or plugin the task used; `by`: who used it ('main' or a helper's id). */
export type InPlay = { kind: 'skill' | 'connector' | 'plugin'; name: string; by?: string[] }

export type Waiting = {
  agentId?: string
  who: string
  what: string
  since: number
}

export type AgentRow = {
  id: string
  name: string
  model?: string
  status: 'working' | 'waiting' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  tokens: number
  color: number
  /** The job it was given, in its own words (the Agent call's description). */
  task?: string
  /** The engine reports it waiting: held on background work it started, not on the person. */
  isHeld?: boolean
}

export type Limit = { kind: string; pct: number; resetsAt?: string }

export type Usage = {
  contextPct?: number
  contextTokens?: number
  contextWindow?: number
  /** Model requests the main loop made in this task. */
  requests?: number
  /** Session cost so far, as /cost totals it (an estimate). */
  sessionCostUsd?: number
  limits: Limit[]
  costUsd?: number
  tokens: number
  cachedTokens: number
  mainTokens: number
  /**
   * New tokens (as `tokens` counts them) by agent: 'main' or a helper's id. They add up
   * to `tokens`.
   */
  agentTokens?: Record<string, number>
}

export type Summary = {
  title: string
  startedAt: number
  endedAt: number
  files: number
  agents: number
  tokens: number
  costUsd?: number
  unresolved: number
  fixed: number
  used: string[]
  /** The reply ended on an API error or a refusal, not with its work done. */
  failed?: boolean
  /** Time with nothing at work between the task's turns: left out of its time. */
  idleMs?: number
  /**
   * How much of a limit the task used, in percentage points: the 5-hour window, else a
   * spending cap (`limitKind` as the engine names it). Absent when unknown or when the
   * window reset during the task.
   */
  limitPct?: number
  limitKind?: string
  /** No 5-hour window was reported: a plan billed by spend, measured in dollars. */
  isBilled?: true
  /** The details an opened Recent tasks row shows (absent on tasks saved before them). */
  model?: string
  effort?: string
  /** The chat it ran in (its session id), to say "this chat" or "another chat". */
  chat?: string
  /** The first few changed files, folder and name ("auth/index.ts"). */
  fileNames?: string[]
  /** Each kind of check's last result in the task. */
  checks?: { kind: string; ok: boolean }[]
  /** What was left unresolved, by command or file (the first two). */
  unresolvedNames?: string[]
  /** Helpers that took part, grouped by name: "3 Explore, Reviewer". */
  helpers?: string
  skills?: string[]
  connectors?: string[]
}

export type Snap = {
  title?: string
  startedAt?: number
  endedAt?: number
  /**
   * How Main's reply ended when not normally: stopped by the person ('aborted'), an
   * API error ('error'), or a refusal ('refusal'). Absent for a normal end.
   */
  endReason?: 'aborted' | 'error' | 'refusal'
  /**
   * Time with nothing at work between the task's end and a turn the app started for Main
   * later (on a subchat's or helper's note), which reopened it. Left out of its time.
   */
  idleMs?: number
  /**
   * Background jobs (ids) already running when this task started: still listed, but they
   * don't keep this task "Running in background" or add to its time.
   */
  bgCarried?: string[]
  /** When such a turn reopened the task: only steps started since are ticked off at its end. */
  reopenedAt?: number
  steps: Step[]
  planNote?: string
  actions: Action[]
  files: FileTouch[]
  inPlay: InPlay[]
  waiting: Waiting[]
  agents: AgentRow[]
  usage: Usage
  mainModel?: string
  mainEffort?: string
  /** Agents ('main' or an id) whose reply stopped at max_tokens. */
  cutOff?: string[]
  /**
   * Each finished helper's report, by agent id: only its first meaningful line, masked
   * and bounded (never the whole report). Cleared when the helper starts another run.
   */
  results?: Record<string, string>
  /** Sample data from /activity-demo, cleared by the next real task. */
  isDemo?: boolean
  /**
   * The identity colour (1-based, cycling through the twelve) the next helper to join
   * this task gets. Absent at a task's start: the first helper gets colour 1.
   */
  nextColor?: number
  /** Helper agent id → the plan step (index) during which Main started it. */
  agentSteps?: Record<string, number>
  /**
   * Steps left in progress when Main's reply ended because a helper started in them
   * was still running; each is marked done when its last helper finishes.
   */
  heldSteps?: number[]
  /**
   * The plan came over from an earlier task whose helpers or background commands were
   * still running; the next full plan Claude sends replaces it.
   */
  planCarried?: boolean
  permissionMode?: string
  costAtStart?: number
  /** The limits as last reported when the task started, to tell how much of them it used. */
  limitsAtStart?: Limit[]
  summary?: Summary
  /** When the conversation started compacting; set only while it runs. */
  compactingSince?: number
  /** This task is a compaction (/compact or an automatic one between tasks). */
  isCompaction?: boolean
  /**
   * After a compaction: context readings at or near this many tokens are the
   * pre-compaction figure the engine still reports, so they are ignored until
   * the next model request measures the context afresh.
   */
  ctxStaleAbove?: number
  /**
   * Work still running in the background (shell commands, monitors, workflows), as
   * the engine reported it at the end of Main's last reply. Subagents are left out:
   * the Agents list shows them.
   */
  background?: BgTask[]
  /** Background jobs' times, by job id (see BgTime). Carried over like `background`. */
  bgTimes?: Record<string, BgTime>
}

export type BgTask = {
  id: string
  /** 'shell', 'monitor', 'workflow', ... */
  type: string
  label: string
}

/**
 * A background job's times, by its id: when the command that started it ran (seen by
 * the panel), and when the app reported it ended, with how ('completed', 'failed',
 * 'killed', 'stopped'). A job started where the panel didn't see it has none.
 */
export type BgTime = { startedAt: number; endedAt?: number; ended?: string }

/** A subchat's state as it publishes it (or as the main chat's notes report it). */
export type SubchatState = {
  /** waiting: something is open in it for the person (a permission prompt, a question).
   *  replied: its reply ended asking the person something (the app's note says it waits
   *  on the user); nothing is open in it, so it isn't Waiting.
   *  running: its reply ended, but background jobs it started are still going. */
  status: 'working' | 'running' | 'waiting' | 'replied' | 'done' | 'failed' | 'stopped'
  /** The model's short name ("Opus"). */
  model?: string
  /** Its plan's progress: the step it is on (1-based) of how many. */
  step?: { n: number; of: number }
  /** What it is doing now, what it waits for, or (once it ended) its report. */
  line: string
  /** Its current task's new tokens. */
  tokens?: number
  /** When its current task started, and ended. */
  since: number
  endedAt?: number
  /** When this state was published. */
  at: number
  /** Taken from the app's note in this chat, not published by the subchat itself. */
  byNote?: true
}

/** A device adb sees: 'on' connected, 'ask' needs a tap on it, 'dead' offline, 'gone' dropped. */
export type DeviceState = 'on' | 'ask' | 'dead' | 'gone'

export type Device = {
  serial: string
  name: string
  /** How it's connected: USB, Wi-Fi or Emulator. */
  how: string
  state: DeviceState
  /** When it left adb's list (state 'gone'). */
  goneAt?: number
}

/** This chat's latest command on a device (one per device), for its row's activity. */
export type DeviceUse = {
  serial: string
  /** What it did: "adb install app.apk", " (in background)" added for a background job. */
  label: string
  /** The tool call's id: it's in use while that action runs. */
  actionId: string
  startedAt: number
  endedAt?: number
  /** A command sent to the background: in use until that job ends. */
  bgId?: string
}

/** A chat this chat started (the app's start_session), as the main chat keeps it. */
export type Subchat = {
  /** The app's session id (local_…). */
  id: string
  title: string
  startedAt: number
  /** The opening of its brief, so the subchat can recognise itself. */
  brief?: string
  /** Found in this chat's conversation, which holds no times: no time is shown. */
  isUntimed?: true
  state?: SubchatState
}

export type Prefs = {
  showEarlier: boolean
  showDone: boolean
  /** Finished subchats shown whole, not folded into one line. */
  showDoneChats?: boolean
  /** Long lists shown whole this task: "changed", "read", "unresolved". */
  showAll?: string[]
  toggled: number[]
  /** Sections whose default open or closed state the person flipped (older versions). */
  flipped: string[]
  /** The person's own open (true) or closed (false) choice per section; wins over defaults. */
  chosen?: Record<string, boolean>
  /** Show only this agent's actions: 'main' or a subagent's id. */
  filterAgent?: string
  /** Show only this plan step's actions (its index). */
  filterStep?: number
  /** Showing the /activity-sheet test sheet instead of the panel. */
  sheet?: boolean
  /** Recent tasks rows opened in this chat (by start time); never saved. */
  openTasks?: number[]
}

declare module 'claude-code' {
  interface PluginState {
    'activity-panel': {
      snap: Shaped<Snap>
      prefs: Shaped<Prefs>
      recent: Shaped<Summary[]>
      now: number
      /** Whether the Activity pane is open: set on open, cleared on any close. */
      paneOpen: boolean
      /** The chats this chat started, with their latest state. */
      subchats: Shaped<Subchat[]>
      /** This chat's own app session id, once it recognised itself as a subchat. */
      self: string
      /** What adb sees, once this chat has used adb. */
      devices: Device[]
      /** This chat's latest command on each device. */
      deviceUse: DeviceUse[]
    }
  }
}
