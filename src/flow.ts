// The Pocock flow, read from one GitHub repository: the specs (parent issues), their tickets
// (sub-issues) with blocking edges, the triage queues, and the PRs that land the tickets.
//
// GitHub's own picture of what is ready goes stale during a release: a ticket's PR merges into the
// spec's integration branch, but "Closes #n" only fires when the code reaches the default branch, so
// the ticket stays open and everything it blocks still shows as blocked. This module works out the
// real state instead. A ticket counts as landed once a merged PR is linked to it, and a blocker that
// has landed no longer blocks. The result is the true frontier.
//
// Read-only: three kinds of GraphQL query through the worker's `gh`, nothing else. `parseFlow` is pure
// and does the thinking; `readFlow` only fetches.

export type Roles = {
  needsTriage: string
  needsInfo: string
  readyForAgent: string
  readyForHuman: string
  wontfix: string
}

/** The canonical Pocock triage roles, used when a repo's docs/agents/triage-labels.md maps none. */
export const CANONICAL: Roles = {
  needsTriage: 'needs-triage',
  needsInfo: 'needs-info',
  readyForAgent: 'ready-for-agent',
  readyForHuman: 'ready-for-human',
  wontfix: 'wontfix'
}

const ROLE_KEYS: Record<string, keyof Roles> = {
  'needs-triage': 'needsTriage',
  'needs-info': 'needsInfo',
  'ready-for-agent': 'readyForAgent',
  'ready-for-human': 'readyForHuman',
  wontfix: 'wontfix'
}

/** The role -> label table that setup-matt-pocock-skills writes: "| `role` | `label` | meaning |". */
export function parseTriageLabels(markdown: string | null | undefined): Roles {
  const roles = { ...CANONICAL }
  for (const line of (markdown ?? '').split(/\r?\n/)) {
    const m = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/.exec(line)
    const key = m && ROLE_KEYS[m[1].trim()]
    if (key) roles[key] = m[2].trim()
  }
  return roles
}

// ---------------------------------------------------------------------------------------------
// GitHub's answers, as much of them as this module reads

type Labels = { nodes?: { name?: string }[] } | null
type Refs = { nodes?: ({ number?: number; state?: string } | null)[] } | null

export type GqlIssue = {
  number: number
  title?: string
  url?: string
  state?: string
  updatedAt?: string
  labels?: Labels
  parent?: { number?: number } | null
  subIssuesSummary?: { total?: number; completed?: number } | null
  blockedBy?: Refs
}

export type GqlPull = {
  number: number
  title?: string
  url?: string
  state?: string
  isDraft?: boolean
  headRefName?: string
  baseRefName?: string
  mergedAt?: string | null
  updatedAt?: string
  body?: string | null
  author?: { login?: string } | null
  closingIssuesReferences?: { nodes?: ({ number?: number } | null)[] } | null
}

export type FlowRaw = {
  repo: string
  defaultBranch: string
  triageLabelsMd: string | null
  /** Open issues. */
  issues: GqlIssue[]
  /** Spec number -> all its sub-issues, open and closed. */
  subIssues: Record<number, GqlIssue[]>
  pulls: GqlPull[]
  /** Every merged PR was read; false when the walk stopped at its page limit. */
  mergedComplete?: boolean
}

// ---------------------------------------------------------------------------------------------
// The model

export type FlowPr = {
  number: number
  title: string
  url: string
  state: 'open' | 'merged'
  draft: boolean
  head: string
  base: string
  mergedAt: number | null
  author: string
  /** Issues it says it closes: GitHub's closing references and "Closes #n" in its body. */
  closes: number[]
  /** Issues it is for: `closes`, the `feat/<n>-` branch, and a "(#n)" at the end of its title. */
  tickets: number[]
}

/** Who a ticket waits on, from its triage label. */
export type Role = 'agent' | 'human' | 'triage' | 'info' | null

/**
 * done: closed. landed: still open, but a merged PR carries it (close it), or, for a spec inside a
 * spec, every one of its own tickets has settled. in-pr: an open PR carries it. blocked: a blocker
 * (or, for a nested spec, one of its tickets) has neither closed nor landed. triage: nothing in the
 * way, but it is labelled needs-triage or needs-info, or has no triage label yet, so it is not ready.
 * frontier: it can start now.
 */
export type TicketStatus = 'done' | 'landed' | 'in-pr' | 'blocked' | 'triage' | 'frontier'

