// Subchats: chats this chat started with the app's start_session tool. They are chats of
// their own (not helpers). The main chat's panel learns about them only from what already
// exists, never from data of its own making:
//  - start_session's result names the new chat ("session_id: local_…");
//  - the app's note when a subchat ends a turn ("The session … you started (local_…)
//    finished a turn …") gives how it ended, its report, and its own record (its Claude
//    Code session id: the transcript file it writes);
//  - that record lists the background jobs it started and the app's word as each ended,
//    so a subchat whose reply ended while its jobs run shows Running.
// A cloud subchat (start_session with target "cloud") has none of these: its start's
// result names only the app's task ("Requested a cloud session … (task_id: task_…)"), the
// app's note as its first turn ends names its cloud session, and from then on what it said
// comes from the app's reader of cloud sessions (list_events), read by register.tsx.
// Pure functions only; register.tsx does the reading.

import type { Job, Subchat, SubchatState } from '../types'
import { firstLine, plural, redact } from './core'

export const START_TOOL = 'mcp__ccd_session__start_session'
export const DETACH_TOOL = 'mcp__ccd_session_mgmt__detach_session'
export const ARCHIVE_TOOL = 'mcp__ccd_session_mgmt__archive_session'
export const DISMISS_TOOL = 'mcp__ccd_session__dismiss_task'
// The tools whose result can say a subchat is no longer this chat's (see parseGone).
export const GONE_TOOLS: string[] = [DETACH_TOOL, ARCHIVE_TOOL, DISMISS_TOOL]

// detach_session's result: 'Session local_… ("T") is now a top-level session. …'. The
// app sends this chat no more notes about it, so it would read as at work for good.
export const parseDetached = (said: string): string | undefined =>
  /Session\s+(local_[0-9a-f-]{8,})\b[^\n]*?is now a top-level session/i.exec(said)?.[1]

// archive_session's result: 'Archived session local_… ("T").' Archived, it is done with.
export const parseArchived = (said: string): string | undefined => /^\s*Archived session\s+(local_[0-9a-f-]{8,})\b/i.exec(said)?.[1]

// dismiss_task's result: 'Task task_… withdrawn — the chip is no longer shown …'. A cloud
// session requested but withdrawn before the app made it: there is none ("Not withdrawn"
// when it did start).
export const parseWithdrawn = (said: string): string | undefined => /^\s*Task\s+(task_[0-9a-f]{6,})\s+withdrawn\b/i.exec(said)?.[1]

// This chat detached, archived or withdrew it: the id, from any of those tools' results.
export const parseGone = (said: string): string | undefined => parseDetached(said) ?? parseArchived(said) ?? parseWithdrawn(said)

// start_session's result: 'Started session "App Design" (session_id: local_…, name: …)'.
// A proposal (a card the person may start) has no session yet: undefined.
export const parseStarted = (said: string): { id: string; title: string } | undefined => {
  const id = /session_id:\s*(local_[0-9a-f-]{8,})/i.exec(said)?.[1]
  if (!id) return undefined
  const title = redact(/Started session\s+"([^"]*)"/i.exec(said)?.[1] ?? '')

  return { id, title }
}

