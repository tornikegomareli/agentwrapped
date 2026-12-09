import { homedir } from 'node:os'
import { basename } from 'node:path'
import { costOf, modelName } from './pricing.js'

const DAY = 86_400_000
const MAX_TYPED_WORDS = 1500
const SESSION_GAP_MIN = 10 // a pause longer than this ends an active stretch of a session
const SHELL_WORDS = new Set(['for', 'while', 'if', 'do', 'then', 'case', 'until', 'echo', 'printf', 'true', 'false', 'test', '['])

export const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok Build', agy: 'Antigravity', pi: 'pi', opencode: 'OpenCode' }

const HUMAN_PATTERNS = {
  please: /\b(please|pls|plz)\b/i,
  thanks: /\b(thanks|thank you|thx)\b/i,
  sorry: /\bsorry\b/i,
  swear: /\b(fuck\w*|shit\w*|damn\w*|wtf|crap)\b/i,
  frustrated: /\b(still|again)\b.{0,40}\b(not|isn't|doesn't|don't|broken|wrong|fail\w*)\b|not working|doesn'?t work|does not work/i,
  ultrathink: /\bultrathink\b/i,
}

export function createAcc(year) {
  return new Acc(year)
}

class Acc {
  constructor(year) {
    this.year = year
    this.start = new Date(year, 0, 1).getTime()
    this.end = new Date(year + 1, 0, 1).getTime()
    const dayCount = Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY)
    this.days = Array.from({ length: dayCount }, () => ({
      tokens: 0,
      cost: 0,
      prompts: 0,
      lines: 0,
      seen: false, // activity known from a daily count without details
      exact: false, // tokens from full transcripts
      cached: false, // tokens from a daily total in Claude Code's stats cache
      estimated: false, // tokens spread from an all-time total
      first: Infinity,
      last: -Infinity,
      hours: new Array(24).fill(0),
      sessions: new Set(),
      projects: new Map(),
    }))
    this.totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
    this.models = new Map()
    this.agents = new Map()
    this.projects = new Map()
    this.sessions = new Map()
    this.slots = new Set() // 15-minute slots with any activity
    this.hours = new Array(24).fill(0)
    this.weekdays = new Array(7).fill(0) // Monday first
    this.tools = { total: 0, lines: 0, categories: {}, names: new Map(), commands: new Map(), mcp: new Map() }
    this.human = {
      prompts: 0,
      withTranscript: 0, // prompts whose transcript still exists, so their interrupts are counted
      words: 0,
      longest: 0,
      questions: 0,
      interrupts: 0,
      fridayNight: 0,
      usageCommand: 0,
      rateLimitCommand: 0,
      latest: null,
    }
    for (const key of Object.keys(HUMAN_PATTERNS)) this.human[key] = 0
    this.extraToolCalls = 0
  }

  inYear(ts) {
    return ts >= this.start && ts < this.end
  }

  dayIndex(ts) {
    const d = new Date(ts)
    return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(this.year, 0, 1)) / DAY)
  }

  agent(id) {
    let a = this.agents.get(id)
    if (!a) this.agents.set(id, (a = { tokens: 0, cost: 0, prompts: 0, sessions: 0 }))
    return a
  }

  project(name) {
    let p = this.projects.get(name)
    if (!p) this.projects.set(name, (p = { tokens: 0, cost: 0, prompts: 0, sessions: new Set(), days: new Set() }))
    return p
  }

  session(agent, id, project) {
    const key = `${agent}:${id}`
    let s = this.sessions.get(key)
    if (!s) {
      this.sessions.set(key, (s = { agent, project, tokens: 0, minutes: new Set() }))
      this.agent(agent).sessions++
    }
    if (project && !s.project) s.project = project
    return s
  }

  /** Something happened in a session at `ts`. */
  activity({ agent, ts, session, project }) {
    if (!this.inYear(ts)) return
    const name = projectName(project)
    this.slots.add(Math.floor(ts / 900_000))
    const s = this.session(agent, session, name)
    s.minutes.add(Math.floor(ts / 60_000))
    const day = this.days[this.dayIndex(ts)]
    day.sessions.add(`${agent}:${session}`)
    day.hours[new Date(ts).getHours()]++
    if (ts < day.first) day.first = ts
    if (ts > day.last) day.last = ts
    const p = this.project(s.project)
    p.sessions.add(`${agent}:${session}`)
    p.days.add(this.dayIndex(ts))
  }

  /** One model response. Token fields are disjoint: input excludes cache reads and writes. */
  usage(e) {
    if (!this.inYear(e.ts)) return
    const u = { input: e.input || 0, output: e.output || 0, cacheRead: e.cacheRead || 0, cacheWrite: e.cacheWrite || 0, cacheWrite1h: e.cacheWrite1h || 0 }
    const tokens = u.input + u.output + u.cacheRead + u.cacheWrite
    const derived = e.cached || e.estimated
    if (!derived) this.activity(e)
    if (!tokens) return
    const cost = e.cost ?? costOf(e.model, u)
    const idx = this.dayIndex(e.ts)
    const day = this.days[idx]
    day.tokens += tokens
    day.cost += cost
    if (e.cached) day.cached = true
    else if (e.estimated) day.estimated = true
    else day.exact = true
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) this.totals[key] += u[key]
    this.totals.cost += cost

    let m = this.models.get(e.model)
    if (!m) this.models.set(e.model, (m = { agent: e.agent, tokens: 0, output: 0, cost: 0, days: new Set() }))
    m.tokens += tokens
    m.output += u.output
    m.cost += cost
    m.days.add(idx)

    const a = this.agent(e.agent)
    a.tokens += tokens
    a.cost += cost

    if (derived) return
    const s = this.session(e.agent, e.session, projectName(e.project))
    s.tokens += tokens
    const p = this.project(s.project)
    p.tokens += tokens
    p.cost += cost
  }

  /**
   * A prompt the person typed. The text is analyzed here and never stored.
   * `transcript: false` means the session's transcript is gone, so an interrupt in it can't be seen.
   */
  prompt({ agent, ts, session, project, text, transcript = true }) {
    if (!this.inYear(ts)) return
    const t = String(text || '').trim()
    if (!t) return
    this.activity({ agent, ts, session, project })
    const d = new Date(ts)
    const day = this.days[this.dayIndex(ts)]
    const name = projectName(project)
    day.prompts++
    day.projects.set(name, (day.projects.get(name) || 0) + 1)
    this.hours[d.getHours()]++
    this.weekdays[(d.getDay() + 6) % 7]++
    this.agent(agent).prompts++
    this.project(name).prompts++

    const h = this.human
    const words = t.split(/\s+/).length
    h.prompts++
    // Longer prompts are pasted documents, not typing.
    if (words <= MAX_TYPED_WORDS) {
      h.words += words
      if (words > h.longest) h.longest = words
    }
    if (t.endsWith('?')) h.questions++
    for (const [key, rx] of Object.entries(HUMAN_PATTERNS)) if (rx.test(t)) h[key]++
    // Minutes after 5 AM, so 3 AM counts as later than 11 PM.
    const late = (d.getHours() * 60 + d.getMinutes() - 300 + 1440) % 1440
    if (!h.latest || late > h.latest.late) h.latest = { late, ts }
    if (transcript) h.withTranscript++
    // Friday night: from Friday 6 PM to Saturday 3 AM.
    const weekday = d.getDay()
    if ((weekday === 5 && d.getHours() >= 18) || (weekday === 6 && d.getHours() < 3)) h.fridayNight++
  }

  /** `inTotal: false` keeps a call out of the total when another source already counted that day. */
  tool({ ts, name, lines = 0, command, inTotal = true }) {
    if (!this.inYear(ts)) return
    const t = this.tools
    const category = toolCategory(name)
    if (inTotal) t.total++
    t.categories[category] = (t.categories[category] || 0) + 1
    const display = name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name
    t.names.set(display, (t.names.get(display) || 0) + 1)
    if (name.startsWith('mcp__')) {
      const server = name.split('__')[1]
      t.mcp.set(server, (t.mcp.get(server) || 0) + 1)
    }
    if (command) t.commands.set(command, (t.commands.get(command) || 0) + 1)
    if (lines) {
      t.lines += lines
      this.days[this.dayIndex(ts)].lines += lines
    }
  }

  /** A slash command that checks the plan's limits: `usage` or `rate-limit-options`. */
  limitCheck({ ts, command }) {
    if (!this.inYear(ts)) return
    if (command === 'usage') this.human.usageCommand++
    else this.human.rateLimitCommand++
  }

  interrupt({ ts }) {
    if (this.inYear(ts)) this.human.interrupts++
  }

  /** The person was active on this day, but there are no details. */
  seen(ts) {
    if (this.inYear(ts)) this.days[this.dayIndex(ts)].seen = true
  }

  summary() {
    const { year, days } = this
    const date = (i) => new Date(Date.UTC(year, 0, 1) + i * DAY).toISOString().slice(0, 10)
    const clock = (ts) => {
      const d = new Date(ts)
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }
    const round = (n) => Math.round(n * 100) / 100
    const top = (map, n, key = 'count') =>
      [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, [key]: value }))

    const active = days.map((d) => d.seen || d.prompts > 0 || d.tokens > 0 || d.sessions.size > 0)
    const activeIdx = active.flatMap((on, i) => (on ? [i] : []))

    // Streaks of consecutive active days.
    let longest = { days: 0, from: null, to: null }
    let run = 0
    active.forEach((on, i) => {
      run = on ? run + 1 : 0
      if (run > longest.days) longest = { days: run, from: date(i - run + 1), to: date(i) }
    })
    const today = Math.min(this.dayIndex(Date.now()), days.length - 1)
    let current = 0
    for (let i = active[today] ? today : today - 1; i >= 0 && active[i]; i--) current++

    // Active minutes per session, the longest unbroken stretch, and the most sessions at once.
    const edges = []
    const segments = []
    const totals = []
    let stretch = null
    for (const s of this.sessions.values()) {
      const minutes = [...s.minutes].sort((a, b) => a - b)
      if (!minutes.length) continue
      let start = minutes[0]
      let prev = start
      let total = 0
      const close = () => {
        const length = prev + 1 - start
        total += length
        edges.push([start, 1], [prev + 1, -1])
        segments.push([start, prev + 1])
        if (length > (stretch?.minutes ?? 0)) stretch = { minutes: length, start, project: s.project, agent: s.agent }
      }
      for (const m of minutes.slice(1)) {
        if (m - prev > SESSION_GAP_MIN) {
          close()
          start = m
        }
        prev = m
      }
      close()
      totals.push(total)
    }
    edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let running = 0
    let peak = { count: 0, at: null }
    for (const [minute, step] of edges) {
      running += step
      if (running > peak.count) peak = { count: running, at: minute * 60_000 }
    }
    // Lanes: each session running at the peak, in minutes before (-) and after (+) it, within 4 hours.
    const peakMinute = peak.at / 60_000
    const lanes = segments
      .filter(([s, e]) => s <= peakMinute && peakMinute < e)
      .map(([s, e]) => [Math.max(-240, s - peakMinute), Math.min(240, e - peakMinute)])
      .sort((a, b) => a[0] - b[0])
    const sessionCount = this.sessions.size

    // Biggest days: days with a known daily total, not days spread from an all-time total.
    const known = (d) => (d.exact || d.cached) && d.tokens > 0
    const ranked = days.flatMap((d, i) => (known(d) ? [i] : [])).sort((a, b) => days[b].tokens - days[a].tokens)
    const big = ranked[0] ?? -1
    const bigDay = big < 0 ? null : days[big]
    const topDays = ranked.slice(0, 5).map((i) => ({ date: date(i), tokens: Math.round(days[i].tokens) }))

    const months = Array.from({ length: 12 }, () => ({ tokens: 0, cost: 0, prompts: 0 }))
    days.forEach((d, i) => {
      const m = new Date(Date.UTC(year, 0, 1) + i * DAY).getUTCMonth()
      months[m].tokens += d.tokens
      months[m].cost += d.cost
      months[m].prompts += d.prompts
    })

    const tokens = this.totals.input + this.totals.output + this.totals.cacheRead + this.totals.cacheWrite
    const h = this.human
    const lastEstimate = days.findLastIndex((d) => d.estimated)
    const commands = new Map([...this.tools.commands].filter(([name]) => !SHELL_WORDS.has(name)))

    // The day with prompts in the most projects. The home folder and prompts without a folder don't count.
    let mostProjects = null
    days.forEach((d, i) => {
      const count = [...d.projects.keys()].filter((name) => name !== '~' && name !== 'unknown').length
      if (count > (mostProjects?.count ?? 0)) mostProjects = { count, date: date(i) }
    })

    return {
      v: 1,
      year,
      generatedAt: new Date().toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      range: activeIdx.length ? { first: date(activeIdx[0]), last: date(activeIdx.at(-1)) } : null,
      estimatedUntil: lastEstimate >= 0 ? date(lastEstimate) : null,
      totals: {
        tokens: Math.round(tokens),
        ...Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite'].map((k) => [k, Math.round(this.totals[k])])),
        cost: round(this.totals.cost),
        sessions: sessionCount,
        prompts: h.prompts,
        words: h.words,
        activeDays: activeIdx.length,
        activeHours: Math.round(this.slots.size / 4),
        toolCalls: this.tools.total + this.extraToolCalls,
        lines: this.tools.lines,
        projects: [...this.projects.values()].filter((p) => p.prompts >= 3 || p.tokens >= 1e6).length,
      },
      days: {
        tokens: days.map((d) => Math.round(d.tokens)),
        cost: days.map((d) => round(d.cost)),
        prompts: days.map((d) => d.prompts),
      },
      months: months.map((m) => ({ tokens: Math.round(m.tokens), cost: round(m.cost), prompts: m.prompts })),
      hours: this.hours,
      weekdays: this.weekdays,
      agents: [...this.agents]
        .filter(([, a]) => a.tokens > 0 || a.prompts > 0)
        .sort((a, b) => b[1].tokens - a[1].tokens)
        .map(([id, a]) => ({ id, name: AGENT_NAMES[id] ?? id, tokens: Math.round(a.tokens), cost: round(a.cost), prompts: a.prompts, sessions: a.sessions })),
      models: [...this.models]
        .filter(([, m]) => m.tokens > 0)
        .sort((a, b) => b[1].tokens - a[1].tokens)
        .slice(0, 8)
        .map(([id, m]) => ({ id, name: modelName(id), agent: m.agent, tokens: Math.round(m.tokens), output: Math.round(m.output), cost: round(m.cost), days: m.days.size })),
      modelCount: [...this.models.values()].filter((m) => m.tokens > 0).length,
      projects: [...this.projects]
        .filter(([, p]) => p.tokens > 0 || p.prompts > 0)
        .sort((a, b) => b[1].prompts - a[1].prompts || b[1].tokens - a[1].tokens)
        .slice(0, 8)
        .map(([name, p]) => ({ name, tokens: Math.round(p.tokens), cost: round(p.cost), prompts: p.prompts, sessions: p.sessions.size, days: p.days.size })),
      tools: {
        total: this.tools.total + this.extraToolCalls,
        categories: this.tools.categories,
        top: top(this.tools.names, 8),
        commands: top(commands, 8),
        mcp: top(this.tools.mcp, 5),
      },
      biggestDay: bigDay && {
        date: date(big),
        tokens: Math.round(bigDay.tokens),
        cost: round(bigDay.cost),
        prompts: bigDay.prompts,
        sessions: bigDay.sessions.size,
        lines: bigDay.lines,
        project: [...bigDay.projects].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
        hours: bigDay.hours,
        first: Number.isFinite(bigDay.first) ? clock(bigDay.first) : null,
        last: Number.isFinite(bigDay.last) ? clock(bigDay.last) : null,
      },
      topDays,
      mostProjects,
      streak: { ...longest, current },
      sessions: {
        count: sessionCount,
        avgMinutes: totals.length ? Math.round(totals.reduce((n, m) => n + m, 0) / totals.length) : 0,
        longestStretch: stretch && {
          minutes: stretch.minutes,
          date: date(this.dayIndex(stretch.start * 60_000)),
          project: stretch.project,
          agent: AGENT_NAMES[stretch.agent] ?? stretch.agent,
        },
        peak: { count: peak.count, at: peak.at && new Date(peak.at).toISOString(), lanes },
      },
      human: {
        prompts: h.prompts,
        words: h.words,
        avgWords: h.prompts ? Math.round(h.words / h.prompts) : 0,
        longest: h.longest,
        questions: h.questions,
        interrupts: h.interrupts,
        withTranscript: h.withTranscript,
        fridayNight: h.fridayNight,
        usageCommand: h.usageCommand,
        rateLimitCommand: h.rateLimitCommand,
        ...Object.fromEntries(Object.keys(HUMAN_PATTERNS).map((k) => [k, h[k]])),
        latest: h.latest && { time: clock(h.latest.ts), date: date(this.dayIndex(h.latest.ts)) },
      },
    }
  }
}