export type Ticket = {
  number: number
  title: string
  url: string
  open: boolean
  labels: string[]
  role: Role
  parent: number | null
  blockedBy: number[]
  /** Blockers that have neither closed nor landed: what really holds it. */
  waitingOn: number[]
  /** GitHub shows it as blocked (a blocker is still open), even if every blocker has landed. */
  ghBlocked: boolean
  prs: number[]
  status: TicketStatus
}

export type Spec = {
  number: number
  title: string
  url: string
  labels: string[]
  parent: number | null
  /**
   * The open PR that says it closes this spec: the integration PR (its head is the integration
   * branch), or later the release PR that carries that work to the default branch.
   */
  integration: { branch: string; base: string; pr: number; draft: boolean } | null
  /** In blocking order: in layers (what nothing blocks, then what those free), each by number. */
  tickets: Ticket[]
  counts: Record<TicketStatus, number> & { total: number }
  /** GitHub has more sub-issues than were read (the fetch reads 100): the counts are short. */
  truncated: boolean
}

export type Flow = {
  repo: string
  defaultBranch: string
  roles: Roles
  specs: Spec[]
  /** Open tickets that belong to no spec (nested specs included in their parent's tickets). */
  loose: Ticket[]
  /** Open tickets a merged PR already carries: close these and the frontier moves. */
  landedOpen: Ticket[]
  /** Open tickets on the frontier, specs' and loose ones alike. */
  frontier: Ticket[]
  /** Frontier tickets that GitHub still shows as blocked. */
  freedByLanding: Ticket[]
  triage: { needsTriage: Ticket[]; needsInfo: Ticket[]; readyForHuman: Ticket[] }
  /** Open PRs, newest first. */
  openPrs: FlowPr[]
  /**
   * When not every merged PR was read: the oldest merge that was (ms). A ticket that landed before
   * it shows as not landed, which is why the page says so.
   */
  mergedSince: number | null
}

