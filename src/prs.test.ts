// The PR view on fourteen made-up PRs (fixtures/github.ts): three stacks, bot threads, conflicts and an
// approved draft. Small variants cover the rest: a requested reviewer, the merge queue, running and
// failing checks.
import { assert, test } from 'orca/testing'
import { ghStacks as gh } from './fixtures/github'
import { isBot, prsFromGql, toPrCard, type GqlPr, type PrCard } from './model'
import { buildPrView, nextStep, parsePeople, prFacts, type PrItem, type PrViewInput } from './prs'

const raw = (n: number) => (gh.data!.open!.nodes as GqlPr[]).find((p) => p.number === n)!
const { open } = prsFromGql(gh)
const card = (n: number) => open.find((p) => p.number === n)!
const people = { 'robin-example': 'Robin' }
const name = (l: string) => people[l as keyof typeof people] ?? l

const input = (over: Partial<PrViewInput> = {}): PrViewInput => ({
  prs: open,
  people,
  ...over
})
const items = (view = buildPrView(input())) => view.lanes.flatMap((l) => l.groups.flatMap((g) => g.items))
const item = (n: number, view = buildPrView(input())) => items(view).find((p) => p.number === n)!

test('the query asks for heads, the merge queue entry and who opened each thread', () => {
  const p = raw(249)
  assert.equal(p.headRefName, 'pat/calm-days-64')
  assert.ok('mergeQueueEntry' in p)
  assert.equal(p.reviewThreads!.nodes[0].comments!.nodes[0].author!.__typename, 'Bot')
})

test('unresolved threads split into bot findings and a person\'s threads', () => {
  assert.equal(card(249).botThreads, 4)
  assert.equal(card(249).humanThreads, 0)
  assert.equal(card(249).head, 'pat/calm-days-64')
  assert.ok(isBot({ __typename: 'Bot', login: 'claude' }))
  assert.ok(isBot({ login: 'dependabot[bot]' }))
  assert.ok(!isBot({ __typename: 'User', login: 'robin-example' }))
  const human = toPrCard({ ...raw(249), reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ author: { __typename: 'User', login: 'robin-example' } }] } }] } })
  assert.deepEqual([human.botThreads, human.humanThreads], [0, 1])
})

test('a merge queue entry marks the PR queued with its position', () => {
  const q = toPrCard({ ...raw(187), isInMergeQueue: false, mergeQueueEntry: { state: 'QUEUED', position: 2 } })
  assert.equal(q.state, 'queued')
  assert.equal(q.queuePosition, 2)
})

test('stacks: base -> head chains in one repo are one group, bottom first', () => {
  const view = buildPrView(input())
  const groups = view.lanes.flatMap((l) => l.groups)
  const stack = (n: number) => groups.find((g) => g.items.some((i) => i.number === n))!.items.map((i) => i.number)
  assert.deepEqual(stack(312), [281, 282, 283, 311, 312])
  assert.deepEqual(stack(189), [187, 188, 189])
  assert.deepEqual(stack(249), [132, 194, 245, 246, 249])
  assert.deepEqual(stack(218), [218])
  assert.equal(groups.find((g) => g.items[0].number === 218)!.stack, false)
  assert.equal(item(188).onPr, 187)
  assert.equal(item(187).onPr, null)
  assert.equal(view.total, 14)
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), 14)
})

test('a stack sits in the lane of its most urgent member', () => {
  const view = buildPrView(input())
  const laneOf = (n: number) => view.lanes.find((l) => l.groups.some((g) => g.items.some((i) => i.number === n)))!.lane
  assert.equal(item(281).next.text, 'resolve conflicts with main')
  assert.equal(laneOf(312), 'you', 'the conflicting bottom PR pulls the stack into Needs you')
  assert.equal(view.lanes.find((l) => l.lane === 'you')!.groups[0].items.some((i) => i.next.tone === 'danger'), true, 'broken first')
})

test('next steps: conflicts, bot threads, request a reviewer, conflicts with the PR below', () => {
  assert.deepEqual(item(249).next, { text: 'address 4 bot threads', owner: 'you', who: 'you', tone: 'warning' })
  assert.deepEqual(item(187).next, { text: 'request a reviewer', owner: 'you', who: 'you', tone: 'warning' })
  assert.equal(item(194).next.text, 'resolve conflicts with pat/kite-40-alert-settings')
})

