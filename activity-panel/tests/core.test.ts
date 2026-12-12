import { expect, test } from 'claude-code/testing'

import type { Action, AgentRow, Limit, Snap, Summary } from '../types'
import {
  isMachine,
  fileLabel,
  fiveHourShare,
  helpersText,
  taskDetail,
  tokensPhrase,
  whenText,
  agentRuns,
  agentTokensText,
  checkPart,
  verifyKind,
  hasFiveHour,
  isPastReset,
  limitDetail,
  limitUse,
  pctText,
  reportLine,
  resetIn,
  taskCost,
  tickOff,
  timelineAxis,
  timelineBars,
  unresolvedKeys,
} from '../hooks/core'

// The pure logic in hooks/core.ts, called directly (no engine, no pane).

const snapOf = (over: Partial<Snap> & { limits?: Limit[]; costUsd?: number }): Snap => {
  const { limits = [], costUsd, ...rest } = over

  return {
    steps: [],
    actions: [],
    files: [],
    inPlay: [],
    waiting: [],
    agents: [],
    usage: { limits, tokens: 0, cachedTokens: 0, mainTokens: 0, ...(costUsd !== undefined ? { costUsd } : {}) },
    ...rest,
  }
}

// ---------- reportLine ----------

test('reportLine: nothing readable gives an empty line', () => {
  expect(reportLine('')).toBe('')
  expect(reportLine('\n\n   \n')).toBe('')
  expect(reportLine('## Summary\n\n---\n\n| a | b |\n|---|---|')).toBe('')
  expect(reportLine('```\nconst x = 1\n```')).toBe('')
  expect(reportLine('~~~\nunclosed code to the end')).toBe('')
})

test('reportLine: skips code, tables, rules, lone tags and bare headings, in any order', () => {
  expect(reportLine('```ts\nnot this\n```\nThis one.')).toBe('This one.')
  expect(reportLine('| col |\n***\n<result>\nAnswer:\nThe fix is in.')).toBe('The fix is in.')
  expect(reportLine('TL;DR\nShort.')).toBe('Short.')
  expect(reportLine('# Findings:\nTwo bugs.')).toBe('Two bugs.')
  // A heading with words of its own is the line, not skipped.
  expect(reportLine('## Login redirect fixed\nmore')).toBe('Login redirect fixed')
})

test('reportLine: markdown markers go, words stay as written', () => {
  expect(reportLine('1. **Found 4 callers.** Two omit `returnUrl`.')).toBe('Found 4 callers. Two omit returnUrl.')
  expect(reportLine('> quoted   words')).toBe('quoted words')
  expect(reportLine('* __bold__ bullet')).toBe('bold bullet')
  expect(reportLine('2) numbered')).toBe('numbered')
  // A bare marker line ("- ") is skipped, not read as an empty item.
  expect(reportLine('- \nReal.')).toBe('Real.')
})

test('reportLine: Windows line ends, colour codes and control characters', () => {
  expect(reportLine('Summary\r\nDone.\r\n')).toBe('Done.')
  expect(reportLine('\u001b[31mRed\u001b[0m text')).toBe('Red text')
  expect(reportLine('bell\u0007 here')).toBe('bell here')
})

test('reportLine: secrets masked, kept to 300 characters', () => {
  expect(reportLine('Used sk-ant-abcdefghijklmnop to call it.')).toBe('Used sk-ant-••• to call it.')
  expect(reportLine('x'.repeat(400)).length).toBe(300)
})

// ---------- limitUse, hasFiveHour, taskCost ----------

const five = (pct: number, resetsAt?: string): Limit => ({ kind: 'five_hour', pct, ...(resetsAt ? { resetsAt } : {}) })
const spend = (pct: number): Limit => ({ kind: 'spend_limit', pct })

test('limitUse: the 5-hour window, as points used since the task started, to one decimal', () => {
  expect(limitUse(snapOf({ limits: [five(32.34)], limitsAtStart: [five(20)] }))).toEqual({ kind: 'five_hour', pct: 12.3 })
  expect(limitUse(snapOf({ limits: [five(20)], limitsAtStart: [five(20)] }))).toEqual({ kind: 'five_hour', pct: 0 })
  // The 5-hour window wins over a spending cap.
  expect(limitUse(snapOf({ limits: [spend(50), five(30)], limitsAtStart: [spend(10), five(25)] }))).toEqual({ kind: 'five_hour', pct: 5 })
})

