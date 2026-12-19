// Replays your real chats through the panel's own detection, to find what it misses.
// Tests use inputs written from the same idea as the code; this uses what chats really
// did. Reads ~/.claude/projects on this PC only, prints a report, writes nothing to the
// repo. Never ships: tools/ isn't part of the plugin.
//
//   node tools/replay/replay.js [--days 30] [--all]
//
// Checks: start_session results that say a chat started but parseStarted can't read, and
// app notes about a started chat that parseNotes can't read, and started subchats that
// wouldn't recognise themselves: the subchat's own transcript (named by the app's notes,
// "Its Claude Code session is …") whose opening messages findSelf doesn't match to its
// brief, so it would never publish its state. One with no note, or no transcript on this
// PC (a cloud chat), can't be checked and is only counted. Exits 1 when anything was
// missed. (Devices are read from adb's own list, not from chats, so there's nothing of
// theirs to replay.)
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const MARK = '@@REPLAY@@'
const MOD = path.resolve(__dirname, '../../activity-panel')
const args = process.argv.slice(2)
const days = args.includes('--all') ? Infinity : Number(args[args.indexOf('--days') + 1]) || 30
const since = Date.now() - days * 86_400_000
const START_TOOL = 'mcp__ccd_session__start_session'

function transcripts() {
  const root = path.join(os.homedir(), '.claude', 'projects')
  const files = []
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const dir = path.join(root, d.name)
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const p = path.join(dir, f)
      if (fs.statSync(p).mtimeMs >= since) files.push({ project: d.name, file: p })
    }
  }

  return files
}

// Lines of a file read in pieces: some transcripts are larger than a string can be.
function* linesOf(file) {
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.alloc(8 << 20)
  const dec = new (require('string_decoder').StringDecoder)('utf8')
  let rest = ''
  try {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) {
      const parts = (rest + dec.write(buf.subarray(0, n))).split('\n')
      rest = parts.pop()
      yield* parts
    }
    if (rest) yield rest
  } finally {
    fs.closeSync(fd)
  }
}

const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b && b.type === 'text' ? b.text : '')).join('\n') : '')