/** Folder name of a working directory, with agent worktree folders folded into their repo. */
export function projectName(cwd) {
  if (!cwd) return 'unknown'
  if (!cwd.includes('/') && !cwd.includes('\\')) return cwd
  const path = String(cwd)
    .replace(/[\\/]+$/, '')
    .replace(/[\\/]\.(claude|codex|pi)[\\/]worktrees[\\/].*$/, '')
    .replace(/[\\/]\.?worktrees[\\/].*$/, '')
  if (path === homedir()) return '~'
  return basename(path) || path
}

export function toolCategory(name) {
  const n = String(name).toLowerCase()
  if (n.startsWith('mcp__')) return 'mcp'
  if (/^(bash|shell|exec_command|exec|local_shell|write_stdin|bashoutput|killshell|run_command|run_terminal_command)$/.test(n)) return 'run'
  if (/^(read|read_file|view|view_image|notebookread|ls|list|cat|list_dir)$/.test(n)) return 'read'
  if (/^(edit|multiedit|write|apply_patch|notebookedit|patch|str_replace\w*|create_file|search_replace)$/.test(n)) return 'edit'
  if (/^(grep|glob|search|find|rg|toolsearch|tool_search|codebase_search)$/.test(n)) return 'search'
  if (/web|fetch|browse/.test(n)) return 'web'
  if (/^(task|agent|spawn_agent|send_message|followup_task|wait_agent|list_agents|interrupt_agent)$/.test(n)) return 'agents'
  if (/todo|plan/.test(n)) return 'plan'
  return 'other'
}

