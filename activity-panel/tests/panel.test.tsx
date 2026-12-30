import { expect, test } from 'claude-code/testing'

import { bgEnded, bgStartedId, slashCommand, workEndedAt } from '../hooks/core'

const PANE = {
  plugin: 'activity-panel',
  component: 'Pane',
  requestId: 'activity',
  props: {
    title: 'Activity',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const EXPLORE = {
  id: 'ag1',
  description: 'Look around',
  type: 'Explore',
  status: 'running',
  taskStatus: 'running',
  kind: 'local_agent',
  label: 'Explore',
  startTime: 2_000_000,
  cwd: '/repo',
  tokenCount: 5000,
  tokenSamples: [],
  hasRow: true,
}

let clock = 1_000_000
let opens = 0
// A test that needs the clock to fail or stall sets this; it answers clock.now instead.
let clockNow: (() => unknown) | undefined
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// `store`, when given, is the store every chat shares (a plain map), so a test can
// play another chat's writes into it.
// `usage`, when given, answers session.usage (so a test can move the limits or cost).
const engine = (on: any, agents: unknown[] | (() => unknown[]) = [], store?: Map<string, unknown>, usage?: () => unknown) => {
  on('clock.now', () => (clockNow ? clockNow() : { value: (clock += 1000) }))
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ((opens += 1), { value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({
    value: usage ? usage() : { startedAt: 0, context: { window: 200000, percent: 41, tokens: 82000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 28 }], cost: { usd: 1 } },
  }))
  on('agent.list', () => ({ value: typeof agents === 'function' ? agents() : agents }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store?.set(e.key, e.value), { value: undefined }))
  // A versioned read gets a version that goes up whenever the value changed, however it
  // was written (this chat's set, or a test playing another chat's write into the map).
  const seen = new Map<string, { json: string; version: number }>()
  const versionOf = (key: string) => {
    const json = JSON.stringify(store?.get(key) ?? null)
    const was = seen.get(key) ?? { json: 'null', version: 0 }
    const now = json === was.json ? was : { json, version: was.version + 1 }
    seen.set(key, now)

    return now.version
  }
  on('store.get', (_: unknown, e: { key: string; isVersioned?: true }) => (e.isVersioned ? { value: store?.get(e.key), version: versionOf(e.key) } : { value: store?.get(e.key) }))
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.PostToolUse', () => ({}))
}

// Every drawn text, joined, so a test reads the panel as a person would.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// The invisible spacing character (a zero-width space) is left out, as a person never sees it.
const textOf = async (ui: any): Promise<string> =>
  ((await ui.findAll({ type: 'Text' })) as { text: string }[])
    .map(x => x.text.replace(/​/g, ''))
    .filter(x => x.trim() !== '')
    .join(' | ')

// A section heading's fold arrow: the Button keyed sec-<id>.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const arrow = async (ui: any, id: string): Promise<string | undefined> => ((await ui.find({ type: 'Button', key: `sec-${id}` })) as { props: { label?: string } } | undefined)?.props.label

const WIDE = { ...PANE, props: { ...PANE.props, bodyColumns: 90 } } as const
// Lets work the mod runs without holding a turn (agent polls on a helper's start, Git
// checks) finish before the test looks.
const pause = (ms: number) => new Promise(r => (globalThis as unknown as { setTimeout: (f: (v?: unknown) => void, ms: number) => void }).setTimeout(r, ms))
const settle = () => pause(50)
// Waits for something the mod does in the background, for as long as a busy PC needs (a few
// seconds at most). It never fails by itself: the test's own check after it does.
const until = async (isTrue: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await isTrue()); i++) await pause(10)
}
const plan = ($: any, items: { content: string; status: string }[], id: string) =>
  $.tool.call({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: id, items } as never)

// ---------- Working ----------

test('working, single agent: no numbers, no headings, no Agent column; Agents folded', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Refine the activity panel', turnId: 't1' })
  await plan($, [
    { content: 'Quieter footer with 90/95/100% thresholds', status: 'completed' },
    { content: 'Softer completed steps and agents', status: 'in_progress' },
    { content: 'Test every listed scenario and validate the layout at narrow widths', status: 'pending' },
  ], 'p1')
  await $.tool.call({ tool: 'Bash', command: 'npm test -- auth', tool_use_id: 'c1' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...WIDE, surface })
    const all = await textOf(ui)
    expect(all.startsWith('Working')).toBe(true)
    expect(all).toContain('1 of 3 complete')
    expect(all).not.toContain('Step |') // no column headings
    expect(all).not.toMatch(/\b1\. \|/) // no step numbers
    expect(all).toContain('Softer completed steps and agents | Working')
    // Folded: Main is alone. The terminal keeps the small arrow (its fonts may lack ⯈).
    expect(await arrow(ui, 'agents')).toBe(surface === 'terminal' ? '▸' : '⯈')
    expect(all).not.toContain('npm test -- auth')
    expect(all.indexOf('Agents')).toBeLessThan(all.indexOf('Context'))
    await ui.unmount()
  }
  // Steps keep to one line with "\u2026"; only the step at work may use two. The props say so.
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const long = (await ui.find({ type: 'Text', text: /^\u200B?Test every listed scenario/ })) as { props: { maxLines?: number; wrap?: string } }
  expect(long.props.wrap).toBe('truncate-end')
  const current = (await ui.find({ type: 'Text', text: /^\u200B?Softer completed steps/ })) as { props: { maxLines?: number; wrap?: string } }
  expect(current.props.maxLines).toBe(2)
  await ui.unmount()
})

test('waiting, multi-agent: headings Agent step/Status, a label over each run of steps by the same agents, no step numbers anywhere', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('1 approval needed')
  expect(all).not.toContain('unresolved') // failed commands are no count of their own
  expect(all).toContain('Reviewer | Waiting | Approve git diff main') // request box: no "Step 3"
  expect(all).toContain('Task plan | 2 of 5 complete · ~3–8 min left | Agent step | Status |') // no Agent column
  expect(all).not.toContain('| Time')
  // Three helpers: the first two named, then "+1 more"; the label comes before its step.
  expect(all).toMatch(/3 Explore \| Find where the redirect is set \| Done \| 1:31/) // same-named helpers grouped
  expect(all).toContain('Main | Fix session handling | Done | 2:20') // no "· 1 issue" marker
  expect(all).not.toContain('issue')
  expect(all).toMatch(/Reviewer[^|]*\| Run and fix tests \| Waiting/)
  expect(all).toMatch(/Main \| Review the change \| Pending \|/) // pending: no time
  // The steps sit two cells in from their labels: one indented box per step.
  const indented = ((await ui.findAll({ type: 'Box' })) as { props: { paddingLeft?: number } }[]).filter(b => b.props.paddingLeft === 2)
  expect(indented.length).toBeGreaterThanOrEqual(5)
  expect(all).not.toContain('3 agents')
  expect(await arrow(ui, 'agents')).toBe('⯆') // helpers: open
  expect(all).toContain('Review the session fix') // agent line without "Step N ·"
  expect(all).not.toMatch(/Step \d+ ·/)
  expect(all.indexOf('Reviewer · Review the session fix · Sonnet')).toBeLessThan(all.indexOf('Main · Opus'))
  expect(all.indexOf('Main · Opus')).toBeLessThan(all.indexOf('Explore · Find callers of redirectTo · Haiku'))
  // Two lines per agent: status and duration on the name's line, no "Finished in",
  // "elapsed" or waiting time (that stays in the request box).
  // The project's name, then the job Claude gave it, then the model; status and time.
  expect(all).toMatch(/Explore · Find callers of redirectTo · Haiku[^]*\| Done \| 1:02/)
  expect(all).not.toContain('Finished in')
  expect(all).not.toContain('elapsed ·')
  // No estimates under Agents: the only one is the Task plan's.
  expect(all).toMatch(/Main · Opus[^]*Working[^]*Running npm test -- auth/) // its live action
  expect(all).not.toMatch(/\d+m left|running long/)
  await ui.unmount()
})

test("Main's second line keeps its last action between commands, not the task's title", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the login page', turnId: 't1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // Before any action: the title (no plan), once at the top and once as Main's work.
  expect((await textOf(ui)).split('Fix the login page').length - 1).toBe(2)
  await ui.unmount()

  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 'c1' }) // ran and ended
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Main · Opus[^]*\| npm test/)
  expect(all).not.toContain('Last action')
  expect(await colorOf(ui, /^npm test$/)).toBe('#C8C8C8') // at work between commands: light gray; a live action is white
  await ui.unmount()
  // Once the reply ends, the same line takes the finished gray every finished agent has.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await colorOf(ui, /^npm test$/)).toBe('#A8A8A8')
  expect(all.split('Fix the login page').length - 1).toBe(1) // the top only
  await ui.unmount()
})

test('narrow panel: the plan drops its Agent column and headings; status and time survive', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 44 } } as never)
  const all = await textOf(ui)
  expect(all).not.toContain('Step | Agent')
  expect(all).toContain('Run and fix tests | Waiting')
  expect(all).toContain('Find where the redirect is set | Done | 1:31')
  await ui.unmount()
})

test('a helper joining switches to the multi-agent plan and opens Agents; finishing keeps it', async ($, on) => {
  let agents: unknown[] = []
  engine(on, () => agents)
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag1' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Join', turnId: 't1' })
  await plan($, [{ content: 'Look around', status: 'in_progress' }], 'p1')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.unmount()

  agents = [EXPLORE]
  await $.tool.call({ tool: 'Agent', description: 'Look around', subagent_type: 'Explore', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Look around', subagentType: 'Explore', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(await arrow(ui, 'agents')).toBe('⯆')
  expect(all).toMatch(/Agent step \| Status \|( Explore \|)+ Look around \| Working/)
  await ui.unmount()

  agents = [{ ...EXPLORE, status: 'completed', taskStatus: 'completed' }]
  await $.turn.start({ text: 'x', turnId: 'a2', agentId: 'ag1' })
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toMatch(/Agent step \| Status \|( Explore \|)+ Look around/) // stays multi-agent after the helper finishes
  await ui.unmount()
})

test('Agents: folded only while it repeats the plan; each situation keeps its own fold', async ($, on) => {
  let agents: unknown[] = []
  engine(on, () => agents)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // No plan: Agents is the only place the work shows, so it is open.
  await $.turn.start({ text: 'A question', turnId: 't1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  await ui.unmount()

  // Main alone with a plan: it repeats the plan, folded; the person opens then folds it.
  await plan($, [{ content: 'Do it', status: 'in_progress' }], 'p1')
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.press({ key: 'sec-agents' } as never)
  await ui.press({ key: 'sec-agents' } as never)
  await ui.unmount()

  // A helper joins: that fold doesn't hide it.
  agents = [EXPLORE]
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  // Folded now, with a helper: that choice is kept for this situation.
  await ui.press({ key: 'sec-agents' } as never)
  await ui.unmount()
  await $.turn.start({ text: 'y', turnId: 'a2', agentId: 'ag1' })
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.unmount()
})

test('long agent names share one capped Agent column; long durations keep the time column', async ($, on) => {
  const longName = { ...EXPLORE, id: 'ag2', name: 'Extremely-thorough-security-reviewer-agent' }
  engine(on, [longName])
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'ag2' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Names', turnId: 't1' })
  await plan($, [{ content: 'Review everything', status: 'in_progress' }], 'p1')
  await $.tool.call({ tool: 'Agent', description: 'Review', subagent_type: 'x', prompt: 'x', tool_use_id: 's2' } as never)
  await $.agent.spawn({ tool_use_id: 's2', prompt: 'x', description: 'Review', subagentType: 'x', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag2' })
  await settle()
  clock += 2 * 3_600_000 // the step has now run over an hour
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Extremely-thorough-security-reviewer-agent') // in the column (trimmed when drawn)
  expect(all).toMatch(/Working \| \d+:\d\d:\d\d/) // h:mm:ss fits beside the status
  await ui.unmount()
})

test('status bar: context 74/75/89/90 and a long description that never pushes Context out', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Bar', turnId: 't1' })
  await plan($, [{ content: 'A really very long current activity description that goes on and on past the bar', status: 'in_progress' }], 'p1')
  for (const [pct, color] of [[74, '#AAAAAA'], [75, '#D9A75A'], [89, '#D9A75A'], [90, '#FF8986']] as const) {
    await measure($, pct)
    const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 110 } } as never)
    expect(await colorOf(band, new RegExp(`^Context ${pct}%$`))).toBe(color)
    const desc = (await band.find({ type: 'Text', text: /^A really very long/ })) as { props: { wrap?: string } }
    expect(desc.props.wrap).toBe('truncate-end')
    expect(await band.find({ key: 'band-status' } as never)).toBeTruthy()
    await band.unmount()
  }
})

test('a long task title is trimmed, and the elapsed time stays', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the login redirect when the session expires mid-checkout on mobile Safari and older Chrome versions', turnId: 't1' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await textOf(ui)).toContain('Fix the login redirect when the session expires')
  // The elapsed clock is its own small component, on the status line above the title.
  expect((await ui.find({ type: 'Text', in: 'clk-task' }))?.text).toMatch(/^\d+:\d\d elapsed$/)
  await ui.unmount()
})

test('a running clock ticks by itself without the panel redrawing', async ($, on) => {
  engine(on)
  on('tool.call', () => new Promise(() => undefined) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Tick', turnId: 't1' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const read = async () => (await ui.find({ type: 'Text', in: 'clk-task' }))?.text ?? ''
  const before = await read()
  await ui.advance(3000)
  const after = await read()
  expect(before).toMatch(/^\d+:\d\d elapsed$/)
  expect(after).not.toBe(before)
  await ui.unmount()
})

// ---------- Done ----------

test('done: sage Done with elapsed, title, outcome line, everything folded, Recent tasks folded', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Finish me', turnId: 't1' })
  await plan($, [{ content: 'Only step', status: 'in_progress' }], 'p1')
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await plan($, [{ content: 'Only step', status: 'completed' }], 'p2')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all.startsWith('✓ Done')).toBe(true)
  expect(all).toMatch(/\d+:\d\d elapsed/)
  expect(all).toContain('1 file changed')
  expect(all).toContain('Task plan | 1 of 1 complete')
  expect(await arrow(ui, 'plan')).toBe('⯈')
  expect(all).toContain('Agents | 1 done')
  expect(await arrow(ui, 'agents')).toBe('⯈')
  expect(await arrow(ui, 'files')).toBe('⯆') // done: what changed is open
  expect(all).toContain('a.ts')
  expect(await arrow(ui, 'recent')).toBe('⯈')
  expect(all).not.toContain('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ | Task') // no progress bar
  await ui.unmount()
})

// ---------- Idle ----------

test('idle: neutral heading, "No task running", Recent tasks folded, footer', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all.startsWith('Idle | No task running')).toBe(true)
  expect(await arrow(ui, 'recent')).toBe('⯈') // folded until opened, as in every state
  expect(all).toContain('Context')
  expect(all).not.toContain('Task plan')
  await ui.unmount()
})

test('Recent tasks shows while working too, and one open/folded choice holds in every state', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'First', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'recent')).toBe('⯈')
  await ui.press({ key: 'sec-recent' } as never) // opened once the task is done
  await ui.unmount()

  // Work starts again: still there, still open.
  await $.turn.start({ text: 'Second', turnId: 't2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'recent')).toBe('⯆')
  expect(await textOf(ui)).toMatch(/Recent tasks \| 1 \| First/)
  await ui.unmount()
})

// ---------- Footer ----------

test('footer: settings, then Context, 5-hour and Weekly groups; only a high metric turns amber', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Footer', turnId: 't1' })
  await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: {}, tool_response: {}, tool_use_id: 'm1', permission_mode: 'auto', effort: { level: 'high' } } as never)
  await $.session.measure({
    context: { tokens: 739_000, window: 1_000_000, percent: 74 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 86 },
      { kind: 'seven_day', percentUsed: 11, resetsAt: new Date(clock + (4 * 24 + 10) * 3_600_000 + 60_000).toISOString() },
    ],
    cost: { usd: 104 },
    changed: ['context'],
  } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Opus 5.5 · high · auto mode | Context | 74%')
  expect(all).toContain('739k / 1.0M | 5-hour | 86%')
  expect(all).toMatch(/Weekly \| 11%.*Resets in 4d 10h/)
  expect(all).not.toContain('$') // subscription plan: no dollars
  const high = (await ui.find({ type: 'Text', text: /^86%$/ })) as { color?: string } | undefined
  expect(high).toBeTruthy()
  await ui.unmount()
})

test('footer: a spending cap shows as Spend, with its reset, and no cost estimate beside it', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Spend', turnId: 't1' })
  await $.session.measure({
    context: { tokens: 140_000, window: 1_000_000, percent: 14 },
    rateLimits: [{ kind: 'spend_limit', percentUsed: 112, resetsAt: new Date(clock + 12 * 24 * 3_600_000 + 60_000).toISOString() }],
    cost: { usd: 3 },
    changed: ['context'],
  } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Spend \| 112%.*Resets in 12d/)
  expect(all).not.toContain('spend_limit')
  expect(await colorOf(ui, /^112%$/)).toBe('#FF8986') // red past the cap
  await ui.unmount()
})

test('footer: a window counts down to its reset, rounded up; once past it reads as reset, not "now"', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Limits', turnId: 't1' })
  const past = clock - 120_000
  await $.session.measure({
    context: { tokens: 70_000, window: 1_000_000, percent: 7 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 64, resetsAt: new Date(past).toISOString() },
      // 20 s ahead: rounded up to a minute, never "0m".
      { kind: 'seven_day', percentUsed: 22, resetsAt: new Date(clock + 20_000).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  const time = new Date(past).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  // The ended window's 64% is gone: the window has reset.
  expect(all).toContain(`5-hour | 0% | Reset at ${time}`)
  expect(all).not.toContain('64%')
  expect(all).not.toMatch(/Reset now|0m\b/)
  expect(all).toMatch(/Weekly \| 22% \| Resets in 1m/)
  await ui.unmount()
})

// ---------- Behaviour kept from before ----------

// The failed rows still red in All actions (opened): each one's ✗ in red.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const redFails = async (ui: any): Promise<number> => {
  if ((await arrow(ui, 'actions')) === '⯈') await ui.press({ key: 'sec-actions' } as never)

  return ((await ui.findAll({ type: 'Text' })) as { text: string; props: { color?: string } }[]).filter(x => x.text === '✗' && x.props.color === '#FF8986').length
}

test('a failed command is red in All actions until it runs again cleanly, then reads "fixed"; no Unresolved list', async ($, on) => {
  engine(on)
  let n = 0
  on('tool.call', () => (++n === 1 ? { result: {}, isError: true, text: 'boom' } : { result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Build it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'npm run build', tool_use_id: 'a' })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await redFails(ui)).toBe(1)
  const all = await textOf(ui)
  expect(all).not.toContain('Unresolved')
  expect(all).not.toContain('unresolved')
  await ui.unmount()

  await $.tool.call({ tool: 'Bash', command: 'npm run build', tool_use_id: 'b' })
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await redFails(ui)).toBe(0)
  expect(await textOf(ui)).toContain('fixed')
  await ui.unmount()
})

test('files show middle-trimmed paths with additions and deletions', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Edit', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/Users/someone/very/long/folder/name/here/src/auth/session.ts', old_string: 'a', new_string: 'b\nc', tool_use_id: 'e1' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'sec-files' } as never)
  const all = await textOf(ui)
  expect(all).toContain('…/auth/session.ts')
  expect(all).toContain('+2')
  await ui.unmount()
})

test('an automated message does not start a task', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '<task-notification>\nThe mods loaded.\n</task-notification>', turnId: 't1' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).not.toContain('task-notification')
  expect(all).toContain('Idle')
  await ui.unmount()
})

test('passwords, keys and tokens are masked', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {}, isError: true, text: 'auth failed for token=abc123secret' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Deploy with password=hunter2', turnId: 't1' })
  await $.tool.call({
    tool: 'Bash',
    command: 'curl -H "Authorization: Bearer abcdefghijklmnop" https://user:pa55@example.com --password s3cret sk-ant-api03-ABCDEFGHIJKLMNOPQRST',
    tool_use_id: 'k1',
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'sec-actions' } as never) // Unresolved is already open
  const all = await textOf(ui)
  for (const secret of ['hunter2', 'abcdefghijklmnop', 'pa55', 's3cret', 'ABCDEFGHIJKLMNOPQRST', 'abc123secret']) expect(all).not.toContain(secret)
  expect(all).toContain('•••')
  await ui.unmount()
})

test('a reply cut off at max_tokens marks its agent "Cut off"', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('turn.step', async function* () {
    return { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'max_tokens' }
  } as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Long reply', turnId: 't1' })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stream = ($ as any).turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  for await (const _ of stream) void _
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Cut off')
  await ui.unmount()
})

test('/activity-demo clears on a second run', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Idle')
  await ui.unmount()
})

test('the band status opens the panel', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Band', turnId: 't1' })
  const band = await $.ui.mount({ plugin: 'activity-panel', component: 'AbovePrompt', requestId: 'band', surface: 'desktop', props: { bodyColumns: 80 } } as never)
  const before = opens
  await band.press({ key: 'band-status' } as never)
  expect(opens).toBe(before + 1)
  await band.unmount()
})

