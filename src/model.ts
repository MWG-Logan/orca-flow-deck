// The deck's model. Pure: no process, file or host access, so every rule here is tested on whole
// made-up inputs (src/fixtures). The worker feeds it two sources, both read through gh:
//   - one batched `gh api graphql` answer: your open PRs and your recent merges in the repos,
//   - the Pocock flow of each flow repository (flow.ts).
// The panel and the editor only draw a Deck; they never derive anything themselves.
import { buildDView, distinctNames, type DView } from './dview'
import type { StoredEvent } from './events'
import type { Flow } from './flow'
import { withFlows } from './flowview'
import { prPlates } from './plates'
import { buildPrView } from './prs'

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export type PrGroup = 'action' | 'review' | 'ready' | 'draft'

export type PrNeed = { text: string; owner: 'you' | 'others'; tone: Tone }

export type PrCard = {
  url: string
  repo: string
  number: number
  title: string
  state: 'open' | 'draft' | 'queued'
  base: string
  /** The PR's own branch: another open PR whose base is this branch stacks on it. */
  head: string
  stacked: boolean
  checks: 'passing' | 'failing' | 'pending' | 'none'
  checkCounts: { passed: number; failed: number; pending: number }
  reviewers: string[]
  approved: boolean
  review: 'approved' | 'changes-requested' | 'review-required' | 'none'
  mergeState: string
  unresolvedThreads: number
  /** Unresolved threads a bot opened (a review bot, say), and the rest. */
  botThreads: number
  humanThreads: number
  /** Position in the merge queue (1 = next), when queued. */
  queuePosition: number | null
  needs: PrNeed[]
  /** Where the PR sits on the deck: something to do, waiting on a reviewer, green, or a draft. */
  group: PrGroup
  updatedAt: string
} & PrSteps

/** What every PR, open or merged, says about its steps: the plate page's path to done reads these. */
export type PrSteps = {
  /** Human approvals still standing (latest review per person is APPROVED), oldest first. */
  approvals: { who: string; at: string }[]
  /** A bot reviewed it or opened a thread on it. */
  botReviewed: boolean
  /** The build check (a check whose name says build), by outcome; none when there is no such check. */
  build: 'pass' | 'fail' | 'pending' | 'none'
  /** Who asked whom to review, and when (GitHub's timeline). */
  requested: { who: string; by: string; at: string }[]
  /** Why GitHub blocks the merge when it says BLOCKED, from the base branch's rule; null otherwise. */
  blocked: string | null
  mergeOid: string | null
}

export type MergedPr = {
  url: string
  repo: string
  number: number
  title: string
  mergedAt: string
  checks?: PrCard['checks']
  checkCounts?: PrCard['checkCounts']
} & Partial<PrSteps>

export type SourceError = { source: string; message: string }

export type Deck = {
  version: 8
  builtAt: number
  ghAt: number | null
  prs: PrCard[]
  /** What the deck draws: the rail, Your move, Activity, plate pages (dview.ts, flowview.ts). */
  d: DView
  /** Merged today. */
  merged: MergedPr[]
  errors: SourceError[]
  counts: { prsOpen: number; mergedToday: number }
}

/** What the settings say about your setup. */
export type LinkContext = {
  /** `owner/name`, the main one first. */
  repos: string[]
}

// ---------------------------------------------------------------------------------------------
// GitHub

/**
 * One batched query: open PRs by the author in the repos, and their merges of the last two days
 * (Activity reaches back 36 hours; today's are the merged-today list). Reviews carry their time
 * (approvals in Your move and Activity), checks their names (the build step), the base branch its
 * merge rule (why a merge is blocked), and the timeline who asked whom to review. Review threads
 * are read as ids: their authors are looked up once each (threads.ts), since a comment list on
 * every thread was most of the query's cost. The rate limit comes back with it (budget.ts).
 */
