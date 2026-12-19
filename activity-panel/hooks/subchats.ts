// Subchats: chats this chat started with the app's start_session tool. They are chats of
// their own (not helpers), so the main chat's panel learns about them three ways:
//  - start_session's result names the new chat ("session_id: local_…");
//  - the subchat's own panel recognises itself (its first message is the brief the main
//    chat sent, kept in the shared store) and publishes its state to the store;
//  - the app's note when a subchat ends a turn ("The session … you started (local_…)
//    finished a turn …"), for a subchat that publishes nothing (an older version, or one
//    the panel couldn't recognise).
// Pure functions only; register.tsx does the reading and writing.

import type { Snap, Subchat, SubchatState } from '../types'
import { firstLine, modelName, plural, redact, workEndedAt, workFrom } from './core'

export const START_TOOL = 'mcp__ccd_session__start_session'

/** What the main chat writes to the store for each subchat it started, by its id. */
export type Briefs = Record<string, { brief: string; at: number }>
/** What subchats write to the store, each under its own id. */
export type States = Record<string, SubchatState>

// The opening of a brief, as both sides compare it: whitespace collapsed, at most 160
// characters. Too short to tell briefs apart (under 24): none.
export const briefKey = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim().slice(0, 160)

  return flat.length >= 24 ? flat : ''
}

// start_session's result: 'Started session "App Design" (session_id: local_…, name: …)'.
// A proposal (a card the person may start) has no session yet: undefined.
export const parseStarted = (said: string): { id: string; title: string } | undefined => {
  const id = /session_id:\s*(local_[0-9a-f-]{8,})/i.exec(said)?.[1]
  if (!id) return undefined
  const title = /Started session\s+"([^"]*)"/i.exec(said)?.[1] ?? ''

  return { id, title }
}

// The app's note when a subchat ends a turn:
// 'The session "T" you started (local_…) finished a turn [and then reported that it was
// waiting on the user]. Its Claude Code session is …. It reported (…): "report…'
export const parseNotes = (text: string, now: number): { id: string; title: string; state: Pick<SubchatState, 'status' | 'line' | 'at'> }[] => {
  const out: { id: string; title: string; state: Pick<SubchatState, 'status' | 'line' | 'at'> }[] = []
  const re = /The session "([^"]*)" you started \((local_[0-9a-f-]{8,})\) finished a turn( and then reported that it was waiting on the user)?\.[^]*?It reported[^:]*:\s*"([^]*?)(?:"\s*(?:$|\n|<)|$)/g
  for (const m of text.matchAll(re)) {
    const [, title = '', id = '', waiting, report = ''] = m
    out.push({
      id,
      title,
      // "Waiting on the user" here means its reply ended asking something: it has replied,
      // with nothing open in it (that would be 'waiting', which only it can publish).
      state: { status: waiting ? 'replied' : 'done', line: redact(firstLine(report.replace(/\\n/g, '\n'), 300)), at: now },
    })
  }

  return out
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

  started(said: string, at?: number, brief = '') {
    const s = parseStarted(said)
    if (!s) return
    const had = this.byId.get(s.id)
    if (had) {
      if (brief && !had.brief) this.byId.set(s.id, { ...had, brief })
      return
    }
    this.byId.set(s.id, { id: s.id, title: s.title || 'Subchat', ...this.stamp(at), ...(brief ? { brief } : {}) })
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
      this.byId.set(n.id, { ...c, state: { ...n.state, since: timed ? c.startedAt : 0, endedAt: at ?? 0 } })
    }
  }

  list(): Subchat[] {
    return [...this.byId.values()]
  }
}

// Subchats this chat started before the panel was watching (an older version, or before a
// reload), from its own conversation as the engine gives it: each start_session result,
// then the app's later notes about it. These rows hold no times. Only since the last
// compaction: fromTranscript reads further back.
export const fromHistory = (rows: HistoryRow[]): Subchat[] => {
  const found = new Found()
  for (const row of rows) {
    for (const use of row.toolUses ?? []) if (use.tool === START_TOOL && use.text) found.started(use.text, undefined, briefKey(str(use.input?.prompt)))
    if (row.role === 'user' && row.text) found.notes(row.text)
  }

  return found.list()
}

// Where a read of the transcript file got to: the next byte to read, start_session calls
// whose result hasn't been read yet, and the subchats found so far.
export type Scan = { offset: number; startIds: string[]; startBriefs?: Record<string, string>; chats: Subchat[]; at: number }