// start_session's result for a cloud session: 'Requested a cloud session for "T" (task_id:
// task_…). The app creates it …'. Kept by its task id until the app names its session.
export const parseCloudRequested = (said: string): { id: string; title: string } | undefined => {
  // 'Requested a cloud session on owner/repo for "T" …' when it names another repository.
  const m = /Requested a cloud session(?: on [^\s"]+)? for "([^"]*)" \(task_id:\s*(task_[0-9a-f]{6,})\)/i.exec(said)
  if (!m) return undefined

  return { id: m[2]!, title: redact(m[1] ?? '') }
}

// The app's notes about a cloud subchat (seen: Wild Tricks, Game Ideas, App Ideas,
// 20–25 Dec 2026), each for its task (task_…, "T"):
//  - started: 'The user started your suggested background task task_… ("T") in a separate
//    cloud session.' (a proposal the person started);
//  - first, turn: 'The cloud session for task task_… ("T") [has] ended its first turn.' or
//    '… ended a turn after your message.', then '… list_events takes session_id session_…;'
//    (its cloud session);
//  - asked: '… stopped to ask the user something. Unless they have answered since, it
//    still waits' (mid-turn: only the person can answer, in that session);
//  - gone: '… was archived or deleted. …, and no further note comes.'
//  - failed, in an order of its own: 'The cloud session for "T" (task_…) was not created, so
//    that task is not running anywhere.' (Med Log, Game Ideas: no access to the repository).
//    It stays as a card in the app: started from there, 'started' comes for the same task.
// Notes wait for the chat's next message, so any of them can come long after the fact, and
// some failed starts get none (App Ideas, LooseLimb): see CLOUD_START_MS.
// No note comes on a later turn unless this chat messaged it.
export type CloudNote = { id: string; title: string; kind: 'started' | 'first' | 'turn' | 'asked' | 'gone' | 'failed'; cloud?: string }
const CLOUD_STARTED = /The user started your suggested background task (task_[0-9a-f]{6,}) \("([^"]*)"\) in a separate cloud session/g
const CLOUD_ENDED = /The cloud session for task (task_[0-9a-f]{6,}) \("([^"]*)"\) (?:has )?ended (its first turn|a turn after your message)\.[^<]*?session_id ((?:session|cse)_[A-Za-z0-9]{8,})/g
const CLOUD_ASKED = /The cloud session for task (task_[0-9a-f]{6,}) \("([^"]*)"\) stopped to ask the user something/g
const CLOUD_GONE = /The cloud session for task (task_[0-9a-f]{6,}) \("([^"]*)"\) (?:was|has been) archived or deleted/g
const CLOUD_FAILED = /The cloud session for "([^"]*)" \((task_[0-9a-f]{6,})\) was not created/g
export const parseCloudNotes = (raw: string): CloudNote[] => {
  const text = withoutRelayed(raw)

  return [
    ...[...text.matchAll(CLOUD_STARTED)].map(m => ({ id: m[1]!, title: redact(m[2] ?? ''), kind: 'started' as const })),
    ...[...text.matchAll(CLOUD_ENDED)].map(m => ({ id: m[1]!, title: redact(m[2] ?? ''), kind: m[3]!.startsWith('its') ? ('first' as const) : ('turn' as const), cloud: m[4]! })),
    ...[...text.matchAll(CLOUD_ASKED)].map(m => ({ id: m[1]!, title: redact(m[2] ?? ''), kind: 'asked' as const })),
    ...[...text.matchAll(CLOUD_GONE)].map(m => ({ id: m[1]!, title: redact(m[2] ?? ''), kind: 'gone' as const })),
    ...[...text.matchAll(CLOUD_FAILED)].map(m => ({ id: m[2]!, title: redact(m[1] ?? ''), kind: 'failed' as const })),
  ]
}

// Whether a message holds any of the app's notes about subchats, local or cloud.
export const hasSubchatNote = (text: string): boolean =>
  text.includes('you started (local_') || text.includes('in a separate cloud session') || text.includes('The cloud session for ')