export const PR_QUERY = `query($open:String!,$history:String!){
 open: search(query:$open,type:ISSUE,first:60){nodes{...pr}}
 history: search(query:$history,type:ISSUE,first:100){nodes{...hist}}
 rateLimit{remaining limit resetAt}
}
fragment pr on PullRequest{
 number title url state isDraft isInMergeQueue mergedAt updatedAt baseRefName headRefName
 mergeQueueEntry{state position}
 repository{nameWithOwner}
 reviewDecision mergeStateStatus
 mergeCommit{oid}
 baseRef{refUpdateRule{requiredApprovingReviewCount requiredStatusCheckContexts viewerCanPush}}
 reviewRequests(first:10){nodes{requestedReviewer{... on User{login} ... on Team{slug}}}}
 latestReviews(first:10){nodes{author{login} state}}
 reviews(last:30){nodes{author{__typename login} state submittedAt}}
 comments(last:30){nodes{author{__typename login}}}
 timelineItems(last:10,itemTypes:[REVIEW_REQUESTED_EVENT]){nodes{... on ReviewRequestedEvent{createdAt actor{login} requestedReviewer{... on User{login} ... on Team{slug}}}}}
 reviewThreads(first:100){nodes{id isResolved}}
 commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}}}}}
}
fragment hist on PullRequest{
 number title url state mergedAt updatedAt baseRefName
 repository{nameWithOwner}
 mergeCommit{oid}
 latestReviews(first:10){nodes{author{login} state}}
 reviews(last:30){nodes{author{__typename login} state submittedAt}}
 comments(last:30){nodes{author{__typename login}}}
 timelineItems(last:10,itemTypes:[REVIEW_REQUESTED_EVENT]){nodes{... on ReviewRequestedEvent{createdAt actor{login} requestedReviewer{... on User{login} ... on Team{slug}}}}}
 reviewThreads(first:100){nodes{id isResolved}}
 commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}}}}}
}`

/** GitHub refuses a search longer than this. */
export const SEARCH_MAX = 256

type Searches = { open: string; history: string }

/** The three searches for your PRs in these repositories. */
export function prSearches(author: string, repos: string[], day: string): Searches {
  const scope = repos.map((r) => `repo:${r}`).join(' ')
  return {
    open: `is:pr is:open author:${author} ${scope}`.trim(),
    history: `is:pr is:merged author:${author} merged:>=${shiftDay(day, -2)} ${scope}`.trim()
  }
}

/**
 * The searches in batches of repositories, each batch as long as GitHub's limit allows. Every search
 * stays scoped: an unscoped one (all your PRs anywhere, with their checks and reviews) is heavy
 * enough that GitHub answers 502.
 */
export function prSearchBatches(author: string, repos: string[], day: string): Searches[] {
  const batches: string[][] = []
  for (const repo of repos) {
    const last = batches.at(-1)
    if (last && prSearches(author, [...last, repo], day).history.length <= SEARCH_MAX) last.push(repo)
    else batches.push([repo])
  }
  return batches.map((b) => prSearches(author, b, day))
}

/** Several answers as one, each PR once. */
export function mergeAnswers(answers: GqlAnswer[]): GqlAnswer {
  const join = (key: 'open' | 'history'): GqlNodes => {
    const seen = new Set<string>()
    const nodes = answers.flatMap((a) => a.data?.[key]?.nodes ?? []).filter((n) => {
      const url = 'url' in n ? (n as GqlPr).url : ''
      if (!url || seen.has(url)) return false
      seen.add(url)
      return true
    })
    return { nodes }
  }
  return { data: { open: join('open'), history: join('history') } }
}