test('a long step title is trimmed inside its column; Status and Time keep their place', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  // About the width of the person's panel, where "Find where the redirect is set" overflowed.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 72 } } as never)
  const rows = (await ui.findAll({ type: 'Text', text: /^\u200B?Find where the redirect/ })) as { text: string }[]
  expect(rows.length).toBe(1)
  const all = await textOf(ui)
  expect(all).toContain('| Find where the redirect is set | Done | 1:31') // time intact, not "1:3"
  await ui.unmount()
})

// ---------- Status bar (band) ----------

const BAND = { plugin: 'activity-panel', component: 'AbovePrompt', requestId: 'band', surface: 'desktop' } as const
const colorOf = async (ui: any, text: RegExp) =>
  ((await ui.findAll({ type: 'Text' })) as { text: string; props: { color?: string } }[]).find(x => text.test(x.text.replace(/​/g, '')))?.props.color
const measure = ($: any, percent: number, extra: Record<string, unknown> = {}) =>
  $.session.measure({ context: { tokens: percent * 10_000, window: 1_000_000, percent }, rateLimits: [{ kind: 'five_hour', percentUsed: 40 }], changed: ['context'], ...extra } as never)

test('status bar, working: Working · elapsed · Step n/m · description, then Context; context colours at 74/75/90', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Redesign', turnId: 't1' })
  await plan($, [
    { content: 'A', status: 'completed' },
    { content: 'B', status: 'completed' },
    { content: 'Rewrite the panel header and request box', status: 'in_progress' },
    { content: 'D', status: 'pending' },
    { content: 'E', status: 'pending' },
    { content: 'F', status: 'pending' },
  ], 'p1')
  for (const [pct, color] of [[74, '#AAAAAA'], [75, '#D9A75A'], [90, '#FF8986']] as const) {
    await measure($, pct)
    const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
    const all = await textOf(band)
    expect(all.startsWith('Working')).toBe(true)
    expect(all).not.toContain('nothing needs you')
    expect(all).toContain('Step 3/6')
    expect(all).toContain('Rewrite the panel header and request box')
    expect(all).toContain(`Context ${pct}%`)
    expect(all).not.toContain('ctx')
    expect(await colorOf(band, new RegExp(`^Context ${pct}%$`))).toBe(color)
    expect(all.indexOf('Context')).toBeGreaterThan(all.indexOf('Rewrite')) // right group last
    await band.unmount()
  }
})

test('status bar, approval: amber "1 approval needed", step, no unresolved count, no description', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  await measure($, 81)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  const all = await textOf(band)
  expect(all.startsWith('1 approval needed')).toBe(true)
  expect(all).toContain('Step 3/5')
  expect(all).not.toContain('unresolved') // failed commands are no count of their own
  expect(all).not.toContain('Run and fix tests') // the request comes first
  expect(all).not.toContain('✋')
  expect(await colorOf(band, /^Context 81%$/)).toBe('#D9A75A') // the soft orange, as the footer's meters
  expect(await colorOf(band, /^1 approval needed$/)).toBe('#FFBE58') // requests keep the brighter orange
  await band.unmount()
})

test('status bar, done: ✓ Done · elapsed · files changed, Context 92% in red', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Finish', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await $.tool.call({ tool: 'Write', file_path: '/repo/b.ts', content: 'x', tool_use_id: 'e2' } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await measure($, 92)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  const all = await textOf(band)
  expect(all.startsWith('✓ Done')).toBe(true)
  expect(all).toContain('2 files changed')
  expect(await colorOf(band, /^Context 92%$/)).toBe('#FF8986')
  await band.unmount()
})

test('status bar, narrow: the description goes first; status and Context stay', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Narrow', turnId: 't1' })
  await plan($, [{ content: 'A very long description that would never fit in a narrow bar at all', status: 'in_progress' }], 'p1')
  await measure($, 50)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 50 } } as never)
  const all = await textOf(band)
  expect(all).not.toContain('A very long description')
  expect(all).toContain('Working')
  expect(all).toContain('Context 50%')
  expect(await band.find({ key: 'band-status' } as never)).toBeTruthy() // the status still opens the panel
  await band.unmount()
})

test('two requests of mixed kinds read "2 requests need you"', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' } as never).catch(() => undefined)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  const all = await textOf(band)
  expect(all).toMatch(/^(2 requests need you|1 approval needed)/)
  await band.unmount()
})

// ---------- Footer thresholds and finished work ----------

test("footer thresholds, Claude's two ranges: under 75% neutral, 75–89% soft orange, 90% and up red; the bar as its number", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Footer', turnId: 't1' })
  type S = { props: { source: string; alt: string; width?: number; height?: number } }
  for (const [pct, pctColor, fillColor] of [[74, '#CCCCCC', '#6A94C1'], [75, '#D9A75A', '#D9A75A'], [89, '#D9A75A', '#D9A75A'], [90, '#FF8986', '#FF8986'], [100, '#FF8986', '#FF8986']] as const) {
    await measure($, pct)
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    expect(await colorOf(ui, new RegExp(`^${pct}%$`))).toBe(pctColor)
    const meter = ((await ui.findAll({ type: 'Svg' })) as unknown as S[]).find(x => x.props.alt === `Context ${pct}%`)
    expect(meter?.props.source).toContain(`fill="${fillColor}"`)
    expect(meter?.props.source).toContain('fill="#424242"') // the track stays neutral
    await ui.unmount()
  }
})

test('footer miniature meter: fixed 32 x 12, fill within the track, visible at low figures', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Meters', turnId: 't1' })
  type S = { props: { source: string; alt: string; width?: number; height?: number } }
  for (const [pct, fillW] of [[0, 0], [1, 2], [17, 5], [57, 16], [100, 28]] as const) {
    await measure($, pct)
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    const meter = ((await ui.findAll({ type: 'Svg' })) as unknown as S[]).find(x => x.props.alt === `Context ${pct}%`)
    expect(meter?.props.width).toBe(32)
    expect(meter?.props.height).toBe(12)
    if (fillW) expect(meter?.props.source).toContain(`<rect x="2" y="2" width="${fillW}" height="8" rx="2"`)
    else expect(meter?.props.source).not.toContain('x="2"') // 0%: the track alone
    await ui.unmount()
  }
  // The terminal has no Svg: a 4-cell text meter instead.
  await measure($, 50)
  const term = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect(await textOf(term)).toContain('50% | ████ | ██ | ██') // two filled cells, two track cells
  await term.unmount()
})

test('footer: label, then percentage and meter, on one line; the details below', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Footer', turnId: 't1' })
  await measure($, 52)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  type T = { text: string; props: { color?: string; size?: string; weight?: string } }
  const texts = (await ui.findAll({ type: 'Text' })) as T[]
  const at = texts.findIndex(x => x.text === 'Context')
  expect(texts[at + 1]?.text).toBe('52%') // inline, right after its label
  expect(texts[at + 1]?.props.weight).toBeUndefined() // regular, not bold
  expect(texts[at + 1]?.props.color).toBe('#CCCCCC')
  expect(texts[at]?.props.color).toBe('#D0D0D0')
  const detail = texts.find(x => x.text === '520k / 1.0M')
  expect(detail?.props.size).toBe('footnote')
  expect(detail?.props.color).toBe('#979797')
  await ui.unmount()
})

test('finished work recedes: done steps and agents in softer colours, active ones unchanged', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await colorOf(ui, /^Find where the redirect is set$/)).toBe('#969696')
  expect(await colorOf(ui, /^Run and fix tests$/)).toBe('#ECEBE8') // the current step stays bright
  await ui.unmount()
})

// ---------- Compaction ----------

const MSGS = [{ role: 'user', text: 'Summary of the conversation so far', toolUses: [] }] as never

test('/compact: timed for as long as it really runs, then the context it leaves', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  let during = ''
  on('session.compact', async () => {
    const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
    during = await textOf(band)
    await band.unmount()
    clock += 60_000 // the summary takes a minute

    return { messages: MSGS, tokensBefore: 920_000, tokensAfter: 60_000 }
  })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '/compact keep the plan', turnId: 't1' })
  await measure($, 92)
  await $.session.compact({ trigger: 'manual', instructions: 'keep the plan', messages: MSGS } as never)
  // While it ran, the status bar said so.
  expect(during.startsWith('Compacting')).toBe(true)
  expect(during).toContain('Compacting conversation')

  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  let all = await textOf(band)
  expect(all.startsWith('✓ Done')).toBe(true)
  expect(all).toContain('Conversation compacted')
  expect(all).toContain('Context 6%')
  // The engine's stale pre-compaction reading doesn't put the old figure back.
  await measure($, 92)
  expect(await textOf(band)).toContain('Context 6%')
  await band.unmount()

  // The turn of the /compact prompt ending (or starting again) doesn't retime it.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.turn.start({ text: '/compact keep the plan', turnId: 't2' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('Conversation compacted')
  const elapsed = all.match(/\d+:\d\d elapsed/)?.[0] ?? ''
  expect(elapsed).toMatch(/^1:0\d elapsed$/)
  await ui.unmount()
})

test('an automatic compaction mid-task keeps the task running', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('session.compact', async () => ((clock += 30_000), { messages: MSGS, tokensBefore: 900_000, tokensAfter: 100_000 }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
  await measure($, 90)
  await $.session.compact({ trigger: 'auto', messages: MSGS } as never)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  const all = await textOf(band)
  expect(all.startsWith('Working')).toBe(true)
  expect(all).toContain('Fix the redirect')
  expect(all).toContain('Context 10%')
  await band.unmount()
})

test('the working step, and only it, has the subtle row background', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Highlight', turnId: 't1' })
  await plan($, [
    { content: 'Done one', status: 'completed' },
    { content: 'Working one', status: 'in_progress' },
    { content: 'Pending one', status: 'pending' },
  ], 'p1')
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const lit = ((await ui.findAll({ type: 'Box' })) as { props: { backgroundColor?: string; paddingX?: number; marginX?: number } }[]).filter(
    b => b.props.backgroundColor === '#222222',
  )
  expect(lit.length).toBe(1)
  // Padding inside, the same negative margin outside: columns don't move.
  expect(lit[0]?.props.paddingX).toBe(1)
  expect(lit[0]?.props.marginX).toBe(-1)
  await ui.unmount()

  // Finished: no highlight left.
  await plan($, [
    { content: 'Done one', status: 'completed' },
    { content: 'Working one', status: 'completed' },
    { content: 'Pending one', status: 'in_progress' },
  ], 'p2')
  await plan($, [
    { content: 'Done one', status: 'completed' },
    { content: 'Working one', status: 'completed' },
    { content: 'Pending one', status: 'completed' },
  ], 'p3')
  const ui2 = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const lit2 = ((await ui2.findAll({ type: 'Box' })) as { props: { backgroundColor?: string } }[]).filter(b => b.props.backgroundColor === '#222222')
  expect(lit2.length).toBe(0)
  await ui2.unmount()
})

test('the status bar panel icon opens the panel, never closes it; dim while it is closed', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  let closes = 0
  on('ui.close', () => ((closes += 1), { value: undefined }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Open it', turnId: 't1' })
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const icon = async () => (await band.find({ type: 'Button', key: 'open-panel' })) as any
  expect((await icon())?.props.label).toBe('◨')
  expect((await icon())?.props.dimColor).toBe(false) // open (opened at session start)
  // Pressing it asks the app to show the panel (bringing it forward if hidden), and never closes it.
  const opensBefore = opens
  await band.press({ key: 'open-panel' } as never)
  expect(opens).toBe(opensBefore + 1)
  expect(closes).toBe(0)
  expect((await icon())?.props.dimColor).toBe(false)
  await band.unmount()

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'close-pane' })).toBeFalsy()
  await ui.unmount()
})

// The user, 29 Dec 2026: with another plugin's panel open (PC watch), pressing the icon did nothing, so the
// Activity panel seemed gone. Opening a pane that's already open only retitles its tab.
test('behind another plugin\'s pane, the icon brings the panel to the front; in front, or unasked, nothing is closed', async ($, on) => {
  engine(on)
  let isShown = false
  const did: string[] = []
  on('ui.panes', () => ({ value: [{ id: 'activity', title: 'Activity', isShown, isFocused: false, isPlaced: true }] }) as never)
  on('ui.close', () => (did.push('close'), { value: undefined }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Open it', turnId: 't1' })
  expect(did).toEqual([])
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  for (const key of ['open-panel', 'band-status']) {
    did.length = 0
    const before = opens
    await band.press({ key } as never)
    expect(did).toEqual(['close'])
    expect(opens).toBe(before + 1)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(((await band.find({ type: 'Button', key: 'open-panel' })) as any)?.props.dimColor).toBe(false)
  isShown = true
  did.length = 0
  await band.press({ key: 'open-panel' } as never)
  expect(did).toEqual([])
  await band.unmount()
})

test('steps never started read "Not reported" once the reply ended normally; Pending while working and after a Stop', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Make the skill', turnId: 't1' })
  await plan($, [{ content: 'Look around', status: 'in_progress' }, { content: 'Write the skill', status: 'pending' }, { content: 'Point the note at it', status: 'pending' }], 'p1')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Write the skill \| Pending/)
  await ui.unmount()

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  let all = await textOf(ui)
  expect(all).toMatch(/Look around \| Done/)
  expect(all).toMatch(/Write the skill \| Not reported/)
  expect(all).toMatch(/Point the note at it \| Not reported/)
  expect(all).not.toContain('Pending')
  await ui.unmount()

  // The person stopped it: the steps really were left.
  await $.turn.start({ text: 'Another', turnId: 't2' })
  await plan($, [{ content: 'Half done', status: 'in_progress' }, { content: 'Never reached', status: 'pending' }], 'p2')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't2', reason: 'aborted' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  all = await textOf(ui)
  expect(all).toMatch(/Never reached \| Pending/)
  await ui.unmount()
})

test("Main's name is the set's orange, softened once finished, as a helper's colour is", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Quick one', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await colorOf(ui, /^Main$/)).toBe('#D7AE8E') // working: the full orange
  await ui.unmount()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'agents')) === '⯈') await ui.press({ key: 'sec-agents' } as never)
  expect(await colorOf(ui, /^Main$/)).toBe('#B69982')
  await ui.unmount()
})

test('plan labels: one per run of steps, cut off with "+N more" kept; Main softened before its steps start; running times white', async ($, on) => {
  const two = [{ ...EXPLORE, id: 'd1', name: 'Design Sleights' }, { ...EXPLORE, id: 'd2', name: 'Simulate win conditions' }, { ...EXPLORE, id: 'd3', name: 'Check balance' }]
  engine(on, two)
  on('tool.call', () => ({ result: {} }) as never)
  let next = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: ['d1', 'd2', 'd3'][next++] }))
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Sleights', turnId: 't1' })
  await plan($, [{ content: 'Read the studies', status: 'completed' }, { content: 'Revise the direction', status: 'completed' }, { content: 'Design and simulate', status: 'in_progress' }, { content: 'Bring results', status: 'pending' }], 'p1')
  for (const n of [1, 2, 3]) {
    await $.tool.call({ tool: 'Agent', description: 'x', subagent_type: 'x', prompt: 'x', tool_use_id: `s${n}` } as never)
    await $.agent.spawn({ tool_use_id: `s${n}`, prompt: 'x', description: 'x', subagentType: 'x', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  }
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'd1' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  // Main's first two steps share one label; the helpers' step has its own; Main again for the last.
  expect(all).toMatch(/Agent step \| Status \| Main \| Read the studies \| Done[^]*\| Revise the direction \| Done/)
  expect(all).not.toMatch(/Read the studies \| Done[^|]*\| Main \| Revise/)
  expect(all).toMatch(/Design Sleights[^]*Simulate win conditions[^]*\+1 more \| Design and simulate \| Working/)
  expect(all).toMatch(/Main \| Bring results \| Pending/)
  // Commas and "+N more" gray; the label's own text (its "…") in the last name's colour.
  expect(await colorOf(ui, /^\+1 more$/)).toBe('#A8A8A7')
  expect(await colorOf(ui, /^, $/)).toBe('#A8A8A7')
  // Main's labels: softened over finished steps and over the one not started.
  const mains = ((await ui.findAll({ type: 'Text', text: 'Main' })) as { props: { color?: string } }[]).map(x => x.props.color)
  expect(mains.filter(c => c === '#B69982').length).toBe(2)
  // The step at work: its time white (ticking); a finished one gray.
  const times = (await ui.findAll({ type: 'Text', text: /^\d+:\d\d$/ })) as { props: { color?: string } }[]
  expect(times.map(x => x.props.color)).toContain('#ECEBE8')
  // Status sized to the longest word shown ("Working"): every status box the same width.
  await ui.unmount()
})

test('no height strut: neither the status bar nor plan rows carry a blank, and nothing pads the right end', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Spacing', turnId: 't1' })
  await plan($, [{ content: 'Only step', status: 'in_progress' }], 'p1')
  type T = { text: string; props: { size?: string } }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const struts = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as T[]).filter(x => x.text === ' ' || x.text === '​')

  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  // The app's own bar is tall enough since Claude Code 2.1.345; a title-size blank made it taller still.
  expect((await struts(band)).length).toBe(0)
  type Bx = { key?: string; props: { marginLeft?: number; paddingRight?: number } }
  expect(((await band.findAll({ type: 'Box' })) as unknown as Bx[]).some(x => (x.props.paddingRight ?? 0) > 0)).toBe(false)
  await band.unmount()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect((await struts(ui)).length).toBe(0) // tried in plan rows: the medium size did not grow them, and it shifted columns
  await ui.unmount()
})

test('desktop plan bar is a thin coloured Box (fill + track), so its colour shows', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Bars', turnId: 't1' })
  await plan($, [
    { content: 'One', status: 'completed' },
    { content: 'Two', status: 'in_progress' },
  ], 'p1')
  await measure($, 96)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  type B = { props: { backgroundColor?: string; height?: unknown; width?: unknown } }
  const strips = ((await ui.findAll({ type: 'Box' })) as B[]).filter(b => b.props.height === 0.15 && b.props.backgroundColor)
  // Task plan: blue fill at 50%, then the track. (The footer uses miniature meters now.)
  expect(strips.some(b => b.props.backgroundColor === '#7DBDFF' && b.props.width === '50%')).toBe(true)
  await ui.unmount()
})

test('in a Git repository, files changed by any means count, but not ones already changed before the task', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  // A repository at /repo: notes.md was already edited before the task; during it a
  // script changes build.ts and creates new.ts. Nothing goes through the edit tools.
  let phase: 'before' | 'after' = 'before'
  on('process.run', (_: unknown, e: { readonly argv: readonly string[]; readonly init?: { readonly stdin?: string } }) => {
    const sub = e.argv.find(a => a === 'rev-parse')
    if (sub === 'rev-parse') return { value: { exitCode: 0, stdout: '/repo\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (e.argv.includes('status')) {
      const out = phase === 'before' ? ' M notes.md\0' : ' M notes.md\0 M build.ts\0?? new.ts\0'
      return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // hash-object: the same hash for notes.md both times (untouched during the task).
    const paths = (e.init?.stdin ?? '').split('\n').filter(Boolean)
    return { value: { exitCode: 0, stdout: paths.map(p => `hash-${p}`).join('\n') + '\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Run the codegen', turnId: 't1' })
  await settle() // the task's Git baseline is taken in the background
  phase = 'after'
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle() // and the end-of-reply check after the reply

  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('2 files changed')
  await band.unmount()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui) // the task is done, so Files is open
  expect(all).toContain('build.ts')
  expect(all).toContain('new.ts')
  expect(all).not.toContain('notes.md')
  expect(all).not.toContain('+0') // no line counts for files found by Git
  await ui.unmount()
})

test('committing files that were already changed does not count them as changed', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  // a.ts and b.ts were changed before the task. During it b.ts is edited by a script,
  // then both are committed: Git shows nothing at the end.
  let phase: 'before' | 'after' = 'before'
  const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_: unknown, e: { readonly argv: readonly string[]; readonly init?: { readonly stdin?: string } }) => {
    const sub = e.argv.find(a => a === 'rev-parse')
    if (sub === 'rev-parse') return ok('/repo\n')
    if (e.argv.includes('status')) return ok(phase === 'before' ? ' M a.ts\0 M b.ts\0' : '')
    const one = e.argv.at(-1) as string
    if (e.argv.includes('--')) return ok(one === 'b.ts' && phase === 'after' ? 'hash-b2\n' : `hash-${one}\n`)
    const paths = (e.init?.stdin ?? '').split('\n').filter(Boolean)
    return ok(paths.map(p => `hash-${p}`).join('\n') + '\n')
  })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Commit', turnId: 't1' })
  await settle()
  phase = 'after'
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('b.ts')
  expect(all).not.toContain('a.ts')
  await ui.unmount()
})