// A cloud session's latest events as the app's reader gives them: rows headed
// '[Claude 2026-12-25 00:55 UTC]', '[Claude calls WrapUp …]', '[tool output …]',
// '[turn ended …]', each followed by its lines indented. The newest row a turn's end: its
// turn ended (Replied when that turn's WrapUp asked the person something, else Done);
// any other: still at work. Its line: the start of the last thing it said. The turn's
// start: the row after the previous turn's end, when the page reaches it.
// Undefined when the page shows no rows (all of them hidden or cut).
export type CloudRead = { status: 'working' | 'replied' | 'done'; line: string; lastAt: number; endedAt?: number; turnStart?: number }
const ROW = /^\[([^\]\n]*?) (\d{4}-\d\d-\d\d) (\d\d:\d\d)(?::\d\d)? UTC\]\s*$/
export const parseCloudEvents = (text: string): CloudRead | undefined => {
  const rows: { head: string; at: number; body: string[] }[] = []
  for (const raw of text.split('\n')) {
    const m = ROW.exec(raw)
    if (m) {
      const at = Date.parse(`${m[2]}T${m[3]}:00Z`)
      rows.push({ head: m[1]!.trim(), at: Number.isFinite(at) ? at : 0, body: [] })
    } else if (rows.length && /^\s/.test(raw)) rows[rows.length - 1]!.body.push(raw.trim())
  }
  if (!rows.length) return undefined
  const last = rows[rows.length - 1]!
  const ended = last.head === 'turn ended'
  // This turn's rows: after the previous turn's end.
  let from = -1
  for (let i = rows.length - 2; i >= 0; i--) if (rows[i]!.head === 'turn ended') { from = i; break }
  const turn = rows.slice(from + 1)
  const said = [...turn].reverse().find(r => r.head === 'Claude')
  const asked = turn.some(r => r.head === 'Claude calls WrapUp' && /"ask"\s*:\s*"[^"]/.test(r.body.join(' ')))
  const turnStart = from >= 0 ? turn[0]?.at : undefined

  return {
    status: ended ? (asked ? 'replied' : 'done') : 'working',
    line: said ? redact(firstLine(said.body.join('\n'), 300)) : '',
    lastAt: last.at,
    ...(ended ? { endedAt: last.at } : {}),
    ...(turnStart ? { turnStart } : {}),
  }
}

// The app's note when a subchat ends a turn:
// 'The session "T" you started (local_…) finished a turn [(branch "b")] [and then reported
// that it was waiting on the user]. Its Claude Code session is …. It reported (…): "report…'
// or, when it was stopped mid-turn (no report):
// 'The session "T" you started (local_…) was stopped before its turn finished [(branch "b")]. …'
// A subchat in a worktree gets the branch part (seen: Med Reminder, 20 Dec 2026).
export type Note = { id: string; title: string; record?: string; state: Pick<SubchatState, 'status' | 'line' | 'at'> }

const NOTE_HEAD = /The session "([^"]*)" you started \((local_[0-9a-f-]{8,})\) (finished a turn|was stopped before its turn finished)(?: \(branch "[^"]*"\))?( and then reported that it was waiting on the user)?\./g

// What another session or a helper relays into this chat (a message it sent) is its
// words, never the app's note, even where it quotes or imitates one: such a fake note
// would make the panel read some other chat's record.
const RELAYED = /<(cross-session-message|agent-message|teammate-message)\b[^>]*>[^]*?(?:<\/\1>|$)/gi
export const withoutRelayed = (text: string): string => text.replace(RELAYED, '')

export const parseNotes = (raw: string, now: number): Note[] => {
  const text = withoutRelayed(raw)
  const heads = [...text.matchAll(NOTE_HEAD)]

  return heads.map((m, i) => {
    const [, title = '', id = '', ended = '', waiting] = m
    // What follows, up to the next note: its record and report.
    const body = text.slice(m.index! + m[0].length, heads[i + 1]?.index ?? text.length)
    // "Its Claude Code session is <id>.": the file it writes its conversation to.
    const record = /Its Claude Code session is ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(body)?.[1]
    const report = /It reported[^:]*:\s*"([^]*?)(?:"\s*(?:$|\n|<)|$)/.exec(body)?.[1] ?? ''
    // "Waiting on the user" here means its reply ended asking something: it has replied.
    const status = ended.startsWith('was stopped') ? 'stopped' : waiting ? 'replied' : 'done'

    return {
      id,
      title: redact(title),
      ...(record ? { record: record.toLowerCase() } : {}),
      state: { status, line: redact(firstLine(report.replace(/\\n/g, '\n'), 300)), at: now },
    }
  })
}

// A message Main sends one of its subchats: SendMessage (or the app's send_message) to
// its local_ id. Undefined for any other tool or recipient.
export const messagedId = (tool: string, input: Record<string, unknown>): string | undefined => {
  if (tool !== 'SendMessage' && !/send_message$/.test(tool)) return undefined
  const to = str(input.to) || str(input.session_id) || str(input.sessionId)

  return /^local_[0-9a-f-]{8,}$/i.test(to) ? to : undefined
}

// The rows of this chat's own conversation, as far as this file reads them.
export type HistoryRow = { role: string; text: string; toolUses?: { tool: string; input?: Record<string, unknown>; text?: string }[] }

