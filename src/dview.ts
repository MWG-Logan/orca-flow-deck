// What the deck draws, from your PR plates (plates.ts) and GitHub's answers. Pure: the page only
// renders it. The Pocock flow's plates and moves are added on top (flowview.ts withFlows).
//
//   header    counts (your move, running, with others, stale, today) and each source's freshness
//   rail      every plate in groups (Your move, Running, With others, Stale) with a badge,
//             a 36-hour sparkline and one line
//   moves     Your move (yourmove.ts)
//   activity  the feed (activity.ts)
//   pages     a page per plate: hero, its Your move, its path to done (the PRs of its stack)
//
// A plate's group comes from live facts: it is yours when Your move has a row for it, with others
// while a reviewer, CI or the merge queue has it, stale after 3 quiet days with nobody holding it.
// PR plates are never Running; flow plates can be Running (tickets in PRs).
import { buildActivity, sparklines, type ActEvent } from './activity'
import type { ChipCat, Ladder, Rung } from './ladder'
import type { LinkContext, MergedPr, PrCard } from './model'
import type { PrPlate } from './plates'
import type { PrItem } from './prs'
import { plainTitle, type StoredEvent } from './events'
import { buildYourMove, movesByPlate, norm, type MoveItem } from './yourmove'

export type Dot = 'you' | 'run' | 'team' | 'crit' | 'park'
export type RailRow = { id: string; name: string; dot: Dot; badge: { text: string; tone: 'you' | 'late' | 'mute' } | null; spark: number[]; sub: string }
export type RailGroupId = 'you' | 'running' | 'others' | 'stale'
export type RailGroup = { id: RailGroupId; title: string; rows: RailRow[] }

export type PlatePage = {
  id: string
  name: string
  group: RailGroupId
  stateChip: { text: string; tone: 'you' | 'run' | 'team' | 'crit' | 'park' }
  moved: string
  /** Beside "moved": the branches ("feat/x → main"), or the flow's integration branch. */
  detail: string
  summary: string
  move: MoveItem | null
  /** When it is not your move: who has the ball, in a line. */
  ball: string | null
  ladder: Ladder | null
  events: ActEvent[]
  /** A plate from the Pocock flow on GitHub (flowview.ts): a spec, or a repository's backlog. */
  flow?: { repo: string; kind: 'spec' | 'backlog' }
}

/** `on`: the settings ask for this source. `ok`: the last read of it worked. */
export type SourceState = { on: boolean; at: number | null; ok: boolean }

export type DView = {
  counts: { you: number; running: number; others: number; stale: number; today: number; plates: number; youPlates: number }
  rail: RailGroup[]
  moves: MoveItem[]
  activity: ActEvent[]
  pages: Record<string, PlatePage>
  colors: Record<string, string>
  sources: { github: SourceState; flow: SourceState }
}

export type DInput = {
  now: number
  ctx: LinkContext
  plates: PrPlate[]
  prs: PrCard[]
  merged: MergedPr[]
  stored: StoredEvent[]
  people: Record<string, string>
  me: string
  sources: DView['sources']
}

const DAY = 86_400_000
const MIN = 60_000

/** "just now", "9m", "2h 30m", "11h", "3d". */
export function span(ms: number): string {
  if (ms < MIN) return 'just now'
  const m = Math.floor(ms / MIN)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 10) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  if (h < 48) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

const PALETTE = ['#8aa4ff', '#b294ff', '#4fd1a1', '#fb7185', '#f08a5d', '#a3e635', '#6ea8ff', '#f2b544', '#5eead4', '#f472b6', '#facc15', '#93c5fd']

