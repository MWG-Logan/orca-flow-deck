// What the deck draws from your PRs, and the page it renders, on one made-up Monday at 5:18 PM
// (fixtures/github.ts ghMonday). The flow's plates are covered in flowview.test.ts.
import { assert, test } from 'orca/testing'
import { DECK_CSS, freshView, renderDeck } from './deck-html'
import { age, ago, reviewMenu, shortChip } from './d-html'
import { plateColor, railMove, repoOfPlate, workdays } from './dview'
import { ghMonday, ME, prUrl, REPOS } from './fixtures/github'
import { buildDeck, type DeckInput } from './model'

const NOW = Date.parse('2030-06-10T17:18:00Z')
const input: DeckInput = { now: NOW, today: '2030-06-10', ctx: { repos: REPOS }, gh: ghMonday, ghAt: NOW - 60_000, errors: [], me: ME, people: { 'robin-example': 'Robin' } }
const deck = buildDeck(input)
const d = deck.d
const group = (id: string) => d.rail.find((g) => g.id === id)!.rows
const railOf = (h: string) => h.slice(h.indexOf('<aside class="rail">'), h.indexOf('</aside>'))
const namesIn = (rail: string) => [...rail.matchAll(/<span class="nm">([^<]+)<\/span>/g)].map((m) => m[1])

test('rail: yours when Your move has a row, with others while a reviewer has it, stale after 3 quiet days', () => {
  assert.deepEqual(group('you').map((r) => [r.name, r.badge?.text, r.sub]), [
    ['Pick the scan moment for packing tags', '1', 'merge kites #289 · 1h'],
    ['Pin image v2030.0610.2 with the gift-wrap step', '1', 'merge infra #76 · 1h'],
    ['Switch the winder (production) to the new spool planner', '1', 'ship deploys #53 · 1h']
  ])
  assert.deepEqual(group('others').map((r) => [r.name, r.badge?.text ?? null, r.sub]), [
    ['Shop mailbox domains (stack of 2)', 'Robin', '2 PRs in review · 52m'],
    ['Forecast board, read side (stack of 5)', null, 'mark ready for review']
  ])
  assert.deepEqual(group('stale').map((r) => [r.name, r.badge?.text]), [['Reflectors, the catalog entry (stack of 3)', '5d quiet']])
  assert.deepEqual(group('running'), [])
  assert.deepEqual(d.counts, { you: 3, running: 0, others: 2, stale: 1, today: 9, plates: 6, youPlates: 3 })
})

test('a wait 3+ working days old shows its age as a late badge', () => {
  assert.equal(workdays('2030-06-05', '2030-06-10'), 3, 'Thu, Fri, Mon')
  const late = buildDeck({ ...input, now: Date.parse('2030-06-14T12:00:00Z'), today: '2030-06-14' }).d
  assert.deepEqual(late.rail.flatMap((g) => g.rows).find((r) => /^Shop mailbox/.test(r.name))!.badge, { text: '4d', tone: 'late' })
})

test('helpers: ages, colours, chip names, rail lines', () => {
  assert.equal(age(70 * 60_000), '1h10m')
  assert.equal(age(6 * 86_400_000), '6d')
  assert.equal(ago(NOW - 10_000, NOW), '10s ago')
  assert.equal(plateColor('x'), plateColor('x'))
  assert.equal(shortChip('Packing tags "Scan on"'), 'Packing tags')
  assert.equal(shortChip('Shop contacts and mailbox accounts'), 'Shop contacts and mailbox…')
  const merge = d.moves.find((m) => m.kind === 'merge')!
  assert.equal(railMove(merge, NOW), 'merge kites #289 · 1h')
})

// --- the page ---------------------------------------------------------------------------------