// A cloud note on a subchat. A turn's end gives its cloud session and, until the app's
// reader says more, a Done state (its first turn timed from its start); a later note's
// state replaces an older one. Stopped to ask: Replied, and `cloudAskedAt` holds it so
// while the reader shows nothing newer (mid-turn, it reads as at work).
export const CLOUD_FIRST_LINE = 'Ended its first turn'
export const CLOUD_ASKED_LINE = 'Waiting for your answer in that session'
export const CLOUD_STARTED_LINE = 'Running in the cloud'
export const CLOUD_FAILED_LINE = "The app couldn't create it"
export const CLOUD_SILENT_LINE = 'May not have started; check the app'
export const applyCloudNote = (c: Subchat, n: CloudNote, at: number): Subchat => {
  if (n.kind === 'gone') return { ...c, isCloud: true, isGone: true }
  const base: Subchat = { ...c, isCloud: true, ...(n.cloud ? { cloud: n.cloud } : {}) }
  // Two notes can come in one message, at one time: a start's word gives way to an end's.
  const newer = !c.state || (at > 0 && at > c.state.at) || (c.state.status === 'working' && at >= c.state.at)
  // Confirmed running: timed from the request, or, started from its card after it failed,
  // from now. Never over a later word (notes can come together, a start after an end).
  if (n.kind === 'started') {
    const wasFailed = c.state?.status === 'failed' && at >= c.state.at
    if (c.state && !wasFailed) return base

    return { ...base, state: { status: 'working', line: CLOUD_STARTED_LINE, since: wasFailed ? at : c.isUntimed ? 0 : c.startedAt, at } }
  }
  if (!newer) return base
  // It never ran, so it has no time (since 0).
  if (n.kind === 'failed') return { ...base, state: { status: 'failed', line: CLOUD_FAILED_LINE, since: 0, endedAt: at, at } }
  if (n.kind === 'asked') {
    const since = c.state?.status === 'working' ? c.state.since : !c.state && at > 0 && !c.isUntimed ? c.startedAt : 0

    return { ...base, cloudAskedAt: at, state: { status: 'replied', line: CLOUD_ASKED_LINE, since, endedAt: at, at } }
  }
  // Its first turn's start: the request's, or what the note that it started set.
  const since = n.kind !== 'first' || !(at > 0) ? 0 : c.state?.status === 'working' ? c.state.since : !c.state && !c.isUntimed ? c.startedAt : 0
  const { cloudAskedAt: _, ...rest } = base

  return { ...rest, state: { status: 'done', line: n.kind === 'first' ? CLOUD_FIRST_LINE : 'Ended a turn', since, endedAt: at, at } }
}

// Subchats being gathered from what this chat said earlier, by id. A known time (`at`) is
// kept; without one (the engine's rows hold none) the subchat is `isUntimed`, and
// startedAt only orders it (oldest lowest, far below any real time).
class Found {
  readonly byId = new Map<string, Subchat>()
  private order = 0

  constructor(seed: Subchat[] = []) {
    for (const c of seed) this.byId.set(c.id, c)
    this.order = seed.filter(c => c.isUntimed).reduce((m, c) => Math.max(m, c.startedAt), 0)
  }

  private stamp(at?: number) {
    this.order += 1

    return at === undefined ? { startedAt: this.order, isUntimed: true as const } : { startedAt: at }
  }

  started(said: string, at?: number) {
    const local = parseStarted(said)
    const cloud = local ? undefined : parseCloudRequested(said)
    const s = local ?? cloud
    if (!s || this.byId.has(s.id)) return
    this.byId.set(s.id, { id: s.id, title: s.title || 'Subchat', ...(cloud ? { isCloud: true as const } : {}), ...this.stamp(at) })
  }

