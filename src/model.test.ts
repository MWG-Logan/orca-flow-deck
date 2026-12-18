// The PR cards on made-up PRs (fixtures/github.ts): one batched `gh api graphql` answer.
import { assert, test } from 'orca/testing'
import { ghSmall as gh, ME, REPOS } from './fixtures/github'
import { buildDeck, PR_QUERY, prSearches, prsFromGql, statusText, toPrCard, type GqlAnswer, type GqlPr } from './model'

const TODAY = '2030-06-07'
const openPr = (ref: string) => (gh.data!.open!.nodes as GqlPr[]).find((p) => p.url.endsWith(`/${ref.replace('#', '/pull/')}`))!

test('the deck from your PRs alone: plates, counts and the status bar', () => {
  const deck = buildDeck({ now: Date.parse('2030-06-07T22:00:00Z'), today: TODAY, ctx: { repos: REPOS }, gh, ghAt: 3, errors: [], me: ME })
  assert.equal(deck.version, 8)
  assert.deepEqual(deck.counts, { prsOpen: 7, mergedToday: 3 })
  assert.equal(deck.d.counts.plates, 7)
  assert.equal(statusText(deck).text, `deck: ${deck.d.moves.length} need you · 0 running`)
  assert.match(statusText(deck).tooltip, /^7 plates · \d+ stale · 7 open PRs · 3 merged today$/)
  assert.equal(statusText(deck).tone, 'warning')
})

test('deploys #48: no review decision, reviewer requested, so it waits on others', () => {
  const card = toPrCard(openPr('deploys#48'))
  assert.equal(card.repo, 'example-kites/deploys')
  assert.equal(card.state, 'open')
  assert.equal(card.checks, 'passing')
  assert.deepEqual(card.reviewers, ['robin-example'])
  assert.equal(card.approved, false)
  assert.equal(card.base, 'qa')
  assert.equal(card.stacked, false)
  assert.deepEqual(card.needs, [{ text: 'review from robin-example', owner: 'others', tone: 'neutral' }])
})

test('kites #281: a draft with merge conflicts', () => {
  const card = toPrCard(openPr('kites#281'))
  assert.equal(card.state, 'draft')
  assert.equal(card.mergeState, 'DIRTY')
  assert.deepEqual(
    card.needs.map((n) => [n.text, n.owner, n.tone]),
    [
      ['resolve conflicts', 'you', 'danger'],
      ['mark ready for review', 'you', 'neutral']
    ]
  )
})

test('kites #187: open on main with no reviewer requested is owed by you', () => {
  const card = toPrCard(openPr('kites#187'))
  assert.equal(card.review, 'review-required')
  assert.deepEqual(card.needs, [{ text: 'request a reviewer', owner: 'you', tone: 'warning' }])
})

test('kites #189: stacked on another branch says so', () => {
  const card = toPrCard(openPr('kites#189'))
  assert.equal(card.stacked, true)
  assert.equal(card.base, 'pat/reflectors-b-order-form')
  assert.deepEqual(card.needs.map((n) => n.text), ['request a reviewer (stacked)'])
})

test('kites #249: unresolved review threads are counted and owed', () => {
  const card = toPrCard(openPr('kites#249'))
  assert.equal(card.unresolvedThreads, 4)
  assert.equal(card.stacked, true)
  assert.ok(card.needs.some((n) => n.text === '4 unresolved threads' && n.owner === 'you'))
})

test('kites #132: an approved draft only needs marking ready; undrafted it is ready to merge', () => {
  const card = toPrCard(openPr('kites#132'))
  assert.equal(card.approved, true)
  assert.deepEqual(card.needs, [{ text: 'mark ready for review', owner: 'you', tone: 'neutral' }])
  const ready = toPrCard({ ...openPr('kites#132'), isDraft: false })
  assert.deepEqual(ready.needs, [{ text: 'ready to merge', owner: 'you', tone: 'success' }])
})