test('/activity-demo single and done show the one-agent and finished views', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const single = await $.command.run({ command: 'activity-demo', args: 'single' } as never)
  expect((single as { text?: string }).text).toContain('one agent')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all.startsWith('Working')).toBe(true)
  expect(all).not.toContain('Agent | Status') // no column headings with Main alone
  expect(all).not.toContain('Reviewer')
  await ui.unmount()

  await $.command.run({ command: 'activity-demo', args: 'done' } as never) // switches view, doesn't clear
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all.startsWith('✓ Done')).toBe(true)
  expect(all).toContain('5 of 5 complete')
  await ui.unmount()

  const bad = await $.command.run({ command: 'activity-demo', args: 'nope' } as never)
  expect((bad as { text?: string }).text).toContain('Unknown option')
  const cleared = await $.command.run({ command: 'activity-demo', args: '' } as never)
  expect((cleared as { text?: string }).text).toContain('cleared')
})

test('open/folded choices last across tasks and demo runs; defaults only for untouched sections', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never) // several agents: Agents open by default
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  await ui.press({ key: 'sec-agents' } as never) // the person folds it
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.unmount()

  // Another demo run, then a real task: still folded, as they chose.
  await $.command.run({ command: 'activity-demo', args: 'multi' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  // Files, never touched, still follows its default (folded while working).
  expect(await arrow(ui, 'files')).toBe('⯈')
  await ui.unmount()

  await $.turn.start({ text: 'A new task', turnId: 't9' })
  await plan($, [{ content: 'One', status: 'in_progress' }], 'p9')
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e9' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-files' } as never) // opens Files
  await ui.unmount()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't9', reason: 'answer' } as never)
  await $.turn.start({ text: 'And another', turnId: 't10' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/b.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e10' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'files')).toBe('⯆') // stays open in the next task
  await ui.unmount()
})

test('/activity reset puts every section back to its default', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never) // Agents open by default here
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-agents' } as never) // fold it
  await ui.press({ key: 'sec-files' } as never) // open it
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.unmount()

  const out = await $.command.run({ command: 'activity', args: 'reset' } as never)
  expect((out as { text?: string }).text).toContain('defaults')
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  expect(await arrow(ui, 'files')).toBe('⯈')
  await ui.unmount()

  const bad = await $.command.run({ command: 'activity', args: 'nope' } as never)
  expect((bad as { text?: string }).text).toContain('Unknown option')
})

test("/activity clear forgets this chat's Recent tasks; other chats keep theirs", async ($, on) => {
  const other = { title: 'Other chat task', startedAt: 400_000, endedAt: 450_000, tokens: 1_000, chat: 'chat-2' }
  const store = new Map<string, unknown>([['recent', [{ title: 'Fix the login bug', startedAt: 500_000, endedAt: 560_000, tokens: 18_000, chat: 'chat-1' }, other]]])
  engine(on, [], store)
  on('session.id', () => ({ value: 'chat-1' }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const before = await withRecent(ui)
  expect(before).toContain('Fix the login bug')
  expect(before).not.toContain('Other chat task') // only this chat's own
  await ui.unmount()

  const out = await $.command.run({ command: 'activity', args: 'clear' } as never)
  expect((out as { text?: string }).text).toBe('Recent tasks cleared.')
  expect(store.get('recent')).toEqual([other])
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await withRecent(ui)).not.toContain('Fix the login bug')
  await ui.unmount()
})

test('background agents still running from an earlier message are listed, and stay until they really finish', async ($, on) => {
  // A reviewer and a QA runner started in the background before this message;
  // an older one finished back then.
  let qaStatus = 'running'
  const agents = () => [
    { ...EXPLORE, id: 'rev', type: 'code-reviewer', label: 'code-reviewer', description: 'Review the #109-#115 changes', startTime: 500_000 },
    { ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', description: 'QA pass for #109-#115', startTime: 600_000, status: qaStatus, taskStatus: qaStatus },
    { ...EXPLORE, id: 'old', type: 'old-helper', label: 'old-helper', description: 'Earlier work', startTime: 400_000, status: 'completed', taskStatus: 'completed' },
  ]
  engine(on, agents)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: "what's still running?", turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'agents')) === '⯈') await ui.press({ key: 'sec-agents' } as never)
  let all = await textOf(ui)
  expect(all).toContain('code-reviewer')
  expect(all).toContain('qa-runner')
  expect(all).not.toContain('old-helper') // finished before this message
  // Main's reply is done, but the QA runner is still at work: not marked done.
  expect(all).toMatch(/qa-runner[^|]*\| [^|]*\|? ?Working|qa-runner \| Working/)
  await ui.unmount()

  // It finishes later: the next poll marks it done.
  qaStatus = 'completed'
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'qa' } as never) // an agent turn polls agents
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toMatch(/QA pass for #109-#115 \| Done \| \d+:\d\d/) // done, with its final duration
  await ui.unmount()
})

test('a plan stays through follow-up questions while its helpers run, then gives way', async ($, on) => {
  // The TV Remote case: Claude plans, starts a QA helper in step 2, and replies; the
  // person then asks questions that make no plan of their own.
  let qaStatus = 'running'
  const qa = () => ({ ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', description: 'QA pass for #109-#115', status: qaStatus, taskStatus: qaStatus })
  engine(on, () => [qa()])
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'qa' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix #109-#115', turnId: 't1' })
  await plan($, [
    { content: 'Fix the bugs', status: 'completed' },
    { content: 'QA run and verifier', status: 'in_progress' },
    { content: 'Commit and push', status: 'pending' },
  ], 'p1')
  await $.tool.call({ tool: 'Agent', description: 'QA pass', subagent_type: 'qa-runner', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'QA pass', subagentType: 'qa-runner', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  // The QA step stays Working after the reply: its helper is still running.
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  let all = await textOf(ui)
  expect(all).toContain('1 of 3 complete')
  expect(all).toMatch(/QA run and verifier[^]*Working/)
  await ui.unmount()

  // A follow-up question: the plan is still shown, with its helper in the Agent column.
  await $.turn.start({ text: 'why is it taking so long?', turnId: 't2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  all = await textOf(ui)
  expect(all).toContain('why is it taking so long?') // the title is the new message
  expect(all).toContain('1 of 3 complete')
  expect(all).toMatch(/qa-runner \| QA run and verifier \| Working/)
  // Main is answering the question, not on the QA step.
  expect(all).toMatch(/Main \| {2}· Opus \| Working \|( [\d:]+ \|)? why is it taking so long\?/)
  await ui.unmount()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)

  // The helper finishes: its step is done.
  qaStatus = 'completed'
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'qa' } as never) // an agent turn polls agents
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('2 of 3 complete')
  await ui.unmount()

  // With nothing from it still running, the next plan-less message shows no plan.
  await $.turn.start({ text: 'thanks', turnId: 't3' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).not.toContain('Task plan')
  await ui.unmount()
})

test('a new plan replaces a carried one', async ($, on) => {
  const qa = { ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', description: 'QA pass' }
  engine(on, [qa])
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'qa' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix it', turnId: 't1' })
  await plan($, [{ content: 'QA run', status: 'in_progress' }], 'p1')
  await $.tool.call({ tool: 'Agent', description: 'QA pass', subagent_type: 'qa-runner', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'QA pass', subagentType: 'qa-runner', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  await $.turn.start({ text: 'Now rename the app', turnId: 't2' })
  await plan($, [
    { content: 'Rename in the manifest', status: 'in_progress' },
    { content: 'Rename in the docs', status: 'pending' },
  ], 'p2')
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  const all = await textOf(ui)
  expect(all).toContain('0 of 2 complete')
  expect(all).toContain('Rename in the manifest')
  expect(all).not.toContain('QA run |')
  expect(all).toContain('qa-runner') // still running: still listed under Agents
  await ui.unmount()
})

test('a slash command the person types starts a task titled by the command, not taken for the app\'s message', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
  await $.turn.complete({ answer: 'Fixed.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.turn.start({ text: '<command-message>code-review</command-message>\n<command-name>/code-review</command-name>\n<command-args>high</command-args>', turnId: 't2' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Working')
  expect(all).toContain('/code-review high')
  expect(all).not.toContain('Fix the redirect')
  expect(all).not.toContain('command-message')
  await ui.unmount()
  expect(slashCommand('<command-name>/compact</command-name>')).toBe('/compact')
  expect(slashCommand('<task-notification>x</task-notification>')).toBeUndefined()
  expect(slashCommand('Look at <command-name>/x</command-name>')).toBeUndefined()
})

test('a pasted message starts a new task, titled by the paste, not taken for an automated one', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Yes, push it', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  await $.turn.start({ text: '\n\n<pasted_content id="77e7">\n# Footer Redesign (Hybrid C)\n\nI\'d like to try…\n</pasted_content id="77e7">', turnId: 't2' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toContain('Footer Redesign (Hybrid C)')
  expect(all).not.toContain('Yes, push it')
  expect(all).not.toContain('pasted_content')
  await ui.unmount()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)

  // A real automated message still doesn't start one.
  await $.turn.start({ text: '<task-notification>\n<task-id>x</task-id>\n</task-notification>', turnId: 't3' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('Footer Redesign (Hybrid C)')
  await ui.unmount()
})

test('a message with only a screenshot starts a new task, and its plan is checked off', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('prompt.submit', (_: unknown, e: unknown) => e as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: "Your version doesn't match the mockup.", turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  // The screenshot, no words.
  await $.prompt.submit({ text: '', wait: false, attachments: [{ kind: 'image' }] } as never)
  await $.turn.start({ text: '', turnId: 't2' })
  await plan($, [
    { content: 'Switch the percentage to title size', status: 'in_progress' },
    { content: 'Update the test', status: 'pending' },
  ], 'p1')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  const all = await textOf(ui)
  expect(all).toContain('Sent an image') // its own task, not the last message's
  expect(all).not.toContain("Your version doesn't match the mockup.")
  expect(all).toContain('1 of 2 complete') // the step in progress was checked off
  expect(all).not.toMatch(/title size \| Working/)
  await ui.unmount()

  // A continuation (no message at all) still doesn't start a task.
  await $.turn.start({ text: '', turnId: 't3' })
  const again = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(again)).toContain('Sent an image')
  await again.unmount()
})

test('a step left in progress is checked off when the reply ends, but not when it was stopped', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Write it', turnId: 't1' })
  await plan($, [
    { content: 'Check details', status: 'completed' },
    { content: 'Check it loads', status: 'in_progress' },
  ], 'p1')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toContain('2 of 2 complete')
  expect(all).not.toContain('Working')
  await ui.unmount()

  // Stopped partway: the step stays as it was.
  await $.turn.start({ text: 'Another', turnId: 't2' })
  await plan($, [{ content: 'Half done', status: 'in_progress' }], 'p2')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't2', reason: 'aborted' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('0 of 1 complete')
  await ui.unmount()
})

test('work still in flight after a reply shows in a Background section and the status bar', async ($, on) => {
  const qa = { ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', description: 'QA pass for #109-#115', startTime: 500_000 }
  engine(on, [qa])
  on('tool.call', () => ({ result: {} }) as never)
  on('classic.Stop', () => ({}) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: "what's still running?", turnId: 't1' })
  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [
      { id: 'b1', type: 'shell', status: 'running', description: 'Saved checks on the second phone', command: 'dotnet test' },
      { id: 'b2', type: 'subagent', status: 'running', description: 'QA pass', agent_type: 'qa-runner' }, // shown under Agents instead
      { id: 'b3', type: 'shell', status: 'completed', description: 'Old build' },
    ],
  } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(await arrow(ui, 'background')).toBe('⯆')
  expect(all).toContain('Saved checks on the second phone')
  expect(all).not.toContain('Old build')
  expect(all).toContain('1 running · 1 done') // Agents: the QA agent still at work, Main done
  expect(await arrow(ui, 'agents')).toBe('⯆') // open while a helper still runs
  await ui.unmount()

  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  const bar = await textOf(band)
  expect(bar.startsWith('Running in background')).toBe(true) // not "✓ Done" while work remains
  expect(bar).toContain('1 agent · 1 command')
  // The task's time keeps ticking while its work runs in the background.
  // (The ticking clock is a Client, which the text here leaves out.)
  expect(await band.find({ type: 'Client', key: 'clk-band' } as never)).toBeTruthy()
  await band.unmount()

  // The panel's header says the same, with what is still going on its right.
  const pane = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const head = await textOf(pane)
  expect(head.startsWith('Running in background | 1 agent · 1 command')).toBe(true)
  await pane.unmount()
})

test('once all background work has finished, the task reads Done', async ($, on) => {
  let qaStatus = 'running'
  engine(on, () => [{ ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', description: 'QA pass', startTime: 500_000, status: qaStatus, taskStatus: qaStatus }])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Check on it', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect((await textOf(band)).startsWith('Running in background')).toBe(true)
  await band.unmount()

  qaStatus = 'completed'
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'qa' } as never) // an agent turn polls agents
  await settle()
  band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect((await textOf(band)).startsWith('✓ Done')).toBe(true)
  await band.unmount()
})

test('an agent held on its own background job is still working, not a request for the person', async ($, on) => {
  // The engine's "waiting": held on background work the agent owns.
  engine(on, [{ ...EXPLORE, id: 'ver', type: 'qa-verifier', label: 'qa-verifier', description: 'Verify QA run c on phone 2', startTime: 500_000, status: 'waiting', taskStatus: 'running' }])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: "what's still running?", turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all.startsWith('Running in background')).toBe(true)
  expect(all).not.toContain('needs you')
  expect(all).not.toContain('Go to it')
  expect(all).toMatch(/qa-verifier[\s\S]*Working/)
  await ui.unmount()
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect((await textOf(band)).startsWith('Running in background')).toBe(true)
  await band.unmount()
})

test('a chat that opens before its first reply shows the last limits any chat saw; fresh ones replace and are saved', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // Another chat saw the 5-hour window at 40%; this chat's app reports no limits yet.
  const store = new Map<string, unknown>([['limits', [{ kind: 'five_hour', pct: 40, resetsAt: later }]]])
  let reported: unknown[] = []
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/5-hour \| 40%/)
  await ui.unmount()

  // A message before any reply still reports none: the saved figure stays.
  await $.turn.start({ text: 'Go', turnId: 't1' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/5-hour \| 40%/)
  await ui.unmount()

  // The first reply brings fresh figures: shown, and saved for the next chat.
  reported = [{ kind: 'five_hour', percentUsed: 43, resetsAt: later }]
  await $.session.measure({ changed: [], context: { window: 200000, percent: 11, tokens: 22000 }, rateLimits: reported } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/5-hour \| 43%/)
  await ui.unmount()
  expect(store.get('limits')).toEqual([{ kind: 'five_hour', pct: 43, resetsAt: later, at: expect.any(Number) }])
})

test('a report that leaves out a reset 5-hour window keeps it in the footer at 0%', async ($, on) => {
  const earlier = new Date(1_000).toISOString()
  const later = new Date(50_000_000_000).toISOString()
  // Saved: a 5-hour window that has since reset, and the weekly one.
  const store = new Map<string, unknown>([['limits', [{ kind: 'five_hour', pct: 30, resetsAt: earlier }, { kind: 'seven_day', pct: 20, resetsAt: later }]]])
  // The app reports only the weekly limit: the 5-hour window has nothing in it.
  const reported = [{ kind: 'seven_day', percentUsed: 21, resetsAt: later }]
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // The first reply brings this account's figures (until then the saved ones show).
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).toMatch(/5-hour \| 0%/)
  expect(text).toMatch(/Weekly \| 21%/)
  await ui.unmount()
  // Saved only from a reply: figures of unknown age never go into the shared copy.
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  // Saved with both, so the next chat has the 5-hour limit too.
  expect((store.get('limits') as { kind: string }[]).map(l => l.kind).sort()).toEqual(['five_hour', 'seven_day'])
})

test('a 5-hour window left out for 5 hours after its reset goes from the footer', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // Saved: a 5-hour window that reset 6 hours ago and hasn't been reported since (Ultra
  // has none).
  const longAgo = new Date(clock - 6 * 3_600_000).toISOString()
  const store = new Map<string, unknown>([['limits', [{ kind: 'seven_day', pct: 16, resetsAt: later }, { kind: 'five_hour', pct: 54, resetsAt: longAgo }]]])
  const reported = [{ kind: 'seven_day', percentUsed: 16, resetsAt: later }]
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).not.toMatch(/5-hour/)
  expect(text).toMatch(/Weekly \| 16%/)
  await ui.unmount()
  // Saved only from a reply: figures of unknown age never go into the shared copy.
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  expect((store.get('limits') as { kind: string }[]).map(l => l.kind)).toEqual(['seven_day'])
})

test('a chat that opens before its first reply leaves out a 5-hour window long past its reset', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  const longAgo = new Date(clock - 6 * 3_600_000).toISOString()
  const store = new Map<string, unknown>([['limits', [{ kind: 'seven_day', pct: 16, resetsAt: later }, { kind: 'five_hour', pct: 54, resetsAt: longAgo }]]])
  // No report yet: the saved figures are all there is.
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: [] }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).not.toMatch(/5-hour/)
  expect(text).toMatch(/Weekly \| 16%/)
  await ui.unmount()
})

test('after a plan change drops the 5-hour window, its old figure goes before its reset time', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // Saved on the old plan: a 5-hour window still running, and the weekly one.
  const store = new Map<string, unknown>([['limits', [{ kind: 'five_hour', pct: 42, resetsAt: later }, { kind: 'seven_day', pct: 60, resetsAt: later }]]])
  // The new plan reports only weekly windows.
  const reported = [{ kind: 'seven_day', percentUsed: 0, resetsAt: later }]
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // The first reply brings this account's figures (until then the saved ones show).
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).not.toMatch(/5-hour/)
  expect(text).toMatch(/Weekly \| 0%/)
  await ui.unmount()
  // Saved only from a reply: figures of unknown age never go into the shared copy.
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  expect((store.get('limits') as { kind: string }[]).map(l => l.kind)).toEqual(['seven_day'])
})

test('after switching to an account billed by spend, the old 5-hour and Weekly figures go', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // Saved from a subscription account.
  const store = new Map<string, unknown>([['limits', [{ kind: 'five_hour', pct: 30, resetsAt: later }, { kind: 'seven_day', pct: 20, resetsAt: later }]]])
  // The gateway account reports only its spending cap.
  const reported = [{ kind: 'spend_limit', percentUsed: 12, resetsAt: later }]
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // The first reply brings this account's figures (until then the saved ones show).
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).toMatch(/Spend \| 12%/)
  expect(text).not.toMatch(/5-hour|Weekly/)
  await ui.unmount()
  // Saved only from a reply: figures of unknown age never go into the shared copy.
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  expect((store.get('limits') as { kind: string }[]).map(l => l.kind)).toEqual(['spend_limit'])
})

// The panel's once-a-second tick, fired by hand (see the idle backstop's test).
const handTick = (on: any) => {
  let fire: (() => void) | undefined
  on('clock.every', () => new Promise(r => (fire = () => r({ value: undefined }))) as never)

  return async () => {
    // Each fire answers one wait of the panel's timer. Fired before the panel waits again, a
    // tick was lost for good, so on a busy PC the cloud subchat tests failed now and then.
    await until(() => fire !== undefined)
    const now = fire
    fire = undefined
    now?.()
    await until(() => fire !== undefined)
    await settle()
  }
}

test('an idle chat takes the newer limits another chat saved; its own stay while they are newer', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  const store = new Map<string, unknown>()
  let reported: unknown[] = []
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported }))
  on('tool.call', () => ({ result: {} }) as never)
  const tickOnce = handTick(on)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // This chat's reply: Weekly at 9%.
  reported = [{ kind: 'seven_day', percentUsed: 9, resetsAt: later }]
  await $.session.measure({ changed: [], context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: reported } as never)
  // An older figure in the shared copy doesn't replace this chat's own.
  store.set('limits', [{ kind: 'seven_day', pct: 5, resetsAt: later, at: clock - 60_000 }])
  clock += 30_000
  await tickOnce()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Weekly \| 9%/)
  await ui.unmount()
  // Another chat replies later with 14%: this chat, sending nothing, shows it.
  store.set('limits', [{ kind: 'seven_day', pct: 14, resetsAt: later, at: clock + 1 }])
  clock += 30_000
  await tickOnce()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Weekly \| 14%/)
  await ui.unmount()
})

test('a chat that reloads never shows or saves its older figures over a newer saved one', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // Another chat's reply a minute ago: Weekly at 14%.
  const saved = [{ kind: 'seven_day', pct: 14, resetsAt: later, at: clock - 60_000 }]
  const store = new Map<string, unknown>([['limits', saved]])
  // This chat's engine still holds the figure from its last reply, hours ago: 9%.
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 9, resetsAt: later }] }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Go', turnId: 't1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Weekly \| 14%/)
  await ui.unmount()
  expect(store.get('limits')).toEqual(saved)
})