  // The app's notes in one message; the latest note of each subchat wins.
  notes(text: string, at?: number) {
    for (const n of parseNotes(text, at ?? 0)) {
      // A note can be the first word of a subchat started further back than what was read:
      // its start time is unknown, whatever the note's.
      const c = this.byId.get(n.id) ?? { id: n.id, title: n.title || 'Subchat', ...this.stamp() }
      // Timed from the start only for its first turn: a later note's turn began at a
      // message this read doesn't see, so it has no time (since 0), never days' worth.
      const timed = at !== undefined && !c.isUntimed && !c.state
      this.byId.set(n.id, { ...c, ...(n.record ? { record: n.record } : {}), state: { ...n.state, since: timed ? c.startedAt : 0, endedAt: at ?? 0 } })
    }
    for (const n of parseCloudNotes(text)) {
      if (n.kind === 'gone' && !this.byId.has(n.id)) continue
      const c = this.byId.get(n.id) ?? { id: n.id, title: n.title || 'Subchat', isCloud: true as const, ...this.stamp(at) }
      this.byId.set(n.id, applyCloudNote(c, n, at ?? 0))
    }
  }

  // This chat detached, archived or withdrew it (see parseGone). A chat started further back
  // than what was read is noted too, so the list the panel keeps drops it; a task isn't (most
  // withdrawn ones were only proposed, never subchats).
  gone(said: string) {
    const id = parseGone(said)
    if (!id || (id.startsWith('task_') && !this.byId.has(id))) return
    const c = this.byId.get(id) ?? { id, title: 'Subchat', ...this.stamp() }
    this.byId.set(id, { ...c, isGone: true })
  }

  list(): Subchat[] {
    return [...this.byId.values()]
  }
}

// Subchats this chat started before the panel was watching (an older version, or before a
// reload), from its own conversation as the engine gives it: each start_session result,
// then the app's later notes about it. These rows hold no times. Only since the last
// compaction: fromTranscript reads further back.
const SUMMARY_START = /^\s*This session is being continued from a previous conversation/
export const fromHistory = (rows: HistoryRow[]): Subchat[] => {
  const found = new Found()
  for (const row of rows) {
    for (const use of row.toolUses ?? []) {
      if (use.tool === START_TOOL && use.text) found.started(use.text)
      if (GONE_TOOLS.includes(use.tool) && use.text) found.gone(use.text)
    }
    // A compaction's summary (the first row after one) only quotes notes.
    if (row.role === 'user' && row.text && !SUMMARY_START.test(row.text)) found.notes(row.text)
  }

  return found.list()
}

// Where a read of the transcript file got to: the next byte to read, start_session (and
// detach_session, archive_session, dismiss_task) calls whose result hasn't been read yet, and the subchats found so far.
// `v` 2: read since notes gave each subchat's record; 4: since detaching and archiving were read; 5:
// since cloud ones withdrawn or archived were; 6: since ones not created, or started, were (an older read is done again).
export type Scan = { offset: number; startIds: string[]; chats: Subchat[]; at: number; v?: number }
export const SCAN_V = 6

// Lines of the transcript file (JSONL) worth parsing: a start_session, detach_session or
// archive_session call, its result, or one of the app's notes. A cheap test before JSON.parse.
export const isScanLine = (line: string): boolean =>
  line.includes(START_TOOL) ||
  line.includes('Started session') ||
  line.includes('you started (local_') ||
  line.includes(DETACH_TOOL) ||
  line.includes('is now a top-level session') ||
  line.includes(ARCHIVE_TOOL) ||
  line.includes('Archived session') ||
  line.includes(DISMISS_TOOL) ||
  line.includes(' withdrawn') ||
  line.includes('Requested a cloud session') ||
  line.includes('in a separate cloud session') ||
  line.includes('The cloud session for ')

const blockText = (b: unknown): string => {
  if (typeof b === 'string') return b
  if (Array.isArray(b)) return b.map(blockText).join('\n')
  const o = b as { type?: string; text?: unknown; content?: unknown } | null

  return o && typeof o === 'object' ? (o.type === 'text' ? str(o.text) : o.type === 'tool_result' ? blockText(o.content) : '') : ''
}