// Lines of the transcript file (JSONL) worth parsing: a start_session call, its result,
// or one of the app's notes. A cheap test before JSON.parse.
export const isScanLine = (line: string): boolean =>
  line.includes(START_TOOL) || line.includes('Started session') || line.includes('you started (local_')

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
  prev: Pick<Scan, 'startIds' | 'startBriefs' | 'chats'>,
): Pick<Scan, 'startIds' | 'startBriefs' | 'chats'> => {
  const found = new Found(prev.chats)
  const startIds = new Set(prev.startIds)
  // Each call's brief, until its result names the chat it started.
  const startBriefs: Record<string, string> = { ...(prev.startBriefs ?? {}) }
  for (const line of lines) {
    if (!isScanLine(line)) continue
    let row: { isSidechain?: boolean; timestamp?: string; message?: { role?: string; content?: unknown } }
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.isSidechain || !row.message) continue
    const parsed = Date.parse(str(row.timestamp))
    const at = Number.isFinite(parsed) ? parsed : undefined
    const content = row.message.content
    const blocks: unknown[] = Array.isArray(content) ? content : [content]
    if (row.message.role === 'assistant') {
      for (const b of blocks) {
        const u = b as { type?: string; name?: string; id?: string; input?: { prompt?: unknown } }
        if (u?.type === 'tool_use' && u.name === START_TOOL && u.id) {
          startIds.add(u.id)
          const brief = briefKey(str(u.input?.prompt))
          if (brief) startBriefs[u.id] = brief
        }
      }
      continue
    }
    if (row.message.role !== 'user') continue
    for (const b of blocks) {
      const r = b as { type?: string; tool_use_id?: string }
      if (r && typeof r === 'object' && r.type === 'tool_result') {
        if (r.tool_use_id && startIds.delete(r.tool_use_id)) {
          found.started(blockText(r), at, startBriefs[r.tool_use_id] ?? '')
          delete startBriefs[r.tool_use_id]
        }
      } else found.notes(blockText(b), at)
    }
  }

  // A call that only proposed a chat has no start in its result, so its id is never
  // taken off: only the latest few are kept.
  const kept = [...startIds].slice(-20)

  return { startIds: kept, startBriefs: Object.fromEntries(kept.filter(id => startBriefs[id]).map(id => [id, startBriefs[id]!])), chats: found.list() }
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
    if (h.brief && !c.brief) out = { ...out, brief: h.brief }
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

// This chat's state, for the main chat that started it.
export const stateOf = (s: Snap, report: string, now: number): SubchatState | undefined => {
  if (s.startedAt === undefined || s.isDemo) return undefined
  const model = modelName(s.mainModel).split(' ')[0] || undefined
  const at = s.steps.findIndex(st => st.status === 'in_progress')
  const done = s.steps.filter(st => st.status === 'completed').length
  const step = s.steps.length ? { n: at >= 0 ? at + 1 : Math.min(done + 1, s.steps.length), of: s.steps.length } : undefined
  const helpersAtWork = s.agents.some(a => a.status === 'working' || a.status === 'waiting')
  // Work time only, as this chat's own header shows it: idle gaps before a turn that
  // reopened its task are left out.
  const base = { model, tokens: s.usage.tokens || undefined, since: workFrom(s), at: now }
  // A request for the person (a permission prompt, a question) comes first.
  const ask = s.waiting[0]
  if (ask) return { ...base, status: 'waiting', step, line: `Awaiting ${ask.what}` }
  if (s.endedAt === undefined || helpersAtWork) {
    const last = s.actions.filter(a => a.agentId === undefined).at(-1)?.label
    const stepTitle = at >= 0 ? s.steps[at]?.title : undefined

    return { ...base, status: 'working', step, line: last ?? stepTitle ?? s.title ?? '' }
  }
  // Its reply ended, but background jobs it started run on: still at work, not Done. Only
  // jobs it saw start (timed): the app's word that one ended reaches only those, so an
  // untimed one (from before a reload) would hold it Running for good. Not jobs an earlier
  // task left running either.
  const carried = new Set(s.bgCarried ?? [])
  const jobs = (s.background ?? []).filter(b => !carried.has(b.id) && s.bgTimes?.[b.id] !== undefined && s.bgTimes[b.id]!.endedAt === undefined)
  const shells = jobs.filter(b => b.type === 'shell').length
  const inFlight = [shells ? plural(shells, 'command') : '', jobs.length - shells ? plural(jobs.length - shells, 'task') : ''].filter(Boolean).join(' · ')
  if (inFlight) return { ...base, status: 'running', line: `${inFlight} in background` }
  const status = s.endReason === 'aborted' ? 'stopped' : s.endReason ? 'failed' : 'done'

  // Ended when its last background job did, if that was after the reply.
  return { ...base, status, endedAt: workEndedAt(s) ?? s.endedAt, line: report || s.title || '' }
}

// Entries older than this are dropped whenever the store is written. Briefs are kept for
// longer: a subchat looks for its own each time it starts, days after it was first started.
const KEEP_MS = 2 * 24 * 3600_000
export const BRIEF_KEEP_MS = 30 * 24 * 3600_000
export const prune = <T extends { at: number }>(map: Record<string, T>, now: number, keep = KEEP_MS): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([, v]) => v && typeof v.at === 'number' && now - v.at < keep))

// A subchat's first message holds its brief (the app may add a line before it). A
// message that arrives later (`maxAge` 10 minutes) matches only a brief just sent: an old
// one can't be this chat's. Its first messages, read at start, match one of any age;
// where several do, the newest.
export const findSelf = (text: string, briefs: Briefs, now: number, maxAge = 10 * 60_000): string | undefined => {
  const flat = text.replace(/\s+/g, ' ')
  let best: { id: string; at: number } | undefined
  for (const [id, b] of Object.entries(briefs)) {
    if (b.brief && now - b.at < maxAge && flat.includes(b.brief) && (!best || b.at > best.at)) best = { id, at: b.at }
  }

  return best?.id
}

// The opening of a transcript (JSONL lines from its start): its first three user
// messages, one of which holds a subchat's brief.
export const openingText = (lines: string[]): string => {
  const texts: string[] = []
  for (const line of lines) {
    if (texts.length >= 3) break
    if (!line.includes('"user"')) continue
    let row: { isSidechain?: boolean; isMeta?: boolean; message?: { role?: string; content?: unknown } }
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.isSidechain || row.isMeta || row.message?.role !== 'user') continue
    const text = blockText(row.message.content)
    if (text.trim()) texts.push(text)
  }

  return texts.join('\n')
}
