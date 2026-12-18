// Every open PR's next step: what happens next, and who does it. Pure, like model.ts: it takes the
// PR cards and a login -> name map, and returns lanes of stacks of cards. plates.ts makes each stack
// a plate.
//
//   lane         who moves it next
//   you          you: fix, answer, request a reviewer, mark ready
//   review       a reviewer you already asked
//   ci           CI, a bot or the merge queue
//   merge        you: approved, green and mergeable (or waiting only on its base)
//
// A stack (PRs whose base is another open PR's branch, in one repo) is one group, bottom first,
// and sits in the lane of its most urgent member.
import type { PrCard, Tone } from './model'

export type Lane = 'you' | 'review' | 'ci' | 'merge'
export type Owner = 'you' | 'reviewer' | 'bot'

/** The one next step, and who owns it: "you", a reviewer's name, "CI", "merge queue". */
export type NextStep = { text: string; owner: Owner; who: string; tone: Tone }

export type ReviewState =
  | { kind: 'none' }
  | { kind: 'requested'; who: string[] }
  | { kind: 'approved'; who: string[] }
  | { kind: 'changes'; who: string[] }

export type PrItem = PrCard & {
  reviewState: ReviewState
  sync: 'ok' | 'behind' | 'conflicts'
  next: NextStep
  lane: Lane
  /** The open PR this one is stacked on, if any. */
  onPr: number | null
}

/** One PR, or a whole stack (bottom first). */
export type PrGroupView = { id: string; repo: string; stack: boolean; items: PrItem[] }

export type LaneView = { lane: Lane; title: string; count: number; groups: PrGroupView[] }

export type PrView = { total: number; lanes: LaneView[] }

export const LANES: { lane: Lane; title: string }[] = [
  { lane: 'you', title: 'Needs you' },
  { lane: 'review', title: 'Waiting on review' },
  { lane: 'ci', title: 'Waiting on CI / bot' },
  { lane: 'merge', title: 'Ready to merge' }
]

export type PrViewInput = {
  prs: PrCard[]
  /** GitHub login -> the name to show ("robin-example" -> "Robin"). */
  people: Record<string, string>
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const MERGEABLE = new Set(['CLEAN', 'HAS_HOOKS', 'UNSTABLE'])

/** "robin-example=Robin\nsam-example=Sam" -> { 'robin-example': 'Robin', ... }. */
export function parsePeople(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/[\n,]/)) {
    const [login, name] = line.split('=').map((s) => s.trim())
    if (login && name) out[login] = name
  }
  return out
}

function reviewStateOf(card: PrCard, name: (login: string) => string): ReviewState {
  if (card.review === 'changes-requested') return { kind: 'changes', who: [] }
  if (card.approved) return { kind: 'approved', who: [] }
  if (card.reviewers.length) return { kind: 'requested', who: card.reviewers.map(name) }
  return { kind: 'none' }
}

/**
 * The single next step. Breakage first (failing checks, conflicts, bot findings, requested
 * changes), then a person's threads, then staleness, then running CI, then review, then merge.
 */
export function nextStep(card: PrCard, base: PrCard | null, name: (login: string) => string): { next: NextStep; lane: Lane } {
  const fix = (text: string, tone: Tone = 'danger') => ({ next: { text, tone, owner: 'you' as const, who: 'you' }, lane: 'you' as Lane })
  const you = (text: string, tone: Tone, lane: Lane = 'you') => ({ next: { text, tone, owner: 'you' as const, who: 'you' }, lane })

  if (card.state === 'queued') {
    const at = card.queuePosition ? ` (#${card.queuePosition})` : ''
    return { next: { text: `merging${at}`, owner: 'bot', who: 'merge queue', tone: 'accent' }, lane: 'ci' }
  }
  if (card.checks === 'failing') return fix(`fix ${plural(card.checkCounts.failed || 1, 'failing check')}`)
  if (card.mergeState === 'DIRTY') return fix(`resolve conflicts with ${card.base || 'base'}`)
  if (card.botThreads) return fix(`address ${plural(card.botThreads, 'bot thread')}`, 'warning')
  if (card.review === 'changes-requested') return fix('address requested changes')
  if (card.humanThreads) return you(`answer ${plural(card.humanThreads, 'review thread')}`, 'warning')
  if (card.mergeState === 'BEHIND') return fix(`rebase on ${card.base || 'base'}`, 'warning')
  if (card.checks === 'pending') {
    const total = card.checkCounts.passed + card.checkCounts.pending + card.checkCounts.failed
    return { next: { text: `checks running (${card.checkCounts.passed}/${total})`, owner: 'bot', who: 'CI', tone: 'neutral' }, lane: 'ci' }
  }
  if (card.state === 'draft') return you('mark ready for review', 'neutral')
  if (!card.approved) {
    if (card.reviewers.length) {
      return { next: { text: 'review', owner: 'reviewer', who: card.reviewers.map(name).join(', '), tone: 'neutral' }, lane: 'review' }
    }
    return you('request a reviewer', 'warning')
  }
  if (base) return you(`merge #${base.number} first`, 'neutral', 'merge')
  if (MERGEABLE.has(card.mergeState)) return you('merge', 'success', 'merge')
  return you('see what blocks the merge', 'warning')
}