// The transcript's lines, with their times (subchats started before a compaction, which
// the engine's rows no longer reach). A start counts only as the result of a real
// start_session call (a file or a message quoting one is not); notes only in the app's
// own messages, not in tool results.
export const fromTranscript = (
  lines: string[],
  prev: Pick<Scan, 'startIds' | 'chats'>,
): Pick<Scan, 'startIds' | 'chats'> => {
  const found = new Found(prev.chats)
  const startIds = new Set(prev.startIds)
  for (const line of lines) {
    if (!isScanLine(line)) continue
    let row: { isSidechain?: boolean; isCompactSummary?: boolean; timestamp?: string; message?: { role?: string; content?: unknown } }
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    // A compaction's summary only quotes notes: not the app's own (the replay leaves it out too).
    if (row.isSidechain || row.isCompactSummary || !row.message) continue
    const parsed = Date.parse(str(row.timestamp))
    const at = Number.isFinite(parsed) ? parsed : undefined
    const content = row.message.content
    const blocks: unknown[] = Array.isArray(content) ? content : [content]
    if (row.message.role === 'assistant') {
      for (const b of blocks) {
        const u = b as { type?: string; name?: string; id?: string }
        if (u?.type === 'tool_use' && (u.name === START_TOOL || GONE_TOOLS.includes(u.name ?? '')) && u.id) startIds.add(u.id)
      }
      continue
    }
    if (row.message.role !== 'user') continue
    for (const b of blocks) {
      const r = b as { type?: string; tool_use_id?: string }
      if (r && typeof r === 'object' && r.type === 'tool_result') {
        // Each reads only its own result's wording.
        if (r.tool_use_id && startIds.delete(r.tool_use_id)) {
          found.started(blockText(r), at)
          found.gone(blockText(r))
        }
      } else found.notes(blockText(b), at)
    }
  }

  // A call that only proposed a chat has no start in its result, so its id is never
  // taken off: only the latest few are kept.
  return { startIds: [...startIds].slice(-20), chats: found.list() }
}

// Found subchats into the list the panel keeps: new ones added; a known one takes a real
// start time where it had none, and a found state only when newer than its own (what it
// saw live, or a subchat published, is usually newer). The same list when nothing changed.
export const mergeFound = (list: Subchat[], found: Subchat[]): Subchat[] => {
  let changed = false
  const next = list.map(c => {
    const h = found.find(x => x.id === c.id)
    if (!h) return c
    let out = c
    if (c.isUntimed && !h.isUntimed) {
      const { isUntimed: _, ...rest } = out
      out = { ...rest, startedAt: h.startedAt }
    }
    if (h.state && (!c.state || h.state.at > c.state.at)) out = { ...out, state: h.state }
    if (h.record && h.record !== c.record && (!c.record || (h.state?.at ?? 0) >= (c.state?.at ?? 0))) out = { ...out, record: h.record }
    if (h.isGone && !c.isGone) out = { ...out, isGone: true }
    if (h.isCloud && !c.isCloud) out = { ...out, isCloud: true }
    if (h.cloud && h.cloud !== c.cloud) out = { ...out, cloud: h.cloud }
    if (out !== c) changed = true

    return out
  })
  const added = found.filter(h => !list.some(c => c.id === h.id))

  return changed || added.length ? [...next, ...added] : list
}

// The UTF-8 length of a text, to move a byte offset past the lines read.
export const utf8Length = (text: string): number => {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i += 1
    } else n += 3
  }

  return n
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

// Entries older than this are dropped whenever the store is written.
const KEEP_MS = 2 * 24 * 3600_000
export const prune = <T extends { at: number }>(map: Record<string, T>, now: number, keep = KEEP_MS): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([, v]) => v && typeof v.at === 'number' && now - v.at < keep))

// What a read of a subchat's record keeps: its background jobs, and what each call that
// sent one away said it does (its description), until the call's result names the job.
export type JobsRead = { jobs: Job[]; labels: Record<string, string> }

// Lines of a record worth parsing for jobs: a call sent to the background, the result
// that names its job, the app's word that a job ended, or a stop. A cheap test first.
export const isJobLine = (line: string): boolean =>
  line.includes('"run_in_background":true') ||
  line.includes('"backgroundTaskId"') ||
  line.includes('"isAsync":true') ||
  line.includes('<task-notification>') ||
  line.includes('Successfully stopped task')

// The app's word as a background job ends: '<task-notification> <task-id>…</task-id> …
// <status>completed|failed|killed|stopped</status>'. Any status ends it.
const endedIds = (text: string): string[] =>
  [...text.matchAll(/<task-notification>[^]*?<task-id>([^<\s]+)<\/task-id>[^]*?<\/task-notification>/g)].map(m => m[1]!)

