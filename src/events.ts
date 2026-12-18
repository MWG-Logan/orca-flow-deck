// What changed on your open PRs between two GitHub reads, kept by the worker so Activity can show it
// (activity.ts): opened, checks green or failing, approved, changes asked, marked ready, queued,
// closed. A merge is not one of them: the merged PR itself is the event.
import type { PrCard } from './model'

/** What the worker noticed between two reads, kept in its storage. */
export type StoredEvent = {
  id: string
  at: number
  kind: 'pr'
  what: 'opened' | 'green' | 'failing' | 'approved' | 'changes' | 'ready' | 'queued' | 'closed'
  /** The PR's URL. */
  ref: string
  title: string
}

/** How far back Activity reaches. */
export const FEED_HOURS = 36

// --- plain words -----------------------------------------------------------------------------------

const MAX = 110

function tidy(s: string): string {
  const out = s
    .replace(/\s\+\s/g, ' and ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/\s+[·\-—–=>]+(?=\s*(?:[,;:.]|$))/g, '')
    .replace(/\s(?:on|onto|in|at|to|from|for|of|with|branch)(?=\s*(?:[,;:.]|$))/g, '')
    .replace(/^[\s·,;:.\-—–=>]+|[\s·,;:\-—–=>]+$/g, '')
    .trim()
  const cap = out.charAt(0).toUpperCase() + out.slice(1)
  return cap.length > MAX ? `${cap.slice(0, MAX - 1).trimEnd()}…` : cap
}

/** A PR title in plain words: no ticket key (KITE-12), no "feat(scope):" prefix. */
export function plainTitle(title: string): string {
  return tidy(title.replace(/^\s*[A-Z][A-Z0-9]{1,9}-\d+(?:\/\d+)*[\s:]+/, '').replace(/^\w+(?:\([^)]*\))?!?:\s*/, ''))
}

// --- what changed between two reads ---------------------------------------------------------------

export type PrSnap = Record<string, { s: PrCard['state']; c: PrCard['checks']; r: PrCard['review']; t: string }>

export function snapPrs(cards: PrCard[]): PrSnap {
  return Object.fromEntries(cards.map((c) => [c.url, { s: c.state, c: c.checks, r: c.review, t: c.title }]))
}

/** PR changes since the last GitHub read; nothing on the first read. A PR that merged is left to its merge event. */
export function diffPrs(prev: PrSnap | null, next: PrSnap, mergedUrls: string[], at: number): StoredEvent[] {
  if (!prev) return []
  const out: StoredEvent[] = []
  const ev = (what: StoredEvent['what'], url: string, title: string) => out.push({ id: `${what}:${url}:${at}`, at, kind: 'pr', what, ref: url, title: plainTitle(title) })
  const merged = new Set(mergedUrls)
  for (const url of [...new Set([...Object.keys(prev), ...Object.keys(next)])]) {
    const p = prev[url]
    const n = next[url]
    if (!n) {
      if (!merged.has(url)) ev('closed', url, p.t)
      continue
    }
    if (!p) {
      ev('opened', url, n.t)
      continue
    }
    if (n.s === 'open' && p.s === 'draft') ev('ready', url, n.t)
    if (n.s === 'queued' && p.s !== 'queued') ev('queued', url, n.t)
    if (n.c !== p.c && n.c === 'passing') ev('green', url, n.t)
    if (n.c !== p.c && n.c === 'failing') ev('failing', url, n.t)
    if (n.r !== p.r && n.r === 'approved') ev('approved', url, n.t)
    if (n.r !== p.r && n.r === 'changes-requested') ev('changes', url, n.t)
  }
  return out
}
