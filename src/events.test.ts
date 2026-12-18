// What the worker notices between two GitHub reads (events.ts): the PR snapshot diff, and PR titles
// in plain words.
import { assert, test } from 'orca/testing'
import { diffPrs, plainTitle, snapPrs } from './events'
import { prUrl } from './fixtures/github'
import type { PrCard } from './model'

test('a PR title in plain words: no ticket key, no "feat(scope):" prefix, capitalised', () => {
  assert.equal(plainTitle('KITE-86 chore(stock): newer image'), 'Newer image')
  assert.equal(plainTitle('feat(storefront)!: reflectors, the packing slip'), 'Reflectors, the packing slip')
})

const card = (over: Partial<PrCard>): PrCard => ({ url: prUrl('kites#1'), title: 'KITE-1 feat(x): do the thing', state: 'open', checks: 'pending', review: 'none', reviewers: [], ...over }) as PrCard

test('PR diff: opened, checks green or failing, approved, changes asked, marked ready, queued, closed', () => {
  const u = (n: number) => prUrl(`kites#${n}`)
  const prev = snapPrs([card({ url: u(1) }), card({ url: u(2), state: 'draft' }), card({ url: u(3) }), card({ url: u(4) }), card({ url: u(5) }), card({ url: u(6) })])
  const next = snapPrs([
    card({ url: u(1), checks: 'passing' }),
    card({ url: u(2), state: 'open', checks: 'failing' }),
    card({ url: u(3), review: 'approved' }),
    card({ url: u(4), review: 'changes-requested' }),
    card({ url: u(5), state: 'queued' }),
    card({ url: u(7), title: 'fix: a new one' })
  ])
  assert.deepEqual(diffPrs(null, next, [], 9), [])
  const out = diffPrs(prev, next, [u(9)], 9)
  assert.deepEqual(
    out.map((e) => [e.what, e.ref.split('/').pop(), e.title]),
    [
      ['green', '1', 'Do the thing'],
      ['ready', '2', 'Do the thing'],
      ['failing', '2', 'Do the thing'],
      ['approved', '3', 'Do the thing'],
      ['changes', '4', 'Do the thing'],
      ['queued', '5', 'Do the thing'],
      ['closed', '6', 'Do the thing'],
      ['opened', '7', 'A new one']
    ]
  )
  // A PR that left the open list because it merged is the merge event's, not "closed".
  assert.ok(!diffPrs(prev, snapPrs([]), [u(1)], 9).some((e) => e.ref === u(1)))
})
