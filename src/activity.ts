// The Activity feed: what happened on your PRs in the last 36 hours, each line a bold lead that says
// who did what, then the PR in plain words, with a legend to filter by kind. Pure. It reads the PRs
// GitHub returns (merges, approvals, review requests you made) and the changes the worker noticed
// between two reads (events.ts).
//
//   needs   checks failing, changes asked                          legend "Needs you"
//   pr      merged, approved, checks green, opened, ready, queued  legend "Pull requests"
//   you     what you did: asked for a review                       legend "You"
//
// An approval the worker noticed is quiet (hidden unless "show quiet lines" is on): GitHub's review,
// with its real time, already says it.
import { FEED_HOURS, plainTitle, type StoredEvent } from './events'
import type { MergedPr, PrCard } from './model'
import { norm, refOf } from './yourmove'

export type ActCat = 'needs' | 'pr' | 'you'
export type ActIcon = 'you' | 'pr' | 'ok' | 'me' | 'bad'

export type ActEvent = {
  id: string
  at: number
  cat: ActCat
  icon: ActIcon
  /** The bold lead, with its colon when detail follows. */
  lead: string
  text: string
  /** A second, muted line. */
  sub: string | null
  plateId: string | null
  plate: string | null
  /** "3 plates" when one line spans several. */
  span: number
  url: string | null
  /** The button beside the plate tag: "Open" a PR. */
  open: string | null
  quiet: boolean
  needs: boolean
}

export type ActivityInput = {
  now: number
  stored: StoredEvent[]
  merged: MergedPr[]
  open: PrCard[]
  /** Repo short names, the main one first: its PRs need no repo name. */
  repos: string[]
  /** GitHub login -> name. */
  people: Record<string, string>
  /** Your GitHub login: review requests you made become "You asked ...". */
  me: string
  /** Where a PR's events go. */
  plateOfPr: Record<string, { id: string; name: string }>
}

const HOUR = 3_600_000
const WINDOW = FEED_HOURS * HOUR
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const nameList = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const count = (n: number) => NUM[n] ?? String(n)

export function buildActivity(input: ActivityInput): ActEvent[] {
  const { now, repos, people } = input
  const name = (login: string) => people[login] ?? login
  const inWindow = (at: number) => at >= now - WINDOW && at <= now + 60_000
  const out: ActEvent[] = input.stored.filter((e) => inWindow(e.at)).map((e) => storedLine(e, input.plateOfPr[norm(e.ref)]))

  // Merges.
  for (const m of input.merged) {
    const at = Date.parse(m.mergedAt)
    if (Number.isNaN(at) || !inWindow(at)) continue
    const home = input.plateOfPr[norm(m.url)]
    out.push({ id: `merged:${m.url}`, at, cat: 'pr', icon: 'pr', lead: 'Merged:', text: plainTitle(m.title), sub: null, plateId: home?.id ?? null, plate: home?.name ?? null, span: 1, url: m.url, open: 'Open', quiet: false, needs: false })
  }

  // Approvals: one line per person per sitting (ten minutes).
  const approvals: { who: string; at: number; pr: { url: string; title: string } }[] = []
  for (const p of [...input.open, ...input.merged]) {
    for (const a of p.approvals ?? []) {
      const at = Date.parse(a.at)
      if (!Number.isNaN(at) && inWindow(at)) approvals.push({ who: a.who, at, pr: { url: p.url, title: p.title } })
    }
  }
  approvals.sort((a, b) => a.at - b.at)
  for (const g of sittings(approvals, (a) => a.who)) {
    const homes = g.map((a) => input.plateOfPr[norm(a.pr.url)]).filter(Boolean)
    const plates = [...new Map(homes.map((h) => [h!.id, h!])).values()]
    const titles = g.map((a) => plainTitle(a.pr.title))
    const last = g.at(-1)!
    out.push({
      id: `approved:${last.who}:${last.at}`,
      at: last.at,
      cat: 'pr',
      icon: 'ok',
      lead: g.length === 1 ? `${name(last.who)} approved` : `${name(last.who)} approved ${count(g.length)} PRs:`,
      text: g.length === 1 ? titles[0] : nameList(titles),
      sub: null,
      plateId: plates.length === 1 ? plates[0].id : null,
      plate: plates.length === 1 ? plates[0].name : null,
      span: plates.length,
      url: g.length === 1 ? last.pr.url : null,
      open: null,
      quiet: false,
      needs: false
    })
  }

  // Review requests you made, one line per reviewer per sitting.
  const asks: { who: string; at: number; url: string; title: string }[] = []
  for (const p of input.open) {
    for (const r of p.requested ?? []) {
      const at = Date.parse(r.at)
      if (r.by === input.me && !Number.isNaN(at) && inWindow(at)) asks.push({ who: r.who, at, url: p.url, title: p.title })
    }
  }
  asks.sort((a, b) => a.at - b.at)
  for (const g of sittings(asks, (a) => a.who)) {
    const last = g.at(-1)!
    const home = input.plateOfPr[norm(last.url)]
    const refs = g.map((a) => refOf(a.url).replace(/^\S+ /, (m) => (m.trim() === (repos[0] ?? '') ? '' : m)))
    out.push({
      id: `asked:${last.who}:${last.at}`,
      at: last.at,
      cat: 'you',
      icon: 'me',
      lead: `You asked ${name(last.who)} to review`,
      text: g.length === 1 ? plainTitle(last.title) : `${g.length === 2 ? 'both' : count(g.length)} ${home ? `${home.name} ` : ''}PRs (${nameList(refs)})`,
      sub: null,
      plateId: home?.id ?? null,
      plate: home?.name ?? null,
      span: 1,
      url: g.length === 1 ? last.url : null,
      open: null,
      quiet: false,
      needs: false
    })
  }

  return out.sort((a, b) => b.at - a.at)
}