type GqlContext = { __typename?: string; name?: string; context?: string; status?: string | null; conclusion?: string | null; state?: string | null }
type GqlAuthor = { __typename?: string; login?: string } | null
export type GqlPr = {
  number: number
  title: string
  url: string
  state: string
  isDraft: boolean
  isInMergeQueue?: boolean
  mergedAt?: string | null
  updatedAt?: string
  baseRefName?: string
  headRefName?: string
  mergeQueueEntry?: { state?: string; position?: number | null } | null
  repository?: { nameWithOwner: string }
  reviewDecision?: string | null
  mergeStateStatus?: string | null
  reviewRequests?: { nodes: { requestedReviewer: { login?: string; slug?: string } | null }[] }
  latestReviews?: { nodes: { author: { login: string } | null; state: string }[] }
  reviews?: { nodes: { author: GqlAuthor; state: string; submittedAt?: string | null }[] }
  comments?: { nodes: { author: GqlAuthor }[] }
  timelineItems?: { nodes: { createdAt?: string; actor?: { login?: string } | null; requestedReviewer?: { login?: string; slug?: string } | null }[] }
  mergeCommit?: { oid: string } | null
  baseRef?: { refUpdateRule?: { requiredApprovingReviewCount?: number | null; requiredStatusCheckContexts?: string[] | null; viewerCanPush?: boolean | null } | null } | null
  /** `id` from the PR query; `comments` (the first) filled in from the thread authors (threads.ts). */
  reviewThreads?: { nodes: { id?: string; isResolved: boolean; comments?: { nodes: { author: { __typename?: string; login?: string } | null }[] } }[] }
  commits?: { nodes: { commit: { statusCheckRollup: { state: string; contexts?: { nodes: GqlContext[] } } | null } }[] }
}
type GqlNodes = { nodes: (GqlPr | Record<string, never>)[] }
export type GqlAnswer = { data?: { open?: GqlNodes; history?: GqlNodes } }

const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
const DEFAULT_BASES = new Set(['main', 'master', 'qa', 'prod', 'production', 'develop'])

function contextOutcome(c: GqlContext): 'pass' | 'fail' | 'pending' {
  const value = (c.conclusion || c.state || '').toUpperCase()
  if (FAILED.has(value)) return 'fail'
  if (PASSED.has(value)) return 'pass'
  return 'pending'
}

/** The checks on a PR's last commit: the rollup, the counts, and the build check. */
export function checksOf(pr: GqlPr): { checks: PrCard['checks']; checkCounts: PrCard['checkCounts']; build: PrSteps['build'] } {
  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup ?? null
  const contexts = rollup?.contexts?.nodes ?? []
  const outcomes = contexts.map(contextOutcome)
  const checkCounts = {
    passed: outcomes.filter((o) => o === 'pass').length,
    failed: outcomes.filter((o) => o === 'fail').length,
    pending: outcomes.filter((o) => o === 'pending').length
  }
  const rollupState = (rollup?.state ?? '').toUpperCase()
  const checks: PrCard['checks'] = !rollup
    ? 'none'
    : rollupState === 'FAILURE' || rollupState === 'ERROR' || checkCounts.failed
      ? 'failing'
      : rollupState === 'SUCCESS'
        ? 'passing'
        : 'pending'
  // A build check that was skipped says nothing; one that ran decides.
  const builds = contexts.filter((c) => /build/i.test(c.name ?? c.context ?? '')).map((c) => ({ c, o: contextOutcome(c) }))
  const ran = builds.filter(({ c }) => !/SKIPPED|NEUTRAL/i.test(c.conclusion ?? ''))
  const build: PrSteps['build'] = !ran.length ? 'none' : ran.some((b) => b.o === 'fail') ? 'fail' : ran.some((b) => b.o === 'pending') ? 'pending' : 'pass'
  return { checks, checkCounts, build }
}

