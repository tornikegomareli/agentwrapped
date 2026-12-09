import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eachLine, findFiles, parse } from '../read.js'

// Antigravity records every input, including dispatched tasks. Longer inputs are
// treated as pasted or dispatched, not typed, and don't count as prompts.
const MAX_TYPED_CHARS = 2000
const home = () => join(homedir(), '.gemini', 'antigravity-cli')

export async function agyFiles() {
  return findFiles(join(home(), 'brain'), (n) => n === 'transcript.jsonl')
}

/**
 * Antigravity keeps one folder per conversation under ~/.gemini/antigravity-cli/brain.
 * The clean transcript holds USER_INPUT and PLANNER_RESPONSE entries; a response carries
 * input, cache read and output tokens, and sometimes the model. The conversation index
 * maps a conversation to its workspace.
 */
export async function collectAgy(acc, files, onFile) {
  const workspaces = await loadWorkspaces()
  const seen = new Set()
  for (const file of files) {
    const session = relative(join(home(), 'brain'), file).split(sep)[0]
    if (!session || seen.has(session)) {
      onFile?.(file)
      continue
    }
    seen.add(session)
    const project = workspaces.get(session) || null
    const responses = []
    const prompts = []
    await eachLine(file, (line) => {
      if (!line.includes('PLANNER_RESPONSE') && !line.includes('USER_INPUT')) return
      const o = parse(line)
      if (!o) return
      const ts = Date.parse(o.created_at)
      if (Number.isNaN(ts)) return
      if (o.type === 'USER_INPUT') {
        const text = innerRequest(o.content)
        if (text && text.length <= MAX_TYPED_CHARS) prompts.push({ ts, text })
      } else if (o.type === 'PLANNER_RESPONSE') {
        const tokens = {
          input: Number(o.input_tokens || 0),
          cacheRead: Number(o.cache_read_tokens || 0),
          output: Number(o.output_tokens || 0),
        }
        if (tokens.input || tokens.cacheRead || tokens.output) responses.push({ ts, model: o.model || null, ...tokens })
      }
    })
    // Every response of a conversation runs on the same model when the older ones don't say.
    const model = commonModel(responses) || 'gemini'
    for (const r of responses) {
      acc.usage({
        agent: 'agy',
        ts: r.ts,
        model: r.model || model,
        project,
        session,
        input: r.input,
        output: r.output,
        cacheRead: r.cacheRead,
        cacheWrite: 0,
        cost: 0,
      })
    }
    for (const p of prompts) acc.prompt({ agent: 'agy', ts: p.ts, session, project, text: p.text })
    onFile?.(file)
  }
}

/** The text between the USER_REQUEST tags, or the whole input. */
function innerRequest(content) {
  const text = String(content ?? '')
  const request = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)
  return (request ? request[1] : text).trim()
}

function commonModel(responses) {
  const counts = new Map()
  for (const r of responses) if (r.model) counts.set(r.model, (counts.get(r.model) || 0) + 1)
  let best = null
  for (const [model, count] of counts) if (!best || count > best[1]) best = [model, count]
  return best?.[0] ?? null
}

/** Conversation id to workspace, from the CLI's own summary index when it exists. */
async function loadWorkspaces() {
  const file = join(home(), 'conversation_summaries.db')
  const workspaces = new Map()
  if (!existsSync(file)) return workspaces
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const rows = db.prepare('SELECT conversation_id AS id, workspace_uris AS uris FROM conversation_summaries').all()
      for (const row of rows) {
        const project = firstWorkspace(row.uris)
        if (row.id && project) workspaces.set(row.id, project)
      }
    } finally {
      db.close()
    }
  } catch {}
  return workspaces
}

function firstWorkspace(uris) {
  try {
    const list = JSON.parse(uris)
    if (!Array.isArray(list) || !list.length) return null
    return fileURLToPath(list[0])
  } catch {
    return null
  }
}