test('limitUse: a spending cap where there is no 5-hour window', () => {
  expect(limitUse(snapOf({ limits: [spend(15)], limitsAtStart: [spend(10)] }))).toEqual({ kind: 'spend_limit', pct: 5 })
  // A weekly window alone measures nothing.
  expect(limitUse(snapOf({ limits: [{ kind: 'seven_day', pct: 40 }], limitsAtStart: [{ kind: 'seven_day', pct: 30 }] }))).toBeUndefined()
})

test('limitUse: undefined when a reading is missing', () => {
  expect(limitUse(snapOf({ limits: [five(30)] }))).toBeUndefined() // none at the start
  expect(limitUse(snapOf({ limits: [], limitsAtStart: [five(30)] }))).toBeUndefined() // none now
  // Now has a 5-hour window, the start only a spending cap: no fallback to the cap.
  expect(limitUse(snapOf({ limits: [five(30), spend(20)], limitsAtStart: [spend(10)] }))).toBeUndefined()
})

test('limitUse: undefined when the window reset during the task', () => {
  const at = '2026-12-12T15:00:00.000Z'
  const later = '2026-12-12T20:00:00.000Z'
  const nearly = '2026-12-12T15:00:30.000Z' // within a minute: the same window
  expect(limitUse(snapOf({ limits: [five(5, later)], limitsAtStart: [five(80, at)] }))).toBeUndefined()
  expect(limitUse(snapOf({ limits: [five(30, later)], limitsAtStart: [five(10, at)] }))).toBeUndefined() // risen, but another window
  expect(limitUse(snapOf({ limits: [five(30, nearly)], limitsAtStart: [five(10, at)] }))).toEqual({ kind: 'five_hour', pct: 20 })
  // Only one side gives a reset time: compared as one window.
  expect(limitUse(snapOf({ limits: [five(30, at)], limitsAtStart: [five(10)] }))).toEqual({ kind: 'five_hour', pct: 20 })
  // A fall with no reset time seen is a reset too.
  expect(limitUse(snapOf({ limits: [five(3)], limitsAtStart: [five(90)] }))).toBeUndefined()
})

test('hasFiveHour and taskCost', () => {
  expect(hasFiveHour([five(1)])).toBe(true)
  expect(hasFiveHour([{ kind: 'session', pct: 1 }])).toBe(true)
  expect(hasFiveHour([spend(1), { kind: 'seven_day', pct: 1 }])).toBe(false)
  expect(taskCost(snapOf({ costUsd: 3.5, costAtStart: 1 }))).toBe(2.5)
  expect(taskCost(snapOf({ costUsd: 1, costAtStart: 3 }))).toBe(0) // never below zero
  expect(taskCost(snapOf({ costUsd: 3 }))).toBeUndefined()
  expect(taskCost(snapOf({ costAtStart: 3 }))).toBeUndefined()
})

// ---------- Reset times ----------

test('resetIn, isPastReset and limitDetail while a window runs', () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z')
  expect(resetIn('2026-12-12T12:00:10.000Z', now)).toBe('1m') // rounded up, never "0m"
  expect(resetIn('2026-12-12T14:06:00.000Z', now)).toBe('2h 6m')
  expect(resetIn('2026-12-12T15:00:00.000Z', now)).toBe('3h')
  expect(resetIn('2026-12-16T22:00:00.000Z', now)).toBe('4d 10h')
  expect(isPastReset(five(1, '2026-12-12T11:59:00.000Z'), now)).toBe(true)
  expect(isPastReset(five(1, '2026-12-12T12:01:00.000Z'), now)).toBe(false)
  expect(isPastReset(five(1), now)).toBe(false)
  expect(limitDetail(five(1, '2026-12-12T14:06:00.000Z'), now)).toBe('Resets in 2h 6m')
  expect(limitDetail(five(1), now)).toBe('')
  expect(limitDetail(five(1, 'not a time'), now)).toBe('')
})