test('fixes are always yours, on a lone PR and on a stack', () => {
  const dirty = buildPrView(input({ prs: [{ ...card(218), mergeState: 'DIRTY' }] }))
  assert.deepEqual(item(218, dirty).next, { text: 'resolve conflicts with main', owner: 'you', who: 'you', tone: 'danger' })
  assert.equal(item(218, dirty).lane, 'you')
  assert.equal(item(281).next.owner, 'you')
})

test('review, CI, the queue and merge each land in their own lane with their owner', () => {
  const base: PrCard = { ...card(218), state: 'open', checks: 'passing', mergeState: 'BLOCKED', botThreads: 0, humanThreads: 0, unresolvedThreads: 0 }
  const step = (c: Partial<PrCard>) => nextStep({ ...base, ...c }, null, name)
  assert.deepEqual(step({ reviewers: ['robin-example'] }), { next: { text: 'review', owner: 'reviewer', who: 'Robin', tone: 'neutral' }, lane: 'review' })
  assert.deepEqual(step({ checks: 'pending', checkCounts: { passed: 3, failed: 0, pending: 2 } }).next, { text: 'checks running (3/5)', owner: 'bot', who: 'CI', tone: 'neutral' })
  assert.equal(step({ checks: 'pending' }).lane, 'ci')
  assert.deepEqual(step({ state: 'queued', queuePosition: 1 }), { next: { text: 'merging (#1)', owner: 'bot', who: 'merge queue', tone: 'accent' }, lane: 'ci' })
  assert.deepEqual(step({ approved: true, review: 'approved', mergeState: 'CLEAN' }), { next: { text: 'merge', owner: 'you', who: 'you', tone: 'success' }, lane: 'merge' })
  assert.deepEqual(step({ checks: 'failing', checkCounts: { passed: 1, failed: 2, pending: 0 } }).next.text, 'fix 2 failing checks')
  assert.equal(step({ mergeState: 'BEHIND' }).next.text, 'rebase on main')
  assert.equal(step({ humanThreads: 1, unresolvedThreads: 1 }).next.text, 'answer 1 review thread')
  assert.equal(step({ review: 'changes-requested' }).next.text, 'address requested changes')
  assert.equal(step({ state: 'draft' }).next.text, 'mark ready for review')
  const approvedOnBase = nextStep({ ...base, approved: true, review: 'approved', mergeState: 'CLEAN' }, card(187), name)
  assert.deepEqual(approvedOnBase, { next: { text: 'merge #187 first', owner: 'you', who: 'you', tone: 'neutral' }, lane: 'merge' })
})

test('lanes come in a fixed order and count every PR', () => {
  const view = buildPrView(input())
  assert.deepEqual(view.lanes.map((l) => l.title), ['Needs you', 'Waiting on review', 'Waiting on CI / bot', 'Ready to merge'])
  assert.equal(view.lanes.reduce((n, l) => n + l.count, 0), 14)
})

test('facts read at a glance: state, checks, review, bot threads, sync', () => {
  const texts = (p: PrItem) => prFacts(p).map((f) => f.text)
  assert.deepEqual(texts(item(249)), ['draft', '✓ checks', 'no reviewer', '4 bot'])
  assert.deepEqual(texts(item(281)), ['draft', '✓ checks', 'no reviewer', 'conflicts'])
  assert.deepEqual(texts(item(132)), ['draft', '✓ checks', 'approved'])
  const asked = buildPrView(input({ prs: [{ ...card(218), reviewers: ['robin-example'], mergeState: 'BEHIND' }] }))
  assert.deepEqual(texts(item(218, asked)), ['ready', '✓ checks', 'asked Robin', 'behind main'])
})

test('people parsing', () => {
  assert.deepEqual(parsePeople('robin-example=Robin\n sam-example = Sam \nbad'), { 'robin-example': 'Robin', 'sam-example': 'Sam' })
  assert.deepEqual(parsePeople(''), {})
})
