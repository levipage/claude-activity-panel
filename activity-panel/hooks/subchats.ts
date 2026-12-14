// Subchats: chats this chat started with the app's start_session tool. They are chats of
// their own (not helpers), so the main chat's panel learns about them three ways:
//  - start_session's result names the new chat ("session_id: local_…");
//  - the subchat's own panel recognises itself (its first message is the brief the main
//    chat sent, kept in the shared store) and publishes its state to the store;
//  - the app's note when a subchat ends a turn ("The session … you started (local_…)
//    finished a turn …"), for a subchat that publishes nothing (an older version, or one
//    the panel couldn't recognise).
// Pure functions only; register.tsx does the reading and writing.

import type { Snap, SubchatState } from '../types'
import { firstLine, modelName, redact } from './core'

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
      state: { status: waiting ? 'waiting' : 'done', line: redact(firstLine(report.replace(/\\n/g, '\n'), 300)), at: now },
    })
  }

  return out
}

// This chat's state, for the main chat that started it.
export const stateOf = (s: Snap, report: string, now: number): SubchatState | undefined => {
  if (s.startedAt === undefined || s.isDemo) return undefined
  const model = modelName(s.mainModel).split(' ')[0] || undefined
  const at = s.steps.findIndex(st => st.status === 'in_progress')
  const done = s.steps.filter(st => st.status === 'completed').length
  const step = s.steps.length ? { n: at >= 0 ? at + 1 : Math.min(done + 1, s.steps.length), of: s.steps.length } : undefined
  const helpersAtWork = s.agents.some(a => a.status === 'working' || a.status === 'waiting')
  const base = { model, tokens: s.usage.tokens || undefined, since: s.startedAt, at: now }
  // A request for the person (a permission prompt, a question) comes first.
  const ask = s.waiting[0]
  if (ask) return { ...base, status: 'waiting', step, line: `Awaiting ${ask.what}` }
  if (s.endedAt === undefined || helpersAtWork) {
    const last = s.actions.filter(a => a.agentId === undefined).at(-1)?.label
    const stepTitle = at >= 0 ? s.steps[at]?.title : undefined

    return { ...base, status: 'working', step, line: last ?? stepTitle ?? s.title ?? '' }
  }
  const status = s.endReason === 'aborted' ? 'stopped' : s.endReason ? 'failed' : 'done'

  return { ...base, status, endedAt: s.endedAt, line: report || s.title || '' }
}

// Entries older than this are dropped whenever the store is written.
const KEEP_MS = 2 * 24 * 3600_000
export const prune = <T extends { at: number }>(map: Record<string, T>, now: number): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([, v]) => v && typeof v.at === 'number' && now - v.at < KEEP_MS))

// A subchat's first message holds its brief (the app may add a line before it). Briefs
// sent in the last 10 minutes only: an old one can't be this chat's.
export const findSelf = (text: string, briefs: Briefs, now: number): string | undefined => {
  const flat = text.replace(/\s+/g, ' ')
  for (const [id, b] of Object.entries(briefs)) {
    if (b.brief && now - b.at < 10 * 60_000 && flat.includes(b.brief)) return id
  }

  return undefined
}