// ---------- Small formats ----------

test('pctText and agentTokensText', () => {
  expect([pctText(0), pctText(0.6), pctText(1), pctText(12.5)]).toEqual(['0', '0.6', '1', '13'])
  expect([agentTokensText(842), agentTokensText(6_149), agentTokensText(22_400), agentTokensText(1_250_000)]).toEqual(['842', '6.1k', '22k', '1.3M'])
})

test('verifyKind: words in quotes or a heredoc are data, not a check that ran', () => {
  // A script whose text mentions a check runs none.
  expect(verifyKind(`node -e "r('its checks (\\"Tests passed · Lint failed · npm run lint\\")')"`)).toBeUndefined()
  expect(verifyKind("echo 'npm test failed'")).toBeUndefined()
  expect(verifyKind('git commit -m "Fix npm run build on Windows"')).toBeUndefined()
  expect(verifyKind("cat > x.js <<'EOF'\nnpm test\nEOF\nnode x.js")).toBeUndefined()
  // The command itself still counts, quoted paths and shells started with -c included.
  expect(verifyKind('"$CLAUDE_CODE_EXECPATH" plugin test .')).toBe('tests')
  expect(verifyKind('bash -c "npm run lint"')).toBe('lint')
  expect(verifyKind("cat <<'EOF' > notes.md\nhello\nEOF\nnpm test")).toBe('tests')
  expect(verifyKind('npm run lint -- --fix "src/a b.ts"')).toBe('lint')
})

test('checkPart names the part of a chained command that ran the check', () => {
  expect(checkPart('grep -c x file ; plugin test .', 'tests')).toBe('plugin test .')
  expect(checkPart('cd a && npm run build && npm test', 'build')).toBe('npm run build')
  expect(checkPart('echo hi', 'tests')).toBe('echo hi') // none found: the whole command
})

test('unresolvedKeys: a failure stays until a later finished run of the same key succeeds', () => {
  const act = (key: string, status: Action['status'], startedAt: number): Action =>
    ({ id: `${key}${startedAt}`, tool: 'Bash', key, label: key, icon: '›', status, startedAt }) as Action
  const keys = unresolvedKeys([act('sh:a', 'error', 1), act('sh:b', 'error', 2), act('sh:a', 'ok', 3), act('sh:b', 'running', 4)])
  expect([...keys]).toEqual(['sh:b'])
})

test('tickOff completes Main’s steps in progress, holds ones with a helper at work, leaves older ones', () => {
  const s = snapOf({
    steps: [
      { title: 'old', status: 'in_progress', startedAt: 1 },
      { title: 'mine', status: 'in_progress', startedAt: 10 },
      { title: 'helped', status: 'in_progress', startedAt: 10 },
    ],
    agents: [{ id: 'h', name: 'Explore', status: 'working', startedAt: 10, color: 1 } as AgentRow],
    agentSteps: { h: 2 },
  })
  const out = tickOff(s, 50, 5)
  expect(out.steps.map(x => x.status)).toEqual(['in_progress', 'completed', 'in_progress'])
  expect(out.steps[1]?.endedAt).toBe(50)
  expect(out.heldSteps).toEqual([2])
  expect(tickOff(snapOf({ steps: [{ title: 'a', status: 'pending' }] }), 50).heldSteps).toBeUndefined()
})

// ---------- Timelines ----------

const agent = (over: Partial<AgentRow>): AgentRow => ({ id: 'h', name: 'Explore', status: 'done', startedAt: 100, color: 1, ...over }) as AgentRow
const AXIS = { from: 0, span: 100 }

test('timelineBars: one run across the whole axis fills it', () => {
  expect(timelineBars([{ from: 0, to: 100 }], AXIS, 2)).toEqual([{ width: 100 }])
  expect(timelineBars([{ from: 1000, to: 2000 }], { from: 1000, span: 1000 }, 2)).toEqual([{ width: 100 }])
})