/** Lines in `after` that are not in `before` (multiset difference). */
export function addedLines(before = '', after = '') {
  if (!after) return 0
  const counts = new Map()
  for (const line of String(before).split('\n')) counts.set(line, (counts.get(line) || 0) + 1)
  let added = 0
  for (const line of String(after).split('\n')) {
    const n = counts.get(line)
    if (n) counts.set(line, n - 1)
    else added++
  }
  return added
}

/** Added lines in an `apply_patch` style patch. Accepts real or escaped newlines. */
export function patchAddedLines(patch = '') {
  let added = 0
  for (const line of String(patch).split(/\r?\n|\\n/)) if (line.startsWith('+') && !line.startsWith('+++')) added++
  return added
}

const SUBCOMMAND_TOOLS = new Set(['git', 'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'docker', 'gh', 'swift', 'uv', 'make', 'kubectl'])

/** "cd app && git status --short" -> "git status" */
export function commandName(command = '') {
  const parts = String(command).split(/&&|\|\||;|\||\n/).map((p) => p.trim()).filter(Boolean)
  const part = parts.find((p) => !/^(cd|export|set|source|\.)\b/.test(p)) ?? parts[0]
  if (!part) return null
  const words = part.split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  let i = 0
  while (['sudo', 'time', 'npx', 'bunx', 'pnpx', 'exec', 'env', 'command', 'nohup'].includes(words[i])) i++
  const program = (words[i] ?? '').replace(/^.*\//, '').replace(/^['"]|['"]$/g, '')
  if (!program || !/^[\w.+-]+$/.test(program)) return null
  const sub = words[i + 1]
  if (SUBCOMMAND_TOOLS.has(program) && sub && /^[a-z][\w-]*$/.test(sub)) return `${program} ${sub}`
  return program
}