test('drafts, behind, failing checks, changes requested and the merge queue', () => {
  const base: GqlPr = { ...openPr('deploys#48'), reviewRequests: { nodes: [] } }
  const failing = { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [{ conclusion: 'FAILURE' }, { status: 'IN_PROGRESS', conclusion: null }] } } } }] }
  const draft = toPrCard({ ...base, isDraft: true, mergeStateStatus: 'BEHIND', commits: failing })
  assert.equal(draft.state, 'draft')
  assert.equal(draft.checks, 'failing')
  assert.deepEqual(draft.checkCounts, { passed: 0, failed: 1, pending: 1 })
  assert.deepEqual(draft.needs.map((n) => n.text), ['fix failing checks', 'rebase', 'mark ready for review'])
  const changes = toPrCard({ ...base, reviewDecision: 'CHANGES_REQUESTED' })
  assert.deepEqual(changes.needs.map((n) => n.text), ['address requested changes'])
  const queued = toPrCard({ ...base, isInMergeQueue: true })
  assert.equal(queued.state, 'queued')
  assert.deepEqual(queued.needs, [])
})

test('the open list is ranked: broken first, then owed by you, then waiting, drafts last', () => {
  const { open, merged } = prsFromGql(gh, TODAY)
  assert.deepEqual(open.map((p) => p.number), [281, 189, 187, 48, 71, 249, 132])
  assert.deepEqual(merged.map((m) => m.number), [232, 13, 12])
})

test('merged today comes from the two-day history: its UTC day on or after today', () => {
  const h = (number: number, mergedAt: string) => ({ ...(gh.data!.open!.nodes[0] as GqlPr), number, url: `https://github.com/o/r/pull/${number}`, state: 'MERGED', mergedAt })
  const two: GqlAnswer = { data: { open: { nodes: [] }, history: { nodes: [h(1, '2030-06-07T00:10:00Z'), h(2, '2030-06-06T23:50:00Z'), h(3, '2030-06-07T20:00:00Z')] } } }
  assert.deepEqual(prsFromGql(two, TODAY).merged.map((m) => m.number), [3, 1])
  assert.deepEqual(prsFromGql(two).merged, [], 'no day, no merged-today list')
})

test('the batched searches cover the author and every repo', () => {
  const q = prSearches(ME, REPOS, TODAY)
  assert.equal(q.open, 'is:pr is:open author:pat-example repo:example-kites/kites repo:example-kites/infra repo:example-kites/deploys repo:example-kites/patterns')
  assert.ok(q.history.includes('is:merged') && q.history.includes('merged:>=2030-06-05'))
  assert.deepEqual(Object.keys(q), ['open', 'history'], 'one search for merged PRs, not two')
})

test('the PR query: thread ids only, the history carries what a merged card shows, and the rate limit', () => {
  assert.ok(!/ merged: search/.test(PR_QUERY), 'merged today is read from the history')
  assert.match(PR_QUERY, /rateLimit\{remaining limit resetAt\}/)
  // A thread's comments are its own request for every thread: that was most of the query's cost.
  const threads = [...PR_QUERY.matchAll(/reviewThreads\(first:100\)\{([^\n]*)\}/g)].map((m) => m[1])
  assert.deepEqual(threads, ['nodes{id isResolved}', 'nodes{id isResolved}'], 'open and merged PRs alike')
  const hist = PR_QUERY.slice(PR_QUERY.indexOf('fragment hist'))
  for (const field of ['latestReviews(', 'timelineItems(', 'reviewThreads(']) assert.ok(hist.includes(field), field)
})

test('no gh still builds an empty deck that names its errors', () => {
  const deck = buildDeck({ now: 1, today: TODAY, ctx: { repos: REPOS }, gh: null, ghAt: null, errors: [{ source: 'gh', message: 'boom' }] })
  assert.equal(deck.prs.length, 0)
  assert.equal(statusText(deck).tone, 'danger')
})

test('PRs group into needs action, waiting on review, ready and drafts', () => {
  const { open } = prsFromGql(gh)
  const group = (n: number) => open.find((p) => p.number === n)!.group
  assert.equal(group(281), 'action', 'conflicts')
  assert.equal(group(249), 'action', 'unresolved threads')
  assert.equal(group(187), 'action', 'no reviewer')
  assert.equal(group(48), 'review')
  assert.equal(group(71), 'review')
  assert.equal(group(132), 'draft')
  assert.equal(toPrCard({ ...openPr('kites#132'), isDraft: false }).group, 'ready')
})
