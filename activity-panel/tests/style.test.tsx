import { expect, test } from 'claude-code/testing'

// The panel's visual language as tests (CLAUDE.md "Visual language", SPEC.md "Colour"):
// they fail on a colour outside the palette, a status colour on something that isn't a
// status, and a section summary coloured when it isn't wholly an alert. Run on the demo's
// states; a new section should be added to a scene here too.

const PANE = {
  plugin: 'activity-panel',
  component: 'Pane',
  requestId: 'activity',
  props: { title: 'Activity', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 200 }, view: {} },
} as const

let clock = 1_000_000
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const engine = (on: any) => {
  on('clock.now', () => ({ value: (clock += 1000) }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 41, tokens: 82000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 28 }], cost: { usd: 1 } } }))
  on('agent.list', () => ({ value: [] }))
  on('store.set', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.PostToolUse', () => ({}))
}

type Node = { text: string; props: { color?: string; size?: string } }

// Every colour the panel may use: its palette in hooks/register.tsx. A new colour needs a
// reason, a place in that palette and in SPEC.md, and then a line here.
const PALETTE = new Set([
  // text and surfaces
  '#ECEBE8', '#A8A8A7', '#A8A8A8', '#C8C8C8', '#999999', '#969696', '#979797', '#929292', '#AAAAAA', '#BBBBBB', '#CCCCCC', '#D0D0D0', '#D4D4D4',
  '#252524', '#222222', '#3B3B3B', '#404040', '#424242',
  // status
  '#7DBDFF', '#FFBE58', '#FF8986', '#95AA98', '#A1B9A3', '#6A94C1', '#D9A75A',
  // identity: Main, then the ten helpers, and their finished forms
  '#D7AE8E', '#B69982',
  '#89C6B9', '#DBA7B6', '#92BEDD', '#C7B688', '#BDAFDB', '#9AC4A2', '#86C3CE', '#D0A9CB', '#B2BE8F', '#A7B6E2',
  '#80AAA0', '#B9949E', '#85A4BA', '#AA9E7E', '#A399B8', '#8BA890', '#7DA7AF', '#B195AD', '#9BA483', '#949EBD',
])

// The status colours, and the only texts that may wear them: state words, check results,
// diff counts, and alerts that are a whole summary.
const STATUS = new Set(['#7DBDFF', '#FFBE58', '#FF8986', '#95AA98'])
const STATUS_TEXT =
  /^(✓ )?(Working|Waiting|Done|Failed|Stopped|Cut off|Running|Pending|Compacting|Not reported|running|failed|passed|Connected|Tap Allow|Dropped|Offline|✓|✗|[−+]\d+|.+ failed|\d+ failed|\d+ approvals? needed|\d+ needs? you|Changes after .+)$/
// A summary (right of a heading) in a status colour must be wholly an alert.
const ALERT = /^(.+ failed|\d+ failed|\d+ approvals? needed|\d+ needs? you|Changes after .+)$/
const SUB = '#A8A8A7'

const scenes = ['', 'single', 'done', 'long']
const draw = async ($: any, on: any, demo: string): Promise<Node[]> => {
  engine(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'activity-demo', args: demo } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  return ((await ui.findAll({ type: 'Text' })) as Node[]).map(x => ({ ...x, text: x.text.replace(/​/g, '').trim() }))
}

// The demo shows every section these rules check, its devices included.
test('style: the demo draws Tools & devices, its alert summary and state words', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true } as never)
  await $.command.run({ command: 'activity-demo', args: '' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  const texts = ((await ui.findAll({ type: 'Text' })) as Node[]).map(x => ({ ...x, text: x.text.trim() }))
  const at = texts.findIndex(x => x.text === 'Tools & devices')
  expect(at).toBeGreaterThan(-1)
  expect(texts[at + 1]).toMatchObject({ text: '1 needs you', props: { color: '#FFBE58' } })
  // Folded by default: no rows until it's opened.
  expect(texts.some(x => x.text === 'Connected' || x.text === 'Tap Allow')).toBe(false)
  await ui.press({ key: 'sec-skills' } as never)
  const open = ((await ui.findAll({ type: 'Text' })) as Node[]).map(x => ({ ...x, text: x.text.trim() }))
  // Each device's state only (no In use: which chat uses a device isn't known), names
  // white like the skills', "· device · Wi-Fi" in gray.
  expect(open.filter(x => x.text === 'Connected' || x.text === 'Tap Allow').map(x => `${x.text} ${x.props.color}`)).toEqual(['Connected #95AA98', 'Tap Allow #FFBE58'])
  expect(open.some(x => x.text === 'In use')).toBe(false)
  expect(open.filter(x => x.text.startsWith('Pixel 11') || x.text.startsWith('Living room TV')).map(x => x.props.color)).toEqual(['#ECEBE8', '#ECEBE8'])
  expect(open.find(x => x.text === '· device · Wi-Fi')?.props.color).toBe('#A8A8A7')
})

for (const demo of scenes) {
  const name = demo || 'multi'

  test(`style (${name}): every colour is in the palette`, async ($, on) => {
    const texts = await draw($, on, demo)
    expect([...new Set(texts.map(x => x.props.color).filter(c => c && !PALETTE.has(c.toUpperCase())))]).toEqual([])
  })

  test(`style (${name}): status colours only on status words and whole alerts`, async ($, on) => {
    const texts = await draw($, on, demo)
    const wrong = texts.filter(x => STATUS.has(x.props.color ?? '') && x.text !== '' && !STATUS_TEXT.test(x.text)).map(x => `${x.props.color} "${x.text}"`)
    expect(wrong).toEqual([])
  })

  test(`style (${name}): section summaries are gray unless wholly an alert`, async ($, on) => {
    const texts = await draw($, on, demo)
    // A section heading is heading-size text; its summary is the next text drawn.
    const wrong = texts
      .map((x, i) => (x.props.size === 'heading' ? texts[i + 1] : undefined))
      .filter((x): x is Node => !!x && x.props.size !== 'heading' && x.props.color !== SUB && x.props.color !== undefined)
      .filter(x => !(STATUS.has(x.props.color ?? '') && ALERT.test(x.text) && !x.text.includes(' · ')))
      .map(x => `${x.props.color} "${x.text}"`)
    expect(wrong).toEqual([])
  })
}
