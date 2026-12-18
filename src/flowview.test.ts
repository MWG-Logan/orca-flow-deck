// The Pocock flow on the page: spec plates and a backlog plate in the rail, a spec's page with its
// tickets as the path to done, and Your move for what only you can do. Built from the made-up flow
// (fixtures/flow.ts) through buildDeck, then drawn, as Orca would.
import { assert, test } from 'orca/testing'
import { freshView, renderDeck } from './deck-html'
import { parseFlow } from './flow'
import { backlogPlateId, BACKLOG_RUNGS, flowMoves, specPlateId } from './flowview'
import { issue, pull, raw, REPO } from './fixtures/flow'
import { buildDeck, statusText, type DeckInput } from './model'

const NOW = Date.parse('2030-06-10T09:00:00Z')
const base: DeckInput = { now: NOW, today: '2030-06-10', ctx: { repos: [] }, gh: null, ghAt: null, errors: [] }
const flow = parseFlow(raw)
const deck = buildDeck({ ...base, flows: [flow], flowAt: NOW - 60_000, on: { flow: true } })
const d = deck.d
const SPEC = specPlateId(REPO, 100)
const NESTED = specPlateId(REPO, 110)
const BACKLOG = backlogPlateId(REPO)

test('Your move: close the landed blocker, triage, and pick up a human ticket', () => {
  const moves = flowMoves(flow)
  assert.deepEqual(moves.map((m) => `${m.verb} ${m.what}`), ['Close 1 landed ticket GitHub still counts as a blocker', 'Triage 1 new issue in kites', 'Pick up 1 ticket ready for a human'])
  const close = moves[0]
  assert.equal(close.plateId, SPEC)
  assert.deepEqual(close.action, { kind: 'copy', text: `gh issue close 101 -R ${REPO} --comment "Landed; closing so the tickets it blocks show as ready."` })
  assert.match(JSON.stringify(close.why), /#101: closing frees 1 ticket on GitHub/)
  assert.deepEqual(moves[1].action, { kind: 'open', url: `https://github.com/${REPO}/issues?q=${encodeURIComponent('is:open label:"needs-triage"')}` })
  assert.equal(moves[2].plateId, BACKLOG)
  assert.deepEqual(d.moves.map((m) => m.id), moves.map((m) => m.id), 'the deck carries them')
})

test('Close copies one gh command per ticket, with no text from GitHub in it', () => {
  // #104's PR merges too, and #103 waits on it as well as on #102.
  const t103 = issue(103, { parent: 100, labels: ['ready-for-agent'], blockedBy: [[102, 'OPEN'], [104, 'OPEN']] })
  const swap = (i: typeof t103) => (i.number === 103 ? t103 : i)
  const two = parseFlow({
    ...raw,
    issues: raw.issues.map(swap),
    subIssues: { ...raw.subIssues, 100: raw.subIssues[100].map(swap) },
    pulls: raw.pulls.map((p) => (p.number === 202 ? pull(202, { title: 'feat(push): push sender', head: 'feat/104-push-sender', merged: true }) : p))
  })
  const close = flowMoves(two).find((m) => m.verb === 'Close' && m.plateId === SPEC)!
  assert.equal(close.what, '2 landed tickets GitHub still counts as blockers')
  assert.deepEqual((close.action as { text: string }).text.split('\n').map((l) => l.split(' -R ')[0]), ['gh issue close 101', 'gh issue close 104'])
})

test('a spec whose tickets have all landed, with a draft integration PR, is ready to ship', () => {
  const shipped = parseFlow({ ...raw, pulls: [...raw.pulls, pull(204, { title: 'feat: the map', head: 'feat/map', base: 'dev', draft: true, body: 'Closes #110' })] })
  const ship = flowMoves(shipped).find((m) => m.verb === 'Ship')!
  assert.equal(ship.plateId, NESTED)
  assert.equal(ship.what, 'mark #204 ready: every ticket has landed')
  assert.deepEqual(ship.action, { kind: 'open', url: `https://github.com/${REPO}/pull/204` })
})

test('the rail: plates with a move sit under Your move, with the count as a badge', () => {
  const you = d.rail.find((g) => g.id === 'you')!.rows
  assert.deepEqual(you.map((r) => r.id).sort(), [BACKLOG, SPEC].sort())
  const spec = you.find((r) => r.id === SPEC)!
  assert.equal(spec.name, 'Wind alerts 2.0', '"Spec:" is dropped')
  assert.deepEqual(spec.badge, { text: '1', tone: 'you' })
  assert.equal(spec.sub, '3/7 landed · 1 ready · 1 blocked')
  assert.deepEqual(d.rail.find((g) => g.id === 'others')!.rows.map((r) => r.id), [NESTED], 'nothing for you, nothing in a PR')
  assert.equal(d.counts.plates, 3)
  assert.equal(d.counts.youPlates, 2)
  assert.equal(d.counts.you, 3)
  assert.ok(d.colors[SPEC])
  assert.deepEqual(d.sources.flow, { on: true, at: NOW - 60_000, ok: true })
})

test('a spec page: tickets in blocking order, each with its status, and where the spec stands', () => {
  const p = d.pages[SPEC]
  assert.deepEqual(p.flow, { repo: REPO, kind: 'spec' })
  assert.equal(p.summary, '3 of 7 tickets landed or done, 1 in PRs, 1 ready, 1 in triage, 1 blocked. Integration: #200, feat/2.0 → dev (draft).')
  const l = p.ladder!
  assert.deepEqual(l.epic, { key: '#100', summary: 'Spec: Wind alerts 2.0', status: 'open', cat: 'prog', url: `https://github.com/${REPO}/issues/100` })
  assert.deepEqual(l.progress, { done: 3, rev: 1, prog: 1, todo: 2, total: 7 })
  assert.deepEqual(
    l.rungs.map((r) => `${r.id} ${r.chips[0].status} ${r.state}${r.sub ? ` | ${r.sub}` : ''}`),
    [
      '#101 landed dn | landed in #201; still open on GitHub',
      '#104 in PR cur | in #202',
      '#105 triage fut | waiting for information (needs-info)',
      '#106 done dn',
      '#110 landed dn | every ticket under it has landed; still open on GitHub',
      '#102 ready fut | ready for an agent',
      '#103 blocked fut | waits on #102'
    ]
  )
  assert.equal(p.move?.verb, 'Close')
})

test('the backlog page lists ready tickets first, and stops at a limit', () => {
  const p = d.pages[BACKLOG]
  assert.deepEqual(p.ladder!.rungs.map((r) => `${r.id} ${r.chips[0].status}`), ['#120 ready', '#121 triage'])
  assert.equal(p.ladder!.epic, null)
  const many = parseFlow({ ...raw, issues: [...raw.issues, ...Array.from({ length: 70 }, (_, i) => issue(300 + i, { labels: ['ready-for-agent'] }))] })
  const big = buildDeck({ ...base, flows: [many] }).d.pages[BACKLOG]
  assert.equal(big.ladder!.rungs.length, BACKLOG_RUNGS)
  assert.match(big.summary, /72 open tickets outside any spec, 71 ready, 1 in triage\. The first 60 are listed\./)
})

test('drawn: the rail and moves on Home, and a spec page without firstmate\'s buttons', () => {
  const home = renderDeck(deck, NOW, freshView())
  assert.match(home, /Wind alerts 2\.0/)
  assert.match(home, /kites backlog/)
  assert.match(home, /Copy close/)
  assert.match(home, /live: .*flow/)
  const page = renderDeck(deck, NOW, { ...freshView(), plate: SPEC })
  assert.match(page, /tickets in blocking order/)
  assert.match(page, /3 of 7 tickets landed or done · 1 in PRs · 1 ready · 2 blocked or in triage/)
  assert.match(page, /<span class="key">#103<\/span><span class="st todo">blocked<\/span>/)
  assert.ok(!/Ask firstmate|data-verb="snooze"|Jira children/.test(page))
  assert.ok(!/class="pipe ph"/.test(page), 'no PR step header for ticket rungs')
})

test('a merged-PR walk that stopped early says how far back it read', () => {
  const short = parseFlow({ ...raw, mergedComplete: false })
  assert.equal(short.mergedSince, Date.parse('2030-06-09T12:00:00Z'))
  assert.match(buildDeck({ ...base, flows: [short] }).d.pages[SPEC].summary, /Merged PRs were read back to 2030-06-09; a ticket that landed before then shows as not landed\./)
  assert.equal(flow.mergedSince, null, 'nothing said when every merged PR was read')
})

test('the status bar counts flow plates and moves', () => {
  assert.equal(statusText(deck).text, 'deck: 3 need you · 0 running')
  assert.match(statusText(deck).tooltip, /^3 plates/)
})

test('no flows: the view is untouched and the flow source is off', () => {
  const plain = buildDeck(base)
  assert.equal(plain.d.counts.plates, 0)
  assert.deepEqual(plain.d.sources.flow, { on: false, at: null, ok: false })
  assert.ok(!/live: .*flow/.test(renderDeck(plain, NOW, freshView())))
})
