import { expect, test } from 'claude-code/testing'

import type { Action, AgentRow, Limit, Snap, Summary } from '../types'
import {
  capDurations,
  makeKeeper,
  paneNote,
  describeCall,
  shortTempPaths,
  withShortCommands,
  isMachine,
  messageTitle,
  fileLabel,
  fiveHourShare,
  footerLimits,
  helpersText,
  taskDetail,
  tokensPhrase,
  whenText,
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
  unresolvedKeys,
  withContext,
  redact as redact2,
  isTempPath as isTempPath2,
  applyPlan as applyPlan2,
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

test('taskDetail: a label and value per row for a full task, failures marked, empty rows left out', () => {
  const rows = taskDetail(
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
    { now: new Date(2026, 11, 12, 15, 0).getTime(), overlapped: false },
  )
  const text = rows.map(r => [r.label, r.parts.map(p => p.text).join('')])
  expect(text.map(([l]) => l)).toEqual(['When', 'Model', 'Used', 'Files', 'Checks', 'Helpers', 'Skill'])
  expect(text[0]?.[1]).toMatch(/^Today 2:14\sPM$/) // no "this chat": each chat lists only its own
  expect(text[1]?.[1]).toBe('Opus · max effort')
  expect(text[2]?.[1]).toBe('~388k tokens · 9% of your 5-hour limit')
  expect(text[3]?.[1]).toBe('6 changed: hooks/register.tsx, tests/panel.test.tsx, SPEC.md +3 more')
  expect(text[4]?.[1]).toBe('Tests passed · Lint failed') // no unresolved commands: Claude says in its reply when one matters
  // Only a check's result has a colour of its own.
  expect(rows[4]?.parts.filter(p => p.tone === 'bad').map(p => p.text)).toEqual(['failed'])
  expect(rows[4]?.parts.filter(p => p.tone === 'good').map(p => p.text)).toEqual(['passed'])
  expect(rows.filter((_, i) => i !== 4).flatMap(r => r.parts).some(p => p.tone)).toBe(false)
  expect(text[5]?.[1]).toBe('3 Explore, Reviewer')
  expect(text[6]?.[1]).toBe('mod-lessons')
})

test('taskDetail: an older task shows what it has; "~" only on the 5-hour share', () => {
  const rows = taskDetail(task({ tokens: 1_240_000, files: 2, limitPct: 0.3, limitKind: 'five_hour' }), {
    now: new Date(2026, 11, 13, 10, 0).getTime(),
    overlapped: true,
  })
  const text = rows.map(r => `${r.label}: ${r.parts.map(p => p.text).join('')}`)
  expect(text).toEqual([expect.stringMatching(/^When: Yesterday 2:14\sPM$/), 'Used: ~1.2M tokens · ~under 1% of your 5-hour limit', 'Files: 2 changed'])
})

test("isMachine: a message from another chat isn't the person's task", () => {
  expect(isMachine('<cross-session-message from="uds:pipe-local">Reports your findings</cross-session-message>')).toBe(true)
  expect(isMachine('<task-notification>done</task-notification>')).toBe(true)
  expect(isMachine('Fix the cross-session-message handling')).toBe(false)
})

// ---------- footerLimits ----------

test('footerLimits: 5-hour then Weekly; Spend only once a window is full, last; Spend alone with no window', () => {
  const week = (pct: number): Limit => ({ kind: 'seven_day', pct })
  const kinds = (ls: Limit[]) => footerLimits(ls, 0).map(l => l.kind)
  expect(kinds([week(20), five(40)])).toEqual(['five_hour', 'seven_day'])
  // A reserve of extra usage not being drawn on takes no column.
  expect(kinds([spend(0), five(40), week(20)])).toEqual(['five_hour', 'seven_day'])
  expect(kinds([spend(12), five(100), week(20)])).toEqual(['five_hour', 'spend_limit'])
  expect(kinds([spend(12), five(40), week(100)])).toEqual(['seven_day', 'spend_limit'])
  // Both full: Weekly, as the 5-hour reset alone wouldn't help.
  expect(kinds([spend(12), five(100), week(100)])).toEqual(['seven_day', 'spend_limit'])
  expect(kinds([spend(12)])).toEqual(['spend_limit'])
  // A full window past its reset reads as 0%: Spend goes again.
  expect(footerLimits([spend(12), five(100, new Date(1_000).toISOString()), week(20)], 2_000).map(l => l.kind)).toEqual(['five_hour', 'seven_day'])
})

test('shortTempPaths: a temp-folder path in a command reads as …/Temp/ and its file name', () => {
  expect(shortTempPaths('L="C:/Users/Levi/AppData/Local/Temp/claude/s/349941970248/sim.js" node run')).toBe('L="…/Temp/sim.js" node run')
  expect(shortTempPaths('python C:\\Users\\me\\AppData\\Local\\Temp\\x\\lever.py --runs 20')).toBe('python …/Temp/lever.py --runs 20')
  expect(shortTempPaths('cat /c/Users/me/AppData/Local/Temp/out.txt')).toBe('cat …/Temp/out.txt')
  expect(shortTempPaths('node /var/folders/ab/cd123/T/tmp.js')).toBe('node …/Temp/tmp.js')
  expect(shortTempPaths('ls C:/Users/me/AppData/Local/Temp/')).toBe('ls …/Temp')
  expect(shortTempPaths('npm test -- src/temp/a.ts')).toBe('npm test -- src/temp/a.ts') // not the system's temp folder
  // The label is short; the key keeps the whole command, so two scripts stay apart.
  const a = describeCall('Bash', { command: 'node C:/Users/me/AppData/Local/Temp/a/sim.js' }, '/repo')
  const b = describeCall('Bash', { command: 'node C:/Users/me/AppData/Local/Temp/b/sim.js' }, '/repo')
  expect(a.label).toBe('node …/Temp/sim.js')
  expect(a.key).not.toBe(b.key)
})

test('withShortCommands: commands recorded with a long temp path read short when drawn', () => {
  const long = 'L="C:/Users/me/AppData/Local/Temp/claude/s/3499/scratchpad"; cat $L/s3.log'
  const s = { actions: [{ tool: 'Bash', label: long }, { tool: 'Read', label: 'Read …/Temp/x.ts' }] } as unknown as Snap
  const out = withShortCommands(s)
  expect(out.actions[0]?.label).toBe('L="…/Temp/scratchpad"; cat $L/s3.log')
  expect(out.actions[1]?.label).toBe('Read …/Temp/x.ts')
  expect(s.actions[0]?.label).toBe(long) // what is stored stays as it was
})

test('withContext: measured against the compaction window when it is smaller, as the app meter is', () => {
  // The real report: 285.7K on a 1M model whose session compacts at 400K. The app says 71%.
  const s = snapOf({})
  const u = withContext(s, 29, 285_700, 1_000_000, 400_000)
  expect(Math.round(u.contextPct ?? 0)).toBe(71)
  expect(u.contextWindow).toBe(400_000)
  expect(u.compactWindow).toBe(400_000)
  // A later reading with no breakdown (session.measure) keeps the kept window.
  const later = withContext({ ...s, usage: u }, 30, 300_000, 1_000_000)
  expect(later.contextPct).toBe(75)
  expect(later.contextWindow).toBe(400_000)
})

test('withContext: the model window when no smaller compaction window is known', () => {
  const s = snapOf({})
  expect(withContext(s, 20, 200_000, 1_000_000).contextPct).toBe(20)
  // A compaction window equal to the model's (no limit of the person's) changes nothing.
  const same = withContext(s, 20, 200_000, 1_000_000, 1_000_000)
  expect(same.contextPct).toBe(20)
  expect(same.contextWindow).toBe(1_000_000)
  // No tokens yet (just compacted): no figure is made up.
  expect(withContext(s, undefined, undefined, 1_000_000, 400_000).contextPct).toBeUndefined()
})

test('withContext: a stale pre-compaction reading is still ignored', () => {
  const s = snapOf({ ctxStaleAbove: 360_000 })
  const base = { ...s, usage: { ...s.usage, contextPct: 35, contextTokens: 140_000, contextWindow: 400_000 } }
  expect(withContext(base, 37, 367_000, 1_000_000, 400_000).contextPct).toBe(35)
})

test('capDurations keeps the most recently run commands', () => {
  const d: Record<string, { ms: number; n: number; at?: number }> = {}
  for (let i = 0; i < 10; i++) d[`sh:cmd ${i}`] = { ms: 100, n: 1, at: i }
  d['sh:old busy'] = { ms: 5, n: 20 } // saved before `at`: oldest, but often run
  d['sh:old once'] = { ms: 5, n: 1 }
  const kept = capDurations(d, 4)
  expect(Object.keys(kept).sort()).toEqual(['sh:cmd 6', 'sh:cmd 7', 'sh:cmd 8', 'sh:cmd 9'])
  expect(Object.keys(capDurations(d, 11))).toContain('sh:old busy')
  expect(Object.keys(capDurations(d, 11))).not.toContain('sh:old once')
  expect(capDurations(d, 100)).toBe(d) // under the cap: untouched
})

test('paneNote: a slow drawing gets a quiet line, a real error says so', () => {
  expect(paneNote('timeout', true)).toEqual({ text: 'Catching up: this PC is busy, so the panel may be a few seconds behind.', isQuiet: true })
  expect(paneNote('timeout', false).text).toBe('Activity panel is catching up. This PC is busy right now; it will appear as soon as it can.')
  expect(paneNote('timeout', false).isQuiet).toBe(true)
  expect(paneNote('throw', true).isQuiet).toBe(false)
  expect(paneNote(undefined, false).text).toMatch(/couldn't draw its latest update/)
})

// ---------- fixes from the Dec 23, 2026 review ----------

test('redact: a quoted option value, curl -u, sshpass -p and mysql -pSecret are masked whole', () => {
  expect(redact2('tool --password "two words" --verbose')).toBe('tool --password ••• --verbose')
  expect(redact2('curl -u admin:hunter2 https://host/api')).toBe('curl -u admin:••• https://host/api')
  expect(redact2('curl --user "admin:hunter2" https://host')).not.toContain('hunter2')
  expect(redact2('sshpass -p hunter2 ssh me@host')).toBe('sshpass -p ••• ssh me@host')
  expect(redact2('mysql -u root -pHunter2 shop')).toBe('mysql -u root -p••• shop')
  // Not passwords: left as written.
  expect(redact2('docker run -u 1000:1000 img')).toBe('docker run -u 1000:1000 img')
  expect(redact2('git push -u origin main')).toBe('git push -u origin main')
  expect(redact2('mysql -u root -p shop')).toBe('mysql -u root -p shop')
})

test('verifyKind: Gradle tasks and plain build tools count; each chained part is judged by itself', () => {
  expect(verifyKind('./gradlew testDebugUnitTest')).toBe('tests')
  expect(verifyKind('./gradlew --offline :app:testDebugUnitTest')).toBe('tests')
  expect(verifyKind('./gradlew :app:assembleDebug')).toBe('build')
  expect(verifyKind('gradlew.bat lintDebug')).toBe('lint')
  expect(verifyKind('cmake --build .')).toBe('build')
  expect(verifyKind('msbuild App.sln')).toBe('build')
  expect(verifyKind('xcodebuild -scheme App')).toBe('build')
  expect(verifyKind('mvn -DskipTests package')).toBe('build')
  expect(verifyKind('cargo fmt && ls build/')).toBeUndefined()
  expect(verifyKind('go run ./cmd/build')).toBeUndefined()
  expect(verifyKind('./gradlew clean')).toBeUndefined()
  expect(verifyKind('npm test 2>&1 | tail -3')).toBe('tests')
})

test("isTempPath: the system's temp folders only, never a project's own tmp folder", () => {
  expect(isTempPath2('C:\\Users\\me\\AppData\\Local\\Temp\\claude\\x.js')).toBe(true)
  expect(isTempPath2('/tmp/x.js')).toBe(true)
  expect(isTempPath2('/private/var/folders/ab/cd/T/x.js')).toBe(true)
  expect(isTempPath2('src/tmp/cache.ts')).toBe(false)
  expect(isTempPath2('tmp/script.rb')).toBe(false)
  expect(isTempPath2('D:/proj/tmp/a.ts')).toBe(false)
})

test('applyPlan: a step a stopped reply left stays Stopped through advance; starting it again clears it', () => {
  const steps = [
    { title: 'a', status: 'completed' as const, startedAt: 1, endedAt: 2 },
    { title: 'b', status: 'in_progress' as const, startedAt: 2, endedAt: 5 },
    { title: 'c', status: 'pending' as const },
  ]
  const advanced = applyPlan2(steps, 'mcp__ccd_turn__update_plan', { advance: true }, 9)!
  expect(advanced[1]).toEqual({ title: 'b', status: 'in_progress', startedAt: 2, endedAt: 5 })
  expect(advanced[2]?.status).toBe('in_progress')
  const restarted = applyPlan2(steps, 'mcp__ccd_turn__update_plan', { start: 2 }, 9)!
  expect(restarted[1]?.endedAt).toBeUndefined()
})

test('withContext: no reading at all keeps the figure shown', () => {
  const s = snapOf({})
  const before = { ...s, usage: { ...s.usage, contextPct: 62, contextTokens: 124000, contextWindow: 200000 } }
  expect(withContext(before, undefined, undefined, undefined).contextPct).toBe(62)
})

test('callKey: a connector call is told apart by what it was asked for', () => {
  const a = describeCall('mcp__Claude_Browser__navigate', { url: 'https://a.example' }, '/repo').key
  const b = describeCall('mcp__Claude_Browser__navigate', { url: 'https://b.example' }, '/repo').key
  expect(a).not.toBe(b)
  expect(describeCall('mcp__x__ping', {}, '/repo').key).toBe('mcp__x__ping')
})

test("isMachine and messageTitle: the person's message after the app's leading reminders is theirs", () => {
  // A chat with no folder: the app's note, then what the person typed (seen 24 Dec 2026).
  const noFolder = '<system-reminder>\nThe user started this session without choosing a project folder, so …\n</system-reminder>\nwhat are the top 20 cool things people have done with AI?'
  expect(isMachine(noFolder)).toBe(false)
  expect(messageTitle(noFolder)).toBe('what are the top 20 cool things people have done with AI?')
  const twoNotes = '<system-reminder>\nThe user started your suggested background task task_1\n</system-reminder>\n<system-reminder>\nmore\n</system-reminder>\nsounds good. do it'
  expect(isMachine(twoNotes)).toBe(false)
  expect(messageTitle(twoNotes)).toBe('sounds good. do it')
  // Text the person pasted after a note is theirs too.
  expect(isMachine('<system-reminder>\nnote\n</system-reminder>\n<pasted_content id="1">log</pasted_content>')).toBe(false)
  // The app's own: reminders alone, or followed by another tag of the app's.
  expect(isMachine('<system-reminder>\nThe session "X" you started (local_1) finished a turn.\n</system-reminder>')).toBe(true)
  expect(isMachine('<system-reminder>\nnote\n</system-reminder>\n<side-sessions-event>None</side-sessions-event>')).toBe(true)
  expect(isMachine('<system-reminder>\nnote\n</system-reminder>\n<task-notification><task-id>b1</task-id></task-notification>')).toBe(true)
  expect(isMachine('<task-notification><task-id>b1</task-id></task-notification>')).toBe(true)
})

// "It did like a spinning indicator the first time I clicked it": an arrow that had just
// changed was built once by each of two drawings that overlapped (a busy PC), and the app
// only answers the newer one's, so a click on the one on screen did nothing.
test('drawings that overlap share a button both of them are first to need', () => {
  const keeper = makeKeeper<object>()
  const build = () => ({})
  const first = keeper('pane')
  const shut = first.keep(['sec', 'files', false], build)
  first.done()
  // The section opens; a second drawing starts before the first has finished.
  const a = keeper('pane')
  const b = keeper('pane')
  const open = a.keep(['sec', 'files', true], build)
  expect(b.keep(['sec', 'files', true], build)).toBe(open)
  expect(open).not.toBe(shut)
  // Whichever finishes last, the next drawing still has the same one.
  b.done()
  a.done()
  const c = keeper('pane')
  expect(c.keep(['sec', 'files', true], build)).toBe(open)
  c.done()
  // One no longer drawn is let go, and another site has its own.
  expect(keeper('pane').keep(['sec', 'files', false], build)).not.toBe(shut)
  expect(keeper('band').keep(['sec', 'files', true], build)).not.toBe(open)
})

test('an older drawing that finishes late does not let go of a newer one\'s buttons', () => {
  const keeper = makeKeeper<object>()
  const build = () => ({})
  const older = keeper('pane')
  const newer = keeper('pane')
  const kept = newer.keep(['new'], build)
  newer.done()
  older.keep(['old'], build)
  older.done()
  expect(keeper('pane').keep(['new'], build)).toBe(kept)
})
