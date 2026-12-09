import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { commandName } from '../acc.js'
import { eachLine, findFiles, parse } from '../read.js'

// Grok records cost in ticks of 1e-10 USD.
const TICKS_PER_USD = 1e10
// Grok records every input, including dispatched tasks. Longer inputs are
// treated as pasted or dispatched, not typed, and don't count as prompts.
const MAX_TYPED_CHARS = 2000
const home = () => process.env.GROK_HOME || join(homedir(), '.grok')

export async function grokFiles() {
  const usage = await findFiles(join(home(), 'sessions'), (n) => n === 'usage.json')
  const seen = new Set(usage.map((file) => dirname(file)))
  const updates = await findFiles(join(home(), 'sessions'), (n) => n === 'updates.jsonl')
  return [...usage, ...updates.filter((file) => !seen.has(dirname(file)))]
}

/**
 * Grok Build writes one folder per session under ~/.grok/sessions/<encoded-cwd>/<id>:
 * usage.json (tokens and cost per turn and model), summary.json (the working folder)
 * and updates.jsonl (typed prompts and tool calls). A session is found by its usage
 * file, or by its update stream when the usage file is missing or broken.
 */
export async function collectGrok(acc, files, onFile) {
  for (const file of files) {
    const dir = dirname(file)
    const usage = readJson(join(dir, 'usage.json'))
    const summary = readJson(join(dir, 'summary.json'))
    const session = usage?.sessionId || summary?.info?.id || basename(dir)
    const project = summary?.info?.cwd || cwdFromFolder(dir)
    if (usage?.session) {
      for (const turn of turns(usage)) {
        const ts = Date.parse(turn.endedAt ?? usage.updatedAt)
        if (Number.isNaN(ts)) continue
        for (const [model, u] of Object.entries(models(turn, usage.session))) {
          const cacheRead = u.cachedReadTokens || 0
          if (!u.inputTokens && !u.outputTokens && !cacheRead) continue
          const ticks = Number(u.costUsdTicks)
          acc.usage({
            agent: 'grok',
            ts,
            model,
            project,
            session,
            input: Math.max(0, (u.inputTokens || 0) - cacheRead),
            output: u.outputTokens || 0,
            cacheRead,
            cacheWrite: 0,
            cost: Number.isFinite(ticks) ? ticks / TICKS_PER_USD : undefined,
          })
        }
      }
    }
    await collectUpdates(acc, join(dir, 'updates.jsonl'), { session, project })
    onFile?.(file)
  }
}

/** Turns from usage.json. Older sessions only have the session totals. */
function turns(usage) {
  if (Array.isArray(usage.turns) && usage.turns.length) return usage.turns
  return [{ ...usage.session, endedAt: usage.updatedAt }]
}

/** The per-model usage of a turn, or the turn itself when it has none. */
function models(turn, session) {
  if (turn.modelUsage && Object.keys(turn.modelUsage).length) return turn.modelUsage
  return { [turn.primaryModelId || session?.primaryModelId || 'grok']: turn }
}

/** The folder name is the URL-encoded working directory; long names use a `.cwd` file. */
function cwdFromFolder(dir) {
  const group = dirname(dir)
  try {
    const cwd = readFileSync(join(group, '.cwd'), 'utf8').trim()
    if (cwd) return cwd
  } catch {}
  try {
    return decodeURIComponent(basename(group))
  } catch {
    return null
  }
}

/** Typed prompts and tool calls from the session's update stream. */
async function collectUpdates(acc, file, { session, project }) {
  let prompt = null
  const flush = () => {
    if (!prompt) return
    const text = prompt.text.trim()
    if (text) {
      if (text.length <= MAX_TYPED_CHARS) acc.prompt({ agent: 'grok', ts: prompt.ts, session, project, text })
      else acc.activity({ agent: 'grok', ts: prompt.ts, session, project })
    }
    prompt = null
  }
  await eachLine(file, (line) => {
    if (!line.includes('"sessionUpdate"')) return
    const o = parse(line)
    const u = o?.params?.update
    if (!u) return
    const ts = o.timestamp_us ? o.timestamp_us / 1000 : Number(o.timestamp) * 1000
    if (u.sessionUpdate === 'user_message_chunk') {
      if (!prompt) prompt = { ts, text: '' }
      prompt.text += u.content?.text ?? ''
      return
    }
    // Any other update ends the user message.
    flush()
    if (u.sessionUpdate !== 'tool_call' || Number.isNaN(ts)) return
    const name = String(u._meta?.['x.ai/tool']?.name ?? u.title ?? '').replace(/:$/, '')
    if (!name) return
    const command = name === 'run_terminal_command' ? u.rawInput?.command : null
    acc.tool({ ts, name, command: commandName(command) })
  }).catch(() => {})
  flush()
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