/** A plate's colour: stable for its id. */
export function plateColor(id: string): string {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

/** A rail line's age: "2m", "1h", "6d". */
export function short(ms: number): string {
  const m = Math.max(0, Math.floor(ms / MIN))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`
}

/** Weekdays from one day to another (YYYY-MM-DD), not counting the first. */
export function workdays(since: string, today: string): number {
  let n = 0
  for (let t = Date.parse(`${since}T12:00:00Z`) + DAY; t <= Date.parse(`${today}T12:00:00Z`); t += DAY) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) n++
  }
  return n
}

/** With someone this many working days, a plate's wait is late. */
export const LATE_AFTER = 3

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** A Your move row as a rail line: "merge kites #76 · 2h". */
export function railMove(m: MoveItem, now: number): string {
  const pr = m.why.find((b) => b.kind === 'pr')
  const age = m.at ? ` · ${short(now - m.at)}` : ''
  if (pr && pr.kind === 'pr') return `${m.verb.toLowerCase()} ${pr.ref}${age}`
  return `${m.verb.charAt(0).toLowerCase()}${m.verb.slice(1)} ${clip(m.what.split(':')[0], 40)}${age}`
}

/** A PR's chip colour: mergeable, with a reviewer, with CI, or yours to do. */
const catOf = (p: PrItem): ChipCat => (p.lane === 'merge' ? 'done' : p.lane === 'review' ? 'rev' : p.lane === 'ci' ? 'prog' : 'todo')

/** A PR plate's path to done: its PRs, bottom of the stack first. The bottom one is current: the rest merge after it. */
function prLadder(plate: PrPlate): Ladder {
  const rungs = plate.prs.map((p, i): Rung => ({
    id: p.url,
    title: plainTitle(p.title),
    chips: [{ key: `${p.repo.split('/')[1]} #${p.number}`, status: p.next.owner === 'you' ? p.next.text : `${p.next.text} · ${p.next.who}`, cat: catOf(p), url: p.url }],
    state: i === 0 ? 'cur' : 'fut',
    who: p.next.owner === 'you' && i === 0 ? 'you' : null,
    sub: [`${p.head} → ${p.base}`, p.onPr ? `on #${p.onPr}` : ''].filter(Boolean).join(' · '),
    note: p.state === 'draft' ? 'draft' : null,
    rows: []
  }))
  return { steps: [], epic: null, rungs, progress: null }
}

export function buildDView(input: DInput): DView {
  const { now, ctx, people, plates } = input
  const today = new Date(now).toISOString().slice(0, 10)
  const colors = Object.fromEntries(plates.map((p) => [p.id, plateColor(p.id)]))
  const moves = buildYourMove({ now, plates, prs: input.prs, people })
  const perPlate = movesByPlate(moves)

  const plateOfPr: Record<string, { id: string; name: string }> = {}
  for (const p of plates) for (const pr of p.prs) plateOfPr[norm(pr.url)] ??= { id: p.id, name: p.name }
  const activity = buildActivity({ now, stored: input.stored, merged: input.merged, open: input.prs, repos: ctx.repos.map((r) => r.split('/')[1]).filter(Boolean), people, me: input.me, plateOfPr })
  const sparks = sparklines(activity, now)

  // When each plate last moved: its newest event or PR update.
  const lastAt = (p: PrPlate): number | null => {
    const times = [...activity.filter((e) => e.plateId === p.id).map((e) => e.at), ...p.prs.map((x) => Date.parse(x.updatedAt)).filter((t) => !Number.isNaN(t))]
    return times.length ? Math.max(...times) : null
  }
  const quiet = (p: PrPlate) => {
    const last = lastAt(p)
    return last === null ? null : Math.floor((now - last) / DAY)
  }
  const groupOf = (p: PrPlate): RailGroupId => (perPlate[p.id] ? 'you' : (quiet(p) ?? 0) >= 3 && !p.waitingOn.length ? 'stale' : 'others')
  const since = (p: PrPlate) => (/^\d{4}-\d{2}-\d{2}/.test(p.updatedAt) ? p.updatedAt.slice(0, 10) : null)
  const lateDays = (p: PrPlate) => {
    const day = since(p)
    return day && p.waitingOn.length && workdays(day, today) >= LATE_AFTER ? Math.round((Date.parse(today) - Date.parse(day)) / DAY) : null
  }

  // Rows: the badge and the line say why the plate sits where it does.
  const firstMove = (id: string) => moves.find((m) => m.plateId === id)
  const rowOf = (p: PrPlate, g: RailGroupId): RailRow => {
    const spark = sparks[p.id] ?? new Array(36).fill(0)
    if (g === 'you') return { id: p.id, name: p.name, dot: 'you', badge: { text: String(perPlate[p.id]), tone: 'you' }, spark, sub: railMove(firstMove(p.id)!, now) }
    if (g === 'stale') return { id: p.id, name: p.name, dot: 'crit', badge: { text: `${quiet(p) ?? '?'}d quiet`, tone: 'late' }, spark, sub: `nobody holds it · ${p.next.text}` }
    // Your PRs out for review: "2 PRs in review · 34m".
    const inReview = p.prs.filter((x) => !x.approved && x.requested.length)
    const asked = inReview.flatMap((x) => x.requested.map((r) => Date.parse(r.at))).filter((t) => !Number.isNaN(t))
    const late = lateDays(p)
    const who = p.waitingOn[0] ?? ''
    const what = inReview.length ? `${inReview.length} PR${inReview.length === 1 ? '' : 's'} in review${asked.length ? ` · ${short(now - Math.max(...asked))}` : ''}` : p.next.text
    const badge = late !== null ? { text: `${late}d`, tone: 'late' as const } : who ? { text: who, tone: 'mute' as const } : null
    return { id: p.id, name: p.name, dot: 'team', badge, spark, sub: `${who && badge?.text !== who ? `${who} · ` : ''}${what}`.trim() || 'nobody is on it' }
  }
  const groups: Record<RailGroupId, PrPlate[]> = { you: [], running: [], others: [], stale: [] }
  for (const p of plates) groups[groupOf(p)].push(p)
  const order = (id: RailGroupId) => (a: PrPlate, b: PrPlate) =>
    id === 'you' ? moves.findIndex((m) => m.plateId === a.id) - moves.findIndex((m) => m.plateId === b.id) : (lastAt(b) ?? 0) - (lastAt(a) ?? 0)
  const TITLES: Record<RailGroupId, string> = { you: 'Your move', running: 'Running', others: 'With others', stale: 'Stale' }
  const rail: RailGroup[] = (Object.keys(TITLES) as RailGroupId[]).map((id) => ({ id, title: TITLES[id], rows: groups[id].sort(order(id)).map((p) => rowOf(p, id)) }))

  // Pages.
  const pages: Record<string, PlatePage> = {}
  const groupFor = Object.fromEntries(rail.flatMap((g) => g.rows.map((r) => [r.id, g.id])))
  for (const p of plates) {
    const g = (groupFor[p.id] ?? 'others') as RailGroupId
    const last = lastAt(p)
    const move = firstMove(p.id) ?? null
    const first = p.prs[0]
    const stateChip: PlatePage['stateChip'] = g === 'you' ? { text: 'your move', tone: 'you' } : g === 'stale' ? { text: 'stale', tone: 'crit' } : { text: `with ${p.waitingOn[0] ?? 'others'}`, tone: 'team' }
    pages[p.id] = {
      id: p.id,
      name: p.name,
      group: g,
      stateChip,
      moved: last ? `moved ${span(now - last).replace(/ /g, '')} ago` : 'no activity seen',
      detail: `${first.head} → ${first.base}`,
      summary: `${p.prs.length === 1 ? 'One PR' : `A stack of ${p.prs.length} PRs`} in ${p.repo}. Next: ${p.next.text}${p.next.who !== 'you' ? ` (${p.next.who})` : ''}.`,
      move,
      ball: move ? null : p.waitingOn.length ? `With ${p.waitingOn.join(', ')}: ${p.next.text}` : 'Nobody holds it',
      ladder: prLadder(p),
      events: activity.filter((e) => e.plateId === p.id)
    }
  }

  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const rows = (id: RailGroupId) => rail.find((g) => g.id === id)!.rows.length
  return {
    counts: { you: moves.length, running: 0, others: rows('others'), stale: rows('stale'), today: activity.filter((e) => !e.quiet && e.at >= todayStart.getTime()).length, plates: plates.length, youPlates: rows('you') },
    rail,
    moves,
    activity,
    pages,
    colors,
    sources: input.sources
  }
}