const LANE_RANK: Record<Lane, number> = { you: 0, merge: 1, review: 2, ci: 3 }
const TONE_RANK: Record<Tone, number> = { danger: 0, warning: 1, success: 2, accent: 3, neutral: 4 }

export function buildPrView(input: PrViewInput): PrView {
  const name = (login: string) => input.people[login] ?? login

  // Stacks: a PR whose base is another open PR's head in the same repo sits on that PR.
  const byHead = new Map(input.prs.filter((p) => p.head).map((p) => [`${p.repo}:${p.head}`, p]))
  const parent = (p: PrCard) => byHead.get(`${p.repo}:${p.base}`) ?? null
  const rootOf = (p: PrCard): PrCard => {
    const seen = new Set<PrCard>()
    let at = p
    for (let up = parent(at); up && !seen.has(up); up = parent(at)) {
      seen.add(at)
      at = up
    }
    return at
  }
  const depth = (p: PrCard) => {
    let n = 0
    for (let up = parent(p); up && n < 50; up = parent(up)) n++
    return n
  }
  const stacks = new Map<string, PrCard[]>()
  for (const p of input.prs) {
    const root = rootOf(p)
    const list = stacks.get(root.url) ?? []
    list.push(p)
    stacks.set(root.url, list)
  }

  const groups: PrGroupView[] = []
  for (const [id, members] of stacks) {
    members.sort((a, b) => depth(a) - depth(b) || a.number - b.number)
    const items = members.map((card): PrItem => {
      const base = parent(card)
      const { next, lane } = nextStep(card, base, name)
      return {
        ...card,
        reviewState: reviewStateOf(card, name),
        sync: card.mergeState === 'DIRTY' ? 'conflicts' : card.mergeState === 'BEHIND' ? 'behind' : 'ok',
        next,
        lane,
        onPr: base?.number ?? null
      }
    })
    groups.push({ id, repo: members[0].repo, stack: members.length > 1, items })
  }

  const laneOf = (g: PrGroupView): Lane => g.items.map((i) => i.lane).sort((a, b) => LANE_RANK[a] - LANE_RANK[b])[0]
  const urgency = (g: PrGroupView) => Math.min(...g.items.map((i) => TONE_RANK[i.next.tone]))
  const latest = (g: PrGroupView) => g.items.map((i) => i.updatedAt).sort().pop() ?? ''

  const lanes = LANES.map(({ lane, title }) => {
    const mine = groups
      .filter((g) => laneOf(g) === lane)
      .sort((a, b) => urgency(a) - urgency(b) || latest(b).localeCompare(latest(a)))
    return { lane, title, count: mine.reduce((n, g) => n + g.items.length, 0), groups: mine }
  })
  return { total: input.prs.length, lanes }
}

// ---------------------------------------------------------------------------------------------
// What a card says, shared by both surfaces so they never disagree.

export type Fact = { key: string; text: string; tone: Tone }

/** The status facts in a fixed order: state, checks, review, bot threads, threads, sync. */
export function prFacts(p: PrItem): Fact[] {
  const facts: Fact[] = []
  facts.push(
    p.state === 'queued'
      ? { key: 'state', text: p.queuePosition ? `queued #${p.queuePosition}` : 'queued', tone: 'accent' }
      : p.state === 'draft'
        ? { key: 'state', text: 'draft', tone: 'neutral' }
        : { key: 'state', text: 'ready', tone: 'success' }
  )
  const c = p.checkCounts
  facts.push(
    p.checks === 'passing'
      ? { key: 'checks', text: '✓ checks', tone: 'success' }
      : p.checks === 'failing'
        ? { key: 'checks', text: `✗ ${c.failed || ''} failing`.replace('  ', ' '), tone: 'danger' }
        : p.checks === 'pending'
          ? { key: 'checks', text: `◷ ${c.pending} running`, tone: 'warning' }
          : { key: 'checks', text: 'no checks', tone: 'neutral' }
  )
  const r = p.reviewState
  facts.push(
    r.kind === 'approved'
      ? { key: 'review', text: 'approved', tone: 'success' }
      : r.kind === 'changes'
        ? { key: 'review', text: 'changes requested', tone: 'danger' }
        : r.kind === 'requested'
          ? { key: 'review', text: `asked ${r.who.join(', ')}`, tone: 'neutral' }
          : { key: 'review', text: 'no reviewer', tone: 'warning' }
  )
  if (p.botThreads) facts.push({ key: 'bot', text: `${p.botThreads} bot`, tone: 'warning' })
  if (p.humanThreads) facts.push({ key: 'threads', text: plural(p.humanThreads, 'thread'), tone: 'warning' })
  if (p.sync === 'conflicts') facts.push({ key: 'sync', text: 'conflicts', tone: 'danger' })
  else if (p.sync === 'behind') facts.push({ key: 'sync', text: `behind ${p.base}`, tone: 'warning' })
  return facts
}