/** Approvals with their time, bot activity, review requests and the merge rule, for open and merged PRs alike. */
export function stepsOf(pr: GqlPr): PrSteps {
  const latest = new Map<string, { state: string; at: string }>()
  let botReviewed = false
  for (const r of pr.reviews?.nodes ?? []) {
    const who = r.author?.login ?? ''
    if (!who) continue
    if (isBot(r.author)) {
      botReviewed = true
      continue
    }
    if (r.state === 'COMMENTED' || r.state === 'PENDING') continue
    latest.set(who, { state: r.state, at: r.submittedAt ?? '' })
  }
  if ((pr.reviewThreads?.nodes ?? []).some((t) => isBot(t.comments?.nodes?.[0]?.author))) botReviewed = true
  // The review bot sometimes answers in a plain comment rather than a review.
  if ((pr.comments?.nodes ?? []).some((c) => isBot(c.author) && !/github-actions|dependabot|codecov/i.test(c.author?.login ?? ''))) botReviewed = true
  const approvals = [...latest]
    .filter(([, v]) => v.state === 'APPROVED')
    .map(([who, v]) => ({ who, at: v.at }))
    .sort((a, b) => a.at.localeCompare(b.at))
  // latestReviews may know an approval the last 30 reviews no longer reach.
  for (const r of pr.latestReviews?.nodes ?? []) {
    const who = r.author?.login
    if (who && r.state === 'APPROVED' && !approvals.some((a) => a.who === who) && !/\[bot\]$/.test(who)) approvals.push({ who, at: '' })
  }
  const requested = (pr.timelineItems?.nodes ?? [])
    .filter((n) => n.createdAt && (n.requestedReviewer?.login || n.requestedReviewer?.slug))
    .map((n) => ({ who: n.requestedReviewer?.login ?? n.requestedReviewer?.slug ?? '', by: n.actor?.login ?? '', at: n.createdAt ?? '' }))
  return { approvals, botReviewed, build: checksOf(pr).build, requested, blocked: blockedReason(pr, approvals.length), mergeOid: pr.mergeCommit?.oid ?? null }
}

/**
 * Why GitHub says BLOCKED, read from the base branch's rule: you may not push to it (only some
 * people merge there), approvals short of the rule, or required checks; GitHub names nothing else.
 */
export function blockedReason(pr: GqlPr, approvals: number): string | null {
  if ((pr.mergeStateStatus ?? '').toUpperCase() !== 'BLOCKED') return null
  const rule = pr.baseRef?.refUpdateRule
  const base = pr.baseRefName ?? 'base'
  if (rule?.viewerCanPush === false && approvals >= (rule.requiredApprovingReviewCount ?? 0)) return `${base} is merge-gated: only allowed people merge there`
  const need = rule?.requiredApprovingReviewCount ?? 0
  if (need > approvals) return `needs ${need - approvals} more approval${need - approvals === 1 ? '' : 's'}`
  if (rule?.requiredStatusCheckContexts?.length) return `required checks: ${rule.requiredStatusCheckContexts.join(', ')}`
  if (rule?.viewerCanPush === false) return `${base} is merge-gated: only allowed people merge there`
  return 'blocked by a rule GitHub does not name'
}

