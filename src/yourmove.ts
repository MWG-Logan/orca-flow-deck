// "Your move" for your open PRs: only where you act next, each with one button, built from what
// GitHub says. Pure. The flow's moves (flowview.ts) join these on the page.
//
//   merge      approved, checks green, GitHub says mergeable                Open PR
//   gated      approved and green, but the base branch's rule blocks you    Open PR
//   fix        failing checks, conflicts, changes asked or review threads   Open PR
//   review     ready, green, nobody asked to review it                      Open PR
//
// Drafts and queued PRs never make rows. The deck never merges or asks for a review itself: every
// button opens the PR on GitHub.
import { plainTitle } from './events'
import type { PrCard } from './model'
import type { PrPlate } from './plates'

export type WhyBit =
  | { kind: 'text'; text: string }
  | { kind: 'pr'; ref: string; url: string; ck: 'g' | 'y' | 'r' | 'n'; rv: string; rvTone: 'ok' | 'req' | 'none' | 'draft' }
  | { kind: 'plate'; id: string; name: string }

export type MoveAction = { kind: 'open'; url: string } | { kind: 'copy'; text: string }

/** The flow's kinds (flowview.ts) reuse these: decision for triage, ask for a human ticket. */
export type MoveKind = 'decision' | 'merge' | 'gated' | 'fix' | 'review' | 'ask'

export type MoveItem = {
  id: string
  kind: MoveKind
  /** The coloured lead: "Merge", "Ship", "Fix", "Close". */
  verb: string
  what: string
  why: WhyBit[]
  plateId: string | null
  plate: string | null
  button: string
  action: MoveAction
  /** When the ball came to you (ms): the age under the button. */
  at: number | null
  /** How many asks this row stands for. */
  weight: number
}

export type MoveInput = {
  now: number
  plates: PrPlate[]
  /** Open PRs with their steps (model.ts PrCard). */
  prs: PrCard[]
  people: Record<string, string>
}

/** A PR URL in one spelling: https://github.com/<owner>/<repo>/pull/<n>. */
export const norm = (url: string) => {
  const m = /github\.com\/[^/]+\/[^/]+\/pull\/\d+/.exec(url)
  return m ? `https://${m[0]}` : url
}
export const refOf = (url: string) => {
  const m = /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/.exec(url)
  return m ? `${m[1]} #${m[2]}` : url
}