// A subchat's record (JSONL lines of its transcript) into its background jobs: each one
// it started (a command's `backgroundTaskId`, a background helper's `agentId`), timed from
// its result, and its end: the app's notification (as it queues it, a `queue-operation`
// row; as it delivers it, a message of its own, or an `attachment` row in a turn already
// running; a job's `task_status` once it isn't running), or TaskStop's result. Its own lines only: a helper's (`isSidechain`) are left out, as
// are copies the record keeps of requests. Every job still running is kept, and the
// latest 50 that ended.
export const jobsFrom = (lines: string[], prev: JobsRead): JobsRead => {
  const jobs = new Map(prev.jobs.map(j => [j.id, j]))
  const labels: Record<string, string> = { ...prev.labels }
  const end = (id: string, at: number) => {
    const j = jobs.get(id)
    if (j && j.endedAt === undefined) jobs.set(id, { ...j, endedAt: at })
  }
  for (const line of lines) {
    if (!isJobLine(line)) continue
    let row: {
      type?: string
      isSidechain?: boolean
      timestamp?: string
      toolUseResult?: unknown
      message?: { content?: unknown }
      attachment?: { type?: unknown; commandMode?: unknown; prompt?: unknown; timestamp?: unknown; taskId?: unknown; status?: unknown }
      operation?: string
      content?: unknown
    }
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.isSidechain) continue
    if (row.type === 'queue-operation') {
      const at = Date.parse(str(row.timestamp))
      if (row.operation === 'enqueue' && Number.isFinite(at)) for (const ended of endedIds(str(row.content))) end(ended, at)
      continue
    }
    if (row.type === 'attachment') {
      const att = row.attachment
      const at = Date.parse(str(att?.timestamp) || str(row.timestamp))
      if (!att || !Number.isFinite(at)) continue
      if (att.commandMode === 'task-notification') for (const ended of endedIds(str(att.prompt))) end(ended, at)
      if (att.type === 'task_status' && str(att.taskId) && /^(completed|failed|killed|stopped)$/.test(str(att.status))) end(str(att.taskId), at)
      continue
    }
    if ((row.type !== 'user' && row.type !== 'assistant') || !row.message) continue
    const parsed = Date.parse(str(row.timestamp))
    if (!Number.isFinite(parsed)) continue
    const content = row.message.content
    const blocks: unknown[] = Array.isArray(content) ? content : [content]
    if (row.type === 'assistant') {
      for (const b of blocks) {
        const u = b as { type?: string; id?: string; input?: { run_in_background?: unknown; description?: unknown; command?: unknown } }
        if (u?.type === 'tool_use' && u.id && u.input?.run_in_background === true) labels[u.id] = redact(firstLine(str(u.input.description) || str(u.input.command), 120))
      }
      continue
    }
    const r = (row.toolUseResult && typeof row.toolUseResult === 'object' ? row.toolUseResult : {}) as {
      backgroundTaskId?: unknown
      isAsync?: unknown
      agentId?: unknown
      description?: unknown
      task_id?: unknown
      message?: unknown
    }
    const useId = blocks.map(b => (b as { type?: string; tool_use_id?: string })?.type === 'tool_result' ? (b as { tool_use_id?: string }).tool_use_id : undefined).find(Boolean)
    const isTask = r.isAsync === true && !!str(r.agentId)
    const id = str(r.backgroundTaskId) || (isTask ? str(r.agentId) : '')
    if (id && !jobs.has(id)) {
      jobs.set(id, { id, kind: isTask ? 'task' : 'command', startedAt: parsed, label: redact(firstLine(str(r.description), 120)) || (useId ? (labels[useId] ?? '') : '') })
    }
    if (useId) delete labels[useId]
    if (str(r.task_id) && /^Successfully stopped task/.test(str(r.message))) end(str(r.task_id), parsed)
    // The app's notification is a message of its own (text), never a tool's result,
    // which could only be quoting one.
    const said = typeof content === 'string' ? content : blocks.map(b => ((b as { type?: string })?.type === 'text' ? str((b as { text?: unknown }).text) : '')).join('\n')
    for (const ended of endedIds(said)) end(ended, parsed)
  }
  const all = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)
  const ended = all.filter(j => j.endedAt !== undefined).slice(-50)

  return { jobs: all.filter(j => j.endedAt === undefined || ended.includes(j)), labels: Object.fromEntries(Object.entries(labels).slice(-20)) }
}