test('home: header, rail, Your move with one button each, Activity; no dock, composer or agents', () => {
  const html = renderDeck(deck, NOW, freshView())
  assert.match(html, /<div class="brand">Flow Deck<small>6 plates · GitHub 1m ago<\/small>/)
  assert.match(html, /<span class="stat you"><b>3<\/b> your move<\/span>/)
  assert.equal((html.match(/class="ny"/g) ?? []).length, 3)
  assert.match(html, new RegExp(`<button type="button" class="btn primary" data-url="${prUrl('kites#289')}">Open PR</button>`))
  assert.match(html, /<button type="button" class="f on" data-feed="all">All <i>\d+<\/i><\/button>/)
  assert.match(html, /☐ show quiet lines/)
  assert.match(html, /<div class="D">/)
  assert.match(DECK_CSS, /\.D\{display:grid;grid-template-columns:280px 1fr;/)
  for (const gone of ['data-dock', 'data-verb', 'data-chat-send', 'data-act="focus"', 'data-nudge', '<h2>Running now</h2>', '<h2>Coming up</h2>', '<h2>Nudge</h2>']) assert.ok(!html.includes(gone), gone)
})

test('a source the settings leave off is not named; with nothing set up the deck says where to start', () => {
  const flowOnly = renderDeck(buildDeck({ ...input, gh: null, on: { github: false } }), NOW, freshView())
  assert.match(flowOnly, /<small>0 plates<\/small>/)
  const none = renderDeck(buildDeck({ ...input, gh: null, on: { github: false, flow: false } }), NOW, freshView())
  assert.match(none, /Nothing is set up yet, and nothing was found: gh is not signed in/)
})

test('rail filters and search narrow the rail', () => {
  const stale = railOf(renderDeck(deck, NOW, { ...freshView(), rail: 'stale' }))
  assert.deepEqual(namesIn(stale), ['Reflectors, the catalog entry (stack of 3)'])
  const found = railOf(renderDeck(deck, NOW, { ...freshView(), q: 'winder' }))
  assert.deepEqual(namesIn(found), ['Switch the winder (production) to the new spool planner'])
})

test('Activity filters: a kind shows only its lines; quiet lines stay hidden until asked for', () => {
  const mine = renderDeck(deck, NOW, { ...freshView(), feed: 'you', feedMore: true })
  const feed = mine.slice(mine.indexOf('<h2>Activity</h2>'))
  assert.ok((feed.match(/class="ev/g) ?? []).length > 0)
  assert.equal((feed.match(/class="ic me"/g) ?? []).length, (feed.match(/class="ev/g) ?? []).length)
  const quiet = d.activity.filter((e) => e.quiet).length
  const shown = (h: string) => Number(/<h2>Activity<\/h2><span class="count">(\d+)<\/span>/.exec(h)?.[1])
  assert.equal(shown(renderDeck(deck, NOW, { ...freshView(), setup: true })) - shown(renderDeck(deck, NOW, freshView())), quiet)
})

test('a PR plate opens as a page: back, who has it, its stack as the path to done, its activity', () => {
  const id = Object.values(d.pages).find((p) => /^Shop mailbox/.test(p.name))!.id
  const html = renderDeck(deck, NOW, { ...freshView(), plate: id })
  assert.match(html, /<button type="button" class="bk" data-home>‹ Home<\/button><span>\/<\/span><b>Shop mailbox domains \(stack of 2\)<\/b>/)
  assert.ok(!html.includes('<h2>Your move</h2>'), 'Home is replaced, not pushed down')
  assert.match(html, /<div class="nextbox other" style="align-self:start"><div class="k">Who has it<\/div><div class="w">With Robin: review<\/div><\/div>/)
  assert.match(html, /the PRs of the stack, bottom first/)
  assert.match(html, /<div class="rung cur">[\s\S]*?<span class="key">kites #290<\/span><span class="st rev">review · Robin<\/span>/)
  assert.match(html, /<div class="sub">pat\/mailbox-domains-labels → pat\/mailbox-domains · on #290<\/div>/)
  assert.match(html, /<h2>Activity here<\/h2><span class="count">1<\/span>/)
  assert.match(html, /class="rp sel" data-plate-open="[^"]+"/)
})

test('a PR plate with a move puts its button in the hero', () => {
  const id = Object.values(d.pages).find((p) => /^Pick the scan moment/.test(p.name))!.id
  const html = renderDeck(deck, NOW, { ...freshView(), plate: id })
  assert.match(html, /<div class="nextbox" style="align-self:start"><div class="k">Your move<\/div><div class="w">Merge &quot;Pick the scan moment for packing tags&quot;<\/div>/)
  assert.match(html, /<div class="rung cur">[\s\S]*?<span class="st done">merge<\/span><\/span><span class="chip you">you<\/span>/)
})

test('plates with the same name get their repository after it, on the rail, the page and in Your move', () => {
  const gh = JSON.parse(JSON.stringify(ghMonday))
  for (const n of gh.data.open.nodes) if (n.url === prUrl('kites#289') || n.url === prUrl('infra#76')) n.title = 'chore: set up triage and domain docs'
  const twin = buildDeck({ ...input, gh }).d
  const names = twin.rail.flatMap((g) => g.rows).map((r) => r.name).filter((n) => n.startsWith('Set up triage'))
  assert.deepEqual(names.sort(), ['Set up triage and domain docs · infra', 'Set up triage and domain docs · kites'])
  const id = `pr:${prUrl('infra#76')}`
  assert.equal(twin.pages[id].name, 'Set up triage and domain docs · infra')
  const move = twin.moves.find((m) => m.plateId === id)!
  assert.equal(move.plate, 'Set up triage and domain docs · infra')
  assert.ok(move.why.every((w) => w.kind !== 'plate' || w.name.endsWith(' · infra')))
  assert.ok(!d.rail.flatMap((g) => g.rows).some((r) => r.name.includes(' · ')), 'a name nobody shares stays as it is')
})

test('the repository of a plate, from its id', () => {
  assert.equal(repoOfPlate(`pr:${prUrl('infra#76')}`), 'example-kites/infra')
  assert.equal(repoOfPlate('flow:example-kites/kites#100'), 'example-kites/kites')
  assert.equal(repoOfPlate('flow:example-kites/kites'), 'example-kites/kites')
  assert.equal(repoOfPlate('other'), null)
})

test('a Request review row gets a ▾ menu: Copilot at Adaptive effort, or an agent picked from Orca\'s list', () => {
  const merge = d.moves.find((m) => m.kind === 'merge')!
  const url = prUrl('kites#289')
  const review = { ...merge, id: `review:${url}`, kind: 'review' as const, verb: 'Request review', action: { kind: 'open' as const, url } }
  const withReview = { ...deck, d: { ...d, moves: [review, merge] } }

  const closed = renderDeck(withReview, NOW, freshView())
  assert.equal((closed.match(/data-revmenu=/g) ?? []).length, 1, 'only the review row has the menu')
  assert.match(closed, /aria-expanded="false"/)
  assert.equal(closed.includes('data-copilot='), false)

  const asking = renderDeck(withReview, NOW, { ...freshView(), menu: review.id })
  assert.match(asking, new RegExp(`data-copilot="${url}">Request Copilot review \\(Adaptive\\)</button>`))
  assert.match(asking, /Listing Orca's agents…/)

  const agents = [{ id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }]
  const picked = reviewMenu(review, { ...freshView(), agents, agent: 'codex' })
  assert.match(picked, /<option value="claude">Claude<\/option><option value="codex" selected>Codex<\/option>/)
  assert.match(picked, new RegExp(`data-agentreview="${url}">Start agent review</button>`))
  assert.match(reviewMenu(review, { ...freshView(), agents }), /<option value="claude" selected>/, 'the first listed until one is picked')
  assert.match(reviewMenu(review, { ...freshView(), agents: [], agentsNote: 'orca: no runtime' }), /orca: no runtime/)
})
