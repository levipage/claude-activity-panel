// Replays your real chats through the panel's own detection, to find what it misses.
// Tests use inputs written from the same idea as the code; this uses what chats really
// did. Reads ~/.claude/projects on this PC only and prints a report. While it runs, a copy
// of the mod and the chats' lines it checks sit in .scratch/replay (git-ignored); they are
// deleted when it ends. Never ships: tools/ isn't part of the plugin.
//
//   node tools/replay/replay.js [--days 30] [--all]
//
// Checks: start_session results that say a chat started but parseStarted can't read;
// detach_session, archive_session and dismiss_task results (the chat moved a subchat to the
// top level, archived it, or withdrew a cloud request) parseGone can't read;
// subchat turns (a start, or a message to one, until its note) longer than the 6 hours after
// which a subchat with no word leaves the panel (QUIET_MAX_MS);
// app notes about a started chat that parseNotes can't read, or whose record (its "Its
// Claude Code session is …") it doesn't take; and each subchat's own record (its
// transcript) read for background jobs: a job the record started or ended (the app's own
// task-notification rows, `origin.kind`) that jobsFrom misses. One with no record on this
// PC (a cloud chat) can't be checked and is only counted. Exits 1 when anything was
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
const DETACH_TOOL = 'mcp__ccd_session_mgmt__detach_session'
const ARCHIVE_TOOL = 'mcp__ccd_session_mgmt__archive_session'
const DISMISS_TOOL = 'mcp__ccd_session__dismiss_task'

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
  const detached = []
  const turns = []
  // Messages the app marks as typed by the person (origin human), and its own (task
  // notifications, notes alone in a reminder): the panel must tell them apart.
  const typed = []
  const appOwn = []
  // Cloud subchats: start_session results that requested one, the app's notes about them,
  // and what the app's reader of cloud sessions (list_events) returned.
  const cloudStarts = []
  const cloudNotes = []
  const cloudReads = []
  for (const { project, file } of files) {
    const readIds = new Set()
    const open = new Map()
    const startIds = new Map()
    const detachIds = new Set()
    for (const line of linesOf(file)) {
      if (!line) continue
      let j
      try { j = JSON.parse(line) } catch { continue }
      const c = j.message && j.message.content
      // A compaction summary only quotes notes: not the app's own.
      const at = Date.parse(j.timestamp)
      if (j.type === 'user' && !j.isMeta && !j.isCompactSummary) {
        const t = textOf(c)
        const kind = j.origin && j.origin.kind
        const isResult = Array.isArray(c) && c.some(b => b && b.type === 'tool_result')
        if (j.isSidechain || isResult) {
          // a helper's line or a tool's result: neither
        } else if (t.trim() && kind === 'human' && !/<command-name>/.test(t)) typed.push({ project, text: t.slice(0, 6000), image: Array.isArray(c) && c.some(b => b && b.type === 'image') })
        else if (kind === 'task-notification') appOwn.push({ project, text: t.slice(0, 2000) })
        if (/you started \(/.test(t)) notes.push({ project, text: t.slice(0, 4000) })
        if (!j.isSidechain && !isResult && /in a separate cloud session|The cloud session for (?:task|")/.test(t)) cloudNotes.push({ project, text: t.slice(0, 8000) })
        if (!j.isSidechain && at) for (const m of t.matchAll(/you started \((local_[0-9a-f-]+)\) (?:finished a turn|was stopped)/g)) {
          if (open.has(m[1])) turns.push({ project, id: m[1], ms: at - open.get(m[1]) })
          open.delete(m[1])
        }
      }
      if (!Array.isArray(c)) continue
      for (const b of c) {
        if (b.type === 'tool_use') {
          if (b.name === START_TOOL) startIds.set(b.id, String((b.input && b.input.prompt) || ''))
          if (b.name === 'mcp__claude-code-remote__list_events' && !j.isSidechain) readIds.add(b.id)
          if (b.name === DETACH_TOOL || b.name === ARCHIVE_TOOL || b.name === DISMISS_TOOL) detachIds.add(b.id)
          const to = b.input && (b.input.to || b.input.session_id)
          if (!j.isSidechain && at && (b.name === 'SendMessage' || /send_message$/.test(b.name)) && /^local_/.test(to || '') && !open.has(to)) open.set(to, at)
        }
        if (b.type === 'tool_result' && detachIds.has(b.tool_use_id)) {
          const t = textOf(b.content)
          if (/top-level session|^\s*Archived session|^\s*Task task_\w+ (?:was )?withdrawn/i.test(t)) detached.push({ project, text: t.slice(0, 2000) })
        }
        if (b.type === 'tool_result' && readIds.has(b.tool_use_id) && !b.is_error) cloudReads.push({ project, text: textOf(b.content).slice(0, 60000) })
        if (b.type === 'tool_result' && startIds.has(b.tool_use_id)) {
          const t = textOf(b.content)
          if (/Requested a cloud session/i.test(t)) cloudStarts.push({ project, text: t.slice(0, 2000) })
          const sid = (t.match(/session_id:\s*(local_[0-9a-f-]+)/) || [])[1]
          if (sid && at && !j.isSidechain) open.set(sid, at)
          if (/Started session/i.test(t)) started.push({ project, text: t.slice(0, 2000), prompt: startIds.get(b.tool_use_id).slice(0, 2000) })
        }
      }
    }
  }

  // Each subchat's own record, as the app's notes name it: its job lines, and what its
  // rows say started and ended, read here independently of the mod's code.
  const cliOf = {}
  for (const n of notes) for (const m of n.text.matchAll(/you started \((local_[0-9a-f-]+)\)[^]*?Its Claude Code session is ([0-9a-f-]+)/g)) cliOf[m[1]] = m[2]
  const byName = new Map(files.map(x => [path.basename(x.file, '.jsonl'), x.file]))
  const root = path.join(os.homedir(), '.claude', 'projects')
  const fileOf = id => byName.get(id) || fs.readdirSync(root).map(d => path.join(root, d, id + '.jsonl')).find(p => fs.existsSync(p))
  const records = []
  const seen = new Set()
  for (const x of started) {
    const id = (x.text.match(/session_id:\s*(local_[0-9a-f-]+)/) || [])[1]
    x.record = (id && cliOf[id]) || null
    const file = x.record && !seen.has(x.record) && fileOf(x.record)
    if (x.record) seen.add(x.record)
    if (!file) continue
    const lines = []
    const starts = new Set()
    const ends = new Set()
    for (const line of linesOf(file)) {
      if (line.length > 200_000 || !/backgroundTaskId|task-notification|run_in_background|isAsync|Successfully stopped task/.test(line)) continue
      let j
      try { j = JSON.parse(line) } catch { continue }
      if (j.isSidechain || !['user', 'assistant', 'attachment', 'queue-operation'].includes(j.type)) continue
      lines.push(line)
      // A notification queued into a turn: the app's `attachment` row.
      const att = j.attachment || {}
      if (j.type === 'queue-operation' && j.operation === 'enqueue') for (const m of String(j.content || '').matchAll(/<task-id>([^<]+)<\/task-id>/g)) ends.add(m[1])
      if (att.type === 'task_status' && att.taskId && att.status !== 'running') ends.add(att.taskId)
      if (att.origin && att.origin.kind === 'task-notification') for (const m of String(att.prompt || '').matchAll(/<task-id>([^<]+)<\/task-id>/g)) ends.add(m[1])
      const r = j.toolUseResult || {}
      if (typeof r.backgroundTaskId === 'string') starts.add(r.backgroundTaskId)
      if (r.isAsync === true && typeof r.agentId === 'string') starts.add(r.agentId)
      if (j.origin && j.origin.kind === 'task-notification') for (const m of textOf(j.message && j.message.content).matchAll(/<task-id>([^<]+)<\/task-id>/g)) ends.add(m[1])
      if (typeof r.task_id === 'string' && /^Successfully stopped/.test(String(r.message || ''))) ends.add(r.task_id)
    }
    records.push({ project: path.basename(path.dirname(file)), title: (x.text.match(/Started session "([^"]*)"/) || [])[1] || id, lines, starts: [...starts], ends: [...ends].filter(e => starts.has(e)) })
  }

  return { started, notes, records, detached, turns, typed, appOwn, cloudStarts, cloudNotes, cloudReads }

}

// The mod copied without its tests, plus one test that runs the detection over the data.
function run(data) {
  const exe = process.env.CLAUDE_CODE_EXECPATH
  if (!exe) throw new Error('CLAUDE_CODE_EXECPATH is not set (run this from Claude Code)')
  const dir = path.join(__dirname, '..', '..', '.scratch', 'replay')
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
  const input = { typed: data.typed.map(x => x.text), typedImage: data.typed.map(x => !!x.image), appOwn: data.appOwn.map(x => x.text), started: data.started.map(s => s.text), records: data.started.map(s => s.record), notes: data.notes.map(n => n.text), detached: data.detached.map(d => d.text), jobLines: data.records.map(r => r.lines), cloudStarts: data.cloudStarts.map(x => x.text), cloudNotes: data.cloudNotes.map(x => x.text), cloudReads: data.cloudReads.map(x => x.text) }
  fs.writeFileSync(
    path.join(dir, 'tests', 'replay.test.ts'),
    `import { test } from 'claude-code/testing'
import { jobsFrom, parseCloudEvents, parseCloudNotes, parseCloudRequested, parseGone, parseNotes, parseStarted } from '../hooks/subchats'
import { isMachine } from '../hooks/core'
const DATA: { typed: string[]; typedImage: boolean[]; appOwn: string[]; started: string[]; records: (string | null)[]; notes: string[]; detached: string[]; jobLines: string[][]; cloudStarts: string[]; cloudNotes: string[]; cloudReads: string[] } = ${JSON.stringify(input)}
test('replay', () => {
  const out = {
    // A picture the person sent makes the message theirs (the panel counts it so).
    typed: DATA.typed.map((t, i) => DATA.typedImage[i] || !isMachine(t)),
    appOwn: DATA.appOwn.map(t => isMachine(t)),
    started: DATA.started.map(t => !!parseStarted(t)),
    detached: DATA.detached.map(t => !!parseGone(t)),
    notes: DATA.notes.map(t => parseNotes(t, 0).length),
    // The record each note names, as parseNotes takes it.
    noteRecords: DATA.notes.flatMap(t => parseNotes(t, 0).map(n => [n.id, n.record ?? null])),
    // Each record's jobs, as jobsFrom reads them.
    cloudStarts: DATA.cloudStarts.map(t => parseCloudRequested(t)?.id ?? null),
    cloudNotes: DATA.cloudNotes.map(t => parseCloudNotes(t).map(n => [n.id, n.cloud ?? null])),
    cloudReads: DATA.cloudReads.map(t => parseCloudEvents(t)?.status ?? null),
    jobs: DATA.jobLines.map(lines => jobsFrom(lines, { jobs: [], labels: {} }).jobs.map(j => [j.id, j.endedAt !== undefined, j.label])),
  }
  console.log(${JSON.stringify(MARK)} + JSON.stringify(out))
})
`,
  )
  const r = spawnSync(exe, ['plugin', 'test', dir], { encoding: 'utf8', maxBuffer: 256 << 20 })
  // The copy holds lines of real chats: not left behind.
  fs.rmSync(dir, { recursive: true, force: true })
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
  const badDetach = data.detached.filter((_, i) => !res.detached[i])
  p(`  Detaches, archives and withdrawals parseGone can't read: ${badDetach.length} of ${data.detached.length}`)
  for (const d of badDetach.slice(0, 10)) p(`    [${projectName(d.project)}] ${short(d.text)}`)
  p(`  Notes parseNotes can't read: ${badNote.length}`)
  for (const n of badNote.slice(0, 10)) p(`    [${projectName(n.project)}] ${short(n.text)}`)
  // A note that names a record parseNotes doesn't take.
  const want = new Map()
  for (const n of data.notes) for (const m of n.text.matchAll(/you started \((local_[0-9a-f-]+)\)[^]*?Its Claude Code session is ([0-9a-f-]{36})/g)) want.set(m[1], m[2])
  const got = new Map(res.noteRecords.filter(([, r]) => r))
  const noRecord = [...want].filter(([id, r]) => got.get(id) !== r)
  p(`  Notes whose record parseNotes misses: ${noRecord.length}`)
  for (const [id, r] of noRecord.slice(0, 10)) p(`    ${id} → ${r}`)
  const unchecked = data.started.length - data.records.length
  p(`  Subchat records read: ${data.records.length}; can't check (no note naming one, a repeat, or no record here): ${unchecked}`)
  let jobMiss = 0
  data.records.forEach((r, i) => {
    const jobs = new Map(res.jobs[i].map(([id, ended, label]) => [id, { ended, label }]))
    const missedStart = r.starts.filter(id => !jobs.has(id) && !r.ends.includes(id))
    const missedEnd = r.ends.filter(id => jobs.has(id) && !jobs.get(id).ended)
    const runningNow = [...jobs].filter(([, j]) => !j.ended)
    jobMiss += missedStart.length + missedEnd.length
    p(`    [${projectName(r.project)}] ${r.title}: ${r.starts.length} jobs, ${r.ends.length} ended${runningNow.length ? `, no end yet: ${runningNow.map(([id, j]) => `${id} "${j.label}"`).join(', ')}` : ''}${missedStart.length ? `; starts missed: ${missedStart.join(', ')}` : ''}${missedEnd.length ? `; ends missed: ${missedEnd.join(', ')}` : ''}`)
  })
  p(`  Job starts or ends jobsFrom misses: ${jobMiss}`)
  // The mod hides a subchat at work with no word for 6 hours; a real turn that long would
  // vanish while it worked.
  const QUIET = 6 * 3600_000
  const long = data.turns.filter(t => t.ms >= QUIET)
  const sorted = data.turns.map(t => t.ms).sort((a, b) => a - b)
  const longest = sorted.length ? (sorted[sorted.length - 1] / 3600_000).toFixed(1) : '0'
  p(`  Subchat turns: ${data.turns.length}, longest ${longest} h; over 6 h (would leave the panel while working): ${long.length}`)
  for (const t of long.slice(0, 10)) p(`    [${projectName(t.project)}] ${t.id}: ${(t.ms / 3600_000).toFixed(1)} h`)
  misses += long.length
  // The person's own messages the panel would take for the app's, and the reverse.
  const lostTyped = data.typed.filter((_, i) => !res.typed[i])
  const lostApp = data.appOwn.filter((_, i) => !res.appOwn[i])
  p(`Messages: ${data.typed.length} typed by the person, ${data.appOwn.length} the app's task notifications.`)
  p(`  Typed ones read as the app's (no task shown): ${lostTyped.length}`)
  for (const x of lostTyped.slice(0, 10)) p(`    [${projectName(x.project)}] ${short(x.text)}`)
  p(`  The app's read as the person's (a task of their own): ${lostApp.length}`)
  for (const x of lostApp.slice(0, 10)) p(`    [${projectName(x.project)}] ${short(x.text)}`)
  misses += lostTyped.length + lostApp.length
  misses += badStart.length + badDetach.length + badNote.length + noRecord.length + jobMiss
  // Cloud subchats, checked against what the app's own words say, read here apart from
  // the mod's code: each request's task id, each note's task and cloud session, and each
  // reader result's newest row (a turn's end, or still at work).
  const badCloudStart = data.cloudStarts.filter((x, i) => res.cloudStarts[i] !== ((x.text.match(/task_id:\s*(task_[0-9a-f]+)/) || [])[1] || null))
  p(`Cloud subchats: ${data.cloudStarts.length} requested, ${data.cloudNotes.length} messages with the app's notes, ${data.cloudReads.length} reads of a cloud session.`)
  p(`  Requests parseCloudRequested misreads: ${badCloudStart.length}`)
  for (const x of badCloudStart.slice(0, 10)) p(`    [${projectName(x.project)}] ${short(x.text)}`)
  const badCloudNote = data.cloudNotes.filter((x, i) => {
    const want = [
      ...[...x.text.matchAll(/background task (task_[0-9a-f]+) \("[^"]*"\) in a separate cloud session/g)].map(m => [m[1], null]),
      ...[...x.text.matchAll(/The cloud session for task (task_[0-9a-f]+) [^<]*?session_id ((?:session|cse)_[A-Za-z0-9]+)/g)].map(m => [m[1], m[2]]),
      ...[...x.text.matchAll(/The cloud session for task (task_[0-9a-f]+) \("[^"]*"\) stopped to ask the user/g)].map(m => [m[1], null]),
      // Any other thing the app says of one, whatever its words or their order, is a note too
      // ('The cloud session for "T" (task_…) was not created' went unseen for ten days).
      ...[...x.text.matchAll(/The cloud session for (?!task task_)[^<\n]{0,300}?(task_[0-9a-f]+)/g)].map(m => [m[1], null]),
      ...[...x.text.matchAll(/The cloud session for task (task_[0-9a-f]+) \("[^"]*"\) (?!(?:has )?ended |stopped to ask )/g)].map(m => [m[1], null]),
    ]
    const got = res.cloudNotes[i]
    return want.length !== got.length || want.some(w => !got.some(g => g[0] === w[0] && g[1] === w[1]))
  })
  p(`  Messages whose cloud notes parseCloudNotes misreads: ${badCloudNote.length}`)
  for (const x of badCloudNote.slice(0, 10)) p(`    [${projectName(x.project)}] ${short(x.text.slice(x.text.search(/cloud session/)))}`)
  const badRead = data.cloudReads.filter((x, i) => {
    const rows = x.text.split('\n').filter(l => /^\[[^\]]* \d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)? UTC\]\s*$/.test(l))
    const want = !rows.length ? null : /^\[turn ended /.test(rows[rows.length - 1]) ? 'ended' : 'working'
    const got = res.cloudReads[i]
    return (want === null) !== (got === null) || (want === 'working') !== (got === 'working')
  })
  p(`  Reads parseCloudEvents misreads (at work or not): ${badRead.length}`)
  for (const x of badRead.slice(0, 10)) p(`    [${projectName(x.project)}] ${short(x.text.slice(-300))}`)
  misses += badCloudStart.length + badCloudNote.length + badRead.length

  p(misses ? `\n${misses} missed.` : '\nNothing missed.')

  return misses
}

const data = extract(transcripts())
process.exitCode = report(data, run(data)) ? 1 : 0