export function toPrCard(pr: GqlPr): PrCard {
  const { checks, checkCounts } = checksOf(pr)

  const state: PrCard['state'] = pr.isInMergeQueue || pr.mergeQueueEntry ? 'queued' : pr.isDraft ? 'draft' : 'open'
  const reviewers = (pr.reviewRequests?.nodes ?? [])
    .map((n) => n.requestedReviewer?.login ?? n.requestedReviewer?.slug ?? '')
    .filter(Boolean)
  const approvedBy = (pr.latestReviews?.nodes ?? []).filter((r) => r.state === 'APPROVED')
  const decision = pr.reviewDecision ?? ''
  const review: PrCard['review'] =
    decision === 'APPROVED'
      ? 'approved'
      : decision === 'CHANGES_REQUESTED'
        ? 'changes-requested'
        : decision === 'REVIEW_REQUIRED'
          ? 'review-required'
          : 'none'
  const approved = review === 'approved' || (review === 'none' && approvedBy.length > 0)
  const mergeState = (pr.mergeStateStatus ?? 'UNKNOWN').toUpperCase()
  const unresolved = (pr.reviewThreads?.nodes ?? []).filter((t) => !t.isResolved)
  const unresolvedThreads = unresolved.length
  const botThreads = unresolved.filter((t) => isBot(t.comments?.nodes?.[0]?.author)).length
  const base = pr.baseRefName ?? ''
  const stacked = base !== '' && !DEFAULT_BASES.has(base)

  const needs: PrNeed[] = []
  const you = (text: string, tone: Tone = 'warning') => needs.push({ text, owner: 'you', tone })
  const others = (text: string) => needs.push({ text, owner: 'others', tone: 'neutral' })
  if (state !== 'queued') {
    if (checks === 'failing') you('fix failing checks', 'danger')
    if (mergeState === 'DIRTY') you('resolve conflicts', 'danger')
    else if (mergeState === 'BEHIND') you('rebase')
    if (unresolvedThreads) you(`${unresolvedThreads} unresolved thread${unresolvedThreads === 1 ? '' : 's'}`)
    if (state === 'draft') you('mark ready for review', 'neutral')
    else if (review === 'changes-requested') you('address requested changes', 'danger')
    else if (!approved && reviewers.length === 0) you(stacked ? 'request a reviewer (stacked)' : 'request a reviewer')
    else if (!approved) others(`review from ${reviewers.join(', ')}`)
    else if (checks === 'passing' && (mergeState === 'CLEAN' || mergeState === 'HAS_HOOKS' || mergeState === 'UNSTABLE'))
      you(stacked ? 'approved; merge after its base' : 'ready to merge', 'success')
  }

  return {
    url: pr.url,
    repo: pr.repository?.nameWithOwner ?? repoOf(pr.url),
    number: pr.number,
    title: pr.title,
    state,
    base,
    head: pr.headRefName ?? '',
    stacked,
    checks,
    checkCounts,
    reviewers,
    approved,
    review,
    mergeState,
    unresolvedThreads,
    botThreads,
    humanThreads: unresolvedThreads - botThreads,
    queuePosition: pr.mergeQueueEntry?.position ?? null,
    needs,
    group: prGroup(state, needs),
    updatedAt: pr.updatedAt ?? '',
    ...stepsOf(pr)
  }
}

/** A GitHub App or a `[bot]` login: its review threads are machine findings, not a person's. */
export function isBot(author: { __typename?: string; login?: string } | null | undefined): boolean {
  return author?.__typename === 'Bot' || /\[bot\]$/.test(author?.login ?? '')
}

export function prGroup(state: PrCard['state'], needs: PrNeed[]): PrGroup {
  const owed = needs.filter((n) => n.owner === 'you')
  if (owed.some((n) => n.tone === 'danger' || n.tone === 'warning')) return 'action'
  if (owed.some((n) => n.tone === 'success') || state === 'queued') return 'ready'
  if (state === 'draft') return 'draft'
  return 'review'
}

export function repoOf(url: string): string {
  const match = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url)
  return match ? match[1] : url
}

/** Most urgent first: something broken, then owed by you, then waiting on others, drafts last. */
export function prRank(card: PrCard): number {
  if (card.needs.some((n) => n.owner === 'you' && n.tone === 'danger')) return 0
  if (card.needs.some((n) => n.owner === 'you' && n.tone === 'success')) return 1
  if (card.state === 'draft') return 4
  if (card.needs.some((n) => n.owner === 'you')) return 2
  if (card.state === 'queued') return 5
  return 3
}

export function mergedOf(pr: GqlPr): MergedPr {
  const { checks, checkCounts } = checksOf(pr)
  return {
    url: pr.url,
    repo: pr.repository?.nameWithOwner ?? repoOf(pr.url),
    number: pr.number,
    title: pr.title,
    mergedAt: pr.mergedAt ?? '',
    checks,
    checkCounts,
    ...stepsOf(pr)
  }
}

