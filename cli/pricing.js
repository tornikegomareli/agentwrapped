// API list prices in USD per 1M tokens: [input, output, cache read].
// Anthropic: Claude API pricing reference (2026-11). OpenAI: developers.openai.com/api/docs/pricing (2026-12).
// Cache writes cost 1.25x input (5-minute TTL) or 2x input (1-hour TTL).
// Long-context tiers are ignored, so very large prompts are slightly under-priced.
const PRICES = [
  ['claude-fable-5-2', 8, 40, 0.2],
  ['claude-fable-5-1', 10, 50, 0.25],
  ['claude-fable-5', 10, 50, 1],
  ['claude-mythos-5-2', 8, 40, 0.2],
  ['claude-mythos-5-1', 10, 50, 0.25],
  ['claude-mythos-5', 10, 50, 1],
  ['claude-opus-5-5', 4, 20, 0.2],
  ['claude-opus-5', 5, 25, 0.5],
  ['claude-opus-4-8', 5, 25, 0.5],
  ['claude-opus-4-7', 5, 25, 0.5],
  ['claude-opus-4-6', 5, 25, 0.5],
  ['claude-opus-4-5', 5, 25, 0.5],
  ['claude-opus-4', 15, 75, 1.5],
  ['claude-sonnet-5-5', 2, 10, 0.1],
  ['claude-sonnet-5', 2, 10, 0.2],
  ['claude-sonnet-4', 3, 15, 0.3],
  ['claude-haiku-5-5', 0.1, 0.5, 0.01],
  ['claude-haiku-4-5', 1, 5, 0.1],
  ['claude-3-5-haiku', 0.8, 4, 0.08],
  ['gpt-6.1-sol', 2, 10, 0.1],
  ['gpt-6-astra', 10, 50, 1],
  ['gpt-6-sol', 2, 10, 0.2],
  ['gpt-6-luna', 0.1, 0.5, 0.01],
  ['gpt-5.6-sol', 5, 30, 0.5],
  ['gpt-5.6-terra', 2, 12, 0.2],
  ['gpt-5.6-luna', 0.2, 1.2, 0.02],
  ['gpt-5.5', 5, 30, 0.5],
  ['gpt-5.4-mini', 0.75, 4.5, 0.075],
  ['gpt-5.4', 2.5, 15, 0.25],
  ['gpt-5.3-codex', 1.75, 14, 0.175],
  ['gpt-5.2', 1.75, 14, 0.175],
  ['gpt-5', 1.25, 10, 0.125],
]

// Unknown versions fall back to the newest price of their family.
const FAMILIES = [
  [/claude.*fable/, 'claude-fable-5-2'],
  [/claude.*mythos/, 'claude-mythos-5-2'],
  [/claude.*opus/, 'claude-opus-5-5'],
  [/claude.*sonnet/, 'claude-sonnet-5-5'],
  [/claude.*haiku/, 'claude-haiku-5-5'],
  [/gpt.*(mini|luna|nano)/, 'gpt-6-luna'],
  [/gpt|codex/, 'gpt-6-sol'],
]

const cache = new Map()

function priceOf(model) {
  if (cache.has(model)) return cache.get(model)
  const id = String(model).toLowerCase()
  let row = PRICES.find(([prefix]) => id.startsWith(prefix))
  if (!row) {
    const family = FAMILIES.find(([rx]) => rx.test(id))
    if (family) row = PRICES.find(([prefix]) => prefix === family[1])
  }
  cache.set(model, row ?? null)
  return row ?? null
}

/** Cost in USD. `cacheWrite1h` is the part of `cacheWrite` that used the 1-hour TTL. */
export function costOf(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0 }) {
  const row = priceOf(model)
  if (!row) return 0
  const [, inP, outP, readP] = row
  const write5m = cacheWrite - cacheWrite1h
  return (input * inP + output * outP + cacheRead * readP + write5m * inP * 1.25 + cacheWrite1h * inP * 2) / 1e6
}

export function isPriced(model) {
  return priceOf(model) !== null
}

/** "build-fast" -> " Build Fast" */
function titleWords(text) {
  return text ? ` ${text.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}` : ''
}

/** "claude-opus-5-5" -> "Opus 5.5", "gpt-5.6-sol" -> "GPT-5.6 Sol", "grok-4.7-build" -> "Grok 4.7 Build" */
export function modelName(model) {
  const id = String(model).toLowerCase().replace(/-\d{8}$/, '').replace(/@.*$/, '')
  const claude = id.match(/^claude-(?:(\d)-(\d)-)?([a-z]+)(?:-(\d+))?(?:-(\d+))?$/)
  if (claude) {
    const [, oldMajor, oldMinor, family, major, minor] = claude
    const version = oldMajor ? `${oldMajor}.${oldMinor}` : minor ? `${major}.${minor}` : major ?? ''
    return `${family[0].toUpperCase()}${family.slice(1)} ${version}`.trim()
  }
  const gpt = id.match(/^gpt-([\d.]+)(?:-(.+))?$/)
  if (gpt) return `GPT-${gpt[1]}${titleWords(gpt[2])}`
  const grok = id.match(/^grok-([\d.]+)(?:-(.+))?$/)
  if (grok) return `Grok ${grok[1]}${titleWords(grok[2])}`
  const gemini = id.match(/^gemini-([\d.]+)(?:-(.+))?$/)
  if (gemini) return `Gemini ${gemini[1]}${titleWords(gemini[2])}`
  if (id === 'grok') return 'Grok'
  if (id === 'gemini') return 'Gemini'
  return String(model)
}