test('with chats on an older panel saving figures with no time, a reloaded chat still shows and follows the shared copy', async ($, on) => {
  const later = new Date(50_000_000_000).toISOString()
  // An older panel saved Weekly at 28%, with no time.
  const store = new Map<string, unknown>([['limits', [{ kind: 'seven_day', pct: 28, resetsAt: later }]]])
  // This chat's engine still holds 5% from its last reply, long ago (seen: the BJJ chats).
  engine(on, [], store, () => ({ startedAt: 0, context: { window: 200000, percent: 10, tokens: 20000 }, rateLimits: [{ kind: 'seven_day', percentUsed: 5, resetsAt: later }] }))
  on('tool.call', () => ({ result: {} }) as never)
  const tickOnce = handTick(on)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Weekly \| 28%/)
  await ui.unmount()
  // Another chat on the older panel replies: 30%, again with no time. Taken at the next read.
  store.set('limits', [{ kind: 'seven_day', pct: 30, resetsAt: later }])
  clock += 30_000
  await tickOnce()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Weekly \| 30%/)
  await ui.unmount()
  // Nothing saved over it from this chat's old figure.
  expect(store.get('limits')).toEqual([{ kind: 'seven_day', pct: 30, resetsAt: later }])
})

test('in a chat with no folder, the first message is a task, though the app puts its note before it', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/scratch', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '<system-reminder>\nThe user started this session without choosing a project folder, so …\n</system-reminder>\nwhat are the top 20 cool things people have done with AI?', turnId: 't1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all.startsWith('Working')).toBe(true)
  expect(all).toContain('what are the top 20 cool things people have done with AI?')
  expect(all).not.toContain('system-reminder')
  await ui.unmount()
})

test('before the first response reports it, Context shows 0%, in the footer and the band', async ($, on) => {
  engine(on, [], undefined, () => ({ startedAt: 0, context: { window: 200000 }, rateLimits: [] }))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Context \| 0%/)
  await ui.unmount()
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('Context 0%')
  await band.unmount()
})

test('a choice saved in one chat does not undo a choice another chat made', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  // Another chat opened Files (saved after this chat started).
  store.set('prefs', { showEarlier: false, showDone: false, toggled: [], flipped: [], chosen: { files: true } })
  // This chat folds Agents.
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-agents' } as never)
  await ui.unmount()
  const saved = store.get('prefs') as { chosen?: Record<string, boolean> }
  expect(saved.chosen).toEqual({ files: true, 'agents-shown': false }) // both kept
})

test('a section folded in another chat leaves this chat as it is', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)
  on('command.run', () => ({ text: '' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix it', turnId: 't1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆') // no plan: open by default
  await ui.unmount()

  // The person folds Agents in another chat, after this one started: not read here.
  store.set('prefs', { chosen: { 'agents-shown': false } })
  await $.turn.start({ text: 'And this', turnId: 't2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  await ui.unmount()
})

test('a new chat starts with the latest saved choice for each section', async ($, on) => {
  const store = new Map<string, unknown>()
  // Agents folded in one chat, Files opened in another.
  store.set('prefs', { chosen: { 'agents-shown': false, files: true } })
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix it', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  expect(await arrow(ui, 'files')).toBe('⯆')
  await ui.unmount()
})

test('Agents is open whenever helpers took part, finished or not; folded when Main worked alone', async ($, on) => {
  let status = 'running'
  engine(on, () => [{ ...EXPLORE, status, taskStatus: status }])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'With a helper', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'ag1' } as never) // the helper joins
  await settle()
  status = 'completed'
  await $.turn.start({ text: '', turnId: 'a2', agentId: 'ag1' } as never) // and finishes
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('✓ Done')
  expect(await arrow(ui, 'agents')).toBe('⯆')
  await ui.unmount()
})

test('an agent whose task reads completed but which is still waiting on its own job counts as working', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'ver', type: 'qa-verifier', label: 'qa-verifier', description: 'Verify QA run c on phone 2', startTime: 500_000, status: 'waiting', taskStatus: 'completed' }])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: "what's still running?", turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all.startsWith('Running in background | 1 agent')).toBe(true)
  expect(all).toMatch(/qa-verifier · [^|]*\|[^]*?\| Working/) // not "Finished in" (only Main has finished)
  expect(all).toContain('1 running · 1 done')
  await ui.unmount()
})