test('timelineBars: a resumed agent shows the idle gap between runs', () => {
  expect(timelineBars([{ from: 0, to: 20 }, { from: 50, to: 70 }], AXIS, 2)).toEqual([{ width: 20 }, { gap: 30, width: 20 }])
  // A first run that starts late opens with a gap.
  expect(timelineBars([{ from: 25, to: 50 }], AXIS, 2)).toEqual([{ gap: 25, width: 25 }])
})

test('timelineBars: overlapping runs never draw twice; the later one starts where the first ends', () => {
  expect(timelineBars([{ from: 0, to: 60 }, { from: 40, to: 100 }], AXIS, 2)).toEqual([{ width: 60 }, { width: 40 }])
  // A run inside an earlier one: what is left of it, after.
  expect(timelineBars([{ from: 0, to: 50 }, { from: 10, to: 20 }], AXIS, 2)).toEqual([{ width: 50 }, { width: 10 }])
})

test('timelineBars: very short runs keep the minimum width, and never pass the right edge', () => {
  expect(timelineBars([{ from: 10, to: 10.2 }], AXIS, 2)).toEqual([{ gap: 10, width: 2 }])
  expect(timelineBars([{ from: 99.9, to: 100 }], AXIS, 2)).toEqual([{ gap: 98, width: 2 }]) // pulled back
  // Nothing left after a full bar: the next run is not drawn.
  expect(timelineBars([{ from: 0, to: 100 }, { from: 100, to: 100 }], AXIS, 2)).toEqual([{ width: 100 }])
  // Widths are whole percentages; every bar ends by 100.
  const bars = timelineBars([{ from: 0, to: 33.3 }, { from: 40.6, to: 66.6 }, { from: 99, to: 100 }], AXIS, 2)
  for (const b of bars) expect(Number.isInteger(b.width) && Number.isInteger(b.gap ?? 0)).toBe(true)
  expect(bars.reduce((n, b) => n + (b.gap ?? 0) + b.width, 0)).toBeLessThanOrEqual(100)
})

test('agentRuns: open runs close at now, at the agent’s end, or at their own start', () => {
  const runs = { h: [{ from: 100 }, { from: 200, to: 250 }, { from: 300 }] }
  // At work: the last open run reaches now; an earlier open run is a sliver.
  expect(agentRuns(agent({ status: 'working' }), runs, 400)).toEqual([{ from: 100, to: 100 }, { from: 200, to: 250 }, { from: 300, to: 400 }])
  // Ended: the last open run ends with the agent.
  expect(agentRuns(agent({ status: 'done', endedAt: 350 }), runs, 400).at(-1)).toEqual({ from: 300, to: 350 })
  // No run heard: its whole life; nothing for an agent with no start time.
  expect(agentRuns(agent({ status: 'done', endedAt: 180 }), undefined, 400)).toEqual([{ from: 100, to: 180 }])
  expect(agentRuns(agent({ startedAt: 0 }), undefined, 400)).toEqual([])
  // Main never uses runs (none are kept for it), even under its id.
  expect(agentRuns(agent({ id: 'main', status: 'working' }), { main: [{ from: 150, to: 160 }] }, 400)).toEqual([{ from: 100, to: 400 }])
})

test('timelineAxis: from the first start to now while live, else to the last end', () => {
  const runs = [{ from: 100, to: 150 }, { from: 120, to: 300 }]
  expect(timelineAxis(runs, true, 500)).toEqual({ from: 100, to: 500, span: 400 })
  expect(timelineAxis(runs, false, 500)).toEqual({ from: 100, to: 300, span: 200 })
  expect(timelineAxis([], false, 500)).toEqual({ from: 0, to: 0, span: 0 })
})

// ---------- task details ----------

test('fileLabel: always folder and name; a top-level file alone', () => {
  expect(fileLabel('src/auth/index.ts')).toBe('auth/index.ts')
  expect(fileLabel('C:\\repo\\src\\settings\\Tab0.tsx')).toBe('settings/Tab0.tsx')
  expect(fileLabel('SPEC.md')).toBe('SPEC.md')
})