function extract(files) {
  const started = []
  const notes = []
  for (const { project, file } of files) {
    const startIds = new Map()
    for (const line of linesOf(file)) {
      if (!line) continue
      let j
      try { j = JSON.parse(line) } catch { continue }
      const c = j.message && j.message.content
      if (j.type === 'user' && !j.isMeta) {
        const t = textOf(c)
        if (/you started \(/.test(t)) notes.push({ project, text: t.slice(0, 4000) })
      }
      if (!Array.isArray(c)) continue
      for (const b of c) {
        if (b.type === 'tool_use') {
          if (b.name === START_TOOL) startIds.set(b.id, String((b.input && b.input.prompt) || ''))
        }
        if (b.type === 'tool_result' && startIds.has(b.tool_use_id)) {
          const t = textOf(b.content)
          if (/Started session/i.test(t)) started.push({ project, text: t.slice(0, 2000), prompt: startIds.get(b.tool_use_id).slice(0, 2000) })
        }
      }
    }
  }

  // Each subchat's own transcript, as the app's notes name it: its opening lines, for findSelf.
  const cliOf = {}
  for (const n of notes) for (const m of n.text.matchAll(/you started \((local_[0-9a-f-]+)\)[^]*?Its Claude Code session is ([0-9a-f-]+)/g)) cliOf[m[1]] = m[2]
  const byName = new Map(files.map(x => [path.basename(x.file, '.jsonl'), x.file]))
  const root = path.join(os.homedir(), '.claude', 'projects')
  const fileOf = id => byName.get(id) || fs.readdirSync(root).map(d => path.join(root, d, id + '.jsonl')).find(p => fs.existsSync(p))
  for (const x of started) {
    const id = (x.text.match(/session_id:\s*(local_[0-9a-f-]+)/) || [])[1]
    const file = id && cliOf[id] && fileOf(cliOf[id])
    x.opening = null
    if (!file) continue
    const lines = []
    for (const line of linesOf(file)) {
      if (line.includes('"user"')) lines.push(line.slice(0, 20_000))
      if (lines.length >= 6) break
    }
    x.opening = lines
  }

  return { started, notes }
}

// The mod copied without its tests, plus one test that runs the detection over the data.
function run(data) {
  const exe = process.env.CLAUDE_CODE_EXECPATH
  if (!exe) throw new Error('CLAUDE_CODE_EXECPATH is not set (run this from Claude Code)')
  const dir = path.join(os.tmpdir(), 'activity-panel-replay')
  fs.rmSync(dir, { recursive: true, force: true })
  const copy = (src, dest) => {
    fs.mkdirSync(dest, { recursive: true })
    for (const d of fs.readdirSync(src, { withFileTypes: true })) {
      if (src === MOD && ['tests', 'debug', 'node_modules'].includes(d.name)) continue
      if (d.isDirectory()) copy(path.join(src, d.name), path.join(dest, d.name))
      else fs.copyFileSync(path.join(src, d.name), path.join(dest, d.name))
    }
  }
  copy(MOD, dir)
  fs.mkdirSync(path.join(dir, 'tests'))
  const input = { prompts: data.started.map(s => s.prompt), openings: data.started.map(s => s.opening), started: data.started.map(s => s.text), notes: data.notes.map(n => n.text) }
  fs.writeFileSync(
    path.join(dir, 'tests', 'replay.test.ts'),
    `import { test } from 'claude-code/testing'
import { BRIEF_KEEP_MS, briefKey, findSelf, openingText, parseNotes, parseStarted } from '../hooks/subchats'
const DATA: { prompts: string[]; openings: (string[] | null)[]; started: string[]; notes: string[] } = ${JSON.stringify(input)}
test('replay', () => {
  const out = {
    started: DATA.started.map(t => !!parseStarted(t)),
    notes: DATA.notes.map(t => parseNotes(t, 0).length),
    // Whether each started subchat's own transcript recognises it: 1 yes, -1 no, -2 can't check.
    self: DATA.started.map((t, i) => { const id = parseStarted(t)?.id; const brief = briefKey(DATA.prompts[i] ?? ''); const o = DATA.openings[i]; if (!id || !brief || !o) return -2; return findSelf(openingText(o), { [id]: { brief, at: 0 } }, 0, BRIEF_KEEP_MS) === id ? 1 : -1 }),
  }
  console.log(${JSON.stringify(MARK)} + JSON.stringify(out))
})
`,
  )
  const r = spawnSync(exe, ['plugin', 'test', dir], { encoding: 'utf8', maxBuffer: 256 << 20 })
  const out = `${r.stdout || ''}\n${r.stderr || ''}`
  const line = out.split('\n').find(l => l.includes(MARK))
  if (!line) throw new Error(`plugin test failed:\n${out.slice(-3000)}`)

  return JSON.parse(line.slice(line.indexOf(MARK) + MARK.length))
}

const short = s => s.replace(/\s+/g, ' ').trim().slice(0, 160)
const projectName = p => p.replace(/^[A-Z]--/, '').replace(/-/g, ' ').slice(0, 40)

function report(data, res) {
  let misses = 0
  const p = (...a) => console.log(...a)

  const badStart = data.started.filter((_, i) => !res.started[i])
  const badNote = data.notes.filter((_, i) => !res.notes[i])
  p(`Subchats in the last ${days === Infinity ? 'all' : days} days: ${data.started.length} chats started, ${data.notes.length} app notes.`)
  p(`  Starts parseStarted can't read: ${badStart.length}`)
  for (const s of badStart.slice(0, 10)) p(`    [${projectName(s.project)}] ${short(s.text)}`)
  p(`  Notes parseNotes can't read: ${badNote.length}`)
  for (const n of badNote.slice(0, 10)) p(`    [${projectName(n.project)}] ${short(n.text)}`)
  const lost = data.started.filter((_, i) => res.self[i] === -1)
  const unchecked = data.started.filter((_, i) => res.self[i] === -2).length
  p(`  Subchats that recognise themselves: ${res.self.filter(x => x === 1).length}; can't check (no note or no transcript here): ${unchecked}`)
  p(`  Subchats that wouldn't recognise themselves: ${lost.length}`)
  for (const s of lost.slice(0, 10)) p(`    [${projectName(s.project)}] ${short(s.text)}\n      brief: ${short(s.prompt)}`)
  misses += badStart.length + badNote.length + lost.length

  p(misses ? `\n${misses} missed.` : '\nNothing missed.')

  return misses
}

const data = extract(transcripts())
process.exitCode = report(data, run(data)) ? 1 : 0