/** owner/name from a plate id: `pr:<PR url>`, `flow:owner/name#n` or `flow:owner/name`. */
export function repoOfPlate(id: string): string | null {
  const pr = id.match(/^pr:https:\/\/github\.com\/([^/]+\/[^/]+)\//)
  if (pr) return pr[1]
  const flow = id.match(/^flow:([^#]+)/)
  return flow ? flow[1] : null
}

/**
 * Plates that share a name (the same PR title in three repositories) get their repository after it:
 * "Set up triage · kites", or the owner too when that is still not enough. Every place a
 * name shows is renamed: the rail, the page, and Your move.
 */
export function distinctNames(view: DView): DView {
  const pages = Object.values(view.pages)
  const count = (names: string[]) => names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>())
  const byName = count(pages.map((p) => p.name))
  const renamed = new Map<string, string>()
  for (const p of pages) {
    if ((byName.get(p.name) ?? 0) < 2) continue
    const repo = repoOfPlate(p.id)
    if (repo) renamed.set(p.id, `${p.name} · ${repo.split('/')[1]}`)
  }
  // Same repository name under two owners: the full owner/name.
  const again = count([...renamed.values()])
  for (const [id, name] of renamed) if ((again.get(name) ?? 0) > 1) renamed.set(id, `${view.pages[id].name} · ${repoOfPlate(id)}`)
  if (!renamed.size) return view
  const nameOf = (id: string | null, name: string) => (id && renamed.get(id)) || name
  return {
    ...view,
    rail: view.rail.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, name: nameOf(r.id, r.name) })) })),
    pages: Object.fromEntries(Object.entries(view.pages).map(([id, p]) => [id, { ...p, name: nameOf(id, p.name) }])),
    moves: view.moves.map((m) => ({
      ...m,
      plate: m.plate === null ? null : nameOf(m.plateId, m.plate),
      why: m.why.map((w) => (w.kind === 'plate' ? { ...w, name: nameOf(w.id, w.name) } : w))
    }))
  }
}
