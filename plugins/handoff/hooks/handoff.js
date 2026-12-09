#!/usr/bin/env node
// handoff: classic command hooks, so it runs in the terminal CLI, IDE extensions and the desktop app alike.
//  stop  — when a reply re-reads too much of the conversation, ask Claude (once per session) to write a
//          handoff note, then tell you to start fresh (/clear or a new session).
//  start — on a new session or /clear in the same folder, hand that note to the new session.
// Threshold: AUTO_HANDOFF_TOKENS (input tokens one reply reads), else see threshold() below.
const fs = require('fs'), path = require('path'), os = require('os')

const DIR = process.env.AUTO_HANDOFF_DIR || path.join(os.homedir(), '.claude', 'handoffs')
const slug = cwd => String(cwd || 'unknown').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(-60) || 'root'
const stamp = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16).replace('T', '-').replace(':', '') }

// Input tokens of main-conversation replies found in a byte range of the transcript, in order
// (streamed lines repeat a message id: counted once). Logs can pass 500 MB, so only the start and the end are read.
const CHUNK = 4 * 1024 * 1024
function slice(file, fromEnd) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size, len = Math.min(size, CHUNK), buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, fromEnd ? size - len : 0)
    const text = buf.toString('utf8')
    return fromEnd && size > len ? text.slice(text.indexOf('\n') + 1) : text
  } catch { return '' } finally { if (fd !== undefined) fs.closeSync(fd) }
}
function replies(text) {
  const out = [], seen = new Set()
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue
    let d; try { d = JSON.parse(line) } catch { continue }
    const m = d.message, u = m && m.usage
    if (d.type !== 'assistant' || !u || d.isSidechain) continue
    if (m.id && seen.has(m.id)) continue
    if (m.id) seen.add(m.id)
    const n = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
    if (n > 0) out.push(n)
  }
  return out
}

// The transcript does not say whether the window is 200k or 1M. A first reply over 100k only fits a 1M window:
// then hand off once a reply costs twice a fresh start. Otherwise assume 200k and hand off by 70% (140k).
function threshold(first) {
  const fixed = Number(process.env.AUTO_HANDOFF_TOKENS)
  if (fixed > 0) return fixed
  first = first || 0
  return first > 100000 ? Math.max(200000, 2 * first) : Math.min(140000, Math.max(120000, 2 * first))
}

function stop(input) {
  if (input.stop_hook_active) return
  if (Array.isArray(input.background_tasks) && input.background_tasks.length) return // work still in flight
  const last = replies(slice(input.transcript_path, true))
  const now = last[last.length - 1] || 0, limit = threshold(replies(slice(input.transcript_path, false))[0])
  if (now < limit) return
  const done = path.join(DIR, '.asked')
  fs.mkdirSync(done, { recursive: true })
  const mark = path.join(done, String(input.session_id || 'x'))
  if (fs.existsSync(mark)) return
  fs.writeFileSync(mark, String(now))
  const note = path.join(DIR, `${slug(input.cwd)}__${stamp()}.md`).replace(/\\/g, '/')
  const k = n => `${Math.round(n / 1000)}k`
  return {
    decision: 'block',
    reason:
      `Each reply in this session now re-reads ${k(now)} tokens of conversation (handoff threshold ${k(limit)}). ` +
      `Before stopping, write a handoff note with the Write tool to ${note} so a fresh session can continue without re-reading all of this. ` +
      `Markdown in the language of the conversation, under 2000 characters, facts from this conversation only, sections in order: ` +
      `## Goal (the original request in one line) / ## Done (files, commits, PRs) / ## Current state / ## Next steps (first step first) / ## Open questions / ## Watch out. ` +
      `Then tell the user in one or two sentences: the note is saved, and typing /clear (or opening a new session in this folder) continues from it automatically. ` +
      `If the task is about to be finished anyway, say that instead and skip the note.`,
  }
}

function start(input) {
  if (!['startup', 'clear', undefined].includes(input.source)) return
  let files = []
  try { files = fs.readdirSync(DIR) } catch { return }
  const prefix = slug(input.cwd) + '__'
  const used = path.join(DIR, '.used')
  const taken = fs.existsSync(used) ? fs.readFileSync(used, 'utf8').split('\n') : []
  const week = Date.now() - 7 * 864e5
  const pick = files
    .filter(f => f.startsWith(prefix) && f.endsWith('.md') && !taken.includes(f))
    .map(f => ({ f, t: fs.statSync(path.join(DIR, f)).mtimeMs }))
    .filter(x => x.t > week)
    .sort((a, b) => b.t - a.t)[0]
  if (!pick) return
  fs.appendFileSync(used, pick.f + '\n')
  const body = fs.readFileSync(path.join(DIR, pick.f), 'utf8').slice(0, 6000)
  return {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        `The previous session in this folder handed off to you (${path.join(DIR, pick.f).replace(/\\/g, '/')}). ` +
        `Continue from it and do not redo finished work. If the user's first message asks for something else, do that instead.\n\n${body}`,
    },
  }
}

let raw = ''
process.stdin.on('data', c => (raw += c))
process.stdin.on('end', () => {
  let input = {}
  try { input = JSON.parse(raw || '{}') } catch {}
  let out
  try { out = (process.argv[2] === 'start' ? start : stop)(input) } catch (e) { process.stderr.write('handoff: ' + e.message + '\n') }
  if (out) process.stdout.write(JSON.stringify(out))
  process.exit(0)
})