// A job the record shows no end for runs, as long as the record was written to in the last
// 12 hours (or the job started then): one killed without a word, as the app closed (seen:
// an emulator, 14 Dec 2026, 1 job in 564), would otherwise run for good, while a server a
// chat still at work started days ago does run (seen: 3 days). `recordAt`: when the
// record was last written (its file's time).
export const JOB_MAX_MS = 12 * 3600_000
export const runningJobs = (jobs: Job[] | undefined, now: number, recordAt = 0): Job[] =>
  (jobs ?? []).filter(j => j.endedAt === undefined && now - Math.max(j.startedAt, recordAt) < JOB_MAX_MS)

// A subchat at work (Started, or Working after Main messaged it) with no word for this
// long is no longer shown: in 113 real turns the longest ran 2.6 hours, none over 4, while
// about 20 started or messaged chats never sent a note back (moved to the top level from
// the sidebar, which leaves no trace here, or closed). Its note, if one comes, shows it
// again. One found with no time (its start beyond what was read) is long past it too.
// One that has reported (Done, Replied, Stopped, Failed) is shown for 12 hours after its
// turn ended, to read what it said, unless background jobs of its still run; it is shown
// again when Main messages it or another note comes. (Archived from the sidebar, a chat
// leaves no trace here: yesterday's rows otherwise stayed for good.)
export const QUIET_MAX_MS = 6 * 3600_000
export const ENDED_SHOWN_MS = 12 * 3600_000
export const isQuiet = (c: Subchat, now: number): boolean => {
  const st = c.state
  if (!st) return c.isUntimed || now - c.startedAt >= QUIET_MAX_MS
  if (st.status === 'working') return now - st.at >= QUIET_MAX_MS
  if (runningJobs(c.jobs, now, c.recordAt).length) return false
  // Found in the conversation, which holds no times: when it ended isn't known, so it is
  // kept (the transcript read gives the time).
  const ended = st.endedAt || st.at
  if (!ended) return false

  return now - ended >= ENDED_SHOWN_MS
}

// A cloud session the app was asked for and has said nothing of for this long: it makes one
// "within ~10 minutes" (its own words). Shown as No word, not as failed: a start's note
// waits for the chat's next message (41 minutes once), and then takes its place.
export const CLOUD_START_MS = 10 * 60_000

// A subchat's row as shown. Its turn ended (the app's note) while background jobs it
// started still run: Running, with what runs as its line, timed from its turn's start.
// Once they end, it reads as the note said, ended when its last job of that turn did.
export const shownState = (c: Subchat, now: number): SubchatState | undefined => {
  const st = c.state
  if (!st && c.isCloud && !c.isUntimed && now - c.startedAt >= CLOUD_START_MS) return { status: 'silent', line: CLOUD_SILENT_LINE, since: 0, at: c.startedAt }
  if (!st || st.status === 'working') return st
  const run = runningJobs(c.jobs, now, c.recordAt)
  if (run.length) {
    const commands = run.filter(j => j.kind === 'command').length
    const counts = [commands ? plural(commands, 'command') : '', run.length - commands ? plural(run.length - commands, 'task') : ''].filter(Boolean).join(' · ')
    const line = run.length === 1 && run[0]!.label ? run[0]!.label : `${counts} in background`

    return { ...st, status: 'running', line, endedAt: undefined }
  }
  const turnEnd = st.endedAt
  if (turnEnd === undefined || !(st.since > 0)) return st
  const lastEnd = (c.jobs ?? []).reduce((m, j) => (j.endedAt !== undefined && j.startedAt >= st.since && j.startedAt <= turnEnd ? Math.max(m, j.endedAt) : m), turnEnd)

  return lastEnd > turnEnd ? { ...st, endedAt: lastEnd } : st
}
