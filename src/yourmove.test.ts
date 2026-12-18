// Your move from your PRs alone, on one made-up Monday at 5:18 PM (fixtures/github.ts ghMonday).
import { assert, test } from 'orca/testing'
import { ghMonday, ghSmall, ME, prUrl, REPOS } from './fixtures/github'
import { buildDeck, type GqlAnswer } from './model'
import { movesByPlate } from './yourmove'

const NOW = Date.parse('2030-06-10T17:18:00Z')
const build = (gh: GqlAnswer) => buildDeck({ now: NOW, today: '2030-06-10', ctx: { repos: REPOS }, gh, ghAt: NOW, errors: [], me: ME, people: { 'robin-example': 'Robin' } })
const deck = build(ghMonday)
const d = deck.d
const texts = (m: { why: { kind: string }[] }) => m.why.flatMap((b) => (b.kind === 'text' ? [(b as unknown as { text: string }).text] : []))

test('Your move: the merges, then the gated ship; every button opens the PR', () => {
  assert.deepEqual(
    d.moves.map((m) => [m.kind, m.verb, m.button, m.id.split('/').slice(-3).join('/')]),
    [
      ['merge', 'Merge', 'Open PR', 'kites/pull/289'],
      ['merge', 'Merge', 'Open PR', 'infra/pull/76'],
      ['gated', 'Ship', 'Open PR', 'deploys/pull/53']
    ]
  )
  for (const m of d.moves) assert.equal(m.action.kind, 'open', 'the deck never merges')
})

test('a merge row: approved by Robin at 3:50, every check green, GitHub says clean', () => {
  const m = d.moves.find((x) => x.id === `merge:${prUrl('kites#289')}`)!
  assert.equal(m.what, '"Pick the scan moment for packing tags"')
  const pill = m.why.find((b) => b.kind === 'pr')!
  assert.deepEqual(pill, { kind: 'pr', ref: 'kites #289', url: prUrl('kites#289'), ck: 'g', rv: 'Robin approved 3:50', rvTone: 'ok' })
  assert.ok(texts(m).some((t) => /^\d+\/\d+ checks · clean$/.test(t)))
  assert.deepEqual(m.action, { kind: 'open', url: prUrl('kites#289') })
  const pr = deck.prs.find((p) => p.url === prUrl('kites#289'))!
  assert.equal(m.at, Date.parse(pr.approvals.at(-1)!.at), 'the age runs from the approval')
})

test('deploys #53 is approved and green but its base is merge-gated: Ship, Open PR, and why', () => {
  const m = d.moves.find((x) => x.kind === 'gated')!
  assert.match(m.what, /winder \(production\)/)
  assert.ok(texts(m).includes('base production · merge gated'))
  assert.deepEqual(m.action, { kind: 'open', url: prUrl('deploys#53') })
})

test('no rows for drafts or PRs already with a reviewer; a ready PR nobody was asked to review gets one', () => {
  const ids = d.moves.map((m) => m.id)
  assert.ok(!ids.some((id) => /kites\/pull\/(281|187|189)$/.test(id)), 'drafts on Monday')
  assert.ok(!ids.some((id) => /kites\/pull\/(290|295)$/.test(id)), 'Robin was asked')
  const small = build(ghSmall).d.moves
  assert.deepEqual(small.map((m) => m.id), [`review:${prUrl('kites#189')}`, `review:${prUrl('kites#187')}`])
  assert.equal(small[0].verb, 'Request review')
})

test('a failing check makes a Fix row', () => {
  const nodes = (ghSmall.data!.open!.nodes as { number: number }[]).map((n) =>
    n.number === 187 ? { ...n, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [{ __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'FAILURE' }] } } } }] } } : n
  )
  const moves = build({ data: { ...ghSmall.data, open: { nodes } } } as GqlAnswer).d.moves
  const fix = moves.find((m) => m.kind === 'fix')!
  assert.equal(fix.what, 'failing checks on "Reflectors, the catalog entry"')
})

test('movesByPlate counts each plate\'s rows for the rail badge', () => {
  const counts = movesByPlate(d.moves)
  assert.equal(Object.values(counts).reduce((n, x) => n + x, 0), 3)
})