/** Today's merges and the two days before, newest first. */
export function historyFromGql(answer: GqlAnswer): MergedPr[] {
  const isPr = (n: GqlPr | Record<string, never>): n is GqlPr => typeof (n as GqlPr).number === 'number'
  const seen = new Set<string>()
  return (answer.data?.history?.nodes ?? [])
    .filter(isPr)
    .filter((p) => !seen.has(p.url) && !!seen.add(p.url))
    .map((p) => mergedOf(p))
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
}

/**
 * The open PR cards, and the ones merged on `today` or later: the history's merges whose UTC day is
 * on or after it, as GitHub's `merged:>=` search reads a date. No `today`, no merged list.
 */
export function prsFromGql(answer: GqlAnswer, today?: string): { open: PrCard[]; merged: MergedPr[] } {
  const isPr = (n: GqlPr | Record<string, never>): n is GqlPr => typeof (n as GqlPr).number === 'number'
  const open = (answer.data?.open?.nodes ?? [])
    .filter(isPr)
    .map((pr) => toPrCard(pr))
    .sort((a, b) => prRank(a) - prRank(b) || b.updatedAt.localeCompare(a.updatedAt))
  const merged = today ? historyFromGql(answer).filter((m) => m.mergedAt.slice(0, 10) >= today) : []
  return { open, merged }
}

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------------------------
// The deck

export type DeckInput = {
  now: number
  today: string
  ctx: LinkContext
  gh: GqlAnswer | null
  ghAt: number | null
  errors: SourceError[]
  /** GitHub login -> display name. */
  people?: Record<string, string>
  /** PR changes the worker noticed between reads. */
  stored?: StoredEvent[]
  /** Your GitHub login. */
  me?: string
  /** Which sources the settings turn on; GitHub when absent, the flow when it has flows. */
  on?: Partial<Record<keyof DView['sources'], boolean>>
  /** The Pocock flow of each repository in the `flowRepos` setting (flow.ts), with when it was read. */
  flows?: Flow[]
  flowAt?: number | null
}

export function buildDeck(input: DeckInput): Deck {
  const fromGh = input.gh ? prsFromGql(input.gh, input.today) : { open: [], merged: [] }
  const prs = fromGh.open
  const people = input.people ?? {}
  const flows = input.flows ?? []
  const d = distinctNames(withFlows(
    buildDView({
      now: input.now,
      ctx: input.ctx,
      plates: prPlates(buildPrView({ prs, people })),
      prs,
      // Merged PRs as far back as Activity reaches.
      merged: input.gh ? historyFromGql(input.gh) : [],
      stored: input.stored ?? [],
      people,
      me: input.me ?? '',
      sources: {
        github: { on: input.on?.github ?? true, at: input.ghAt, ok: !!input.gh && !input.errors.some((e) => /^(github|gh)\b/i.test(e.source)) },
        flow: { on: input.on?.flow ?? flows.length > 0, at: input.flowAt ?? null, ok: flows.length > 0 && !input.errors.some((e) => /^flow/i.test(e.source)) }
      }
    }),
    flows
  ))
  return {
    version: 8,
    builtAt: input.now,
    ghAt: input.ghAt,
    prs,
    d,
    merged: fromGh.merged,
    errors: input.errors,
    counts: { prsOpen: prs.length, mergedToday: fromGh.merged.length }
  }
}

export function statusText(deck: Deck): { text: string; tone: Tone; tooltip: string } {
  const c = deck.d.counts
  const asks = deck.d.moves.length
  return {
    text: `deck: ${asks} need you · ${c.running} running`,
    tone: deck.errors.length ? 'danger' : asks ? 'warning' : 'success',
    tooltip: `${c.plates} plates · ${c.stale} stale · ${deck.counts.prsOpen} open PRs · ${deck.counts.mergedToday} merged today${
      deck.errors.length ? ` · ${deck.errors.length} source error(s)` : ''
    }`
  }
}
