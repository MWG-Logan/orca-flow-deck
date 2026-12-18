import { assert, test } from 'orca/testing'
import { bytesOf, fitHistory, fitSources, VALUE_BUDGET, VALUE_CAP } from './store'

const events = (n: number, size: number) => Array.from({ length: n }, (_, i) => ({ at: i, text: 'é'.repeat(size) }))

test('oversized history is pruned under the cap by bytes, oldest first, and the original is untouched', () => {
  // 200 events is under any count limit; in two-byte characters they are ~400 KB.
  const history = { backlog: { a: 1 }, events: events(200, 1000) }
  assert.ok(bytesOf(history) > VALUE_CAP)
  const kept = fitHistory(history)
  assert.ok(bytesOf(kept) <= VALUE_BUDGET)
  assert.ok(bytesOf(kept) > VALUE_BUDGET - 3000, 'no more is dropped than needed')
  assert.equal(kept.events.at(-1)!.at, 199)
  assert.equal(kept.events[0].at, 200 - kept.events.length)
  assert.deepEqual(kept.backlog, { a: 1 })
  assert.equal(history.events.length, 200)
})

test('what fits is stored as it is', () => {
  const history = { events: events(3, 10) }
  assert.equal(fitHistory(history), history)
  const sources = { gh: null, ghAt: null }
  assert.equal(fitSources(sources), sources)
})

test('sources: the oldest merges go first, whatever order they came in', () => {
  const merge = (day: number) => ({ mergedAt: `2030-06-${String(day).padStart(2, '0')}T00:00:00Z`, pad: 'x'.repeat(40_000) })
  const one = fitSources({ gh: { data: { open: 'kept', history: { nodes: [merge(3), merge(9), merge(1), merge(7), merge(5), merge(8), merge(2)] } } } })
  assert.deepEqual(one.gh.data.history.nodes.map((n) => n.mergedAt.slice(8, 10)), ['03', '09', '07', '05', '08'])
  assert.equal(one.gh.data.open, 'kept')
})
