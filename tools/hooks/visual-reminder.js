// Claude Code hook (PostToolUse on Edit and Write, set in .claude/settings.json): after
// an edit to the panel's drawing code or a mockup, puts the "Visual language" checklist
// from CLAUDE.md in front of Claude, at most once every 20 minutes per chat.
// For working on this repo only; nothing here ships with the plugin.
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')

const EVERY_MS = 20 * 60_000
// The panel's drawing code, and mockups or preview scenes under tools/preview.
const LOOK = /(activity-panel[\\/]hooks[\\/][^\\/]+\.tsx|tools[\\/]preview[\\/].+\.(html|js))$/i

let raw = ''
process.stdin.on('data', d => (raw += d))
process.stdin.on('end', () => {
  try {
    const e = JSON.parse(raw)
    const file = String(e.tool_input?.file_path ?? '')
    if (!LOOK.test(file)) return
    const root = process.env.CLAUDE_PROJECT_DIR || path.resolve(__dirname, '..', '..')
    // Once per 20 minutes per chat: a marker file per session in the temp folder.
    const dir = path.join(os.tmpdir(), 'activity-panel-visual')
    fs.mkdirSync(dir, { recursive: true })
    const mark = path.join(dir, String(e.session_id ?? 'chat').replace(/[^\w-]/g, '_'))
    if (fs.existsSync(mark) && Date.now() - fs.statSync(mark).mtimeMs < EVERY_MS) return
    const doc = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8')
    const rules = /## Visual language\n([\s\S]*?)(\n## |$)/.exec(doc)?.[1]?.trim()
    if (!rules) return
    fs.writeFileSync(mark, '')
    const additionalContext = `You just changed the activity panel's look (${path.basename(file)}). Check it against the panel's visual language before showing it, and say which rules it follows:\n\n${rules}`
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }))
  } catch {
    // A reminder must never block an edit.
  }
})
