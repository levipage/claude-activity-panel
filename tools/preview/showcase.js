// README pictures, drawn at 2x (1180 px = the 664 px pane's 73 columns) so they stay sharp:
//   node D:/Claude/Skills/skills/mod-lessons/mod-preview/preview.js tools/preview/showcase.js 1180 [view ...]
// Pictures go to tools/preview/out/ (git-ignored); copy the chosen ones to docs/screenshots/.
//   multi    a task mid-way: an approval waiting, the plan, agents, verification
//   done     a finished task: what it used, its checks, its files
//   actions  the demo task with every action listed (plan, agents and checks folded)
//   recent   no task running: Recent tasks with one opened
//   band     the status bar above the message box
//   devices  the progress task with a skill, a connector and three devices: Tools & devices opened
'use strict'
const base = require('./config.js')

// The clock moved to the afternoon (local time) so times read like a working day.
const T0 = 1_800_000_000_000 + 7 * 3600_000
const min = m => T0 - m * 60_000
// Recent tasks, newest first, as a real history saves them.
const RECENT = [
  { title: 'Add dark mode to the settings page', startedAt: min(38), endedAt: min(26.5) + 47_000, files: 7, agents: 3, tokens: 212_000, unresolved: 0, fixed: 1, used: [], limitPct: 6, limitKind: 'five_hour', model: 'claude-opus-5-5', effort: 'high', chat: 'chat-1', fileNames: ['settings/Theme.tsx', 'settings/index.tsx', 'styles/tokens.css'], checks: [{ kind: 'Tests', ok: true }, { kind: 'Lint', ok: true }, { kind: 'Build', ok: true }], helpers: '2 Explore, Reviewer', skills: ['code-review'] },
  { title: 'Why is the checkout page slow on mobile?', startedAt: min(55), endedAt: min(49) - 23_000, files: 0, agents: 2, tokens: 64_000, unresolved: 0, fixed: 0, used: [], limitPct: 2, limitKind: 'five_hour', model: 'claude-opus-5-5', effort: 'high', chat: 'chat-1', helpers: 'Explore', connectors: ['Browser'] },
  { title: 'Fix the flaky upload test', startedAt: min(80), endedAt: min(71) + 12_000, files: 2, agents: 1, tokens: 48_000, unresolved: 0, fixed: 2, used: [], limitPct: 1, limitKind: 'five_hour', model: 'claude-sonnet-5-5', chat: 'chat-1', fileNames: ['upload/queue.ts', 'tests/upload.test.ts'], checks: [{ kind: 'Tests', ok: true }] },
  { title: 'Bump React to 20 and fix what breaks', startedAt: min(140), endedAt: min(112) - 41_000, files: 23, agents: 4, tokens: 388_000, unresolved: 0, fixed: 5, used: [], limitPct: 9, limitKind: 'five_hour', model: 'claude-opus-5-5', effort: 'max', chat: 'chat-1', fileNames: ['app/root.tsx', 'hooks/useForm.ts', 'package.json'], checks: [{ kind: 'Tests', ok: true }, { kind: 'Type check', ok: true }, { kind: 'Lint', ok: false }], helpers: '3 Explore, Reviewer' },
  { title: 'Write the release notes for 2.4', startedAt: min(170), endedAt: min(166) + 18_000, files: 1, agents: 1, tokens: 9_400, unresolved: 0, fixed: 0, used: [], limitPct: 0.4, limitKind: 'five_hour', model: 'claude-sonnet-5-5', chat: 'chat-1', fileNames: ['docs/CHANGELOG.md'] },
  { title: 'Add rate limiting to the public API', startedAt: min(230), endedAt: min(204) - 9_000, files: 6, agents: 2, tokens: 141_000, unresolved: 0, fixed: 1, used: [], limitPct: 4, limitKind: 'five_hour', model: 'claude-opus-5-5', effort: 'high', chat: 'chat-1', fileNames: ['api/limits.ts', 'api/middleware.ts', 'api/config.ts'], checks: [{ kind: 'Tests', ok: true }, { kind: 'Build', ok: true }], helpers: 'Explore' },
]