/** "3:49" in local time. */
export function clock(ms: number): string {
  const d = new Date(ms)
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** "06-06" in local time. */
export function mmdd(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
/** A time today as "3:49", an older one as "06-06". */
export const when = (ms: number, now: number) => (sameDay(ms, now) ? clock(ms) : mmdd(ms))

const dateOf = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)
const MERGEABLE = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE'])

/** The PR pill: its ref, a checks dot and the review in a word ("Robin approved 3:49"). */
export function prPill(pr: PrCard, now: number, people: Record<string, string>): WhyBit {
  const ck = pr.checks === 'passing' ? 'g' : pr.checks === 'failing' ? 'r' : pr.checks === 'pending' ? 'y' : 'n'
  const name = (login: string) => people[login] ?? login
  const ok = pr.approvals.at(-1)
  const rv =
    pr.state === 'draft'
      ? { rv: 'draft', rvTone: 'draft' as const }
      : ok
        ? { rv: `${name(ok.who)} approved${ok.at ? ` ${when(dateOf(ok.at), now)}` : ''}`, rvTone: 'ok' as const }
        : pr.review === 'changes-requested'
          ? { rv: 'changes asked', rvTone: 'req' as const }
          : pr.reviewers.length
            ? { rv: `asked ${pr.reviewers.map(name).join(', ')}`, rvTone: 'none' as const }
            : { rv: 'no reviewer', rvTone: 'req' as const }
  return { kind: 'pr', ref: refOf(pr.url), url: pr.url, ck, ...rv }
}

const checkWords = (pr: PrCard) => {
  const c = pr.checkCounts
  const total = c.passed + c.failed + c.pending
  return total ? `${c.passed}/${total} checks` : 'no checks'
}

export function buildYourMove(input: MoveInput): MoveItem[] {
  const { now, people } = input
  const plateOfPr = new Map<string, PrPlate>()
  for (const p of input.plates) for (const pr of p.prs) plateOfPr.set(norm(pr.url), p)
  const plateBit = (p: PrPlate | null | undefined): WhyBit[] => (p ? [{ kind: 'plate', id: p.id, name: p.name }] : [])
  const items: MoveItem[] = []

  // Your open PRs.
  for (const pr of input.prs) {
    const p = plateOfPr.get(norm(pr.url)) ?? null
    if (pr.state === 'draft' || pr.state === 'queued') continue
    const pill = prPill(pr, now, people)
    const title = plainTitle(pr.title)
    const approvedAt = pr.approvals.length ? dateOf(pr.approvals.at(-1)!.at) : NaN
    const base = { plateId: p?.id ?? null, plate: p?.name ?? null, weight: 1 }
    const stackedOnOpen = pr.stacked && input.prs.some((o) => o.repo === pr.repo && o.head === pr.base)
    if (pr.approved && pr.checks === 'passing' && MERGEABLE.has(pr.mergeState) && !stackedOnOpen) {
      items.push({ id: `merge:${pr.url}`, kind: 'merge', verb: 'Merge', what: `"${title}"`, why: [pill, { kind: 'text', text: `${checkWords(pr)} · clean` }, ...plateBit(p)], button: 'Open PR', action: { kind: 'open', url: pr.url }, at: Number.isNaN(approvedAt) ? dateOf(pr.updatedAt) : approvedAt, ...base })
    } else if (pr.approved && pr.checks === 'passing' && pr.mergeState === 'BLOCKED') {
      const gate = pr.blocked ?? 'merge blocked'
      items.push({ id: `gated:${pr.url}`, kind: 'gated', verb: 'Ship', what: `"${title}"`, why: [pill, { kind: 'text', text: `base ${pr.base} · ${/merge-gated/.test(gate) ? 'merge gated' : gate}` }, ...plateBit(p)], button: 'Open PR', action: { kind: 'open', url: pr.url }, at: Number.isNaN(approvedAt) ? dateOf(pr.updatedAt) : approvedAt, ...base })
    } else if (pr.checks === 'failing' || pr.mergeState === 'DIRTY' || pr.review === 'changes-requested' || pr.humanThreads > 0) {
      const what = pr.checks === 'failing' ? 'failing checks on' : pr.mergeState === 'DIRTY' ? 'conflicts on' : pr.review === 'changes-requested' ? 'the changes asked on' : `${pr.humanThreads} review thread${pr.humanThreads === 1 ? '' : 's'} on`
      items.push({ id: `fix:${pr.url}`, kind: 'fix', verb: 'Fix', what: `${what} "${title}"`, why: [pill, ...plateBit(p)], button: 'Open PR', action: { kind: 'open', url: pr.url }, at: dateOf(pr.updatedAt), ...base })
    } else if (!pr.approved && !pr.reviewers.length && pr.checks !== 'pending' && !stackedOnOpen) {
      items.push({ id: `review:${pr.url}`, kind: 'review', verb: 'Request review', what: `on "${title}"`, why: [pill, { kind: 'text', text: checkWords(pr) }, ...plateBit(p)], button: 'Open PR', action: { kind: 'open', url: pr.url }, at: dateOf(pr.updatedAt), ...base })
    }
  }

  items.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || (b.at ?? 0) - (a.at ?? 0))
  return items
}

const KIND_RANK: Record<MoveKind, number> = { decision: 0, merge: 1, gated: 2, fix: 3, review: 4, ask: 5 }

/** How many asks each plate has in Your move (the rail badge). */
export function movesByPlate(items: MoveItem[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) if (i.plateId) out[i.plateId] = (out[i.plateId] ?? 0) + i.weight
  return out
}