/** Groups items by a key into sittings: the same key within ten minutes of the previous one. */
function sittings<T extends { at: number }>(items: T[], key: (t: T) => string): T[][] {
  const out: T[][] = []
  const open = new Map<string, T[]>()
  for (const i of items) {
    const k = key(i)
    const g = open.get(k)
    if (g && i.at - g.at(-1)!.at <= 10 * 60_000) g.push(i)
    else {
      const fresh = [i]
      open.set(k, fresh)
      out.push(fresh)
    }
  }
  return out
}

const STORED_LEAD: Record<string, { lead: string; cat: ActCat; icon: ActIcon }> = {
  'checks green': { lead: 'Checks green:', cat: 'pr', icon: 'ok' },
  'checks failing': { lead: 'Checks failing:', cat: 'needs', icon: 'bad' },
  approved: { lead: 'Approved:', cat: 'pr', icon: 'ok' },
  'changes asked': { lead: 'Changes asked:', cat: 'needs', icon: 'you' },
  'marked ready': { lead: 'Marked ready:', cat: 'pr', icon: 'pr' },
  'in merge queue': { lead: 'In the merge queue:', cat: 'pr', icon: 'pr' },
  opened: { lead: 'PR opened:', cat: 'pr', icon: 'pr' },
  closed: { lead: 'PR closed:', cat: 'pr', icon: 'pr' }
}

const STORED_LABEL: Record<StoredEvent['what'], string> = { opened: 'opened', green: 'checks green', failing: 'checks failing', approved: 'approved', changes: 'changes asked', ready: 'marked ready', queued: 'in merge queue', closed: 'closed' }

function storedLine(e: StoredEvent, home: { id: string; name: string } | undefined): ActEvent {
  const label = STORED_LABEL[e.what]
  const look = STORED_LEAD[label] ?? { lead: `${capital(label)}:`, cat: 'pr', icon: 'pr' }
  // Approvals come from GitHub's reviews with their real time; the noticed one would repeat it.
  return { id: e.id, at: e.at, cat: look.cat, icon: look.icon, lead: look.lead, text: e.title, sub: null, plateId: home?.id ?? null, plate: home?.name ?? null, span: 1, url: e.ref, open: 'Open', quiet: e.what === 'approved', needs: look.cat === 'needs' }
}

// ---------------------------------------------------------------------------------------------
// Groups and sparklines

/** "Last hour", "Earlier this evening", "This afternoon", "This morning", "Yesterday", "Earlier". */
export function groupOf(at: number, now: number): string {
  if (now - at < HOUR) return 'Last hour'
  const d = new Date(at)
  const n = new Date(now)
  if (d.toDateString() === n.toDateString()) return d.getHours() >= 17 ? 'Earlier this evening' : d.getHours() >= 12 ? 'This afternoon' : 'This morning'
  const y = new Date(now - 86_400_000)
  return d.toDateString() === y.toDateString() ? 'Yesterday' : 'Earlier'
}

/** Hourly activity per plate over the last 36 hours, oldest first, as levels 0-3. */
export function sparklines(events: { at: number; plateId: string | null }[], now: number): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const e of events) {
    if (!e.plateId) continue
    const slot = 35 - Math.floor((now - e.at) / HOUR)
    if (slot < 0 || slot > 35) continue
    const row = (out[e.plateId] ??= new Array(36).fill(0))
    row[slot] += 1
  }
  for (const row of Object.values(out)) for (let i = 0; i < row.length; i++) row[i] = row[i] === 0 ? 0 : row[i] === 1 ? 1 : row[i] <= 3 ? 2 : 3
  return out
}
