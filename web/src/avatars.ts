// The agent mascots from VibeCamp, copied from its app with their arms up. A sprite is text rows: each letter is a
// palette color, and "." is clear.

import type { Data } from './types'

interface Mascot {
  /** The tile color behind the mascot. */
  tile: string
  palette: Record<string, string>
  rows: string[]
}

export const MASCOTS: Record<string, Mascot> = {
  // In the spirit of the Claude Code terminal mascot: a block body, tall eyes, side arms, four legs.
  claude: {
    tile: '#8fd6ff',
    palette: { B: '#d97757', h: '#e39981', b: '#98533d', E: '#1a1420' },
    rows: [
      '.B.hhhhhhhhhhhh.B.',
      '.B.BBBBBBBBBBBB.B.',
      '.B.BBEBBBBBBEBB.B.',
      '.BBBBEBBBBBBEBBBB.',
      '...BBBBBBBBBBBB...',
      '...BBBBBBBBBBBB...',
      '...BBBBBBBBBBBB...',
      '...bbbbbbbbbbbb...',
      '....b.b....b.b....',
      '....b.b....b.b....',
    ],
  },
  // A small terminal robot with a `>_` face and an antenna light.
  codex: {
    tile: '#d2f53c',
    palette: { B: '#e7e9ee', h: '#adafb3', b: '#8c929c', S: '#15171c', E: '#7cf29a', A: '#ff5d5d' },
    rows: [
      '........A.........',
      '........b.........',
      '.b.BBBBBBBBBBBB.b.',
      '.b.BSSSSSSSSSSB.b.',
      '.b.BSESSSSSSSSB.b.',
      '.bbBSSESSSSSSSBbb.',
      '...BSESSEEESSSB...',
      '...BSSSSSSSSSSB...',
      '...BBBBBBBBBBBB...',
      '...hhhhhhhhhhhh...',
      '....b.b....b.b....',
      '....b.b....b.b....',
    ],
  },
  pi: {
    tile: '#ffd43b',
    palette: { B: '#9b7bf2', h: '#b49cf5', b: '#6d56a9', E: '#1a1420', A: '#ffd166' },
    rows: [
      '........A.........',
      '........b.........',
      '.....hhhhhhhh.....',
      '.B..BBBBBBBBBB..B.',
      '.B.BBEBBBBBBEBB.B.',
      '.BBBBEBBBBBBEBBBB.',
      '...BBBBBBBBBBBB...',
      '....bbbbbbbbbb....',
      '.....b.b..b.b.....',
      '.....b.b..b.b.....',
    ],
  },
  // OpenCode is a cube.
  opencode: {
    tile: '#ff8fd0',
    palette: { B: '#f5d76e', h: '#f8e192', b: '#ac974d', E: '#1a1420', K: '#62562c' },
    rows: [
      '.K.KKKKKKKKKKKK.K.',
      '.K.KhhhhhhhhhhK.K.',
      '.K.KBEEBBBBEEBK.K.',
      '.KKKBEEBBBBEEBKKK.',
      '...KBBBBBBBBBBK...',
      '...KBBBbbbbBBBK...',
      '...KBBBBBBBBBBK...',
      '...KKKKKKKKKKKK...',
      '....K.K....K.K....',
      '....K.K....K.K....',
    ],
  },
  // A dark terminal robot with red eyes.
  grok: {
    tile: '#d7d9e0',
    palette: { B: '#17171b', h: '#33333a', b: '#0a0a0d', S: '#f4f4f6', E: '#ff5d5d', A: '#ff5d5d' },
    rows: [
      '........A.........',
      '........b.........',
      '.b.BBBBBBBBBBBB.b.',
      '.b.BSSSSSSSSSSB.b.',
      '.b.BSEBSSSSBESB.b.',
      '.bbBSSSBBBBSSSBbb.',
      '...BSSBSSSSBSSB...',
      '...BSSSSSSSSSSB...',
      '...BBBBBBBBBBBB...',
      '...hhhhhhhhhhhh...',
      '....b.b....b.b....',
      '....b.b....b.b....',
    ],
  },
  // A blue robot with a yellow antenna, for Antigravity.
  agy: {
    tile: '#a9c4ff',
    palette: { B: '#3b6ef0', h: '#7aa2ff', b: '#274aa8', S: '#eef2ff', E: '#1a1420', A: '#fbbc04' },
    rows: [
      '........A.........',
      '.......AAA........',
      '........b.........',
      '.b.BBBBBBBBBBBB.b.',
      '.b.BSSSSSSSSSSB.b.',
      '.b.BSSEESSEESSB.b.',
      '.bbBSSEESSEESSBbb.',
      '...BSSSSSSSSSSB...',
      '...BBBBBBBBBBBB...',
      '...hhhhhhhhhhhh...',
      '....b.b....b.b....',
      '....b.b....b.b....',
    ],
  },
}

/** A mascot as SVG, centered on a 20 × 20 grid: one path per color, each pixel a 1 × 1 square. */
export function pixels(m: Mascot): string {
  const x0 = (20 - m.rows[0].length) / 2
  const y0 = Math.floor((20 - m.rows.length) / 2)
  const paths: Record<string, string> = {}
  m.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x]
      let n = 1
      while (row[x + n] === c) n++
      if (c !== '.') paths[c] = `${paths[c] ?? ''}M${x + x0} ${y + y0}h${n}v1h-${n}z`
      x += n
    }
  })
  const fills = Object.entries(paths).map(([c, d]) => `<path fill="${m.palette[c]}" d="${d}"/>`)
  return `<svg viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">${fills.join('')}</svg>`
}

/** The mascot of the agent with the most tokens. The CLI only writes a page when some agent was used. */
export const avatarOf = (d: Data): Mascot => MASCOTS[d.agents[0].id]
