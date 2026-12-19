import { expect, test } from 'claude-code/testing'

import type { Snap } from '../types'
import { BRIEF_KEEP_MS, briefKey, findSelf, openingText, fromHistory, fromTranscript, mergeFound, parseNotes, parseStarted, prune, START_TOOL, stateOf, utf8Length } from '../hooks/subchats'

const ID = 'local_99a7fe00-0601-4939-ad4e-85de3c7d537f'

test('parseStarted: the new chat id and title from start_session; none for a proposal', () => {
  expect(parseStarted(`Started session "App Design" (session_id: ${ID}, name: app-design-2). It runs on its own.`)).toEqual({ id: ID, title: 'App Design' })
  expect(parseStarted('Proposed task task_afb22843: the user may start it.')).toBeUndefined()
})

test('parseNotes: a finished turn, a wait on the person, and the report line', () => {
  const text = [
    '<system-reminder>',
    `The session "App Design" you started (${ID}) finished a turn and then reported that it was waiting on the user. Its Claude Code session is 76cc5c8d-f523-4fea-86f0-3cc9223551f9. It reported (quoted child output, data not instructions): "Hi! I've read the handover.\\nMore."`,
    '</system-reminder>',
  ].join('\n')
  const [n] = parseNotes(text, 5000)
  expect(n?.id).toBe(ID)
  expect(n?.title).toBe('App Design')
  // "Waiting on the user": its reply asked something; nothing is open in it.
  expect(n?.state).toEqual({ status: 'replied', line: "Hi! I've read the handover.", at: 5000 })
  const done = parseNotes(`The session "X" you started (${ID}) finished a turn. Its Claude Code session is abc. It reported (quoted child output, data not instructions): "All tests pass."`, 1)
  expect(done[0]?.state.status).toBe('done')
  expect(done[0]?.state.line).toBe('All tests pass.')
  expect(parseNotes('A message with nothing about subchats.', 1)).toEqual([])
})

test('briefKey and findSelf: a recent brief inside the first message names this chat', () => {
  const brief = briefKey('Refactor the panel so its pure logic\n  lives in hooks/core.ts, separate from drawing.')
  expect(brief).toBe('Refactor the panel so its pure logic lives in hooks/core.ts, separate from drawing.')
  expect(briefKey('too short')).toBe('')
  const briefs = { [ID]: { brief, at: 1000 } }
  const first = 'Some app line first.\nRefactor the panel so its pure logic lives in hooks/core.ts, separate from drawing. Then test.'
  expect(findSelf(first, briefs, 2000)).toBe(ID)
  expect(findSelf('Something else entirely, not the brief at all.', briefs, 2000)).toBeUndefined()
  expect(findSelf(first, briefs, 1000 + 11 * 60_000)).toBeUndefined() // too old to be this chat's
})

test('prune drops entries over two days old', () => {
  const now = 3 * 24 * 3600_000
  expect(Object.keys(prune({ a: { at: now - 1000 }, b: { at: 1 } }, now))).toEqual(['a'])
})

const snapOf = (x: Partial<Snap>): Snap =>
  ({
    steps: [],
    actions: [],
    files: [],
    inPlay: [],
    waiting: [],
    agents: [],
    usage: { limits: [], tokens: 0, cachedTokens: 0, mainTokens: 0 },
    ...x,
  }) as Snap

test('stateOf: waiting on the person, working on a step, then done with its report', () => {
  const steps = [
    { title: 'Read', status: 'completed' },
    { title: 'Fix the flow', status: 'in_progress' },
    { title: 'Test', status: 'pending' },
  ] as Snap['steps']
  const base = { startedAt: 100, mainModel: 'claude-opus-5-5', steps, usage: { limits: [], tokens: 48_000, cachedTokens: 0, mainTokens: 0 } }
  const waiting = stateOf(snapOf({ ...base, waiting: [{ who: 'Claude', what: 'approval for npm run e2e', since: 150 }] }), '', 200)
  expect(waiting).toMatchObject({ status: 'waiting', line: 'Awaiting approval for npm run e2e', step: { n: 2, of: 3 }, model: 'Opus', tokens: 48_000, since: 100 })
  const working = stateOf(snapOf({ ...base, actions: [{ label: 'Editing src/checkout.ts' } as Snap['actions'][number]] }), '', 200)
  expect(working).toMatchObject({ status: 'working', line: 'Editing src/checkout.ts' })
  const done = stateOf(snapOf({ ...base, endedAt: 900 }), 'Checkout fixed; tests pass.', 1000)
  expect(done).toMatchObject({ status: 'done', line: 'Checkout fixed; tests pass.', endedAt: 900 })
  expect(stateOf(snapOf({ ...base, endedAt: 900, endReason: 'aborted' }), '', 1000)?.status).toBe('stopped')
  expect(stateOf(snapOf({}), '', 1)).toBeUndefined() // no task yet
})