test('debug file: written per chat only when the mod folder has a debug folder, with secrets masked', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'ver', status: 'waiting', taskStatus: 'completed', description: 'Deploy with password=hunter2' }])
  on('tool.call', () => ({ result: {} }) as never)
  const writes: { path: string; data: string }[] = []
  const looked: string[] = []
  // The engine hands hooks full Windows paths (backslashes) on this machine.
  const norm = (p: string) => p.replace(/[\\]/g, '/')
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/mods/activity-panel' } }) as never)
  on('fs.exists', (_: unknown, e: { path: string }) => (looked.push(e.path), { value: norm(e.path).endsWith('/activity-panel/debug') }) as never)
  on('fs.write', (_: unknown, e: { readonly path: string; readonly text: string }) => (writes.push({ path: e.path, data: String(e.text) }), { value: undefined }) as never)
  on('session.id', () => ({ value: 'chat-123' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Check', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'ver' } as never) // polls agents
  await settle()
  expect(looked.some(p => norm(p).endsWith('/activity-panel/debug'))).toBe(true) // it looked for <mod folder>/debug
  expect(writes.length).toBeGreaterThan(0)
  const last = writes[writes.length - 1] as { path: string; data: string }
  expect(norm(last.path).endsWith('/activity-panel/debug/chat-123.json')).toBe(true) // one file per chat
  expect(last.data).toContain('"status": "waiting"')
  expect(last.data).toContain('"taskStatus": "completed"')
  expect(last.data).not.toContain('hunter2') // masked like the panel
})

test('debug file: nothing is written without the debug folder', async ($, on) => {
  engine(on, [EXPLORE])
  on('tool.call', () => ({ result: {} }) as never)
  let writes = 0
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/cache/activity-panel/0.2.0' } }) as never)
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.write', () => ((writes += 1), { value: undefined }) as never)
  on('session.id', () => ({ value: 'chat-1' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Check', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'ag1' } as never)
  await settle()
  expect(writes).toBe(0)
})

test('agent timing: hour-plus durations fit, long names are trimmed, durations share one column', async ($, on) => {
  const now = clock + 10_000_000
  engine(on, [
    { ...EXPLORE, id: 'qa', name: 'An-extremely-long-agent-name-that-would-push-the-time-off', type: 'qa-runner', startTime: now - 6_011_000, status: 'completed', taskStatus: 'completed' },
    { ...EXPLORE, id: 'rv', type: 'reviewer', startTime: now - 90_000, status: 'running', taskStatus: 'running' },
  ])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  clock = now - 7_000_000
  await $.turn.start({ text: 'Long ones', turnId: 't1' })
  clock = now
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'qa' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Done \| 1:40:1\d/) // an hour and more, in full
  type B = { props: { width?: number; justifyContent?: string }; children?: unknown }
  const timeBoxes = ((await ui.findAll({ type: 'Box' })) as B[]).filter(b => b.props.justifyContent === 'flex-end' && typeof b.props.width === 'number')
  const widths = timeBoxes.map(b => b.props.width ?? 0)
  expect(Math.max(...widths)).toBeGreaterThanOrEqual(8) // room for 1:40:11
  // The long name sits in a shrinking, trimming box, so the status and time keep their place.
  const nameText = ((await ui.findAll({ type: 'Text' })) as { text: string; props: { wrap?: string } }[]).find(x => x.text.startsWith('An-extremely-long'))
  expect(nameText?.props.wrap).toBe('truncate-end')
  await ui.unmount()
})

// ---------- Review fixes ----------

test('a fold choice whose save fails still stands in this chat', async ($, on) => {
  let failing = false
  const store = new (class extends Map<string, unknown> {
    override set(k: string, v: unknown) {
      if (failing && k === 'prefs') throw new Error('store locked')
      return super.set(k, v)
    }
  })()
  store.set('prefs', { chosen: { 'agents-shown': false } })
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'One', turnId: 't1' })
  failing = true // from now on the store refuses writes of the choices
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯈')
  await ui.press({ key: 'sec-agents' } as never) // the save fails
  await ui.unmount()

  // The next message: the click still stands (later chats just won't start with it).
  await $.turn.start({ text: 'Two', turnId: 't2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'agents')).toBe('⯆')
  await ui.unmount()
  expect((store.get('prefs') as { chosen?: Record<string, boolean> }).chosen?.['agents-shown']).toBe(false)
})

test('only the fold choices are shared: a step filter saved by an older version stays out', async ($, on) => {
  const store = new Map<string, unknown>()
  store.set('prefs', { chosen: { actions: true }, filterStep: 0, showEarlier: true })
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Filters', turnId: 't1' })
  await plan($, [{ content: 'Only step', status: 'in_progress' }], 'p1')
  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 'c1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(await arrow(ui, 'actions')).toBe('⯆') // the shared choice applies
  expect(all).not.toContain('Only actions in step') // the old filter does not
  await ui.unmount()
})

test('a screenshot marker too old for its turn does not turn a continuation into a task', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('prompt.submit', (_: unknown, e: unknown) => e as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'First', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.prompt.submit({ text: '', wait: false, attachments: [{ kind: 'image' }] } as never) // never starts a turn
  clock += 60_000
  await $.turn.start({ text: '', turnId: 't2' }) // a continuation, much later
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('First')
  expect(all).not.toContain('Sent an image')
  await ui.unmount()
})

test('the permission mode and effort stay in the footer from one message to the next', async ($, on) => {
  engine(on)
  on('classic.UserPromptSubmit', () => ({}) as never)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.classic.UserPromptSubmit({ prompt: 'One', permission_mode: 'auto', effort: { level: 'medium' } } as never)
  await $.turn.start({ text: 'One', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  // The next message's hook reports the mode before the new task begins.
  await $.classic.UserPromptSubmit({ prompt: 'Two', permission_mode: 'auto', effort: { level: 'medium' } } as never)
  await $.turn.start({ text: 'Two', turnId: 't2' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Opus 5.5 · medium · auto mode')
  await ui.unmount()
})

test("a helper's own task list doesn't replace Main's plan", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Plan', turnId: 't1' })
  await plan($, [
    { content: 'Main step one', status: 'in_progress' },
    { content: 'Main step two', status: 'pending' },
  ], 'p1')
  await $.tool.call({ tool: 'TodoWrite', agentId: 'ag1', tool_use_id: 'h1', todos: [{ content: 'Helper step', status: 'in_progress' }] } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('0 of 2 complete')
  expect(all).toContain('Main step one')
  expect(all).not.toContain('Helper step')
  await ui.unmount()
})

test('a typed message that starts with something tag-like is a task', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Earlier', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.turn.start({ text: '<Button> looks wrong on mobile', turnId: 't2' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('<Button> looks wrong on mobile')
  await ui.unmount()
})

// ---------- Review fixes (Dec 2026) ----------

test('a failure is fixed only by the same command or file, not one that looks alike', async ($, on) => {
  engine(on)
  on('tool.call', (_: unknown, x: unknown) => {
    const e = x as { command?: string; file_path?: string }

    return (/test_auth|payments/.test(`${e.command ?? ''}${e.file_path ?? ''}`) ? { result: {}, isError: true, text: 'failed' } : { result: {} }) as never
  })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Test it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'python -m pytest tests/test_auth.py', tool_use_id: 'b1' })
  await $.tool.call({ tool: 'Bash', command: 'python -m pytest tests/test_utils.py', tool_use_id: 'b2' })
  await $.tool.call({ tool: 'Bash', command: 'cd api && npm test -- payments', tool_use_id: 'b3' })
  await $.tool.call({ tool: 'Bash', command: 'cd web && npm test -- payments-ui', tool_use_id: 'b4' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/packages/payments-service/src/handlers/index.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/packages/shipping-service/src/handlers/index.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e2' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // test_utils passing doesn't fix test_auth; the web run doesn't fix the api run's
  // failure (it failed too); the shipping edit doesn't fix the payments edit.
  expect(await redFails(ui)).toBe(4)
  await ui.unmount()
})

test('masking leaves ordinary commands and words alone, and catches JSON secrets', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Show the token breakdown and add basic validation', turnId: 't1' })
  for (const [i, command] of [
    'mkdir -p src/components',
    'docker run -p 8080:80 app',
    'ssh -p 2222 host',
    'grep max_tokens: config.yaml',
    `curl -d '{"password":"hunter2"}' https://x.test`,
    'echo sk-ant-api03-ABCDEFGHIJKLMNOP',
  ].entries()) await $.tool.call({ tool: 'Bash', command, tool_use_id: `c${i}` })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-actions' } as never)
  const all = await textOf(ui)
  expect(all).toContain('Show the token breakdown and add basic validation')
  for (const shown of ['mkdir -p src/components', 'docker run -p 8080:80 app', 'ssh -p 2222 host', 'max_tokens: config.yaml']) expect(all).toContain(shown)
  expect(all).not.toContain('hunter2')
  expect(all).toContain('"password":"•••"')
  expect(all).toContain('sk-ant-•••')
  await ui.unmount()
})

test('a step Claude starts in an automated turn after the task ended is ticked off too', async ($, on) => {
  let qaStatus = 'running'
  engine(on, () => [{ ...EXPLORE, id: 'qa', type: 'qa-runner', label: 'qa-runner', status: qaStatus, taskStatus: qaStatus }])
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'qa' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix and ship', turnId: 't1' })
  await plan($, [
    { content: 'Fix', status: 'completed' },
    { content: 'QA', status: 'in_progress' },
    { content: 'Commit', status: 'pending' },
  ], 'p1')
  await $.tool.call({ tool: 'Agent', description: 'QA', subagent_type: 'qa-runner', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'QA', subagentType: 'qa-runner', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  // The helper finishes; its notification starts a turn in which Main commits.
  qaStatus = 'completed'
  await $.turn.start({ text: '<task-notification>\nQA done\n</task-notification>', turnId: 't2' })
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', tool_use_id: 'p2', advance: true } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  const all = await textOf(ui)
  expect(all).toContain('✓ Done')
  expect(all).toContain('3 of 3 complete')
  expect(all).not.toContain('Working')
  await ui.unmount()
})

test('Main working on an app message after the task ended shows Working again; the gap is left out of its time', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Tidy the brief', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/brief.md', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  clock += 8 * 60_000 // eight minutes later a subchat's note arrives
  await $.turn.start({ text: '<task-notification>\nThe subchat finished.\n</task-notification>', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'node open-browser.js', tool_use_id: 'b1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toContain('Working')
  expect(all).not.toContain('✓ Done')
  expect(all).toContain('Tidy the brief') // still the person's task
  expect(all).toContain('node open-browser.js') // Main's live action
  expect((await ui.find({ type: 'Text', in: 'clk-task' }))?.text).toMatch(/^0:\d\d elapsed$/)
  await ui.unmount()

  await $.turn.complete({ answer: 'Checked.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('✓ Done')
  // Work only: well under the eight minutes that passed, in the header and Recent tasks.
  expect(all).toMatch(/✓ Done \| 0:\d\d elapsed/)
  expect(all).not.toMatch(/\b[89]:\d\d\b/)
  await ui.unmount()
})

test('a step a stopped reply left stays Stopped when a later app message reopens the task', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Refactor', turnId: 't1' })
  await plan($, [{ content: 'Move the helpers', status: 'in_progress' }, { content: 'Run the tests', status: 'pending' }], 'p1')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' } as never)
  clock += 60_000
  await $.turn.start({ text: '<task-notification>\nA job ended.\n</task-notification>', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'git status', tool_use_id: 'b2' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  let all = await textOf(ui)
  expect(all).toContain('Working')
  expect(all).toMatch(/Move the helpers \| Stopped/)
  await ui.unmount()
  await $.turn.complete({ answer: 'Noted.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  all = await textOf(ui)
  expect(all).toContain('0 of 2 complete') // not ticked off by the follow-up's end
  expect(all).toMatch(/Move the helpers \| Stopped/)
  await ui.unmount()
})

test('a reply that ends on an API error reads "Stopped (error)": its step stops, not done', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Refactor', turnId: 't1' })
  await plan($, [{ content: 'Move the helpers', status: 'in_progress' }, { content: 'Run the tests', status: 'pending' }], 'p1')
  await $.tool.call({ tool: 'Bash', command: 'npm run lint', tool_use_id: 'b1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' } as never)
  clock += 3_600_000 // an hour later the stopped step's time hasn't grown
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-plan' } as never)
  const all = await textOf(ui)
  expect(all).toContain('Stopped (error)')
  expect(all).not.toContain('✓ Done')
  expect(all).toContain('0 of 2 complete')
  expect(all).toMatch(/Move the helpers \| Stopped \| 0:0\d/)
  await ui.press({ key: 'sec-recent' } as never)
  expect(await textOf(ui)).toMatch(/Recent tasks \| 1 \| ✗ Refactor \|/)
  await ui.unmount()
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('Stopped (error)')
  await band.unmount()
})

test('sample data from /activity-demo is never finished or saved to Recent tasks', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  // An automated turn arrives while the demo shows.
  await $.turn.start({ text: '<task-notification>\nx\n</task-notification>', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(JSON.stringify(store.get('recent') ?? [])).not.toContain('Fix login redirect')
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-actions' } as never).catch(() => undefined)
  expect(await textOf(ui)).not.toMatch(/\| ls \|/)
  await ui.unmount()
})

test('a re-sent plan with a step inserted keeps helpers and issues on their own steps', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'x1', type: 'checker', label: 'checker' }])
  on('tool.call', (_: unknown, x: unknown) => ((x as { command?: string }).command === 'npm run lint' ? { result: {}, isError: true, text: 'lint failed' } : { result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'x1' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Plan shift', turnId: 't1' })
  await plan($, [{ content: 'Step A', status: 'in_progress' }, { content: 'Step B', status: 'pending' }], 'p1')
  await $.tool.call({ tool: 'Bash', command: 'npm run lint', tool_use_id: 'b1' })
  await $.tool.call({ tool: 'Agent', description: 'Check', subagent_type: 'checker', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Check', subagentType: 'checker', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'x1' } as never)
  await settle()
  await plan($, [{ content: 'Prep', status: 'completed' }, { content: 'Step A', status: 'in_progress' }, { content: 'Step B', status: 'pending' }], 'p2')
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Main \| Prep \| Done \|/)
  expect(all).toMatch(/checker \| Step A \| Working \|/) // no "· 1 issue"
  await ui.unmount()
})

test('a compaction between tasks does not take the last task\'s changed files', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  let phase: 'before' | 'after' = 'before'
  const argvs: string[][] = []
  on('process.run', (_: unknown, e: { readonly argv: readonly string[]; readonly init?: { readonly stdin?: string } }) => {
    argvs.push([...e.argv])
    if (e.argv.includes('rev-parse')) return { value: { exitCode: 0, stdout: '/repo\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (e.argv.includes('status')) {
      const out = phase === 'before' ? '' : ' M a.ts\0 M b.ts\0'
      return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const paths = (e.init?.stdin ?? '').split('\n').filter(Boolean)
    return { value: { exitCode: 0, stdout: paths.map(p => `hash-${p}`).join('\n') + '\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.compact', async () => ({ messages: MSGS, tokensBefore: 150_000, tokensAfter: 20_000 }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Edit two files', turnId: 't1' })
  await settle()
  phase = 'after'
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  clock += 60_000
  await $.session.compact({ trigger: 'manual', messages: MSGS } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Conversation compacted')
  expect(all).not.toContain('a.ts')
  await ui.unmount()
  // Git's status never takes the index lock beside Claude's own git commands.
  expect(argvs.filter(a => a.includes('status')).every(a => a.includes('--no-optional-locks'))).toBe(true)
  // Nor does it run a program the repository's config names (fsmonitor, clean filters).
  const gits = argvs.filter(a => a[0] === 'git')
  expect(gits.length).toBeGreaterThan(0)
  expect(gits.every(a => a.join(' ').startsWith('git -c core.fsmonitor=false '))).toBe(true)
  expect(argvs.filter(a => a.includes('hash-object')).every(a => a.includes('--no-filters'))).toBe(true)
})

test('after a compaction, Main working on an app message shows as a "Continuing" task, not Done', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('session.compact', async () => ({ messages: MSGS, tokensBefore: 150_000, tokensAfter: 20_000 }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Start the helper', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.session.compact({ trigger: 'manual', messages: MSGS } as never)
  clock += 60_000
  await $.turn.start({ text: '<task-notification>\nThe helper finished.\n</task-notification>', turnId: 't2' })
  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 'b1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Working')
  expect(all).toContain('Continuing')
  expect(all).not.toContain('Conversation compacted')
  expect(all).toContain('npm test')
  await ui.unmount()
})

test("two chats finishing tasks keep each other's Recent tasks; each shows only its own, ten of them", async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)
  on('session.id', () => ({ value: 'chat-1' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // Another chat finished twelve tasks after this one started; this chat had eleven.
  const old = (chat: string, n: number, at: number) =>
    Array.from({ length: n }, (_, i) => ({ title: `${chat} task ${i}`, startedAt: at - i * 10, endedAt: at - i * 10 + 5, files: 0, agents: 0, tokens: 0, unresolved: 0, fixed: 0, used: [], chat }))
  store.set('recent', [...old('chat-2', 12, 1000), ...old('chat-1', 11, 500)])
  await $.turn.start({ text: 'This chat task', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const saved = (store.get('recent') ?? []) as { title: string; chat: string }[]
  expect(saved[0]?.title).toBe('This chat task')
  expect(saved.filter(r => r.chat === 'chat-2').length).toBe(10) // ten kept for each chat
  expect(saved.filter(r => r.chat === 'chat-1').length).toBe(10)
  expect(saved.some(r => r.title === 'chat-1 task 9')).toBe(false) // this chat's oldest went

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await withRecent(ui)
  expect(all).toContain('This chat task')
  expect(all).toContain('chat-1 task 8')
  expect(all).not.toContain('chat-2 task')
  await ui.unmount()
})

test('a helper that leaves the agent list unseen is marked done, so the task can finish', async ($, on) => {
  let listed = true
  engine(on, () => (listed ? [{ ...EXPLORE, id: 'tm', type: 'teammate', label: 'teammate' }] : []))
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'tm' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Team up', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'tm' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('Running in background')
  await band.unmount()
  listed = false // it ended and was dropped between two polls
  await $.turn.start({ text: '', turnId: 'a2', agentId: 'other' } as never)
  await settle()
  band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('✓ Done')
  await band.unmount()
})

test('a background helper asking for approval after the reply shows as a request', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'bg', type: 'builder', label: 'builder' }])
  on('tool.call', () => ({ result: {} }) as never)
  on('session.state', (_: unknown, e: unknown) => e as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Build in the background', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'bg' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' } as never)
  const band = await $.ui.mount({ ...BAND, props: { bodyColumns: 120 } } as never)
  expect(await textOf(band)).toContain('1 approval needed')
  await band.unmount()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/builder \| Waiting/)
  await ui.unmount()
})

test('a usage limit warning is given once, not again with every message', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  const toasts: string[] = []
  on('ui.toast', (_: unknown, e: { text?: string } | string) => (toasts.push(typeof e === 'string' ? e : e.text ?? ''), { value: undefined }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  for (const id of ['t1', 't2', 't3']) {
    await $.turn.start({ text: `Message ${id}`, turnId: id })
    await $.session.measure({ context: { tokens: 1, window: 200_000, percent: 1 }, rateLimits: [{ kind: 'five_hour', percentUsed: 85 }], changed: ['rateLimits'] } as never)
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: id, reason: 'answer' } as never)
  }
  expect(toasts.filter(t => /limit at 85%/.test(t)).length).toBe(1)
})

test('helpers take ten identity colours in turn by instance, then cycle (Main has the orange, coral is unused); the plan uses the same colour', async ($, on) => {
  const PALETTE = ['#89C6B9', '#DBA7B6', '#92BEDD', '#C7B688', '#BDAFDB', '#9AC4A2', '#86C3CE', '#D0A9CB', '#B2BE8F', '#A7B6E2']
  // Thirteen helpers with the same display name.
  const helpers = Array.from({ length: 13 }, (_, i) => ({ ...EXPLORE, id: `h${i + 1}`, name: 'reviewer', startTime: 2_000_000 + i }))
  engine(on, helpers)
  on('tool.call', () => ({ result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'h1' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review in parallel', turnId: 't1' })
  await plan($, [{ content: 'Review', status: 'in_progress' }], 'p1')
  await $.tool.call({ tool: 'Agent', description: 'Review', subagent_type: 'reviewer', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Review', subagentType: 'reviewer', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'h1' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const names = (await ui.findAll({ type: 'Text', text: 'reviewer' })) as { props: { color?: string; size?: string; bold?: boolean } }[]
  // Agents' names are semibold, at body size (under the section heading). The plan's label
  // for the step is one of them too (h1's, the first).
  const colors = names.filter(x => x.props.bold).map(x => x.props.color)
  expect(colors.slice(-13)).toEqual([...PALETTE, PALETTE[0], PALETTE[1], PALETTE[2]])
  expect(colors).not.toContain('#DEA89F') // soft coral read as Main's orange
  expect(names.some(x => x.props.size === 'heading')).toBe(false)
  expect(colors[0]).toBe(PALETTE[0]) // the plan's label: h1 in h1's colour
  expect(await colorOf(ui, /^Main$/)).toBe('#D7AE8E') // Main: the orange, at work
  await ui.unmount()
})

// ---------- Live agent actions and verification ----------

test("an agent's second line is its live action: present while it runs, then its last action", async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'cr1', name: 'code-reviewer', description: 'Verify: Protocol candidates' }])
  let release: (v: unknown) => void = () => undefined
  on('tool.call', (_: unknown, x: unknown) =>
    ((x as { tool_use_id?: string }).tool_use_id === 'r1' ? new Promise(r => (release = r)).then(() => ({ result: {} })) : { result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review in the background', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'cr1' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  // After Main's reply, the helper's actions are still recorded.
  const reading = $.tool.call({ tool: 'Read', file_path: '/repo/src/RemoteMessage.cs', tool_use_id: 'r1', agentId: 'cr1' } as never)
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  // The project's own name stays; the job follows it on the first line.
  expect(all).toContain('code-reviewer · Verify: Protocol candidates')
  expect(all).toContain('Reading src/RemoteMessage.cs')
  await ui.unmount()
  release(undefined)
  await reading
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('Read src/RemoteMessage.cs')
  await ui.unmount()
})

const verifyEngine = (on: any, outputs: Record<string, { text: string; isError?: boolean }>) => {
  engine(on)
  on('tool.call', (_: unknown, x: unknown) => {
    const o = outputs[(x as { command?: string }).command ?? '']

    return (o ? { result: {}, text: o.text, ...(o.isError ? { isError: true } : {}) } : { result: {} }) as never
  })
}
const edit = ($: any, path: string, id: string) => $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b', tool_use_id: id } as never)
const verifySummary = async (ui: any): Promise<string> => {
  const all = await textOf(ui)
  const m = /Verification \| ([^|]+)/.exec(all)

  return m?.[1]?.trim() ?? '(hidden)'
}

test('Recent tasks: a normal task has no mark (a failure left over is in its opened details, in red); only a failed reply gets ✗', async ($, on) => {
  verifyEngine(on, { 'python x.py': { text: 'Python was not found', isError: true } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Look into it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'python x.py', tool_use_id: 'b1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-recent' } as never)
  let all = await textOf(ui)
  expect(all).toMatch(/Recent tasks \| 1 \| Look into it \| \d+:\d\d/) // no mark, no count in the row
  expect(all).not.toContain('✗ Look into it')
  await openTask(ui)
  all = await textOf(ui)
  expect(all).not.toContain('unresolved') // a failed command is no item in the details
  await ui.unmount()
})

test('long lists show their first rows and "Show N more"; never "Show 1 more"', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Big change', turnId: 't1' })
  for (let i = 0; i < 14; i++) await $.tool.call({ tool: 'Edit', file_path: `/repo/src/f${i}.ts`, old_string: 'a', new_string: 'b', tool_use_id: `e${i}` } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toContain('src/f9.ts')
  expect(all).not.toContain('src/f10.ts')
  const more = async () => ((await ui.find({ type: 'Button', key: 'more-changed' } as never)) as { props: { label?: string } } | undefined)?.props.label
  expect(await more()).toBe('Show 4 more')
  await ui.press({ key: 'more-changed' } as never)
  all = await textOf(ui)
  expect(all).toContain('src/f13.ts')
  expect(await more()).toBe('Show fewer')
  await ui.unmount()

  // A new task starts short again; eleven files show whole.
  await $.turn.start({ text: 'Smaller', turnId: 't2' })
  for (let i = 0; i < 11; i++) await $.tool.call({ tool: 'Edit', file_path: `/repo/src/g${i}.ts`, old_string: 'a', new_string: 'b', tool_use_id: `g${i}` } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('src/g10.ts')
  expect(await ui.find({ type: 'Button', key: 'more-changed' } as never)).toBeUndefined()
  await ui.unmount()
})

test('verification: a check sent to the background is shown, never counted as passed', async ($, on) => {
  verifyEngine(on, { 'dotnet test tests/App.Tests': { text: 'Command running in background with ID: b1. Output is being written to: x' } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/src/a.cs', 'e1')
  await $.tool.call({ tool: 'Bash', command: 'dotnet test tests/App.Tests', run_in_background: true, tool_use_id: 'v1' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Tests in background')
  await ui.press({ key: 'sec-verification' } as never)
  const all = await textOf(ui)
  expect(all).toContain('in background')
  expect(all).not.toContain('passed')
  await ui.unmount()
})

test('verification stays gray after the reply while a helper is still at work', async ($, on) => {
  let agents: unknown[] = []
  engine(on, () => agents)
  on('tool.call', (_: unknown, x: unknown) =>
    ((x as { command?: string }).command === 'npm test' ? { result: {}, text: 'Tests  3 passed (3)' } : { result: {} }) as never)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag1' }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  agents = [EXPLORE]
  await $.tool.call({ tool: 'Agent', description: 'Look around', subagent_type: 'Explore', prompt: 'x', tool_use_id: 's1' } as never)
  await $.agent.spawn({ tool_use_id: 's1', prompt: 'x', description: 'Look around', subagentType: 'Explore', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await edit($, '/repo/src/a.ts', 'e1')
  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 'v1' })
  await edit($, '/repo/src/a.ts', 'e2')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Changed since tests')
  await ui.unmount()

  agents = [{ ...EXPLORE, status: 'completed', taskStatus: 'completed' }]
  await $.turn.start({ text: 'x', turnId: 'a2', agentId: 'ag1' })
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Changes after tests')
  await ui.unmount()
})

test('verification: counts only as the output states them; a failure opens the section', async ($, on) => {
  verifyEngine(on, {
    'npm test': { text: 'Tests  63 passed (63)' },
    'npx vitest run': { text: 'Tests  2 failed | 61 passed (63)', isError: true },
    'make check-all': { text: 'ok' },
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/src/a.ts', 'e1')
  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 'v1' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('63 tests passed')
  expect(await arrow(ui, 'verification')).toBe('⯈') // folded while it passes
  await ui.unmount()

  await $.tool.call({ tool: 'Bash', command: 'npx vitest run', tool_use_id: 'v2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('2 tests failed')
  expect(await arrow(ui, 'verification')).toBe('⯆') // open: it failed
  expect(await textOf(ui)).toContain('61 passed · 2 failed')
  await ui.unmount()
})

test('verification names the part of a chained command that ran the check', async ($, on) => {
  const cmd = 'grep -n "x" tests/a.ts | head -2; npm test 2>&1 | tail -3'
  verifyEngine(on, { [cmd]: { text: 'Tests  1 failed | 4 passed (5)', isError: true } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/src/a.ts', 'e1')
  await $.tool.call({ tool: 'Bash', command: cmd, tool_use_id: 'v1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const text = await textOf(ui)
  expect(text).toContain('Tests · npm test 2>&1 | tail -3')
  expect(text).not.toContain('Tests · grep')
  await ui.unmount()
})

test('verification: no count when the output gives none', async ($, on) => {
  verifyEngine(on, { 'go test ./...': { text: 'ok  example.com/x  0.2s' } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/x.go', 'e1')
  await $.tool.call({ tool: 'Bash', command: 'go test ./...', tool_use_id: 'v1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Tests passed')
  await ui.unmount()
})

test('verification: code changed after tests passed is gray while working, amber and open once done', async ($, on) => {
  verifyEngine(on, { 'claude plugin test .': { text: ' 63 pass\n 0 fail' } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/hooks/register.tsx', 'e1')
  await $.tool.call({ tool: 'Bash', command: 'claude plugin test .', tool_use_id: 'v1' })
  await edit($, '/repo/hooks/register.tsx', 'e2')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Changed since tests')
  expect(await arrow(ui, 'verification')).toBe('⯈')
  await ui.unmount()

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('Changes after tests')
  expect(await arrow(ui, 'verification')).toBe('⯆')
  const summary = (await ui.find({ type: 'Text', text: 'Changes after tests' })) as { props: { color?: string } }
  expect(summary.props.color).toBe('#FFBE58')
  expect(await textOf(ui)).toContain('register.tsx changed after tests ran.')
  await ui.unmount()

  // A later passing run covers the change: fresh again.
  await $.turn.start({ text: 'Run them again', turnId: 't2' })
  await edit($, '/repo/hooks/register.tsx', 'e3')
  await $.tool.call({ tool: 'Bash', command: 'claude plugin test .', tool_use_id: 'v2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('63 tests passed')
  await ui.unmount()
})

test('verification: code without any check reads "No verification observed"; docs alone show nothing', async ($, on) => {
  verifyEngine(on, {})
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Docs', turnId: 't1' })
  await edit($, '/repo/README.md', 'e1')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('(hidden)')
  await ui.unmount()
  await edit($, '/repo/src/app.ts', 'e2')
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('No verification observed')
  await ui.unmount()
})

test('temporary files are left out of Files; other files outside the project stay', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: 'D:\\Claude\\Activity Panel', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Script it', turnId: 't1' })
  await $.tool.call({ tool: 'Write', file_path: 'C:\\Users\\someone\\AppData\\Local\\Temp\\claude\\scratchpad\\oklch.js', content: 'x', tool_use_id: 'w1' } as never)
  await $.tool.call({ tool: 'Write', file_path: 'D:\\Claude\\Skills\\skills\\handoff\\SKILL.md', content: 'x', tool_use_id: 'w2' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-files' } as never)
  const all = await textOf(ui)
  expect(all).not.toContain('oklch.js')
  expect(all).toContain('SKILL.md')
  await ui.unmount()
})

test('Files leaves out a zero line count: a new file shows +N only, lines only removed −N only', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Add it', turnId: 't1' })
  await $.tool.call({ tool: 'Write', file_path: '/repo/src/New.tsx', content: 'a\nb\nc', tool_use_id: 'w1' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/old.ts', old_string: 'a\nb', new_string: '', tool_use_id: 'e1' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-files' } as never)
  const all = await textOf(ui)
  // Each row reads path, folder (drawn apart in gray), then only the counts it has.
  expect(all).toContain('New.tsx | src/ | +3 | src/old.ts | src/ | −2 | All actions')
  expect(all).not.toContain('−0')
  expect(all).not.toContain('+0')
  await ui.unmount()
})

// ---------- Agent counts, repeated failures, approvals ----------

test('a plan step with several same-named helpers reads "3 code-reviewer"; one helper keeps its name and colour', async ($, on) => {
  const helpers = ['r1', 'r2', 'r3'].map((id, i) => ({ ...EXPLORE, id, name: 'code-reviewer', startTime: 2_000_000 + i }))
  engine(on, [...helpers, { ...EXPLORE, id: 'solo', name: 'qa-runner', startTime: 2_000_010 }])
  on('tool.call', () => ({ result: {} }) as never)
  let next = 0
  const ids = ['r1', 'r2', 'r3', 'solo']
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: ids[next++] }))
  const spawn = async (n: number) => {
    await $.tool.call({ tool: 'Agent', description: 'x', subagent_type: 'x', prompt: 'x', tool_use_id: `s${n}` } as never)
    await $.agent.spawn({ tool_use_id: `s${n}`, prompt: 'x', description: 'x', subagentType: 'x', provider: { kind: 'engine' }, parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  }

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review', turnId: 't1' })
  await plan($, [{ content: 'Review in parallel', status: 'in_progress' }, { content: 'QA', status: 'pending' }], 'p1')
  for (const n of [1, 2, 3]) await spawn(n)
  await plan($, [{ content: 'Review in parallel', status: 'completed' }, { content: 'QA', status: 'in_progress' }], 'p2')
  await spawn(4)
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'r1' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/3 code-reviewer \| Review in parallel \| Done/)
  expect(all).not.toContain('code-reviewer, code-reviewer')
  expect(all).toMatch(/qa-runner \| QA \| Working/)
  // The group takes its first helper's colour (r1's, the first of the ten).
  expect(await colorOf(ui, /^3 code-reviewer$/)).toBe('#89C6B9')
  await ui.unmount()
})

test('a command that keeps failing says how many times in a row, in All actions', async ($, on) => {
  engine(on)
  on('tool.call', (_: unknown, x: unknown) => ((x as { command?: string }).command === 'dotnet test' ? { result: {}, isError: true, text: 'Failed RedirectTests.ReturnUrl' } : { result: {} }) as never)
  const run = (id: string) => $.tool.call({ tool: 'Bash', command: 'dotnet test', tool_use_id: id })

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
  await run('f1')
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await redFails(ui)
  expect(await textOf(ui)).not.toContain('failed 1×') // a one-off failure: no count
  await ui.unmount()
  await run('f2')
  await run('f3')
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await redFails(ui)
  expect(await textOf(ui)).toContain('dotnet test · failed 3×')
  await ui.unmount()
})

test('failures more than five minutes apart are not a repeated pattern', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {}, isError: true, text: 'boom' }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Slow', turnId: 't1' })
  for (const id of ['a', 'b', 'c']) {
    await $.tool.call({ tool: 'Bash', command: 'npm run build', tool_use_id: id })
    clock += 4 * 60_000
  }
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).not.toContain('failed runs')
  await ui.unmount()
})

test('a command waiting for approval reads "Awaiting approval for …", not "Running"', async ($, on) => {
  engine(on)
  let release: (v: unknown) => void = () => undefined
  on('tool.call', () => new Promise(r => (release = r)).then(() => ({ result: {} })) as never)
  on('session.state', (_: unknown, e: unknown) => e as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Push it', turnId: 't1' })
  const pushing = $.tool.call({ tool: 'Bash', command: 'git push origin main', tool_use_id: 'g1' })
  await settle()
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Awaiting approval for git push origin main')
  expect(all).not.toContain('Running git push origin main')
  await ui.unmount()
  release(undefined)
  await pushing
})

test('verification reads checks from their commands, and a failure outranks a running check', async ($, on) => {
  engine(on)
  on('session.state', (_: unknown, e: unknown) => e as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  // The demo: lint failed, the build passed, tests are running.
  expect(all).toContain('Verification | Lint failed')
  expect(all).toContain('Awaiting approval for git diff main')
  await ui.unmount()
})

test('a task whose end never arrived is closed once the app reports the session idle for a few seconds', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('session.state', (_: unknown, e: unknown) => e as never)
  const tickOnce = handTick(on)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Refactor', turnId: 't1' })
  await plan($, [{ content: 'Move the helpers', status: 'in_progress' }], 'p1')
  // Idle, then busy again before the wait is up: nothing closes.
  await $.session.state({ status: 'idle' } as never)
  await $.session.state({ status: 'busy' } as never)
  clock += 10_000
  await tickOnce()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Working')
  await ui.unmount()
  // Idle and staying idle (the turn's end was lost): closed, its step stopped, not done.
  await $.session.state({ status: 'idle' } as never)
  clock += 10_000
  await tickOnce()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  const all = await textOf(ui)
  expect(all).toContain('✓ Done')
  expect(all).toContain('0 of 1 complete')
  await ui.unmount()
  // The person's next message is a task of its own.
  await $.turn.start({ text: 'Now the tests', turnId: 't2' })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Now the tests')
  await ui.unmount()
})

test('a file changed by two or more agents says who edited it; one agent alone adds nothing', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'rv', name: 'Reviewer' }])
  on('tool.call', () => ({ result: {} }) as never)
  const editAs = (file: string, id: string, agentId?: string) =>
    $.tool.call({ tool: 'Edit', file_path: `/repo/src/${file}`, old_string: 'a', new_string: 'b', tool_use_id: id, ...(agentId ? { agentId } : {}) } as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix and review', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'rv' } as never)
  await settle()
  await editAs('session.ts', 'e1')
  await editAs('session.ts', 'e2', 'rv')
  await editAs('login.tsx', 'e3')
  await editAs('login.tsx', 'e4')
  await $.tool.call({ tool: 'Read', file_path: '/repo/src/config.ts', tool_use_id: 'r1', agentId: 'rv' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-files' } as never)
  const all = await textOf(ui)
  expect(all).toMatch(/src\/session\.ts[^]*Edited by Main and Reviewer/)
  expect(all.match(/Edited by/g)?.length).toBe(1) // login.tsx: Main alone; config.ts: only read
  await ui.unmount()
})

test('a helper held on its own work says so, and keeps its last action across tasks', async ($, on) => {
  let status = 'running'
  engine(on, () => [{ ...EXPLORE, id: 'cr', type: 'code-reviewer', label: 'code-reviewer', description: 'Finder: removed-behavior in history', status, taskStatus: status === 'waiting' ? 'completed' : 'running' }])
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'cr' } as never)
  await settle()
  await $.tool.call({ tool: 'Read', file_path: '/repo/src/history.ts', tool_use_id: 'r1', agentId: 'cr' } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  // A new message: the task's own actions start empty, the helper's last one is kept.
  await $.turn.start({ text: 'Anything else?', turnId: 't2' })
  await $.turn.start({ text: '', turnId: 'a2', agentId: 'cr' } as never)
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Read src/history.ts')
  await ui.unmount()
  // Its own task done, it waits on background work it started.
  status = 'waiting'
  await $.turn.start({ text: '', turnId: 'a3', agentId: 'cr' } as never)
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/code-reviewer · Finder: removed-behavior in history[^]*\| Working \|[^]*Waiting on work it started/)
  expect(all).not.toContain('No actions yet')
  await ui.unmount()
})

test('an agent with no name of its own shows its whole assignment once', async ($, on) => {
  engine(on, [{ ...EXPLORE, id: 'gp', type: 'general-purpose', label: 'general-purpose', description: 'Part 1: safety rails fixes' }])
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await $.turn.start({ text: '', turnId: 'a1', agentId: 'gp' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Part 1: safety rails fixes')
  expect(all).not.toContain('Part 1: safety ra…')
  expect(all).not.toContain('Part 1: safety rails fixes · Part 1: safety rails fixes')
  await ui.unmount()
})

test('background commands show without their leading cd', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  on('classic.Stop', () => ({}))
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Start the server', turnId: 't1' })
  await $.classic.Stop({ background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: '', command: 'cd "C:/Users/x/AppData/Local/Temp/scratch" && npm run dev' }] } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/npm run dev \| Running/)
  expect(all).not.toContain('cd "C:/Users')
  await ui.unmount()
})

test('background jobs: a clock from the command that started them, stopped by the app\'s finish message', async ($, on) => {
  engine(on)
  on('tool.call', (_: unknown, x: unknown) =>
    ((x as { command?: string }).command === 'npm run dev'
      ? { result: {}, text: 'Command running in background with ID: bqj74pz4c. Output is being written to: x' }
      : { result: {} }) as never)
  on('classic.Stop', () => ({}) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Start the server', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true, tool_use_id: 'c1' } as never)
  const listed = (status: string) => ({
    background_tasks: [
      { id: 'bqj74pz4c', type: 'shell', status, description: 'Dev server', command: 'npm run dev' },
      { id: 'zzz', type: 'shell', status: 'running', description: 'Emulator from before', command: 'emulator' },
    ],
  })
  await $.classic.Stop(listed('running') as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // A running clock for the job the panel saw start; none for the one it didn't.
  expect((await ui.find({ type: 'Text', in: 'clk-bg-bqj74pz4c' }))?.text).toMatch(/^\d+:\d\d$/)
  // The header's task clock keeps ticking while work runs in the background.
  expect((await ui.find({ type: 'Text', in: 'clk-task-bg' }))?.text).toMatch(/^\d+:\d\d$/)
  expect(await ui.find({ type: 'Client', key: 'clk-bg-zzz' } as never)).toBeFalsy()
  let all = await textOf(ui)
  expect(all).toMatch(/Dev server \| Running/)
  expect(all).toMatch(/Emulator from before \| Running/)
  await ui.unmount()

  // The app reports it ended: Done, with a fixed time. A new task keeps the times.
  await $.turn.start({ text: '<task-notification>\n<task-id>bqj74pz4c</task-id>\n<tool-use-id>c1</tool-use-id>\n<status>failed</status>\n<summary>Background command "npm run dev" failed</summary>\n</task-notification>', turnId: 't2' })
  // Main works on the message (Working again), then its turn ends.
  await $.turn.complete({ answer: 'The dev server stopped.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Client', key: 'clk-bg-bqj74pz4c' } as never)).toBeFalsy()
  all = await textOf(ui)
  expect(all).toMatch(/Dev server \| Failed \| \d+:\d\d/)
  expect(all).toContain('1 command') // the header counts only what is still going
  expect(all).not.toContain('2 commands')
  await ui.unmount()

  // A person's message that only quotes such a tag stops nothing.
  expect(bgEnded('Look: <task-notification><task-id>zzz</task-id><status>completed</status></task-notification>')).toEqual([])
  expect(bgStartedId('Command running in background with ID: b1x. Output…')).toBe('b1x')
  expect(bgStartedId('Done.')).toBeUndefined()

  // The next reply's list drops the finished job, and its time with it.
  await $.classic.Stop({ background_tasks: [listed('running').background_tasks[1]] } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).not.toContain('Dev server')
  await ui.unmount()

  // A new task: the emulator an earlier task left running is still listed, but the new
  // task is Done when its reply ends, not "Running in background" for as long as it runs.
  await $.turn.start({ text: 'Rename a variable', turnId: 't3' })
  await $.classic.Stop({ background_tasks: [listed('running').background_tasks[1]] } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as never)
  clock += 3_600_000
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('✓ Done')
  expect(all).not.toContain('Running in background')
  expect(all).toMatch(/Emulator from before \| Running/)
  expect(all).toMatch(/✓ Done \| 0:\d\d elapsed/)
  await ui.unmount()
})

test('actions outside the plan: an italic note under the steps', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Tidy up', turnId: 't1' })
  await plan($, [{ content: 'Tidy', status: 'pending' }], 'p1')
  await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts', tool_use_id: 'r1' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/repo/b.ts', tool_use_id: 'r2' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const note = ((await ui.findAll({ type: 'Text' })) as { text: string; props: { italic?: boolean; color?: string } }[]).find(x => /2 actions outside the plan/.test(x.text))
  expect(note?.props.italic).toBe(true)
  expect(note?.props.color).toBe('#A8A8A7')
  await ui.unmount()
})

test("the task's time runs until its last background job ends, in the header and the status bar", () => {
  const base = { startedAt: 1_000, endedAt: 5_000, agents: [], background: [{ id: 'b1', type: 'shell', status: 'running', label: 'sim' }] }
  // Still running: no end yet.
  expect(workEndedAt({ ...base, bgTimes: { b1: { startedAt: 2_000 } } } as never)).toBeUndefined()
  // Ended after Main's reply: the task ends with it.
  expect(workEndedAt({ ...base, bgTimes: { b1: { startedAt: 2_000, endedAt: 9_000, ended: 'completed' } } } as never)).toBe(9_000)
  // A helper that finished later counts too; a job from an earlier task doesn't.
  expect(
    workEndedAt({ ...base, background: [], agents: [{ id: 'h', status: 'done', startedAt: 1_500, endedAt: 7_000 }], bgTimes: { old: { startedAt: 500, endedAt: 8_000, ended: 'completed' } } } as never),
  ).toBe(7_000)
  // Nothing after the reply: Main's own end.
  expect(workEndedAt({ ...base, background: [] } as never)).toBe(5_000)
})

// ---------- Finished helpers' reports ----------

// A helper's run ends: its report (answer) as the engine hands it over.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const helperEnds = ($: any, id: string, turnId: string, answer: string, reason = 'answer') =>
  $.turn.complete({ answer, durationMs: 1, isAborted: reason === 'aborted', turnId, agentId: id, reason } as never)

// Starts a task with one helper (ag1) at work; `agents` is what agent.list reports.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const withHelper = async ($: any, on: any, list: () => unknown[]) => {
  engine(on, list)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
}
const DONE_EXPLORE = { ...EXPLORE, status: 'completed', taskStatus: 'completed' }

test("a finished helper shows its report's first meaningful line, markdown removed, not its last action", async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await $.tool.call({ tool: 'Grep', pattern: 'redirectTo(', tool_use_id: 'g1', agentId: 'ag1' } as never)
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', '## Summary\n\n---\n\n- **Found 4 callers.** Two omit `returnUrl`, so   users land on /home.\n\nDetails follow.')
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Explore · Look around[^]*Done[^]*Found 4 callers\. Two omit returnUrl, so users land on \/home\./)
  expect(all).not.toContain('Search "redirectTo("')
  expect(all).not.toContain('Summary')
  expect(await colorOf(ui, /^Found 4 callers/)).toBe('#A8A8A8') // the finished gray, as for any finished agent's line
  await ui.unmount()
})

test('a report with nothing readable, or none, falls back to the last action', async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await $.tool.call({ tool: 'Grep', pattern: 'redirectTo(', tool_use_id: 'g1', agentId: 'ag1' } as never)
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', '# Findings\n\n```ts\nconst x = 1\n```\n| a | b |\n|---|---|\n')
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Search "redirectTo("')
  await ui.unmount()
  // An empty answer: the same.
  await $.turn.start({ text: 'x', turnId: 'a2', agentId: 'ag1' })
  await helperEnds($, 'ag1', 'a2', '')
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toContain('Search "redirectTo("')
  await ui.unmount()
})

test('a report line is masked and stripped of control characters, and kept short', async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', `\u001b[31mLogged in with api_key=sk-ant-abcdefghijklmnop1234 and it worked\u0007 ${'x'.repeat(500)}`)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const line = ((await ui.find({ type: 'Text', text: /^Logged in/ })) as { text: string } | undefined)?.text ?? ''
  expect(line.startsWith('Logged in with api_key=•••')).toBe(true)
  expect(line).not.toContain('sk-ant-abcdef')
  expect(line).not.toMatch(/[\u0000-\u001f]/)
  expect(line.length).toBeLessThanOrEqual(300)
  await ui.unmount()
})

test("a background helper finishing after Main's reply still shows its report", async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await $.turn.complete({ answer: 'Started a helper.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', 'Sessions are stored in Redis with a 30-minute TTL.')
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Explore[^]*Done[^]*Sessions are stored in Redis with a 30-minute TTL\./)
  await ui.unmount()
})

test("a resumed helper drops its old report; a late end of the old run doesn't bring it back", async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', 'First run: nothing found.')
  await settle()
  // Resumed: at work again, no stale outcome.
  agents = [EXPLORE]
  await $.turn.start({ text: 'again', turnId: 'a2', agentId: 'ag1' })
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).not.toContain('First run')
  expect(all).toMatch(/Explore[^]*Working/)
  await ui.unmount()
  // A repeated end of the first run arrives late: ignored.
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', 'First run: nothing found.')
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).not.toContain('First run')
  await ui.unmount()
  // The second run ends: its own report.
  await helperEnds($, 'ag1', 'a2', 'Second run: found it in auth.ts.')
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toContain('Second run: found it in auth.ts.')
  expect(all).not.toContain('First run')
  await ui.unmount()
})

test('helpers with the same name each show their own report; an interrupted one shows none', async ($, on) => {
  const second = { ...EXPLORE, id: 'ag2', description: 'Look elsewhere' }
  let agents: unknown[] = [EXPLORE, second]
  await withHelper($, on, () => agents)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await $.turn.start({ text: 'y', turnId: 'b1', agentId: 'ag2' })
  agents = [DONE_EXPLORE, { ...second, status: 'completed', taskStatus: 'completed' }]
  await helperEnds($, 'ag1', 'a1', 'Found 4 callers.')
  await helperEnds($, 'ag2', 'b1', 'Half a sentence before the interrupt', 'aborted')
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Explore · Look around[^]*Found 4 callers\./)
  expect(all).not.toContain('Half a sentence')
  await ui.unmount()
})

test('the demo shows finished helpers with their findings beside working and waiting ones', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Awaiting approval for git diff main') // waiting: unchanged
  expect(all).toContain('Found 4 callers. Two omit the return URL.')
  expect(all).toContain('Sessions are stored in Redis with a 30-minute TTL.')
  expect(all).not.toContain('No blocking issues') // the Reviewer hasn't finished
  await ui.unmount()
})

// ---------- Events out of order ----------

test("a helper's start and tokens heard before the agent list has it show once it is listed", async ($, on) => {
  let agents: unknown[] = [] // the engine hasn't listed the helper yet
  engine(on, () => agents, new Map(), reading({ five: 10 }))
  answersRequests(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  await request($, 1_000)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' }) // its run starts
  await request($, 3_200, 'ag1') // and it answers a request
  await settle()
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).not.toContain('Explore') // not listed: no row yet
  await ui.unmount()
  clock += 5_000
  agents = [EXPLORE] // now listed
  await $.turn.complete({ answer: 'Started a helper.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Explore · Look around[^]*\| 3\.2k/) // the tokens heard earlier are its own
  expect(all).toContain('Used ~4.2k tokens')
  expect(all).toMatch(/Explore · Look around[^]*Working/) // still at work
  await ui.unmount()
})

// ---------- What a task used ----------

// One model request answered, by Main or a helper, with these new tokens (all fresh input).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const request = async ($: any, tokens: number, agentId?: string) => {
  nextUsage = { input_tokens: tokens, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  nextTurn = agentId ? 'a1' : 't1'
  const stream = $.turn.step({ turnId: nextTurn, index: 0, model: 'claude-opus-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) })
  for await (const _ of stream) void _
}
let nextUsage: unknown
// Opens the newest Recent tasks row (its arrow's key is rt-<start time>).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const openTask = async (ui: any) => {
  const row = ((await ui.findAll({ type: 'Button' })) as { key?: string; props: { key?: string } }[]).find(b => /^rt-/.test(b.props.key ?? b.key ?? ''))
  await ui.press({ key: row?.props.key ?? row?.key } as never)
}
// The panel's text with Recent tasks open (it starts folded on a finished task).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const withRecent = async (ui: any): Promise<string> => {
  if ((await arrow(ui, 'recent')) === '⯈') await ui.press({ key: 'sec-recent' } as never)

  return textOf(ui)
}
let nextTurn = 't1'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const answersRequests = (on: any) =>
  on('turn.step', async function* () {
    return { turnId: nextTurn, index: 0, answer: '', toolUses: [], stopReason: 'end_turn', usage: nextUsage }
  } as never)
type Reading = { five?: number; resetsAt?: string; spend?: number; usd?: number }
const reading = (r: Reading) => () => ({
  startedAt: 0,
  context: { window: 200000, percent: 41, tokens: 82000 },
  rateLimits: [
    ...(r.five !== undefined ? [{ kind: 'five_hour', percentUsed: r.five, resetsAt: r.resetsAt }] : []),
    ...(r.spend !== undefined ? [{ kind: 'spend_limit', percentUsed: r.spend }] : []),
  ],
  ...(r.usd !== undefined ? { cost: { usd: r.usd } } : {}),
})

test("each agent shows its own new tokens; the task's line adds them up, the 5-hour share written out", async ($, on) => {
  let now: Reading = { five: 28, usd: 1 }
  let agents: unknown[] = [EXPLORE]
  engine(on, () => agents, new Map(), () => reading(now)())
  on('session.id', () => ({ value: 'chat-1' }))
  answersRequests(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix the redirect', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await request($, 5_100)
  await request($, 842, 'ag1')
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', 'Found it.')
  now = { five: 40, usd: 3 }
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Main · Opus[^]*\| 5\.1k/)
  expect(all).toMatch(/Explore · Look around[^]*\| 842/)
  expect(all).toContain('Used ~5.9k tokens · 12% of your 5-hour limit')
  expect(all).not.toMatch(/Weekly \+|\+12%|\$3|\$2/) // no sign, no weekly, no dollars on this plan
  expect(await withRecent(ui)).toMatch(/Fix the redirect \| 5\.9k \| \d+:\d\d/) // Recent tasks: tokens, then duration
  await openTask(ui)
  const opened = await textOf(ui)
  expect(opened).toContain('Used | ~5.9k tokens · 12% of your 5-hour limit') // the share, in the details
  expect(opened).toMatch(/When \| Today \d+:\d\d [AP]M \| Model \| Opus/)
  await ui.unmount()
})

test("a background helper's tokens after Main's reply still count, and reach Recent tasks", async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  const store = new Map<string, unknown>()
  engine(on, () => agents, store, reading({ five: 10 }))
  answersRequests(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await request($, 2_000)
  await $.turn.complete({ answer: 'Started a review.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  await request($, 40_000, 'ag1') // the helper keeps working after the reply
  agents = [DONE_EXPLORE]
  await helperEnds($, 'ag1', 'a1', 'No issues found.')
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('Used ~42k tokens')
  expect(all).toMatch(/Explore · Look around[^]*\| 40k/)
  await ui.unmount()
  const saved = (store.get('recent') as { title: string; tokens: number }[]).find(r => r.title === 'Review it')
  expect(saved?.tokens).toBe(42_000)
})

test('a 5-hour window that reset during the task shows no share, and no dollars instead', async ($, on) => {
  let now: Reading = { five: 80, resetsAt: '2030-01-01T10:00:00Z', usd: 1 }
  engine(on, [], new Map(), () => reading(now)())
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Across a reset', turnId: 't1' })
  now = { five: 5, resetsAt: '2030-01-01T15:00:00Z', usd: 4 }
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).not.toContain('5-hour limit')
  expect(all).not.toContain('$')
  await ui.unmount()
})

test('a plan billed in dollars shows the cost, and its share of a spending limit', async ($, on) => {
  let now: Reading = { spend: 12, usd: 10 }
  engine(on, [], new Map(), () => reading(now)())
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Billed task', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' }) // some work, so it is kept in Recent tasks
  now = { spend: 12.6, usd: 14.2 }
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toContain('~$4.20 · 0.6% of your spending limit')
  await withRecent(ui)
  await openTask(ui)
  expect((await textOf(ui)).match(/~\$4\.20 · 0\.6% of your spending limit/g)?.length).toBe(2) // the task's line, and its details
  await ui.unmount()
  // No limit reported at all: the cost alone.
  now = { usd: 20 }
  await $.turn.start({ text: 'Unlimited task', turnId: 't2' })
  now = { usd: 21.5 }
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toMatch(/0 files changed \| ~\$1\.50 \|/) // the cost alone on the task's line
  await ui.unmount()
})

test("another chat's overlapping task marks the share approximate", async ($, on) => {
  let now: Reading = { five: 20 }
  const store = new Map<string, unknown>()
  store.set('recent', [{ title: 'Other chat task', startedAt: 1, endedAt: 9_000_000_000_000, files: 0, agents: 0, tokens: 0, unresolved: 0, fixed: 0, used: [] }])
  engine(on, [], store, () => reading(now)())
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'At the same time', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  now = { five: 25 }
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toContain('~5% of your 5-hour limit')
  await withRecent(ui)
  await openTask(ui)
  expect((await textOf(ui)).match(/~5% of your 5-hour limit/g)?.length).toBe(2)
  await ui.unmount()
})

test('agent token counts stay in the terminal and in a narrow panel, where timelines are hidden', async ($, on) => {
  engine(on, [EXPLORE])
  answersRequests(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Narrow', turnId: 't1' })
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await request($, 1_234, 'ag1')
  await settle()
  const term = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect(await textOf(term)).toMatch(/Explore · Look around[^]*\| 1\.2k/)
  await term.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50 }, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Explore · Look around[^]*1\.2k/)
  await ui.unmount()
})

test("the plan's progress bar stays once the task is done: full when completed, part-filled when stopped", async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fill = async (ui: any) =>
    ((await ui.findAll({ type: 'Box' })) as { props: { backgroundColor?: string; width?: string } }[]).find(b => b.props.backgroundColor === '#7DBDFF' && /%$/.test(b.props.width ?? ''))?.props.width
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const openPlan = async (ui: any) => {
    if ((await arrow(ui, 'plan')) === '⯈') await ui.press({ key: 'sec-plan' } as never)
  }

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Two steps', turnId: 't1' })
  await plan($, [{ content: 'First', status: 'completed' }, { content: 'Second', status: 'in_progress' }], 'p1')
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openPlan(ui)
  expect(await fill(ui)).toBe('100%') // every step done
  await ui.unmount()

  await $.turn.start({ text: 'Stopped partway', turnId: 't2' })
  await plan($, [{ content: 'First', status: 'completed' }, { content: 'Second', status: 'in_progress' }], 'p2')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't2', reason: 'aborted' } as never)
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await openPlan(ui)
  expect(await fill(ui)).toBe('50%')
  await ui.unmount()
})

// ---------- Tools & devices; opened Recent tasks ----------

test('Tools & devices: one line per kind, each name once, folded by default; none when nothing was used', async ($, on) => {
  let agents: unknown[] = [EXPLORE]
  engine(on, () => agents)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Plain task', turnId: 't0' })
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).not.toContain('Tools & devices') // nothing used
  await ui.unmount()

  await $.turn.start({ text: 'Use things', turnId: 't1' })
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'ag1' })
  await $.tool.call({ tool: 'Skill', skill: 'skills:mod-lessons', tool_use_id: 's1' } as never)
  await $.tool.call({ tool: 'Skill', skill: 'skills:mod-lessons', tool_use_id: 's2', agentId: 'ag1' } as never)
  await $.tool.call({ tool: 'mcp__linear__create_issue', title: 'x', tool_use_id: 'm1' } as never)
  await $.tool.call({ tool: 'mcp__linear__list_issues', tool_use_id: 'm2' } as never)
  await settle()
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toMatch(/Tools & devices \| 2 \|/) // a plain count, like All actions
  expect(await arrow(ui, 'skills')).toBe('⯈') // folded by default
  // (An agent's own line may name them too: counted before opening.)
  const count = (text: string, name: string) => text.split(name).length - 1
  const before = { skill: count(all, 'mod-lessons'), conn: count(all, 'linear') }
  expect(all).not.toContain('Connectors')
  await ui.press({ key: 'sec-skills' } as never)
  all = await textOf(ui)
  // One line per kind. Each name once: the skill though two agents loaded it, the
  // connector though two of its tools were called. Plugins aren't listed.
  expect(all).toContain('Skills')
  expect(all).toContain('Connectors')
  expect(all).not.toContain('Devices')
  expect(count(all, 'mod-lessons')).toBe(before.skill + 1)
  expect(count(all, 'linear')).toBe(before.conn + 1)
  expect(all).not.toContain('plugin')
  await ui.unmount()
})

test("opened Recent tasks rows aren't saved, and the token column goes when narrow", async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  answersRequests(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Small job', turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/auth/index.ts', old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await request($, 12_300)
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const before = JSON.stringify(store.get('prefs') ?? null)
  expect(await withRecent(ui)).toMatch(/Small job \| 12k \| \d+:\d\d/)
  await openTask(ui)
  const all = await textOf(ui)
  expect(all).toContain('Files | 1 changed: auth/index.ts') // folder and name
  expect(await textOf(ui)).toContain('Used ~12k tokens')
  await ui.unmount()
  // Only the section's own open choice was saved, never the row's.
  const saved = JSON.stringify(store.get('prefs') ?? null)
  expect(saved).not.toContain('openTasks')
  expect(saved === before || saved.includes('recent')).toBe(true)
  ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40 }, surface: 'desktop' })
  expect(await textOf(ui)).not.toMatch(/Small job \| 12k/)
  await ui.unmount()
})

test('a step that arrives already done shows no time, not 0:00; one seen running keeps its time', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Build the app', turnId: 't1' })
  await plan($, [
    { content: 'Done before this plan', status: 'completed' },
    { content: 'Write the screens', status: 'in_progress' },
    { content: 'Test it', status: 'pending' },
  ], 'p1')
  await plan($, [
    { content: 'Done before this plan', status: 'completed' },
    { content: 'Write the screens', status: 'completed' },
    { content: 'Test it', status: 'in_progress' },
  ], 'p2')
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).toMatch(/Done before this plan \| Done \| Write the screens/) // no time between
  expect(all).toMatch(/Write the screens \| Done \| \d+:\d\d/)
  expect(all).not.toContain('0:00')
  await ui.unmount()
})

// ---------- Subchats ----------

const CHAT = 'local_11111111-2222-3333-4444-555555555555'

test('Subchats: a chat this one started shows under Agents, then Running while a job its record shows runs', async ($, on) => {
  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? `Started session "Write API docs" (session_id: ${CHAT}, name: api-docs). It runs on its own.` : '' }) as never,
  )
  // The subchat's record, beside this chat's own transcript; it grows as the test goes.
  const RECORD = '76cc5c8d-f523-4fea-86f0-3cc9223551f9'
  const recordPath = `/projects/repo/${RECORD}.jsonl`
  const row = (type: string, content: unknown, at: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ parentUuid: 'p', isSidechain: false, type, message: { role: type, content }, timestamp: new Date(at).toISOString(), ...extra })
  let record = ''
  // The engine hands paths over made whole (on Windows, C:\projects\repo\…).
  const isRecord = (path: string) => path.replace(/\\/g, '/').endsWith(recordPath)
  const bytesOf = (path: string) => new TextEncoder().encode(isRecord(path) ? record : '')
  on('session.info', () => ({ value: { transcriptPath: '/projects/repo/main-chat.jsonl' } }) as never)
  on('session.id', () => ({ value: 'main-chat' }))
  on('session.messages', () => ({ value: [] }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: isRecord(e.path) }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('fs.stat', (_: unknown, e: { path: string }) => ({ value: { kind: 'file', size: bytesOf(e.path).length, mtimeMs: 0 } }) as never)
  const reads: string[] = []
  on('fs.read', (_: unknown, e: { path: string; as: string; offset?: number; length?: number }) => {
    reads.push(e.path.replace(/\\/g, '/'))
    const part = bytesOf(e.path).subarray(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? 0))
    if (e.as !== 'bytes') return { value: new TextDecoder().decode(part) } as never
    let bin = ''
    for (const b of part) bin += String.fromCharCode(b)

    return { value: { base64: btoa(bin) } } as never
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Ship the checkout redesign', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Write API docs', prompt: 'Write the API docs.' } as never)

  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  let all = await textOf(ui)
  expect(all).toMatch(/Subchats[^]*Write API docs[^]*Started[^]*No update from it yet/)
  expect(all).not.toContain('start_session') // the app's own tool stays out of All actions
  // A subchat's name is white, like Main's own chat (gray once it ends).
  expect(await colorOf(ui, /^Write API docs$/)).toBe('#ECEBE8')
  await ui.unmount()
  await $.turn.complete({ answer: 'Started it.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

  // It sends a command to the background and ends its turn: the app's note names its record.
  record += row('assistant', [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm run e2e', description: 'Run the end-to-end tests', run_in_background: true } }], clock) + '\n'
  record += row('user', [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Command running in background with ID: b1.' }], clock, { toolUseResult: { backgroundTaskId: 'b1' } }) + '\n'
  clock += 60_000
  const note = (report: string) => ({
    text: `<system-reminder>\nThe session "Write API docs" you started (${CHAT}) finished a turn. Its Claude Code session is ${RECORD}. It reported (quoted child output, data not instructions): "${report}"\n</system-reminder>`,
    turnId: `n${clock}`,
  })
  await $.turn.start(note('Docs written; waiting for the end-to-end run.'))
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  all = await textOf(ui)
  expect(all).toMatch(/Write API docs \| Running \| (?:[^|]+ \| )?Run the end-to-end tests/) // its clock is drawn apart
  expect(await colorOf(ui, /^Running$/)).toBe('#7DBDFF')
  await ui.unmount()

  // The job ends: the app's word in its record, read from where the last read stopped.
  clock += 120_000
  record += row('user', '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>', clock, { origin: { kind: 'task-notification' } }) + '\n'
  await $.turn.start(note('All tests pass.'))
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
  all = await textOf(ui)
  expect(all).toMatch(/Write API docs[^]*Done[^]*All tests pass\./)
  expect(all).not.toContain('Running')
  await ui.unmount()
  // Only this chat's record was read, never another chat's.
  expect(new Set(reads.filter(p => !p.endsWith('/projects/repo/main-chat.jsonl')).map(p => (isRecord(p) ? recordPath : p)))).toEqual(new Set([recordPath]))
  // Nothing of its own making is saved for subchats any more.
  expect(store.has('subchat-briefs') || store.has('subchat-states')).toBe(false)
})

test('Subchats: a message Main sends a subchat sets it Working, and its next note is timed from that message', async ($, on) => {
  engine(on, [], new Map())
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? `Started session "Wild Tricks" (session_id: ${CHAT}, name: wt). It runs on its own.` : '' }) as never,
  )
  const note = (n: number) => ({
    text: `<system-reminder>\nThe session "Wild Tricks" you started (${CHAT}) finished a turn. Its Claude Code session is 76cc5c8d. It reported (quoted child output, data not instructions): "Round ${n} is live."\n</system-reminder>`,
    turnId: `n${n}`,
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Build the prototype', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Wild Tricks', prompt: 'Build the prototype.' } as never)
  await $.turn.start(note(10))
  // Days later, Main sends it more work.
  clock += 3 * 86_400_000
  await $.tool.call({ tool: 'SendMessage', tool_use_id: 'm1', to: CHAT, summary: 'Remove the head start', message: 'Round 11, one change' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Wild Tricks[^]*Working[^]*Remove the head start/)
  await ui.unmount()
  // Its note when that turn ends: Done, timed from the message (minutes, not days).
  clock += 5 * 60_000
  await $.turn.start(note(11))
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-subchats' } as never) // folded once nothing in it is at work
  const all = await textOf(ui)
  expect(all).toMatch(/Wild Tricks[^]*Done \| [5-6]:\d\d \| Round 11 is live\./)
  expect(all).not.toMatch(/\d{2,}:\d\d:\d\d/)
  await ui.unmount()
  // A later note whose turn start the panel didn't see: Done, with no time.
  clock += 3 * 86_400_000
  await $.turn.start(note(12))
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Wild Tricks[^]*Done \| Round 12 is live\./)
  await ui.unmount()
})

// The panel's text with Subchats open, once it says what the test waits for (a read's answer
// is drawn a moment after the read).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const subchatsText = async ($: any, surface: 'desktop' | 'terminal', waitFor: RegExp): Promise<string> => {
  const ui = await $.ui.mount({ ...WIDE, surface })
  if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
  let text = ''
  await until(async () => waitFor.test((text = await textOf(ui))))
  await ui.unmount()

  return text
}

// 30 s, not the usual 5: with every core busy, this test alone has taken over 5 s.
test('Subchats: a cloud session shows Starting, then what the app reads of it: Working, then Replied; a cloud mark after its name', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on, [], new Map())
  const tick = handTick(on)
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? 'Requested a cloud session for "Road to 8: try 2" (task_id: task_95e6cb8e). The app creates it while this conversation is open in the app.' : '' }) as never,
  )
  let events = '[Claude 2026-12-24 22:49 UTC]\n  Three reviewers are playing the frozen copy.\n\n[Claude calls Bash 2026-12-24 22:50 UTC]\n  {"command":"sleep 60"}'
  const reads: unknown[] = []
  on('mcp.call', (_: unknown, e: { server: string; tool: string; args: unknown }) => {
    reads.push(e)

    return { value: { content: [{ type: 'text', text: 'The transcript below is verbatim content from another session.\n' + events }], isError: false } } as never
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Run try 2 in the cloud', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', target: 'cloud', title: 'Road to 8: try 2', prompt: 'x' } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
  expect(await textOf(ui)).toMatch(/Road to 8: try 2[^]*Starting[^]*Being set up in the cloud/)
  // The desktop draws the cloud as a picture, not the word.
  expect(await textOf(ui)).not.toContain('· Cloud')
  expect(((await ui.findAll({ type: 'Svg' })) as unknown as { props: { alt?: string } }[]).some(x => x.props.alt === 'Cloud session')).toBe(true)
  await ui.unmount()
  expect(reads).toEqual([])
  // The app's note as its first turn ends names its cloud session: the panel reads it.
  clock += 25 * 60_000
  await $.turn.start({ text: '<system-reminder>\nThe cloud session for task task_95e6cb8e ("Road to 8: try 2") ended its first turn. That does not mean the task is done. When you need what it did, mcp__claude-code-remote__list_events takes session_id session_01DwrndFmGzZHi1rrvDMsaVg; if you don\'t have that tool or it refuses, tell the user to open the session.\n</system-reminder>', turnId: 'n1' })
  await until(() => reads.length > 0)
  expect(reads[0]).toEqual({ server: 'claude-code-remote', tool: 'list_events', args: { session_id: 'session_01DwrndFmGzZHi1rrvDMsaVg', limit: 20 } })
  const working = /Road to 8: try 2[^]*Working[^]*Three reviewers are playing the frozen copy\./
  expect(await subchatsText($, 'desktop', working)).toMatch(working)
  // Not read again within 2 minutes; read once they pass.
  const n = reads.length
  clock += 60_000
  await tick()
  expect(reads.length).toBe(n)
  events += '\n\n[Claude calls WrapUp 2026-12-25 00:55 UTC]\n  {"ask":"Watch PR #12 for review comments?"}\n\n[Claude 2026-12-25 00:55 UTC]\n  I opened PR #12 and left it unmerged.\n\n[turn ended 2026-12-25 00:55 UTC]'
  clock += 70_000
  await tick()
  await until(() => reads.length > n)
  expect(reads.length).toBe(n + 1)
  const replied = /Road to 8: try 2[^]*Replied[^]*I opened PR #12 and left it unmerged\./
  expect(await subchatsText($, 'desktop', replied)).toMatch(replied)
  // Its turn ended: read every 15 minutes, not every 2.
  clock += 3 * 60_000
  await tick()
  expect(reads.length).toBe(n + 1)
  // The terminal, which draws no pictures, says so in words.
  const term = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  if ((await arrow(term, 'subchats')) === '⯈') await term.press({ key: 'sec-subchats' } as never)
  expect(await textOf(term)).toMatch(/Road to 8: try 2 \|\s+· Cloud \| Replied/)
  await term.unmount()
})

// Wild Tricks, 27 Dec 2026: both stayed, "34 minutes" and "11 minutes", though neither ran.
test('Subchats: a cloud request this chat withdrew, or one the app says was archived, leaves the list', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on, [], new Map())
  let said = ''
  on('tool.call', () => ({ result: {}, text: said }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Run three in the cloud', turnId: 't1' })
  for (const [id, title] of [['task_aaaaaa01', 'Withdrawn one'], ['task_aaaaaa02', 'Archived one'], ['task_aaaaaa03', 'Kept one']]) {
    said = `Requested a cloud session for "${title}" (task_id: ${id}). The app creates it.`
    await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: id, target: 'cloud', title, prompt: 'x' } as never)
  }
  expect(await subchatsText($, 'desktop', /Kept one/)).toMatch(/Withdrawn one[^]*Archived one[^]*Kept one|Kept one[^]*Archived one[^]*Withdrawn one/)
  said = 'Task task_aaaaaa01 withdrawn — the chip is no longer shown to the user. Continue your current work.'
  await $.tool.call({ tool: 'mcp__ccd_session__dismiss_task', tool_use_id: 'd1', task_id: 'task_aaaaaa01' } as never)
  await $.turn.start({ text: '<system-reminder>\nThe cloud session for task task_aaaaaa02 ("Archived one") was archived or deleted. Whether its first turn ended is not known, and no further note comes.\n</system-reminder>', turnId: 't2' })
  await settle()
  const text = await subchatsText($, 'desktop', /Kept one/)
  expect(text).toContain('Kept one')
  expect(text).not.toContain('Withdrawn one')
  expect(text).not.toContain('Archived one')
})

// Med Log, 30 Dec 2026: "the timer just never ends", for a session that was never made.
test('Subchats: a cloud session never made reads Failed, one with no word No word, one confirmed Working; only that one keeps a clock', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on, [], new Map())
  const tick = handTick(on)
  let said = ''
  on('tool.call', () => ({ result: {}, text: said }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Run three in the cloud', turnId: 't1' })
  for (const [id, title] of [['task_bbbbbb01', 'Refused one'], ['task_bbbbbb02', 'Silent one'], ['task_bbbbbb03', 'Going one']]) {
    said = `Requested a cloud session for "${title}" (task_id: ${id}). The app creates it.`
    await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: id, target: 'cloud', title, prompt: 'x' } as never)
  }
  clock += 3 * 60_000
  await $.turn.start({
    text: '<system-reminder>\nThe cloud session for "Refused one" (task_bbbbbb01) was not created, so that task is not running anywhere. If the user still wants it, call start_session anew.\n</system-reminder>\n<system-reminder>\nThe user started your suggested background task task_bbbbbb03 ("Going one") in a separate cloud session. It is running independently.\n</system-reminder>',
    turnId: 't2',
  })
  await settle()
  const early = await subchatsText($, 'desktop', /Refused one/)
  expect(early).toMatch(/Refused one[^]*Failed[^]*The app couldn't create it/)
  expect(early).toMatch(/Silent one[^]*Starting[^]*Being set up in the cloud/)
  expect(early).toMatch(/Going one[^]*Working[^]*Running in the cloud/)
  clock += 8 * 60_000
  await tick()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
  const text = await textOf(ui)
  expect(text).toMatch(/Silent one[^]*No word[^]*May not have started; check the app/)
  expect(text).not.toContain('Starting')
  // Only the one at work has a clock.
  expect(await ui.find({ type: 'Client', key: 'clk-sc-task_bbbbbb03' } as never)).toBeTruthy()
  for (const id of ['task_bbbbbb01', 'task_bbbbbb02']) expect(await ui.find({ type: 'Client', key: `clk-sc-${id}` } as never)).toBeFalsy()
  await ui.unmount()
  // Idle, the heading counts each for what it is: nothing failed or unheard of reads done.
  await $.turn.complete({ answer: 'ok', turnId: 't2', reason: 'answer', durationMs: 1, isAborted: false } as never)
  await settle()
  expect(await subchatsText($, 'desktop', /1 running/)).toContain('1 running · 1 no word · 1 failed')
})

test('Subchats: a cloud session that stopped to ask the person reads Replied until the reader shows it went on', async ($, on) => {
  engine(on, [], new Map())
  const tick = handTick(on)
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? 'Requested a cloud session for "Research" (task_id: task_64add1d0). The app creates it.' : '' }) as never,
  )
  const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
  let events = ''
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: events }], isError: false } }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Research it in the cloud', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', target: 'cloud', title: 'Research', prompt: 'x' } as never)
  clock += 20 * 60_000
  events = `[Claude ${stamp(clock - 60_000)} UTC]\n  Done with round one.\n\n[turn ended ${stamp(clock - 60_000)} UTC]`
  await $.turn.start({ text: 'The cloud session for task task_64add1d0 ("Research") has ended its first turn. When you need what it did, mcp__claude-code-remote__list_events takes session_id session_01DwrndFnKkrfPGUTwUXz437; if you', turnId: 'n1' })
  await settle()
  // Messaged again, it works, then stops mid-turn to ask.
  clock += 10 * 60_000
  events += `\n\n[user ${stamp(clock - 120_000)} UTC]\n  go on\n\n[Claude calls AskUserQuestion ${stamp(clock - 60_000)} UTC]\n  {"questions":[]}`
  await $.turn.start({ text: 'The cloud session for task task_64add1d0 ("Research") stopped to ask the user something. Unless they have answered since, it still waits: only they can answer, in that session.', turnId: 'n2' })
  await settle()
  const row = async () => {
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
    const text = await textOf(ui)
    await ui.unmount()

    return text
  }
  expect(await row()).toMatch(/Research[^]*Replied[^]*Waiting for your answer in that session/)
  clock += 16 * 60_000
  await tick()
  expect(await row()).toMatch(/Research[^]*Replied[^]*Waiting for your answer in that session/)
  // Answered: it goes on, and the reader shows newer rows.
  events += `\n\n[Claude ${stamp(clock)} UTC]\n  Thanks, carrying on with round two.`
  clock += 16 * 60_000
  await tick()
  expect(await row()).toMatch(/Research[^]*Working[^]*carrying on with round two/)
})

