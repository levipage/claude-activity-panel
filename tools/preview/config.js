// The activity panel's views for mod-preview (in the mod-lessons skill):
//   node <mod-lessons skill folder>/mod-preview/preview.js tools/preview/config.js [width] [view ...]
// (here: D:/Claude/Skills/skills/mod-lessons/mod-preview/preview.js)
// Pictures go to tools/preview/out/ (git-ignored).
'use strict'

module.exports = {
  mod: '../../activity-panel',

  // View name → render site. The demo's three, Idle (no task), "long" (a finished task
  // with 14 changed files, 8 read, 5 failures) and the status band above the prompt.
  views: { idle: 'Pane', multi: 'Pane', single: 'Pane', done: 'Pane', long: 'Pane', band: 'AbovePrompt' },

  // The panel's only Client is its ticking clock (hooks/clock.tsx): draw the time it shows.
  still(n) {
    if (!/clock\.tsx$/.test(n.props.module)) return undefined
    const p = n.props.props ?? {}
    const s = Math.max(0, Math.floor((p.now - p.from) / 1000))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const ss = String(s % 60).padStart(2, '0')
    const time = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
    const props = { mono: p.mono !== false, ...(p.color ? { color: p.color } : {}), bold: p.bold, dimColor: p.dim }

    return { type: 'Text', props, children: [time + (p.suffix ?? '')] }
  },

  testSource: ({ views, columns, mark }) => `import { test } from 'claude-code/testing'
const PANE = { plugin: 'activity-panel', component: 'Pane', requestId: 'activity', props: { title: 'Activity', isFocused: false, bodyColumns: ${columns}, placement: 'dock', scroll: { offset: 0, bodyRows: 200 }, view: {} } }
const BAND = { plugin: 'activity-panel', component: 'AbovePrompt', requestId: 'band', props: { bodyColumns: ${columns} } }
let clock = 1_800_000_000_000
const engine = (on: any) => {
  on('clock.now', () => ({ value: (clock += 1000) }))
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000, percent: 14, tokens: 138000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 40, resetsAt: clock + 3 * 3600_000 }, { kind: 'seven_day', percentUsed: 35, resetsAt: clock + 4 * 86400_000 }] } }))
  on('agent.list', () => ({ value: [] }))
  on('store.set', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.PostToolUse', () => ({}))
  on('tool.call', (_: unknown, x: any) => (/^npm run check-/.test(x.command ?? '') ? { result: {}, text: 'Error: check failed', isError: true } : { result: {} }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
}
const settle = () => new Promise(r => (globalThis as any).setTimeout(r, 50))
for (const view of ${JSON.stringify(views)}) {
  test('preview ' + view, async ($, on) => {
    engine(on)
    await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true } as never)
    if (view !== 'idle' && view !== 'band') await $.command.run({ command: 'activity-demo', args: view === 'multi' ? '' : view } as never)
    if (view === 'band') await $.command.run({ command: 'activity-demo', args: '' } as never)
    if (view === 'long') {
      await $.turn.start({ text: 'Split the settings page into tabs', turnId: 't1' } as never)
      for (let i = 0; i < 14; i++) await $.tool.call({ tool: 'Edit', file_path: '/repo/src/settings/Tab' + i + '.tsx', old_string: 'a', new_string: 'b', tool_use_id: 'e' + i } as never)
      for (let i = 0; i < 8; i++) await $.tool.call({ tool: 'Read', file_path: '/repo/src/lib/util' + i + '.ts', tool_use_id: 'r' + i } as never)
      for (let i = 0; i < 5; i++) await $.tool.call({ tool: 'Bash', command: 'npm run check-' + i, tool_use_id: 'b' + i } as never)
      await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
    }
    await settle()
    const ui: any = await $.ui.mount({ ...(view === 'band' ? BAND : PANE), surface: 'desktop' } as never)
    console.log(${JSON.stringify(mark)} + JSON.stringify({ view, tree: await ui.drawn() }))
    await ui.unmount()
  })
}
`,
}