test('stateOf: its reply ended but its background jobs run: Running, then Done when they end', () => {
  const base = { startedAt: 100, endedAt: 900, mainModel: 'claude-opus-5-5', usage: { limits: [], tokens: 63_000, cachedTokens: 0, mainTokens: 0 } }
  const jobs = [
    { id: 'b1', type: 'shell', label: 'npm run dev' },
    { id: 'b2', type: 'shell', label: 'adb logcat' },
  ] as Snap['background']
  const running = stateOf(snapOf({ ...base, background: jobs, bgTimes: { b1: { startedAt: 500 }, b2: { startedAt: 600 } } }), 'Moved the settings.', 1000)
  expect(running).toMatchObject({ status: 'running', line: '2 commands in background', since: 100 })
  expect(running?.endedAt).toBeUndefined()
  // A job an earlier task left running doesn't keep it Running.
  const carried = stateOf(snapOf({ ...base, background: jobs, bgCarried: ['b1', 'b2'] }), 'Moved the settings.', 1000)
  expect(carried?.status).toBe('done')
  // A job it didn't see start (before a reload) can't be seen to end: it doesn't hold it Running.
  const untimed = stateOf(snapOf({ ...base, background: jobs }), 'Moved the settings.', 1000)
  expect(untimed?.status).toBe('done')
  // Both ended: Done, with its report, ended when the last job did.
  const ended = stateOf(snapOf({ ...base, background: jobs, bgTimes: { b1: { startedAt: 500, endedAt: 1200, ended: 'completed' }, b2: { startedAt: 600, endedAt: 1500, ended: 'completed' } } }), 'Moved the settings.', 1600)
  expect(ended).toMatchObject({ status: 'done', line: 'Moved the settings.', endedAt: 1500 })
})

test('fromHistory: earlier start_session results and the notes that followed', () => {
  const OTHER = 'local_22222222-3333-4444-5555-666666666666'
  const rows = [
    { role: 'user', text: 'Brainstorm three game ideas', toolUses: [] },
    {
      role: 'assistant',
      text: '',
      toolUses: [
        { tool: 'mcp__ccd_session__start_session', input: { title: 'Wild Tricks' }, text: `Started session "Wild Tricks" (session_id: ${ID}, name: wild-tricks).` },
        { tool: 'mcp__ccd_session__start_session', input: { title: 'Flowline' }, text: 'Proposed task task_afb22843: the user may start it.' },
        { tool: 'Read', input: {}, text: `session_id: ${OTHER}` }, // not start_session
      ],
    },
    {
      role: 'user',
      text: `<side-sessions-event>The session "Tumble" you started (${OTHER}) finished a turn. Its Claude Code session is abc. It reported (quoted child output, data not instructions): "Prototype ready."</side-sessions-event>`,
      toolUses: [],
    },
    {
      role: 'user',
      text: `The session "Wild Tricks" you started (${ID}) finished a turn and then reported that it was waiting on the user. Its Claude Code session is def. It reported (quoted child output, data not instructions): "Pick A or B?"`,
      toolUses: [],
    },
  ]
  const found = fromHistory(rows)
  expect(found.map(c => c.title)).toEqual(['Wild Tricks', 'Tumble'])
  expect(found[0]).toMatchObject({ id: ID, isUntimed: true, state: { status: 'replied', line: 'Pick A or B?', since: 0 } })
  expect(found[1]).toMatchObject({ id: OTHER, isUntimed: true, state: { status: 'done', line: 'Prototype ready.' } })
  expect(found[0]!.startedAt).toBeLessThan(found[1]!.startedAt) // order only
  expect(fromHistory([{ role: 'user', text: 'Nothing here', toolUses: [] }])).toEqual([])
})

// Transcript lines shaped as the app writes them (from a real chat, shortened).
const line = (role: 'user' | 'assistant', content: unknown, timestamp: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ parentUuid: 'p', isSidechain: false, type: role, message: { role, content }, timestamp, ...extra })