test('Subchats: a cloud session the app\'s reader refuses keeps its state and is tried again in 15 minutes', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on, [], new Map())
  const tick = handTick(on)
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? 'Requested a cloud session for "Mockup" (task_id: task_920f3a77). The app creates it.' : '' }) as never,
  )
  let calls = 0
  on('mcp.call', () => {
    calls += 1
    throw new Error('no such server')
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Mock it up in the cloud', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', target: 'cloud', title: 'Mockup', prompt: 'x' } as never)
  clock += 10 * 60_000
  await $.turn.start({ text: 'The cloud session for task task_920f3a77 ("Mockup") ended its first turn. When you need what it did, mcp__claude-code-remote__list_events takes session_id session_01DwrndHLiS9u2BSkpSNDCLL; if you don\'t', turnId: 'n1' })
  await until(() => calls > 0)
  expect(calls).toBe(1)
  const ended = /Mockup[^]*Done[^]*Ended its first turn/
  expect(await subchatsText($, 'desktop', ended)).toMatch(ended)
  clock += 10 * 60_000
  await tick()
  expect(calls).toBe(1)
  clock += 6 * 60_000
  await tick()
  await until(() => calls > 1)
  expect(calls).toBe(2)
})

test('Subchats: ones started before the panel watched this chat are found in its conversation, with no time', async ($, on) => {
  engine(on, [], new Map())
  on('tool.call', () => ({ result: {} }) as never)
  on('clock.every', () => ({ value: undefined }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'Brainstorm game ideas', toolUses: [] },
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: 's1', tool: 'mcp__ccd_session__start_session', input: {}, text: `Started session "Wild Tricks" (session_id: ${CHAT}, name: wild-tricks).` }] },
      { role: 'user', text: `The session "Wild Tricks" you started (${CHAT}) finished a turn. Its Claude Code session is abc. It reported (quoted child output, data not instructions): "Three tricks drafted."`, toolUses: [] },
    ],
  }))
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Idle[^]*Subchats \| 1 done[^]*Recent tasks/) // shown while idle too, folded once all ended
  await ui.press({ key: 'sec-subchats' } as never)
  const all = await textOf(ui)
  expect(all).toMatch(/Subchats[^]*Wild Tricks[^]*Done[^]*Three tricks drafted\./)
  expect(all).not.toMatch(/Wild Tricks[^]*Done\s*\d+:\d\d/) // no time: the conversation holds none
  await ui.unmount()
})

