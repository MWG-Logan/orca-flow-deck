// Your open PRs as plates (plates.ts): one per PR or per stack, on the fourteen made-up PRs of
// fixtures/github.ts (three stacks and a lone PR).
import { assert, test } from 'orca/testing'
import { ghStacks } from './fixtures/github'
import { prsFromGql } from './model'
import { prPlates } from './plates'
import { buildPrView } from './prs'

const plates = prPlates(buildPrView({ prs: prsFromGql(ghStacks).open, people: { 'robin-example': 'Robin' } }))
const plate = (name: RegExp) => plates.find((p) => name.test(p.name))!

test('one plate per stack, bottom first, named for its bottom PR in plain words', () => {
  assert.equal(plates.length, 4)
  const board = plate(/^Forecast board/)
  assert.equal(board.name, 'Forecast board, read side (stack of 5)')
  assert.deepEqual(board.prs.map((p) => p.number), [281, 282, 283, 311, 312])
  assert.equal(board.id, 'pr:https://github.com/example-kites/kites/pull/281')
  assert.equal(plate(/^Storage for the sail photos$/).prs.length, 1, 'a lone PR is a plate of its own')
})

test('every open PR lands on exactly one plate', () => {
  const all = plates.flatMap((p) => p.prs.map((x) => x.number)).sort((a, b) => a - b)
  assert.deepEqual(all, [...new Set(all)])
  assert.equal(all.length, 14)
})

test('a plate\'s next step is its most urgent PR\'s; it waits on nobody while that step is yours', () => {
  const board = plate(/^Forecast board/)
  assert.deepEqual(board.next, { text: 'resolve conflicts with main', owner: 'you', who: 'you', tone: 'danger' })
  assert.deepEqual(board.waitingOn, [])
  assert.equal(board.updatedAt, '2030-06-07T20:14:00Z', 'the newest update in the stack')
})

test('a plate waits on the reviewers its PRs were sent to', () => {
  const asked = prPlates(buildPrView({ prs: prsFromGql(ghStacks).open.map((p) => (p.number === 218 ? { ...p, reviewers: ['robin-example'] } : p)), people: { 'robin-example': 'Robin' } }))
  assert.deepEqual(asked.find((p) => p.prs[0].number === 218)!.waitingOn, ['Robin'])
})
