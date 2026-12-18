// The Activity feed from your PRs (fixtures/github.ts ghMonday): merges, approvals in one line per
// sitting, the reviews you asked for, and the changes the worker noticed; then groups and sparklines.
import { assert, test } from 'orca/testing'
import { buildActivity, groupOf, sparklines } from './activity'
import { ghMonday, ME, prUrl, REPOS } from './fixtures/github'
import { buildDeck } from './model'

const NOW = Date.parse('2030-06-10T17:18:00Z')
const d = buildDeck({ now: NOW, today: '2030-06-10', ctx: { repos: REPOS }, gh: ghMonday, ghAt: NOW, errors: [], me: ME, people: { 'robin-example': 'Robin', 'sam-example': 'Sam' } }).d

test('the Monday feed: approvals in one line, your review requests, merges', () => {
  const robin = d.activity.find((e) => e.lead === 'Robin approved three PRs:')!
  assert.equal(robin.span, 3, 'one line over three plates')
  assert.equal(robin.cat, 'pr')
  const asked = d.activity.find((e) => e.lead === 'You asked Robin to review' && /both/.test(e.text))!
  assert.match(asked.text, /\(#290 and #295\)$/)
  assert.equal(asked.cat, 'you')
  const merged = d.activity.find((e) => e.lead === 'Merged:' && /Gust safety/.test(e.text))!
  assert.equal(merged.url, prUrl('kites#273'))
  assert.ok(d.activity.some((e) => e.lead === 'Sam approved'))
  assert.ok(!d.activity.some((e) => /infra\/pull\/42/.test(e.url ?? '')), 'merges older than 36 hours are left out')
})

test('what the worker noticed joins the feed on its PR\'s plate; a noticed approval is quiet', () => {
  const url = prUrl('kites#290')
  const at = NOW - 600_000
  const home = { [url]: { id: 'pr:x', name: 'Mailbox domains' } }
  const out = buildActivity({
    now: NOW,
    stored: [
      { id: 'failing:1', at, kind: 'pr', what: 'failing', ref: url, title: 'Shop mailbox domains' },
      { id: 'approved:1', at, kind: 'pr', what: 'approved', ref: url, title: 'Shop mailbox domains' }
    ],
    merged: [],
    open: [],
    repos: ['kites'],
    people: {},
    me: ME,
    plateOfPr: home
  })
  const failing = out.find((e) => e.id === 'failing:1')!
  assert.deepEqual([failing.lead, failing.cat, failing.needs, failing.plate], ['Checks failing:', 'needs', true, 'Mailbox domains'])
  assert.equal(out.find((e) => e.id === 'approved:1')!.quiet, true)
})

test('groupOf and sparklines', () => {
  const at = (h: number, m = 0) => new Date(2030, 5, 10, h, m).getTime()
  const now = at(17, 18)
  assert.equal(groupOf(at(16, 40), now), 'Last hour')
  assert.equal(groupOf(at(14, 0), now), 'This afternoon')
  assert.equal(groupOf(at(9, 0), now), 'This morning')
  assert.equal(groupOf(new Date(2030, 5, 9, 20).getTime(), now), 'Yesterday')
  const s = sparklines([{ at: now - 1, plateId: 'a' }, { at: now - 2, plateId: 'a' }, { at: now - 3_600_000 * 2.5, plateId: 'a' }, { at: now - 3_600_000 * 40, plateId: 'a' }], now)
  assert.equal(s.a.length, 36)
  assert.equal(s.a[35], 2, 'two events in the last hour')
  assert.equal(s.a[33], 1)
  assert.equal(s.a.reduce((n, x) => n + x, 0), 3, 'older than 36 hours is left out')
})