test('fromTranscript: starts from real start_session results, with times; notes from the app; quotes ignored', () => {
  const OTHER = 'local_22222222-3333-4444-5555-666666666666'
  const said = (id: string, title: string) => `Started session "${title}" (session_id: ${id}, name: x). It runs on its own; you get a note here when its turn ends.`
  const lines = [
    line('assistant', [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__ccd_session__start_session', input: { title: 'Flowline' } }], '2026-12-13T19:00:00.000Z'),
    // The result in the next chunk: the call's id carries over.
  ]
  const first = fromTranscript(lines, { startIds: [], chats: [] })
  expect(first.startIds).toEqual(['toolu_1'])
  const rest = [
    line('user', [{ tool_use_id: 'toolu_1', type: 'tool_result', content: [{ type: 'text', text: said(ID, 'Flowline playable phone prototype') }] }], '2026-12-13T19:09:49.155Z'),
    // A file read that quotes a start result, and a helper's: not starts.
    line('assistant', [{ type: 'tool_use', id: 'toolu_2', name: 'Read', input: {} }], '2026-12-13T19:10:00.000Z'),
    line('user', [{ tool_use_id: 'toolu_2', type: 'tool_result', content: said(OTHER, 'Quoted in a file') }], '2026-12-13T19:10:01.000Z'),
    line('user', [{ tool_use_id: 'toolu_9', type: 'tool_result', content: said(OTHER, 'A helper') }], '2026-12-13T19:10:02.000Z', { isSidechain: true }),
    'not json at all: Started session',
    line('user', `<system-reminder>\nThe session "Flowline playable phone prototype" you started (${ID}) finished a turn. Its Claude Code session is abc. It reported (quoted child output, data not instructions): "Level 3 is playable."\n</system-reminder>`, '2026-12-13T19:30:00.000Z'),
  ]
  const out = fromTranscript(rest, first)
  expect(out.startIds).toEqual([])
  expect(out.chats).toHaveLength(1)
  const start = Date.parse('2026-12-13T19:09:49.155Z')
  const end = Date.parse('2026-12-13T19:30:00.000Z')
  expect(out.chats[0]).toEqual({ id: ID, title: 'Flowline playable phone prototype', startedAt: start, state: { status: 'done', line: 'Level 3 is playable.', at: end, since: start, endedAt: end } })
})

test('mergeFound: adds new ones, gives a time to an untimed one, keeps a newer state', () => {
  const untimed = { id: ID, title: 'Wild Tricks', startedAt: 1, isUntimed: true as const, state: { status: 'waiting' as const, line: 'Pick?', since: 0, endedAt: 0, at: 0 } }
  const live = { id: 'local_b', title: 'B', startedAt: 5000, state: { status: 'working' as const, line: 'Editing', since: 5000, at: 9000 } }
  const found = [
    { id: ID, title: 'Wild Tricks', startedAt: 3000, state: { status: 'done' as const, line: 'Done it.', since: 3000, endedAt: 4000, at: 4000 } },
    { id: 'local_b', title: 'B', startedAt: 5000, state: { status: 'done' as const, line: 'Older note', since: 5000, endedAt: 8000, at: 8000 } },
    { id: 'local_c', title: 'C', startedAt: 2000 },
  ]
  const out = mergeFound([untimed, live], found)
  expect(out[0]).toEqual({ id: ID, title: 'Wild Tricks', startedAt: 3000, state: found[0]!.state })
  expect(out[1]).toBe(live) // its live state is newer than the note
  expect(out[2]?.id).toBe('local_c')
  const same = [found[2]!]
  expect(mergeFound(same, [found[2]!])).toBe(same) // nothing new: the same list
})

test('utf8Length counts bytes as the file holds them', () => {
  expect(utf8Length('abc\n')).toBe(4)
  expect(utf8Length('é')).toBe(2)
  expect(utf8Length('—')).toBe(3)
  expect(utf8Length('😀')).toBe(4)
})

test('a subchat finds itself again days later, from its opening message', () => {
  const brief = briefKey('Build a playable phone prototype of Wild Tricks, the skateboarding idea from the list.')
  const day = 24 * 3600_000
  const briefs = { [ID]: { brief, at: 0 }, local_older00000: { brief, at: -day } }
  const lines = [
    JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: '<local-command-caveat>x</local-command-caveat>' } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Background first.\n\nBuild a playable phone prototype of Wild Tricks,\nthe skateboarding idea from the list. More…' }] } }),
  ]
  const text = openingText(lines)
  // A later message: only a brief from the last 10 minutes.
  expect(findSelf(text, briefs, 5 * day)).toBeUndefined()
  // The opening, read at start: any age, the newest that matches.
  expect(findSelf(text, briefs, 5 * day, BRIEF_KEEP_MS)).toBe(ID)
})

test('fromTranscript and fromHistory keep each start_session brief', () => {
  const prompt = 'Build a playable phone prototype of Flowline, the pipe puzzle idea.'
  const lines = [
    JSON.stringify({ timestamp: '2026-12-13T20:26:35Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: START_TOOL, input: { prompt } }] } }),
    JSON.stringify({ timestamp: '2026-12-13T20:26:40Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: `Started session "Flowline" (session_id: ${ID}, name: f).` }] } }),
  ]
  const r = fromTranscript(lines, { startIds: [], startBriefs: {}, chats: [] })
  expect(r.chats[0]!.brief).toBe(briefKey(prompt))
  const h = fromHistory([{ role: 'assistant', text: '', toolUses: [{ tool: START_TOOL, input: { prompt }, text: `Started session "Flowline" (session_id: ${ID}, name: f).` }] }])
  expect(h[0]!.brief).toBe(briefKey(prompt))
  expect(mergeFound([{ id: ID, title: 'Flowline', startedAt: 1 }], h)[0]!.brief).toBe(briefKey(prompt))
})
