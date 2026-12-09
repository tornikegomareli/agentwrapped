#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createAcc } from './acc.js'
import { rank, timeOfDay } from './rank.js'
import { agyFiles, collectAgy } from './sources/agy.js'
import { claudeFiles, collectClaude } from './sources/claude.js'
import { codexFiles, collectCodex } from './sources/codex.js'
import { grokFiles, collectGrok } from './sources/grok.js'
import { opencodeDb, collectOpencode } from './sources/opencode.js'
import { collectPi, piFiles } from './sources/pi.js'

const HELP = `
  agentwrapped: your year with AI coding agents, wrapped.

  Usage: npx try-agent-wrapped [options]

  --year <yyyy>   Year to wrap (default: this year)
  --out <file>    Where to save the page (default: a temp folder)
  --no-open       Do not open the browser
  --json          Print the collected numbers as JSON and stop
  -h, --help      Show this help

  Everything runs on this computer. Prompts and code never leave it.
  The page holds totals only, like token counts and project names.
`

// node:sqlite prints an experimental warning on some Node versions.
const emitWarning = process.emitWarning
process.emitWarning = (warning, ...rest) => (String(warning).includes('SQLite') ? undefined : emitWarning.call(process, warning, ...rest))

const { values: args } = parseArgs({
  options: {
    year: { type: 'string' },
    out: { type: 'string' },
    open: { type: 'boolean', default: true },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
  allowNegative: true,
})

if (args.help) {
  console.log(HELP)
  process.exit(0)
}

const year = Number(args.year ?? new Date().getFullYear())
const tty = process.stdout.isTTY && !process.env.NO_COLOR && !args.json
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : String(text))
const dim = paint('2')
const bold = paint('1')
const accent = paint('38;2;94;133;255')
const num = (n) => Math.round(n).toLocaleString('en-US')
const log = (line = '') => !args.json && console.log(line)

function compact(n, units = ['K', 'M', 'B']) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}${units[2]}`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}${units[1]}`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}${units[0]}`
  return String(Math.round(n))
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
function progress(label, total) {
  let done = 0
  let frame = 0
  const draw = () => {
    if (!tty) return
    const pct = total ? Math.floor((done / total) * 100) : 0
    process.stdout.write(`\r  ${accent(FRAMES[frame++ % FRAMES.length])} ${label} ${dim(`${pct}%`)}\x1b[K`)
  }
  const timer = tty ? setInterval(draw, 80) : null
  return {
    tick: (bytes) => (done += bytes),
    end: (detail) => {
      clearInterval(timer)
      if (tty) process.stdout.write('\r\x1b[K')
      log(`  ${accent('✓')} ${label.padEnd(12)} ${dim(detail)}`)
    },
  }
}

const size = (file) => {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

async function scan(label, files, collect, unit) {
  if (!files.length) return
  const total = files.reduce((n, f) => n + size(f), 0)
  const bar = progress(label, total)
  await collect(files, (file) => bar.tick(size(file)))
  bar.end(`${num(files.length)} ${unit}${files.length === 1 ? '' : 's'} · ${compact(total, [' KB', ' MB', ' GB'])} read`)
}

log()
log(`  ${bold('agent wrapped')} ${dim('·')} ${accent(year)}`)
log()

const acc = createAcc(year)
const started = performance.now()
let claudeInfo = null

await scan('Claude Code', await claudeFiles(), async (files, onFile) => {
  claudeInfo = await collectClaude(acc, files, onFile)
}, 'transcript')
await scan('Codex', await codexFiles(), (files, onFile) => collectCodex(acc, files, onFile), 'session')
await scan('Grok Build', await grokFiles(), (files, onFile) => collectGrok(acc, files, onFile), 'session')
await scan('Antigravity', await agyFiles(), (files, onFile) => collectAgy(acc, files, onFile), 'conversation')
await scan('pi', await piFiles(), (files, onFile) => collectPi(acc, files, onFile), 'session')
const db = opencodeDb()
if (db) {
  await scan('OpenCode', [db], async (files, onFile) => {
    try {
      await collectOpencode(acc, files[0])
    } catch (error) {
      log(`  ${dim(`OpenCode skipped: ${error.message}`)}`)
    }
    onFile(files[0])
  }, 'database')
}

const summary = acc.summary()
summary.rank = rank(summary)
summary.time = timeOfDay(summary)

if (args.json) {
  console.log(JSON.stringify(summary, null, 2))
  process.exit(0)
}

const t = summary.totals
if (!t.tokens && !t.prompts) {
  log(`  No agent activity found for ${year}.`)
  log(dim('  Looked in ~/.claude, ~/.codex, ~/.grok, ~/.gemini/antigravity-cli, ~/.pi and ~/.local/share/opencode.'))
  log()
  process.exit(1)
}

log()
log(`  ${bold(compact(t.tokens))} tokens ${dim('·')} ${bold(`$${num(t.cost)}`)} at API prices ${dim('·')} ${bold(t.activeDays)} active days`)
log(dim(`  Read in ${((performance.now() - started) / 1000).toFixed(1)}s.`))
if (claudeInfo?.oldestTranscript && !claudeInfo.statsCacheDate) {
  log()
  log(dim(`  Claude Code transcripts start on ${claudeInfo.oldestTranscript}. Token numbers before that are missing.`))
  log(dim('  Tip: Claude Code keeps 30 days by default. Set "cleanupPeriodDays": 365 in ~/.claude/settings.json.'))
}

const here = dirname(fileURLToPath(import.meta.url))
let template
try {
  template = readFileSync(join(here, '..', 'dist', 'index.html'), 'utf8')
} catch {
  log()
  log('  The web page is not built. Run `npm run build` first.')
  process.exit(1)
}
const json = JSON.stringify(summary).replace(/</g, '\\u003c')
const html = template.replace('<!--WRAPPED_DATA-->', `<script>window.__WRAPPED__=${json}</script>`)
const out = resolve(args.out ?? join(tmpdir(), 'agentwrapped', `agent-wrapped-${year}.html`))
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, html)

log()
log(`  ${accent('→')} ${out}`)
log()
if (args.open) {
  const [cmd, cmdArgs] =
    process.platform === 'darwin' ? ['open', [out]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', out]] : ['xdg-open', [out]]
  execFile(cmd, cmdArgs, (error) => error && log(`  Open this file in your browser: ${out}`))
}