// A real task played as the engine sends it: "Add a CSV export to the reports page".
// Its plan, an Explore helper, edits with real line counts, a test run that fails and is
// fixed, lint and build, and each request's tokens. `stop` ends it early: 'mid' leaves it
// working on the Export button (the progress picture), 'checks' just after lint (the All
// actions picture); 'end' finishes it (done).
const SCENE = `
    const g: any = globalThis
    const wait = (s: number) => { clock += s * 1000 }
    const lines = (n: number) => Array.from({ length: n }, (_, i) => 'line ' + i).join('\\n')
    const step = async (n: number, input: number, output: number, agentId?: string) => {
      const st = ($ as any).turn.step({ turnId: agentId ? 'a1' : 't1', index: n, model: agentId ? 'claude-haiku-5-5' : 'claude-opus-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) })
      g.__usage = { input_tokens: input, output_tokens: output, cache_read_input_tokens: input * 6, cache_creation_input_tokens: 0 }
      for await (const _ of st) void _
    }
    const todo = (done: number) => ['Find how reports are built', 'Add the export endpoint', 'Add the Export button', 'Test, lint and build'].map((content, i) => ({ content, status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending' }))
    const plan = (done: number, id: string) => $.tool.call({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: id, items: todo(done) } as never)
    const call = (x: any) => $.tool.call(x as never)
    g.__five = 37
    await $.turn.start({ text: 'Add a CSV export to the reports page', turnId: 't1' } as never)
    await step(0, 9000, 1400)
    await plan(0, 'p0')
    wait(4); await call({ tool: 'Grep', pattern: 'buildReport', tool_use_id: 'g1' })
    wait(3); await call({ tool: 'Read', file_path: '/repo/api/reports/query.ts', tool_use_id: 'r1' })
    // An Explore helper maps the report queries.
    g.__agents = [{ id: 'ex1', description: 'Map the report queries', type: 'Explore', status: 'running', taskStatus: 'running', kind: 'local_agent', label: 'Explore', startTime: clock, cwd: '/repo', tokenCount: 0, tokenSamples: [], hasRow: true }]
    wait(2); await call({ tool: 'Agent', description: 'Map the report queries', subagent_type: 'Explore', prompt: 'x', tool_use_id: 's1' })
    await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Map the report queries', subagentType: 'Explore', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
    await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ex1' } as never)
    await step(0, 14000, 2100, 'ex1')
    wait(48); await step(1, 11000, 1800, 'ex1')
    g.__agents = [{ ...g.__agents[0], status: 'completed', taskStatus: 'completed', endTime: clock, tokenCount: 29000 }]
    await $.turn.complete({ answer: 'Each report is built in api/reports/query.ts and returns typed rows.', turnId: 'a1', agentId: 'ex1', reason: 'answer', durationMs: 1, isAborted: false } as never)
    await settle()
    await step(1, 12000, 2600)
    await plan(1, 'p1')
    wait(20); await call({ tool: 'Write', file_path: '/repo/api/reports/export.ts', content: lines(64), tool_use_id: 'w1' })
    wait(9); await call({ tool: 'Edit', file_path: '/repo/api/reports/routes.ts', old_string: lines(2), new_string: lines(9), tool_use_id: 'e1' })
    await step(2, 10000, 3100)
    await plan(2, 'p2')
    wait(25); await call({ tool: 'Write', file_path: '/repo/web/reports/ExportButton.tsx', content: lines(38), tool_use_id: 'w2' })
    wait(8); await call({ tool: 'Edit', file_path: '/repo/web/reports/ReportsPage.tsx', old_string: lines(3), new_string: lines(7), tool_use_id: 'e2' })
    if (stop !== 'mid') {
    wait(6); await call({ tool: 'Write', file_path: '/repo/tests/reports-export.test.ts', content: lines(52), tool_use_id: 'w3' })
    await step(3, 9000, 2200)
    await plan(3, 'p3')
    wait(4); await call({ tool: 'Bash', command: 'npm test -- reports', tool_use_id: 'b1' })
    wait(14); await call({ tool: 'Edit', file_path: '/repo/api/reports/export.ts', old_string: lines(2), new_string: lines(4), tool_use_id: 'e3' })
    wait(5); await call({ tool: 'Bash', command: 'npm test -- reports', tool_use_id: 'b2' })
    wait(21); await call({ tool: 'Bash', command: 'npm run lint', tool_use_id: 'b3' })
    await step(4, 8000, 900)
    g.__five = 40
    if (stop === 'end') {
      wait(9); await call({ tool: 'Bash', command: 'npm run build', tool_use_id: 'b4' })
      wait(31); await plan(4, 'p4')
      await step(5, 7000, 1600)
      await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
    }
    }
`
// The devices picture: adb's list as track-devices writes it (a length, then the list),
// a skill and a connector used, then a screenshot of the TV and an install on the phone.
const DEVICE_LIST = [
  '192.168.1.20:5555      device product:husky model:Pixel_11 device:husky transport_id:3',
  '192.168.1.31:5555      device product:sabrina model:Chromecast device:sabrina transport_id:4',
  'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
].join('\n') + '\n'
const DEVICES_SCENE = `
    if (view === 'devices') {
      wait(2); await call({ tool: 'Skill', skill: 'android-tv-testing', tool_use_id: 'k1' }); await call({ tool: 'mcp__claude-in-chrome__navigate', url: 'http://localhost:5173', tool_use_id: 'k2' })
      wait(3); await call({ tool: 'Bash', command: 'adb -s 192.168.1.31:5555 shell screencap -p /sdcard/tv.png', tool_use_id: 'd1' })
      await settle()
      wait(130); void call({ tool: 'Bash', command: 'adb -s 192.168.1.20:5555 install -r app/build/app-debug.apk', tool_use_id: 'd2' })
      wait(12); await settle()
    }
`
// Each call's output and how long it takes, by call id (the first test run fails, the
// second passes). Calls not listed take a second or two.
const OUTPUTS = {
  g1: { ms: 1_000 },
  r1: { ms: 1_000 },
  w1: { ms: 2_000 },
  e1: { ms: 1_000 },
  w2: { ms: 2_000 },
  e2: { ms: 1_000 },
  w3: { ms: 2_000 },
  b1: { text: 'FAIL tests/reports-export.test.ts > quotes fields with commas\\nTests  1 failed | 47 passed (48)', isError: true, ms: 11_000 },
  e3: { ms: 1_000 },
  b2: { text: 'Tests  48 passed (48)', ms: 12_000 },
  b3: { text: '', ms: 6_000 },
  b4: { text: 'built in 7.9s', ms: 9_000 },
  d1: { ms: 2_000 },
  d2: { hang: true, ms: 0 },
}
// Fixed reset times: a reset time that moves reads as a window that reset mid-task.
const FIVE_RESET = new Date(T0 + 2 * 3600_000 + 14 * 60_000).toISOString()
const WEEK_RESET = new Date(T0 + 3 * 86400_000 + 12 * 3600_000).toISOString()