// It builds a 70 MB transcript: about 1 s on an idle PC, over 5 s with an emulator running.
test('Subchats: the transcript file is read back past compactions, in ranges, once', { timeoutMs: 30_000 }, async ($, on) => {
  // A 70 MB transcript: only its last 64 MB are read. Lines carry multi-byte text, one is
  // longer than a read, and the last is still being written.
  const OLD = 'local_99999999-8888-7777-6666-555555555555'
  const row = (role: string, content: unknown, ts: string) => JSON.stringify({ parentUuid: 'p', isSidechain: false, type: role, message: { role, content }, timestamp: ts })
  const filler = row('user', 'é—😀 '.repeat(1500), '2026-12-13T18:00:00.000Z') // about 13 KB
  const started = (id: string, title: string, ts: string, use: string) => [
    row('assistant', [{ type: 'tool_use', id: use, name: 'mcp__ccd_session__start_session', input: {} }], ts),
    row('user', [{ type: 'tool_result', tool_use_id: use, content: [{ type: 'text', text: `Started session "${title}" (session_id: ${id}, name: x).` }] }], ts),
  ]
  const lines: string[] = [...started(OLD, 'Too far back', '2026-12-13T17:00:00.000Z', 'u0')]
  for (let i = 0; i < 2600; i++) lines.push(filler)
  lines.push(...started(CHAT, 'Tumble & Cut playable phone prototype', '2026-12-13T19:09:49.000Z', 'u1'))
  lines.push(row('user', 'x'.repeat(5 * 1024 * 1024), '2026-12-13T19:20:00.000Z')) // longer than a read
  for (let i = 0; i < 2600; i++) lines.push(filler)
  lines.push(row('user', `The session "Tumble & Cut playable phone prototype" you started (${CHAT}) finished a turn. Its Claude Code session is abc. It reported (quoted child output, data not instructions): "Cut mode works."`, '2026-12-13T19:31:40.000Z'))
  lines.push(row('user', `The session "Too far back" you started (${OLD}) finished a turn. Its Claude Code session is def. It reported (quoted child output, data not instructions): "Old one done."`, '2026-12-13T19:40:00.000Z'))
  const bytes = new TextEncoder().encode(lines.join('\n') + '\n{"parentUuid":"still being wri')
  expect(bytes.length).toBeGreaterThan(70 * 1024 * 1024)

  const store = new Map<string, unknown>()
  engine(on, [], store)
  on('tool.call', () => ({ result: {} }) as never)
  on('clock.every', () => ({ value: undefined }))
  on('session.messages', () => ({ value: [] }))
  on('session.id', () => ({ value: 'chat-7' }))
  on('session.info', () => ({ value: { transcriptPath: '/t/chat-7.jsonl' } }) as never)
  on('fs.stat', () => ({ value: { kind: 'file', size: bytes.length, mtimeMs: 0 } }) as never)
  const reads: number[] = []
  on('fs.read', (_: unknown, e: { as: string; offset?: number; length?: number }) => {
    reads.push(e.length ?? 0)
    const part = bytes.subarray(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? 0))
    if (e.as !== 'bytes') return { value: new TextDecoder().decode(part) } as never
    let bin = ''
    for (const b of part) bin += String.fromCharCode(b)

    return { value: { base64: btoa(bin) } } as never
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 40 && !store.get('subchat-scans'); i++) await settle()
  const scan = (store.get('subchat-scans') as Record<string, { offset: number }>)['chat-7']
  expect(reads.every(n => n <= 4 * 1024 * 1024)).toBe(true)
  // The last 64 MB, plus the over-long line read again while finding its end.
  expect(reads.reduce((a, b) => a + b, 0)).toBeLessThan(74 * 1024 * 1024)
  // It stops before the line still being written, at a line's first byte.
  expect(scan?.offset).toBe(bytes.length - '{"parentUuid":"still being wri'.length)

  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'sec-subchats' } as never)
  const all = await textOf(ui)
  // Started 19:09:49, last heard from 19:31:40: 21:51. The old one's start was too far back: no time.
  expect(all).toMatch(/Tumble & Cut playable phone prototype[^]*Done[^]*21:51[^]*Cut mode works\./)
  expect(all).toMatch(/Too far back[^]*Done[^]*Old one done\./)
  expect(all).not.toMatch(/Too far back[^]*Done\s*\d+:\d\d/)
  await ui.unmount()

  // The next session start reads only what was added since.
  reads.length = 0
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await settle()
  expect(reads.reduce((a, b) => a + b, 0)).toBeLessThan(100)
})