// ---------------------------------------------------------------------------------------------
// Linking PRs to tickets

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi
const BRANCH = /^[\w.-]+\/(\d+)-/
const TITLE_REF = /\(#(\d+)\)\s*$/

const uniq = (ns: number[]) => [...new Set(ns)].sort((a, b) => a - b)
const time = (v: string | null | undefined): number | null => {
  const t = v ? Date.parse(v) : NaN
  return Number.isNaN(t) ? null : t
}
const nums = (refs: { nodes?: ({ number?: number } | null)[] } | null | undefined): number[] =>
  (refs?.nodes ?? []).flatMap((n) => (typeof n?.number === 'number' ? [n.number] : []))

export function toFlowPr(p: GqlPull): FlowPr {
  const body = p.body ?? ''
  const closes = uniq([...nums(p.closingIssuesReferences), ...[...body.matchAll(CLOSING)].map((m) => Number(m[1]))])
  const branch = BRANCH.exec(p.headRefName ?? '')
  const titled = TITLE_REF.exec(p.title ?? '')
  return {
    number: p.number,
    title: p.title ?? '',
    url: p.url ?? '',
    state: p.state === 'MERGED' ? 'merged' : 'open',
    draft: !!p.isDraft,
    head: p.headRefName ?? '',
    base: p.baseRefName ?? '',
    mergedAt: time(p.mergedAt),
    author: p.author?.login ?? '',
    closes,
    tickets: uniq([...closes, ...(branch ? [Number(branch[1])] : []), ...(titled ? [Number(titled[1])] : [])])
  }
}

// ---------------------------------------------------------------------------------------------
// Working it out

function roleOf(labels: string[], r: Roles): Role {
  if (labels.includes(r.needsTriage)) return 'triage'
  if (labels.includes(r.needsInfo)) return 'info'
  if (labels.includes(r.readyForHuman)) return 'human'
  if (labels.includes(r.readyForAgent)) return 'agent'
  return null
}

const labelsOf = (i: GqlIssue): string[] => (i.labels?.nodes ?? []).flatMap((l) => (l?.name ? [l.name] : []))

/** In layers: the tickets nothing in the list blocks, then the ones those free, each layer by number. */
export function blockingOrder(tickets: Ticket[]): Ticket[] {
  const left = new Map(tickets.map((t) => [t.number, t]))
  const out: Ticket[] = []
  while (left.size) {
    const ready = [...left.values()].filter((t) => !t.blockedBy.some((b) => left.has(b)))
    const next = (ready.length ? ready : [...left.values()]).sort((a, b) => a.number - b.number)
    // A cycle releases only its lowest ticket, so the rest still follow their blockers.
    for (const t of ready.length ? next : next.slice(0, 1)) {
      out.push(t)
      left.delete(t.number)
    }
  }
  return out
}

export function parseFlow(raw: FlowRaw): Flow {
  const roles = parseTriageLabels(raw.triageLabelsMd)
  const prs = raw.pulls.map(toFlowPr)

  const specNumbers = new Set(raw.issues.filter((i) => (i.subIssuesSummary?.total ?? 0) > 0).map((i) => i.number))
  for (const n of Object.keys(raw.subIssues)) specNumbers.add(Number(n))

  // An open integration or release PR (it closes a spec, or other PRs merge into its branch) lists
  // every ticket it will close, but it carries none of them yet: it must not make them "in-pr".
  // Once merged it has landed them, so a merged one counts like any other.
  const bases = new Set(prs.map((p) => p.base))
  const isIntegration = (p: FlowPr) => p.closes.some((n) => specNumbers.has(n)) || bases.has(p.head)
  const carriers = prs.filter((p) => p.state === 'merged' || !isIntegration(p))

  // Which PRs carry each ticket, and which tickets a merged PR has landed.
  const prsOf = new Map<number, FlowPr[]>()
  for (const pr of carriers) for (const n of pr.tickets) prsOf.set(n, [...(prsOf.get(n) ?? []), pr])
  const landed = (n: number) => (prsOf.get(n) ?? []).some((p) => p.state === 'merged')
  const prOpen = (n: number) => (prsOf.get(n) ?? []).some((p) => p.state === 'open')

  // Every issue we know, open or closed: the open list, then every spec's sub-issues.
  const known = new Map<number, GqlIssue>()
  for (const i of raw.issues) known.set(i.number, i)
  for (const [spec, subs] of Object.entries(raw.subIssues)) {
    for (const s of subs) known.set(s.number, { ...s, parent: s.parent ?? { number: Number(spec) } })
  }
  // A blocker we have not fetched is judged by the state GitHub gives it on the edge.
  const edgeState = new Map<number, string>()
  for (const i of known.values()) for (const b of i.blockedBy?.nodes ?? []) if (b?.number && b.state) edgeState.set(b.number, b.state)
  const isOpen = (n: number) => (known.get(n)?.state ?? edgeState.get(n) ?? 'OPEN') === 'OPEN'
  const childrenOf = (n: number) => [...known.values()].filter((i) => i.parent?.number === n).map((i) => i.number)

  // Settled: closed, landed, or a spec whose own tickets have all settled. `seen` stops a loop.
  const settled = (n: number, seen = new Set<number>()): boolean => {
    if (!isOpen(n) || landed(n)) return true
    if (!specNumbers.has(n) || seen.has(n)) return false
    seen.add(n)
    const kids = childrenOf(n)
    return kids.length > 0 && kids.every((k) => settled(k, seen))
  }

  const ticketOf = (i: GqlIssue): Ticket => {
    const labels = labelsOf(i)
    const blockedBy = uniq(nums(i.blockedBy))
    const open = i.state !== 'CLOSED'
    const role = roleOf(labels, roles)
    // A spec inside a spec waits on its own unsettled tickets as well as on its blockers.
    const nested = specNumbers.has(i.number) ? childrenOf(i.number).filter((k) => !settled(k)) : []
    const waitingOn = uniq([...blockedBy.filter((b) => !settled(b)), ...nested])
    const status: TicketStatus = !open
      ? 'done'
      : settled(i.number)
        ? 'landed'
        : prOpen(i.number)
          ? 'in-pr'
          : waitingOn.length
            ? 'blocked'
            : role === 'triage' || role === 'info' || role === null
              ? 'triage'
              : 'frontier'
    return {
      number: i.number,
      title: i.title ?? '',
      url: i.url ?? '',
      open,
      labels,
      role,
      parent: i.parent?.number ?? null,
      blockedBy,
      waitingOn,
      ghBlocked: blockedBy.some(isOpen),
      prs: (prsOf.get(i.number) ?? []).map((p) => p.number),
      status
    }
  }

  const tickets = new Map([...known.values()].map((i) => [i.number, ticketOf(i)]))
  const openPrs = prs.filter((p) => p.state === 'open').sort((a, b) => b.number - a.number)

  const specs: Spec[] = [...specNumbers]
    .flatMap((n) => {
      const i = known.get(n)
      if (!i || i.state === 'CLOSED') return []
      const children = blockingOrder([...tickets.values()].filter((t) => t.parent === n))
      const counts = { done: 0, landed: 0, 'in-pr': 0, blocked: 0, triage: 0, frontier: 0, total: children.length }
      for (const t of children) counts[t.status]++
      const integ = openPrs.find((p) => p.closes.includes(n))
      return [
        {
          number: n,
          title: i.title ?? '',
          url: i.url ?? '',
          labels: labelsOf(i),
          parent: i.parent?.number ?? null,
          integration: integ ? { branch: integ.head, base: integ.base, pr: integ.number, draft: integ.draft } : null,
          tickets: children,
          counts,
          truncated: children.length < (i.subIssuesSummary?.total ?? 0)
        }
      ]
    })
    .sort((a, b) => b.number - a.number)

  // Work items: open tickets that are not themselves specs.
  const work = [...tickets.values()].filter((t) => t.open && !specNumbers.has(t.number)).sort((a, b) => a.number - b.number)
  const frontier = work.filter((t) => t.status === 'frontier')
  return {
    repo: raw.repo,
    defaultBranch: raw.defaultBranch,
    roles,
    specs,
    loose: work.filter((t) => t.parent === null || !specNumbers.has(t.parent)),
    landedOpen: work.filter((t) => t.status === 'landed'),
    frontier,
    freedByLanding: frontier.filter((t) => t.ghBlocked),
    triage: {
      needsTriage: work.filter((t) => t.role === 'triage'),
      needsInfo: work.filter((t) => t.role === 'info'),
      readyForHuman: work.filter((t) => t.role === 'human')
    },
    openPrs,
    mergedSince: raw.mergedComplete === false ? Math.min(...prs.flatMap((p) => (p.mergedAt === null ? [] : [p.mergedAt]))) : null
  }
}

// ---------------------------------------------------------------------------------------------
// Fetching

const ISSUE_FIELDS = `number title url state updatedAt
  labels(first:20){nodes{name}}
  parent{number}
  subIssuesSummary{total completed}
  blockedBy(first:20){nodes{number state}}`

const PULL_FIELDS = `number title url state isDraft headRefName baseRefName mergedAt updatedAt body
  author{login}
  closingIssuesReferences(first:20){nodes{number}}`

/** The first page also reads the default branch and the repo's triage label mapping. */
export function issuesQuery(first: boolean): string {
  const extra = first ? 'defaultBranchRef{name} labelsMd: object(expression:"HEAD:docs/agents/triage-labels.md"){... on Blob{text}}' : ''
  const args = first ? '$owner:String!,$name:String!' : '$owner:String!,$name:String!,$after:String!'
  return `query(${args}){repository(owner:$owner,name:$name){${extra}
  issues(first:100,states:OPEN${first ? '' : ',after:$after'}){pageInfo{hasNextPage endCursor} nodes{${ISSUE_FIELDS}}}}}`
}

/** Every sub-issue of up to 20 specs at a time, one alias each. */
export function subIssuesQuery(specs: number[]): string {
  const parts = specs.map((n) => `s${n}: issue(number:${n}){subIssues(first:100){nodes{${ISSUE_FIELDS}}}}`)
  return `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${parts.join('\n')}}}`
}

/** Open PRs and the first page of merged ones (most recently updated first); later pages of merged only. */
export function pullsQuery(first: boolean): string {
  const args = first ? '$owner:String!,$name:String!' : '$owner:String!,$name:String!,$after:String!'
  const open = first ? `open: pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${PULL_FIELDS}}}` : ''
  return `query(${args}){repository(owner:$owner,name:$name){${open}
  merged: pullRequests(states:MERGED,first:100,orderBy:{field:UPDATED_AT,direction:DESC}${first ? '' : ',after:$after'}){pageInfo{hasNextPage endCursor} nodes{${PULL_FIELDS}}}}}`
}

/**
 * The change check: one cheap query for every flow repository (3 points for 4 repositories when
 * measured), read before the full read (several pages, and sub-issues at about 2.5 points a spec).
 * Each repository's
 * most recently updated issue and PR (any state: closing or merging updates it), its triage label
 * file and its default branch. The worker reads a repository again only when this changes, or when
 * its last read is old (a change GitHub does not date, such as a sub-issue linked, still lands).
 */
export function flowProbeQuery(repos: string[]): string {
  const parts = repos.map((repo, i) => {
    const [owner, name, extra] = repo.split('/')
    if (!owner || !name || extra !== undefined || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) throw new Error(`not owner/name: ${repo}`)
    return `r${i}: repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){defaultBranchRef{name} labelsMd: object(expression:"HEAD:docs/agents/triage-labels.md"){oid} issues(first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{updatedAt}} pullRequests(first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{updatedAt}}}`
  })
  return `query{rateLimit{remaining limit resetAt}\n${parts.join('\n')}}`
}

type Probe = { defaultBranchRef?: { name?: string } | null; labelsMd?: { oid?: string } | null; issues?: { nodes?: { updatedAt?: string }[] }; pullRequests?: { nodes?: { updatedAt?: string }[] } }

/** Each repository's signature from the change check; null for one GitHub did not answer for. */
export function flowSignatures(repos: string[], answer: unknown): Record<string, string | null> {
  const data = (answer as { data?: Record<string, Probe | null> } | null)?.data ?? {}
  return Object.fromEntries(
    repos.map((repo, i) => {
      const r = data[`r${i}`]
      if (!r) return [repo, null]
      return [repo, JSON.stringify([r.defaultBranchRef?.name ?? null, r.labelsMd?.oid ?? null, r.issues?.nodes?.[0]?.updatedAt ?? null, r.pullRequests?.nodes?.[0]?.updatedAt ?? null])]
    })
  )
}

export type Graphql = (query: string, vars: Record<string, string>) => Promise<unknown>

type Answer<T> = { data?: { repository?: T | null }; errors?: { message?: string }[] }

function repoOfAnswer<T>(answer: unknown, what: string): T {
  const a = answer as Answer<T>
  if (!a?.data?.repository) throw new Error(`${what}: ${a?.errors?.[0]?.message ?? 'no repository in the answer'}`)
  return a.data.repository
}

/**
 * Fetches a repository's flow. `maxIssuePages` bounds the open-issue walk and `maxMergedPages` the
 * merged-PR walk (100 per page each).
 */
export async function readFlow(gql: Graphql, repo: string, maxIssuePages = 10, maxMergedPages = 3): Promise<FlowRaw> {
  const [owner, name] = repo.split('/')
  if (!owner || !name) throw new Error(`not owner/name: ${repo}`)
  const vars = { owner, name }

  type IssuesPage = {
    defaultBranchRef?: { name?: string } | null
    labelsMd?: { text?: string } | null
    issues: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GqlIssue[] }
  }
  const first = repoOfAnswer<IssuesPage>(await gql(issuesQuery(true), vars), 'issues')
  const issues = [...first.issues.nodes]
  let page = first.issues.pageInfo
  for (let i = 1; i < maxIssuePages && page.hasNextPage && page.endCursor; i++) {
    const next = repoOfAnswer<IssuesPage>(await gql(issuesQuery(false), { ...vars, after: page.endCursor }), 'issues')
    issues.push(...next.issues.nodes)
    page = next.issues.pageInfo
  }

  const specs = issues.filter((i) => (i.subIssuesSummary?.total ?? 0) > 0).map((i) => i.number)
  const subIssues: Record<number, GqlIssue[]> = {}
  for (let i = 0; i < specs.length; i += 20) {
    const batch = specs.slice(i, i + 20)
    const r = repoOfAnswer<Record<string, { subIssues?: { nodes?: GqlIssue[] } } | null>>(await gql(subIssuesQuery(batch), vars), 'sub-issues')
    for (const n of batch) subIssues[n] = r[`s${n}`]?.subIssues?.nodes ?? []
  }

  type PullsPage = { open?: { nodes?: GqlPull[] }; merged?: { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes?: GqlPull[] } }
  const pr = repoOfAnswer<PullsPage>(await gql(pullsQuery(true), vars), 'pull requests')
  const pulls = [...(pr.open?.nodes ?? []), ...(pr.merged?.nodes ?? [])]
  let merged = pr.merged?.pageInfo
  for (let i = 1; i < maxMergedPages && merged?.hasNextPage && merged.endCursor; i++) {
    const next = repoOfAnswer<PullsPage>(await gql(pullsQuery(false), { ...vars, after: merged.endCursor }), 'pull requests')
    pulls.push(...(next.merged?.nodes ?? []))
    merged = next.merged?.pageInfo
  }
  return {
    repo,
    defaultBranch: first.defaultBranchRef?.name ?? 'main',
    triageLabelsMd: first.labelsMd?.text ?? null,
    issues,
    subIssues,
    pulls,
    mergedComplete: !merged?.hasNextPage
  }
}