module.exports = {
  ...base,
  zoom: 2,
  views: { multi: 'Pane', shipped: 'Pane', progress: 'Pane', working: 'Pane', recent: 'Pane', band: 'AbovePrompt', devices: 'Pane' },
  testSource: args =>
    base
      .testSource(args)
      .replace('let clock = 1_800_000_000_000', 'let clock = ' + T0)
      // Reset times as the engine gives them (ISO strings), so the footer shows "Resets in".
      .replace(
        /on\('session\.usage'.*\n/,
        `on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000, percent: 14, tokens: 138000 }, rateLimits: [{ kind: 'five_hour', percentUsed: (globalThis as any).__five ?? 40, resetsAt: '${FIVE_RESET}' }, { kind: 'seven_day', percentUsed: 35, resetsAt: '${WEEK_RESET}' }] } }))\n`,
      )
      .replace("on('agent.list', () => ({ value: [] }))", "on('agent.list', () => ({ value: (globalThis as any).__agents ?? [] }))\n  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ex1' }))\n  on('turn.step', async function* (_: unknown, e: any) { return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: (globalThis as any).__usage } })")
      .replace(
        /on\('tool\.call'.*\n/,
        // The time passes inside the call (after the panel has noted its start).
        `on('tool.call', async (_: unknown, x: any) => { const o = (${JSON.stringify(OUTPUTS)} as any)[x.tool_use_id ?? '']; if (!o) return { result: {} }; if (o.hang) await new Promise(() => {}); await new Promise(r => (globalThis as any).setTimeout(r, 5)); clock += o.ms; return { result: {}, ...(o.text !== undefined ? { text: o.text } : {}), ...(o.isError ? { isError: true } : {}) } })\n`,
      )
      .replace(/(\n\s*)await settle\(\)\n(\s*)const ui/, `$1if (view === 'shipped' || view === 'working' || view === 'progress' || view === 'devices') { const stop = view === 'shipped' ? 'end' : view === 'progress' || view === 'devices' ? 'mid' : 'checks'\n${SCENE}\n${DEVICES_SCENE}\n    }$1await settle()\n$2const ui`)
      // adb's server shows as running in the devices view only (elsewhere there's no adb),
      // and adb answers its version (the panel finds it); git still fails, as in config.js.
      .replace("on('process.run', () => ({ value: { exitCode: 1, stdout: '',", "on('process.run', (_: unknown, e: any) => ({ value: { exitCode: /version|Get-Process/.test(JSON.stringify(e)) ? 0 : 1, stdout: JSON.stringify(e).includes('Get-Process') && (globalThis as any).__adb ? 'running:' : '',")
      .replace("on('classic.PostToolUse', () => ({}))", `on('classic.PostToolUse', () => ({}))\n  on('classic.UserPromptSubmit', () => ({}))\n  on('session.id', () => ({ value: 'chat-1' }))\n  on('process.spawn', async function* () { const l = ${JSON.stringify(DEVICE_LIST)}; yield { stream: 'stdout', text: l.length.toString(16).padStart(4, '0') + l }; return { code: 0 } })`)
      .replace("on('store.get', () => ({ value: undefined }))", `on('store.get', (_: unknown, e: any) => ({ value: (typeof e === 'string' ? e : e?.key) === 'recent' ? ${JSON.stringify(RECENT)} : undefined }))`)
      // The footer's effort and mode, as a real session reports them (not when idle: with
      // no task the footer has no model, and "high · auto mode" alone reads oddly).
      .replace(
        "await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true } as never)",
        "await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true } as never)\n    ;(globalThis as any).__adb = view === 'devices'\n    if (view !== 'recent') await ($ as any).classic.UserPromptSubmit({ prompt: 'x', permission_mode: 'auto', effort: { level: 'high' } })",
      )
      .replace(
        "if (view !== 'idle' && view !== 'band') await $.command.run({ command: 'activity-demo', args: view === 'multi' ? '' : view } as never)",
        "if (view === 'multi') await $.command.run({ command: 'activity-demo', args: '' } as never)",
      )
      .replace(
        'console.log(',
        `if (view === 'working') for (const k of ['sec-plan', 'sec-actions']) await ui.press({ key: k } as never)
    if (view === 'shipped') await ui.press({ key: 'sec-verification' } as never)
    if (view === 'devices') await ui.press({ key: 'sec-skills' } as never)
    if (view === 'recent') { await ui.press({ key: 'sec-recent' } as never); await ui.press({ key: 'rt-${RECENT[0].startedAt}' } as never) }
    console.log(`,
      ),
}