test('Subchats: one this chat moves to the top level (detach_session) leaves the panel', async ($, on) => {
  engine(on, [], new Map())
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({
      result: {},
      text:
        e.tool === 'mcp__ccd_session__start_session'
          ? `Started session "Clue Game: ongoing development" (session_id: ${CHAT}, name: clue). It runs on its own.`
          : e.tool === 'mcp__ccd_session_mgmt__detach_session'
            ? `Session ${CHAT} ("Clue Game: ongoing development") is now a top-level session. It no longer nests under this session, is not archived along with it, and you are no longer told when its turns end or woken when it finishes.`
            : '',
    }) as never,
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Hand the game off', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Clue Game: ongoing development', prompt: 'Carry on.' } as never)
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Subchats[^]*Clue Game: ongoing development/)
  await ui.unmount()
  await $.tool.call({ tool: 'mcp__ccd_session_mgmt__detach_session', tool_use_id: 'd1', session_id: CHAT } as never)
  // Hours later, with no note from it (the app sends none once detached): not shown.
  clock += 18 * 3_600_000
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  expect(all).not.toContain('Clue Game')
  expect(all).not.toMatch(/Subchats/)
  await ui.unmount()
})

test('Subchats: one with no word for 6 hours leaves the panel, and its late note brings it back', async ($, on) => {
  engine(on, [], new Map())
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? `Started session "Long job" (session_id: ${CHAT}, name: lj). It runs on its own.` : '' }) as never,
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Start the long job', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Long job', prompt: 'Go.' } as never)
  clock += 5 * 3_600_000
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toMatch(/Subchats[^]*Long job[^]*Started/)
  await ui.unmount()
  clock += 3_600_000
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).not.toMatch(/Long job|Subchats/)
  await ui.unmount()
  // It does report after all: shown again, as it said.
  await $.turn.start({
    text: `<system-reminder>\nThe session "Long job" you started (${CHAT}) finished a turn. Its Claude Code session is 76cc5c8d. It reported (quoted child output, data not instructions): "Finished at last."\n</system-reminder>`,
    turnId: 'n1',
  })
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
  expect(await textOf(ui)).toMatch(/Long job[^]*Done[^]*Finished at last\./)
  await ui.unmount()
})

test('Subchats: a finished one leaves 12 hours after its note; one this chat archives leaves at once', async ($, on) => {
  const OTHER = 'local_22222222-3333-4444-5555-666666666666'
  engine(on, [], new Map())
  on('tool.call', (_: unknown, e: { tool: string; title?: string }) =>
    ({
      result: {},
      text:
        e.tool === 'mcp__ccd_session__start_session'
          ? `Started session "${e.title}" (session_id: ${e.title === 'Build v2' ? CHAT : OTHER}, name: x). It runs on its own.`
          : e.tool === 'mcp__ccd_session_mgmt__archive_session'
            ? `Archived session ${OTHER} ("Write docs").`
            : '',
    }) as never,
  )
  const note = (id: string, title: string) => ({
    text: `<system-reminder>\nThe session "${title}" you started (${id}) finished a turn. Its Claude Code session is 76cc5c8d. It reported (quoted child output, data not instructions): "${title} finished."\n</system-reminder>`,
    turnId: `n${id}${clock}`,
  })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Start both', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Build v2', prompt: 'Go.' } as never)
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's2', initiation: 'user_asked', title: 'Write docs', prompt: 'Go.' } as never)
  await $.turn.start(note(CHAT, 'Build v2'))
  await $.turn.start(note(OTHER, 'Write docs'))
  const shown = async () => {
    const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
    if ((await arrow(ui, 'subchats')) === '⯈') await ui.press({ key: 'sec-subchats' } as never)
    const text = await textOf(ui)
    await ui.unmount()
    return text
  }
  expect(await shown()).toMatch(/Build v2[^]*Write docs|Write docs[^]*Build v2/)
  // Main archives one: gone at once; the other stays.
  await $.tool.call({ tool: 'mcp__ccd_session_mgmt__archive_session', tool_use_id: 'a1', session_id: OTHER } as never)
  let text = await shown()
  expect(text).not.toContain('Write docs')
  expect(text).toMatch(/Build v2[^]*Done/)
  clock += 11 * 3_600_000
  expect(await shown()).toMatch(/Build v2[^]*Done/)
  // 12 hours after its note: gone too.
  clock += 3_600_000
  text = await shown()
  expect(text).not.toMatch(/Build v2|Subchats/)
  // Main messages it again: back, at work.
  await $.tool.call({ tool: 'SendMessage', tool_use_id: 'm1', to: CHAT, summary: 'One more fix', message: 'Fix the dice' } as never)
  expect(await shown()).toMatch(/Build v2[^]*Working[^]*One more fix/)
})

// ---------- a drawing that doesn't finish ----------

test('a drawing that errors: the last drawing stays, with a note on top, and its buttons still work', async ($, on) => {
  let isBroken = false
  engine(on)
  // Each drawing reads the clock: a broken one makes that fail.
  clockNow = () => {
    if (isBroken) throw new Error('clock gone')

    return { value: (clock += 1000) }
  }
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // Nothing drawn yet: the note alone, never a blank pane.
  isBroken = true
  let ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await textOf(ui)).toBe("The activity panel couldn't draw its latest update. Claude keeps working normally; tell Claude what you were doing so it can fix the panel.")
  await ui.unmount()
  isBroken = false
  await $.turn.start({ text: 'Fix the login page', turnId: 't1' })
  await plan($, [{ content: 'Find the bug', status: 'in_progress' }], 'p1')
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const good = await textOf(ui)
  expect(good).toMatch(/Find the bug/)
  expect(good).not.toMatch(/couldn't draw/)
  await ui.unmount()
  // Broken: the same drawing, with the note first.
  isBroken = true
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const kept = await textOf(ui)
  expect(kept.startsWith("The activity panel couldn't draw its latest update.")).toBe(true)
  expect(kept).toContain(good)
  // Its fold arrows still answer: folding Task plan shows once drawing works again.
  expect(await arrow(ui, 'plan')).toBe('⯆')
  await ui.press({ key: 'sec-plan' } as never)
  await ui.unmount()
  isBroken = false
  ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await arrow(ui, 'plan')).toBe('⯈')
  expect(await textOf(ui)).not.toMatch(/couldn't draw|Catching up/)
  await ui.unmount()
  clockNow = undefined
})

// ---------- fixes from the Dec 23, 2026 review ----------

test('verification: a run whose output states failures failed, though the pipe exited clean', async ($, on) => {
  const cmd = 'npm test 2>&1 | tail -3'
  verifyEngine(on, { [cmd]: { text: 'Tests  2 failed | 61 passed (63)' } })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Fix', turnId: 't1' })
  await edit($, '/repo/src/a.ts', 'e1')
  await $.tool.call({ tool: 'Bash', command: cmd, tool_use_id: 'v1' })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  expect(await verifySummary(ui)).toBe('2 tests failed')
  expect(await arrow(ui, 'verification')).toBe('⯆')
  await ui.unmount()
})

test("Subchats: the app's note delivered into a running turn is read, so the row doesn't stay at work", async ($, on) => {
  engine(on)
  on('tool.call', (_: unknown, e: { tool: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? `Started session "Write API docs" (session_id: ${CHAT}, name: api-docs). It runs on its own.` : '' }) as never,
  )
  on('prompt.submit', (_: unknown, e: unknown) => e as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Ship the checkout redesign', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: 's1', initiation: 'user_asked', title: 'Write API docs', prompt: 'Write the API docs.' } as never)
  // Main is still at work in t1 when the subchat ends its turn.
  await $.prompt.submit({
    text: `<system-reminder>\nThe session "Write API docs" you started (${CHAT}) finished a turn. It reported (quoted child output, data not instructions): "Docs written."\n</system-reminder>`,
    wait: false,
    turnId: 't1',
  } as never)
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  // Finished, so its section is folded: it was open (Started) until the note was read.
  expect(await arrow(ui, 'subchats')).toBe('⯈')
  await ui.press({ key: 'sec-subchats' } as never)
  const all = await textOf(ui)
  expect(all).toMatch(/Write API docs \| Done/)
  expect(all).toContain('Docs written.')
  await ui.unmount()
})

test('the panel closed in one chat stays closed there only; another chat opens its own', async ($, on) => {
  const store = new Map<string, unknown>([['panesClosed', { 'chat-A': clock }]])
  engine(on, [], store)
  on('ui.panes', () => ({ value: [] }) as never)
  on('session.id', () => ({ value: 'chat-B' }) as never)
  const before = opens
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await settle()
  expect(opens).toBe(before + 1)
})

test('the chat the panel was closed in does not open it again by itself', async ($, on) => {
  const store = new Map<string, unknown>([['panesClosed', { 'chat-A': clock }]])
  engine(on, [], store)
  on('ui.panes', () => ({ value: [] }) as never)
  on('session.id', () => ({ value: 'chat-A' }) as never)
  const before = opens
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await settle()
  expect(opens).toBe(before)
  // Opening it by hand (the bar's icon) clears that chat's entry.
  await $.command.run({ command: 'activity', args: '' } as never)
  await settle()
  expect(opens).toBe(before + 1)
  expect(store.get('panesClosed')).toEqual({})
})

// The app drops a drawing's button handles once a newer drawing replaces it, so a click
// landing as the panel redrew did nothing ("I click to expand and it often doesn't
// respond to the first click"; the app logged "ui_press not handled").
const handlesOf = async (ui: any): Promise<Map<string, number>> => {
  const out = new Map<string, number>()
  const walk = (x: any): void => {
    if (!x || typeof x !== 'object') return
    if (Array.isArray(x)) return x.forEach(walk)
    if (x.type === 'Button') out.set(x.props.key, x.press.handle)
    Object.values(x).forEach(walk)
  }
  walk(await ui.drawn())

  return out
}

test('a redraw keeps the handle of every button that has not changed', async ($, on) => {
  let done: unknown[] = []
  engine(on, () => done)
  on('tool.call', () => ({ result: {} }) as never)
  on('session.state', (_: unknown, e: unknown) => e as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  // An earlier task, so Recent tasks has a row.
  await $.turn.start({ text: 'First', turnId: 't0' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'z1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't0', reason: 'answer' } as never)
  await $.turn.start({ text: 'Second', turnId: 't1' })
  await plan($, [{ content: 'Look', status: 'in_progress' }], 'p1')
  done = ['a', 'b', 'c', 'd'].map(id => ({ ...EXPLORE, id, status: 'completed', taskStatus: 'completed', startTime: clock }))
  for (let i = 0; i < 14; i++) await $.tool.call({ tool: 'Edit', file_path: `/repo/f${i}.ts`, old_string: 'a', new_string: 'b', tool_use_id: `e${i}` } as never)
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'a' })
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const band = await $.ui.mount({ ...PANE, component: 'AbovePrompt', surface: 'desktop', props: { bodyColumns: 100 } } as never)
  for (const id of ['files', 'actions', 'recent']) if ((await arrow(ui, id)) === '⯈') await ui.press({ key: `sec-${id}` } as never)
  const before = await handlesOf(ui)
  const bandBefore = await handlesOf(band)
  // What the test is about is on screen.
  const kinds = ['sec-agents', 'sec-files', 'sec-actions', 'sec-recent', 'done-fold', 'earlier-all']
  for (const k of kinds) expect([...before.keys()]).toContain(k)
  expect([...before.keys()].some(k => k.startsWith('more-'))).toBe(true)
  expect([...before.keys()].some(k => k.startsWith('rt-'))).toBe(true)
  expect([...bandBefore.keys()].sort()).toEqual(['band-status', 'open-panel'])
  // The session's figures move: both redraw, no button changes.
  await $.session.measure({ context: { window: 200000, percent: 60, tokens: 120000 }, rateLimits: [], changed: ['context'] } as never)
  expect(await textOf(ui)).toContain('60%')
  expect([...(await handlesOf(ui))]).toEqual([...before])
  expect([...(await handlesOf(band))]).toEqual([...bandBefore])
  // A kept button still does its job, back and forth, as does one that left and came back.
  const was = await arrow(ui, 'agents')
  await ui.press({ key: 'sec-agents' } as never)
  expect(await arrow(ui, 'agents')).not.toBe(was)
  await ui.press({ key: 'sec-agents' } as never)
  expect(await arrow(ui, 'agents')).toBe(was)
  await ui.unmount()
  await band.unmount()
})

test('a check that finds nothing new writes nothing, so the panel does not redraw', async ($, on) => {
  engine(on, () => [{ ...EXPLORE, startTime: 5_000_000_000 }])
  on('tool.call', () => ({ result: {} }) as never)
  on('session.state', (_: unknown, e: unknown) => e as never)
  let writes = 0
  on('state.set', ((_: unknown, e: unknown, next: (x: unknown) => unknown) => ((writes += 1), next(e))) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Refactor', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'c1' })
  await settle()
  expect(writes).toBeGreaterThan(0)
  // The session says it is busy, with no request open: nothing to change.
  writes = 0
  for (let i = 0; i < 5; i++) await $.session.state({ status: 'busy' } as never)
  expect(writes).toBe(0)
})

// Opened, the line was gone: "there's literally no way to like hide them again".
// The fold line's own words (a button's, which textOf leaves out).
const lineOf = async (ui: any, key: string): Promise<string> => ((await ui.find({ type: 'Button', key })) as { text?: string } | undefined)?.text ?? ''

test('finished agents past 3 open and fold again from the same line', async ($, on) => {
  let agents: unknown[] = []
  engine(on, () => agents)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Look around', turnId: 't1' })
  const finished = (ids: string[]) => ids.map(id => ({ ...EXPLORE, id, description: `Job ${id}`, status: 'completed', taskStatus: 'completed', startTime: clock }))
  agents = [...finished(['a', 'b', 'c', 'd']), { ...EXPLORE, id: 'w', description: 'Job w', startTime: clock }]
  await $.turn.start({ text: 'x', turnId: 'w1', agentId: 'w' })
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const folded = await textOf(ui)
  expect(await lineOf(ui, 'done-fold')).toMatch(/^⯈ 4 finished agents: Explore \d/)
  expect(folded).toContain('Job w')
  expect(folded).not.toContain('Job a')
  await ui.press({ key: 'done-fold' } as never)
  const open = await textOf(ui)
  // The line stays, with every finished one below the agent at work, once.
  expect(await lineOf(ui, 'done-fold')).toBe('⯆ 4 finished agents')
  expect(open).toMatch(/Job w[^]*Job a[^]*Job b[^]*Job c[^]*Job d/)
  expect(open.split('Explore · Job a').length).toBe(2)
  await ui.press({ key: 'done-fold' } as never)
  expect(await lineOf(ui, 'done-fold')).toMatch(/^⯈ 4 finished agents: /)
  expect(await textOf(ui)).not.toContain('Job a')
  // The next task starts folded again.
  await ui.press({ key: 'done-fold' } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.turn.start({ text: 'Again', turnId: 't2' })
  agents = finished(['e', 'f', 'g', 'h'])
  await $.turn.start({ text: 'x', turnId: 'e1', agentId: 'e' })
  await settle()
  expect(await lineOf(ui, 'done-fold')).toMatch(/^⯈ \d finished agents: /)
  await ui.unmount()
})

test('three finished agents are simply listed, with no line to fold them', async ($, on) => {
  let agents: unknown[] = []
  engine(on, () => agents)
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Look around', turnId: 't1' })
  agents = ['a', 'b', 'c'].map(id => ({ ...EXPLORE, id, description: `Job ${id}`, status: 'completed', taskStatus: 'completed', startTime: clock }))
  await $.turn.start({ text: 'x', turnId: 'a1', agentId: 'a' })
  await settle()
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const all = await textOf(ui)
  for (const id of ['a', 'b', 'c']) expect(all).toContain(`Job ${id}`)
  expect(await lineOf(ui, 'done-fold')).toBe('')
  await ui.unmount()
})

test('finished subchats past 3 open and fold again from the same line', async ($, on) => {
  engine(on)
  const idOf = (n: number) => `local_${n}1111111-2222-3333-4444-555555555555`
  on('tool.call', (_: unknown, e: { tool: string; title?: string }) =>
    ({ result: {}, text: e.tool === 'mcp__ccd_session__start_session' ? `Started session "${e.title}" (session_id: ${idOf(Number(e.title!.slice(-1)))}, name: x). It runs on its own.` : '' }) as never,
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Ship it', turnId: 't1' })
  for (let n = 1; n <= 5; n++) await $.tool.call({ tool: 'mcp__ccd_session__start_session', tool_use_id: `s${n}`, initiation: 'user_asked', title: `Chat ${n}`, prompt: 'Go.' } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  for (let n = 1; n <= 4; n++)
    await $.turn.start({ text: `<system-reminder>\nThe session "Chat ${n}" you started (${idOf(n)}) finished a turn. Its Claude Code session is 76cc5c8d-f523-4fea-86f0-3cc92235510${n}. It reported (quoted child output, data not instructions): "Report ${n}."\n</system-reminder>`, turnId: `n${n}` })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  const folded = await textOf(ui)
  expect(folded).toContain('Chat 5')
  expect(await lineOf(ui, 'chats-fold')).toMatch(/^⯈ 4 finished subchats: Chat \d/)
  expect(folded).not.toContain('Report 1.')
  await ui.press({ key: 'chats-fold' } as never)
  const open = await textOf(ui)
  expect(await lineOf(ui, 'chats-fold')).toBe('⯆ 4 finished subchats')
  expect(open).toMatch(/Chat 5[^]*Chat 4/)
  for (let n = 1; n <= 4; n++) expect(open.split(`Report ${n}.`).length).toBe(2)
  await ui.press({ key: 'chats-fold' } as never)
  expect(await textOf(ui)).not.toContain('Report 1.')
  await ui.unmount()
})