test('tokensPhrase and fiveHourShare: exact small counts, "under 1%" below a point', () => {
  expect(tokensPhrase(152)).toBe('152 tokens')
  expect(tokensPhrase(6_100)).toBe('~6.1k tokens')
  expect(tokensPhrase(131_000)).toBe('~131k tokens')
  expect(fiveHourShare(0)).toBe('under 1%')
  expect(fiveHourShare(0.4)).toBe('under 1%')
  expect(fiveHourShare(12.4)).toBe('12%')
})

test('whenText: today, yesterday, this week, then a date', () => {
  const now = new Date(2026, 11, 12, 15, 0).getTime()
  expect(whenText(new Date(2026, 11, 12, 14, 14).getTime(), now)).toMatch(/^Today 2:14\sPM$/)
  expect(whenText(new Date(2026, 11, 11, 21, 5).getTime(), now)).toMatch(/^Yesterday 9:05\sPM$/)
  expect(whenText(new Date(2026, 11, 9, 9, 0).getTime(), now)).toMatch(/^Wed 9:00\sAM$/)
  expect(whenText(new Date(2026, 10, 3, 9, 0).getTime(), now)).toMatch(/^Nov 3 9:00\sAM$/)
})

test('helpersText groups by name in order: "3 Explore, Reviewer"', () => {
  expect(helpersText(['Explore', 'Reviewer', 'Explore', 'Explore'])).toBe('3 Explore, Reviewer')
  expect(helpersText([])).toBe('')
})

const task = (over: Partial<Summary>): Summary => ({ title: 'T', startedAt: new Date(2026, 11, 12, 14, 14).getTime(), endedAt: 0, files: 0, agents: 0, tokens: 0, unresolved: 0, fixed: 0, used: [], ...over })

test('taskDetail: every line for a full task, failures marked, empty lines left out', () => {
  const lines = taskDetail(
    task({
      chat: 'c1',
      model: 'claude-opus-5-5',
      effort: 'max',
      tokens: 388_000,
      limitPct: 9,
      limitKind: 'five_hour',
      files: 6,
      fileNames: ['hooks/register.tsx', 'tests/panel.test.tsx', 'SPEC.md'],
      checks: [{ kind: 'Tests', ok: true }, { kind: 'Lint', ok: false }],
      unresolved: 1,
      unresolvedNames: ['npm run lint'],
      helpers: '3 Explore, Reviewer',
      skills: ['mod-lessons'],
    }),
    { now: new Date(2026, 11, 12, 15, 0).getTime(), chat: 'c1', overlapped: false },
  )
  const text = lines.map(l => l.map(p => p.text).join(''))
  expect(text[0]).toMatch(/^Today 2:14\sPM · this chat · Opus · max effort$/)
  expect(text[1]).toBe('Used ~388k tokens · 9% of your 5-hour limit')
  expect(text[2]).toBe('6 files changed: hooks/register.tsx, tests/panel.test.tsx, SPEC.md +3 more')
  expect(text[3]).toBe('Tests passed · Lint failed') // no unresolved commands: Claude says in its reply when one matters
  expect(lines[3]?.filter(p => p.isBad).map(p => p.text)).toEqual(['Lint failed'])
  expect(text[4]).toBe('Helpers: 3 Explore, Reviewer · Skill: mod-lessons')
  expect(lines.length).toBe(5)
})

test('taskDetail: an older task shows what it has; another chat; "~" only on the 5-hour share', () => {
  const lines = taskDetail(task({ chat: 'c2', tokens: 1_240_000, files: 2, limitPct: 0.3, limitKind: 'five_hour' }), {
    now: new Date(2026, 11, 13, 10, 0).getTime(),
    chat: 'c1',
    overlapped: true,
  })
  const text = lines.map(l => l.map(p => p.text).join(''))
  expect(text).toEqual([expect.stringMatching(/^Yesterday 2:14\sPM · another chat$/), 'Used ~1.2M tokens · ~under 1% of your 5-hour limit', '2 files changed'])
})

test("isMachine: a message from another chat isn't the person's task", () => {
  expect(isMachine('<cross-session-message from="uds:pipe-local">Reports your findings</cross-session-message>')).toBe(true)
  expect(isMachine('<task-notification>done</task-notification>')).toBe(true)
  expect(isMachine('Fix the cross-session-message handling')).toBe(false)
})
