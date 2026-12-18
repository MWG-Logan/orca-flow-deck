// What the deck draws from GitHub alone: your open PRs (fixtures/github.ts) and a Pocock flow
// (fixtures/flow.ts). Pinned before firstmate and Jira came out, so the cut keeps exactly this.
import { assert, test } from 'orca/testing'
import { freshView, renderDeck } from './deck-html'
import { parseFlow } from './flow'
import { raw } from './fixtures/flow'
import { ghSmall, ME, REPOS } from './fixtures/github'
import { buildDeck } from './model'

const NOW = Date.parse('2030-06-10T09:00:00Z')
const deck = buildDeck({ now: NOW, today: '2030-06-10', ctx: { repos: REPOS }, gh: ghSmall, ghAt: NOW, errors: [], me: ME, flows: [parseFlow(raw)], flowAt: NOW })
const d = deck.d
const pr = (ref: string) => `pr:https://github.com/example-kites/${ref.replace('#', '/pull/')}`

test('Your move: review asks for your PRs, then the flow moves', () => {
  assert.deepEqual(d.moves.map((m) => m.id), [
    'review:https://github.com/example-kites/kites/pull/189',
    'review:https://github.com/example-kites/kites/pull/187',
    'flow-close:flow:example-kites/kites#100',
    'flow-triage:example-kites/kites',
    'flow-human:example-kites/kites'
  ])
})

test('the rail: one plate per PR or stack, and one per spec plus the backlog', () => {
  assert.deepEqual(Object.fromEntries(d.rail.map((g) => [g.id, g.rows.map((r) => r.id)])), {
    you: [pr('kites#189'), pr('kites#187'), 'flow:example-kites/kites#100', 'flow:example-kites/kites'],
    running: [],
    others: [pr('kites#281'), pr('deploys#48'), pr('infra#71'), 'flow:example-kites/kites#110'],
    stale: [pr('kites#249'), pr('kites#132')]
  })
  assert.deepEqual(d.counts, { you: 5, running: 0, others: 4, stale: 2, today: 0, plates: 10, youPlates: 4 })
})

test('every plate has a page, and every page draws', () => {
  assert.equal(Object.keys(d.pages).length, 10)
  const home = renderDeck(deck, NOW, freshView())
  assert.match(home, /Reflectors, the packing slip/)
  for (const id of Object.keys(d.pages)) {
    const html = renderDeck(deck, NOW, { ...freshView(), plate: id })
    assert.ok(!/firstmate|jira/i.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), `${id} names neither firstmate nor Jira`)
  }
})
