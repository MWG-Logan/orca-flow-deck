// The worker on a mock Orca host with stand-ins for gh and the clipboard: what it reads, when, what
// it stores, and what each setting turns on. Everything it reads is made up (src/fixtures).
import { readFileSync } from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { raw as flowRaw } from './fixtures/flow'
import { ghSmall, prUrl } from './fixtures/github'
import { specPlateId } from './flowview'
import { agentsFrom, createActivate, deactivate, DEFAULTS, resolveSettings, reviewPrompt, REVIEW_PROMPT, sourcesOn, toolEnv, type Deps } from './worker'

/** Everything on. */
const SETTINGS = {
  githubAuthor: 'pat-example',
  repos: 'example-kites/kites\nexample-kites/infra\nexample-kites/deploys\nexample-kites/patterns',
  people: 'robin-example=Robin\nsam-example=Sam'
}
const ghAnswer = () => JSON.parse(JSON.stringify(ghSmall))

type Rig = { deps: Deps; calls: string[]; copied: string[] }

function rig(overrides: Partial<Deps> = {}): Rig {
  const calls: string[] = []
  const copied: string[] = []
  const deps: Deps = {
    ghGraphql: async (gh, query, vars) => {
      calls.push(`gh ${gh} ${vars.open}`)
      assert.match(query, /search\(query:\$open/)
      return ghAnswer()
    },
    copy: async (t) => {
      copied.push(t)
    },
    // By default nothing is found: gh is not signed in and no checkout has a remote.
    ghLogin: async () => {
      throw new Error('not signed in')
    },
    gitRemotes: async () => '',
    isFile: async () => false,
    ghRun: async () => {
      throw new Error('gh run not expected')
    },
    orcaAgents: async () => [],
    now: () => 1_000,
    today: () => '2030-06-07',
    debounceMs: 1,
    ...overrides
  }
  return { deps, calls, copied }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
const hostWithStatusBar = (settings: Record<string, unknown> = {}) => mockHost({ results: { 'statusBar.update': { ok: true } }, settings: { ...SETTINGS, ...settings } as never })

test('builds the deck from one gh call, caches it, posts it and sets the status bar', async () => {
  const r = rig()
  const host = hostWithStatusBar()
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', {})
  assert.equal(deck.version, 8)
  assert.equal(deck.prs.length, 7)
  assert.deepEqual(deck.errors, [])
  assert.equal(r.calls.filter((c) => c.startsWith('gh ')).length, 1)
  assert.ok(r.calls.some((c) => c.startsWith('gh gh is:pr is:open author:pat-example repo:example-kites/kites')))
  assert.equal((host.data().storage.deck as { builtAt: number }).builtAt, 1_000)
  assert.ok(worker.posts.some((p) => p.event === 'deck.changed'))
  const status = host.callsOf('statusBar.update').at(-1) as { text: string; tone: string }
  assert.equal(status.text, `deck: ${deck.d.moves.length} need you · 0 running`)
  // Cached: another get runs nothing.
  const before = r.calls.length
  await worker.request('deck.get', {})
  assert.equal(r.calls.length, before)
  await worker.deactivate()
})

test('a manual refresh reads GitHub again', async () => {
  const r = rig()
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  await worker.request('deck.get', {})
  await settle()
  const ghs = r.calls.filter((c) => c.startsWith('gh ')).length
  const result = await worker.command('flow-deck.refresh')
  assert.match(String(result), /^deck refreshed: \d+ plates, \d+ need you$/)
  assert.equal(r.calls.filter((c) => c.startsWith('gh ')).length, ghs + 1)
  await worker.deactivate()
})

test('a failing read keeps the last good data and names the error', async () => {
  let fail = false
  const r = rig({
    ghGraphql: async () => {
      if (fail) throw new Error('gh: HTTP 502')
      return ghAnswer()
    }
  })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  assert.equal((await worker.request('deck.get', { refresh: true })).prs.length, 7)
  await settle()
  fail = true
  const second = await worker.request('deck.get', { refresh: true })
  assert.equal(second.prs.length, 7, 'stale PRs stay on the deck')
  assert.deepEqual(second.errors.map((e) => e.source), ['github'])
  assert.equal(second.d.sources.github.ok, false)
  await worker.deactivate()
})

test('settings: the author loses its @, repos may be comma-separated, people give names', async () => {
  const r = rig()
  const host = mockHost({ results: { 'statusBar.update': { ok: true } }, settings: { githubAuthor: '@someone', repos: 'example-kites/kites, example-kites/infra', people: 'robin-example=Robin' } })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', { refresh: true })
  assert.ok(r.calls.some((c) => c.endsWith('is:pr is:open author:someone repo:example-kites/kites repo:example-kites/infra')))
  assert.ok(deck.d.rail.flatMap((g) => g.rows).some((row) => row.badge?.text === 'Robin'), 'a reviewer by name')
  await worker.deactivate()
})

test('the one action: Copy puts the text on the clipboard; anything else is refused', async () => {
  const r = rig()
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  assert.deepEqual(await worker.request('deck.act', { kind: 'copy', text: 'gh issue close 101 -R o/r' }), { ok: true, message: 'Copied' })
  assert.deepEqual(r.copied, ['gh issue close 101 -R o/r'])
  assert.deepEqual(await worker.request('deck.act', { kind: 'chat', text: 'hi' } as never), { ok: false, message: 'Unknown action' })
  const broken = await mountWorker({ default: createActivate(rig({ copy: async () => { throw new Error('no clip') } }).deps), deactivate }, { host: hostWithStatusBar() })
  assert.deepEqual(await broken.request('deck.act', { kind: 'copy', text: 'x' }), { ok: false, message: 'Copy failed: no clip' })
  await broken.deactivate()
  await worker.deactivate()
})

test('the changes seen between two reads join Activity', async () => {
  let answer = ghAnswer()
  let now = Date.parse('2030-06-07T20:00:00Z')
  const r = rig({ ghGraphql: async () => answer, now: () => now })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  await worker.request('deck.get', { refresh: true })
  await settle()
  answer = ghAnswer()
  const pr = answer.data.open.nodes.find((n: { number: number }) => n.number === 187)
  pr.commits.nodes[0].commit.statusCheckRollup = { state: 'FAILURE', contexts: { nodes: [{ __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'FAILURE' }] } }
  now += 60_000
  const deck = await worker.request('deck.get', { refresh: true })
  const line = deck.d.activity.find((e) => e.lead === 'Checks failing:')!
  assert.equal(line.url, prUrl('kites#187'))
  assert.equal(line.needs, true)
  await worker.deactivate()
})

test('what an older version stored is left behind: no firstmate sources, no backlog events, no old deck', async () => {
  const host = mockHost({
    results: { 'statusBar.update': { ok: true } },
    settings: SETTINGS as never,
    storage: {
      deck: { version: 7, d: {} },
      sources: { band: { needs: ['old'] }, tracksMd: '# old', gh: ghAnswer(), ghAt: 5 },
      history: { backlog: { a: { s: 'queued', h: null, t: 'x' } }, prs: null, events: [{ id: 'added:a:1', at: 1, kind: 'backlog', what: 'added', ref: 'a', title: 'x' }] }
    } as never
  })
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => (release = resolve))
  const r = rig({ ghGraphql: async () => (await held, ghAnswer()) })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', {})
  assert.equal(deck.version, 8, 'the version 7 deck is not shown')
  assert.equal(deck.prs.length, 7, 'built from the stored GitHub answer, before any read')
  release()
  await settle()
  assert.ok(!('band' in (host.data().storage.sources as object)), 'nothing of firstmate is stored again')
  assert.ok(!(host.data().storage.history as { events: { kind: string }[] }).events.some((e) => e.kind !== 'pr'))
  await worker.deactivate()
})

const CAP = 262_144
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v))

/** A host whose storage refuses what Orca's refuses, and any key in `broken`. */
function cappedHost(broken: string[] = []) {
  const stored: Record<string, unknown> = {}
  const host = mockHost({
    settings: SETTINGS,
    results: {
      'statusBar.update': { ok: true },
      'storage.get': ({ key }: { key: string }) => ({ value: stored[key] ?? null }),
      'storage.delete': ({ key }: { key: string }) => {
        delete stored[key]
        return { ok: true }
      },
      'storage.set': ({ key, value }: { key: string; value: unknown }) => {
        if (broken.includes(key)) throw new Error(`no write for ${key}`)
        if (bytes(value) > CAP) throw new Error(`value exceeds ${CAP} bytes`)
        stored[key] = JSON.parse(JSON.stringify(value))
        return { ok: true }
      }
    }
  })
  return { host, stored }
}

/** The gh answer with a month of merged PRs, each with a long check list: over the cap. */
function bigGh(): unknown {
  const big = ghAnswer()
  const nodes = Array.from({ length: 100 }, (_, i) => ({
    number: 9000 + i,
    title: `KITE-${i} merged`,
    url: prUrl(`kites#${9000 + i}`),
    state: 'MERGED',
    mergedAt: new Date(Date.parse('2030-06-06T00:00:00Z') - i * 3_600_000).toISOString(),
    updatedAt: '2030-06-06T00:00:00Z',
    repository: { nameWithOwner: 'example-kites/kites' },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: Array.from({ length: 40 }, (_, c) => ({ __typename: 'CheckRun', name: `check number ${c}`, status: 'COMPLETED', conclusion: 'SUCCESS' })) } } } }] }
  }))
  big.data.history = { nodes }
  return big
}

test('sources over the storage cap: the deck still loads, and what is stored fits', async () => {
  const big = bigGh()
  assert.ok(bytes(big) > CAP)
  const { host, stored } = cappedHost()
  const worker = await mountWorker({ default: createActivate(rig({ ghGraphql: async () => big }).deps), deactivate }, { host })
  const deck = await worker.request('deck.get', { refresh: true })
  assert.equal(deck.prs.length, 7)
  const nodes = (stored.sources as { gh: { data: { open: { nodes: unknown[] }; history: { nodes: { number: number }[] } } } }).gh.data
  assert.ok(bytes(stored.sources) < CAP * 0.91)
  assert.ok(nodes.history.nodes.length > 0 && nodes.history.nodes.length < 100)
  assert.equal(nodes.history.nodes[0].number, 9000, 'the newest merges are the ones kept')
  assert.equal(nodes.open.nodes.length, 7, 'open PRs are never trimmed for history')
  await worker.deactivate()
})

test('a failing write does not stop the refresh', async () => {
  for (const key of ['sources', 'history', 'deck']) {
    const { host } = cappedHost([key])
    const worker = await mountWorker({ default: createActivate(rig().deps), deactivate }, { host })
    const deck = await worker.request('deck.get', { refresh: true })
    assert.equal(deck.prs.length, 7, key)
    assert.ok(worker.posts.some((p) => p.event === 'deck.changed'), key)
    await worker.deactivate()
  }
})

// --- settings: every source is off until it is set up --------------------------------------------

const run = async (settings: Record<string, unknown>, overrides: Partial<Deps> = {}) => {
  const r = rig(overrides)
  const host = mockHost({ results: { 'statusBar.update': { ok: true } }, settings: settings as never })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', { refresh: true })
  await settle()
  return { r, host, worker, deck }
}

test('the manifest declares every setting with the worker\'s own default, and no default names anyone', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { key: string; type: string; default: unknown }[] } }
  assert.deepEqual(Object.fromEntries(manifest.contributes.settings.map((s) => [s.key, s.default])), DEFAULTS)
  assert.deepEqual(sourcesOn(resolveSettings({})), { github: false, flow: false })
})

test('the manifest asks for storage, settings, the workspace list, and creating a workspace with an agent for a review: no terminals', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { capabilities: { kind: string }[] }
  assert.deepEqual(manifest.capabilities.map((c) => c.kind).sort(), ['agent:launch', 'settings:own', 'storage:own', 'workspace:create', 'workspace:read'])
})

// --- what an empty setting stands for (detect.ts) --------------------------------------------------

const PROJECTS = {
  projects: [
    { id: 'p1', name: 'kites', kind: 'git', hostId: 'local', path: '/src/kites' },
    { id: 'p2', name: 'infra', kind: 'git', hostId: 'local', path: '/src/infra' },
    { id: 'p3', name: 'notes', kind: 'folder', hostId: 'local', path: '/src/notes' },
    { id: 'p4', name: 'far', kind: 'git', hostId: 'ssh:box', path: '/srv/far' },
    { id: 'p5', name: 'hidden', kind: 'git', hostId: 'local', path: '/src/hidden', hidden: true },
    { id: 'p6', name: 'elsewhere', kind: 'git', hostId: 'local', path: '/src/elsewhere' }
  ],
  truncated: false
}
const REMOTES: Record<string, string> = {
  '/src/kites': 'remote.origin.url git@github.com:example-kites/kites.git',
  '/src/infra': 'remote.origin.url https://github.com/example-kites/infra.git',
  '/src/far': 'remote.origin.url https://github.com/example-kites/far.git',
  '/src/hidden': 'remote.origin.url https://github.com/example-kites/hidden.git',
  '/src/elsewhere': 'remote.origin.url https://gitlab.com/example-kites/elsewhere.git'
}
const detecting: Partial<Deps> = {
  ghLogin: async () => 'pat-example\n',
  gitRemotes: async (dir) => REMOTES[dir] ?? '',
  isFile: async (path) => /kites[\\/]docs[\\/]agents[\\/]triage-labels\.md$/.test(path)
}

/** The fixture answer as GitHub gives it: only the PRs of the searches' repo: filters. */
const scoped = (vars: Record<string, string>) => {
  const repos = new Set((vars.open.match(/repo:(\S+)/g) ?? []).map((r) => r.slice(5)))
  const answer = ghAnswer()
  for (const key of ['open', 'history']) answer.data[key].nodes = answer.data[key].nodes.filter((n: { repository: { nameWithOwner: string } }) => repos.has(n.repository.nameWithOwner))
  return answer
}

test('nothing set: the login comes from gh, the repositories from Orca\'s local GitHub projects, the flow from those with the Pocock file', async () => {
  const asked: { query: string; vars: Record<string, string> }[] = []
  const r = rig({
    ...detecting,
    ghGraphql: async (gh, query, vars) => {
      asked.push({ query, vars })
      return query.includes('search(query:$open') ? scoped(vars) : flowGh()(gh, query, vars)
    }
  })
  const host = mockHost({ results: { 'statusBar.update': { ok: true }, 'project.list': PROJECTS }, settings: {} })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', { refresh: true })
  const search = asked.find((a) => a.query.includes('search(query:$open'))!
  assert.equal(search.vars.open, 'is:pr is:open author:pat-example repo:example-kites/kites repo:example-kites/infra')
  assert.deepEqual(new Set(deck.prs.map((p) => p.repo)), new Set(['example-kites/kites', 'example-kites/infra']), 'only the detected repositories')
  assert.ok(asked.some((a) => a.vars.owner === 'example-kites' && a.vars.name === 'kites'), 'the flow of kites is read')
  assert.ok(!asked.some((a) => a.vars.name === 'infra'), 'infra has no Pocock file')
  assert.deepEqual([deck.d.sources.github.on, deck.d.sources.flow.on], [true, true])
  await worker.deactivate()
})

test('a filled-in setting wins over what is found, and gh is not asked for a login you gave', async () => {
  let loginAsked = 0
  const searches: string[] = []
  const r = rig({ ...detecting, ghLogin: async () => (loginAsked++, 'pat-example'), ghGraphql: async (gh, query, vars) => (vars.open && searches.push(vars.open), query.includes('search(query:$open') ? ghAnswer() : flowGh()(gh, query, vars)) })
  const host = mockHost({ results: { 'statusBar.update': { ok: true }, 'project.list': PROJECTS }, settings: { githubAuthor: 'robin-example', repos: 'example-kites/deploys' } })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  await worker.request('deck.get', { refresh: true })
  assert.ok(searches.length > 0 && searches.every((q) => q === 'is:pr is:open author:robin-example repo:example-kites/deploys'))
  assert.equal(loginAsked, 0)
  await worker.deactivate()
})

test('without the workspace list (no access, or an older Orca) nothing is found and nothing fails', async () => {
  const { r, worker, deck } = await run({}, { ...detecting })
  assert.deepEqual(r.calls, [], 'a login alone reads nothing')
  assert.deepEqual(deck.errors, [])
  assert.equal(deck.d.sources.github.on, false)
  await worker.deactivate()
})

test('nothing configured: nothing runs, no error, and the deck says what to set', async () => {
  const { r, worker, deck } = await run({})
  assert.deepEqual(r.calls, [])
  assert.deepEqual(deck.errors, [])
  assert.equal(deck.d.counts.plates, 0)
  assert.ok(!Object.values(deck.d.sources).some((s) => s.on))
  await worker.deactivate()
})

test('a login without repos, or repos without a login, leaves GitHub off', async () => {
  for (const key of ['githubAuthor', 'repos'] as const) {
    const { r, worker, deck } = await run({ ...SETTINGS, [key]: '' })
    assert.deepEqual(r.calls, [], key)
    assert.equal(deck.prs.length, 0)
    assert.equal(deck.d.sources.github.on, false)
    await worker.deactivate()
  }
})

test('a source turned off keeps none of what an earlier read stored', async () => {
  const host = hostWithStatusBar()
  const first = await mountWorker({ default: createActivate(rig().deps), deactivate }, { host })
  assert.equal((await first.request('deck.get', { refresh: true })).prs.length, 7)
  await settle()
  await first.deactivate()
  const off = mockHost({ results: { 'statusBar.update': { ok: true } }, storage: JSON.parse(JSON.stringify(host.data().storage)) as never, settings: { ...SETTINGS, githubAuthor: '' } as never })
  const second = await mountWorker({ default: createActivate(rig().deps), deactivate }, { host: off })
  const deck = await second.request('deck.get', { refresh: true })
  assert.deepEqual([deck.prs.length, deck.d.counts.plates], [0, 0])
  await second.deactivate()
})

test('settings: an empty one stands for its default, and ~ is your home folder', () => {
  assert.equal(resolveSettings({}).ghPath, 'gh')
  assert.equal(resolveSettings({ githubAuthor: ' @pat ' }).githubAuthor, 'pat')
  assert.ok(!resolveSettings({ ghPath: '~/bin/gh' }).ghPath.startsWith('~'))
})

/** gh answering the flow's three kinds of query from the made-up flow (fixtures/flow.ts); `bad` fails. */
const flowGh = (bad = 'example-kites/missing') => async (_gh: string, query: string, vars: Record<string, string>) => {
  if (`${vars.owner}/${vars.name}` === bad) return { errors: [{ message: 'Could not resolve to a Repository' }] }
  if (query.includes('issues(first:100')) return { data: { repository: { defaultBranchRef: { name: 'main' }, labelsMd: null, issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: flowRaw.issues } } } }
  if (query.includes('subIssues')) return { data: { repository: Object.fromEntries(Object.entries(flowRaw.subIssues).map(([n, nodes]) => [`s${n}`, { subIssues: { nodes } }])) } }
  return { data: { repository: { open: { nodes: flowRaw.pulls.filter((p) => p.state === 'OPEN') }, merged: { nodes: flowRaw.pulls.filter((p) => p.state === 'MERGED') } } } }
}

test('flow repositories alone: the flow is read through gh and its specs become plates', async () => {
  const asked: string[] = []
  const { deck, worker } = await run({ flowRepos: 'example-kites/kites' }, { ghGraphql: async (gh, query, vars) => (asked.push(query), flowGh()(gh, query, vars)) })
  assert.deepEqual(deck.errors, [])
  assert.ok(deck.d.pages[specPlateId('example-kites/kites', 100)], 'the spec has a page')
  assert.equal(deck.d.counts.plates, 3)
  assert.deepEqual(deck.d.moves.map((m) => m.verb), ['Close', 'Triage', 'Pick up'])
  assert.equal(deck.d.sources.flow.on, true)
  assert.equal(deck.d.sources.github.on, false, 'the PR source stays off without a login')
  assert.ok(!asked.some((q) => q.includes('search(query:$open')), 'no PR search without a login')
  await worker.deactivate()
})

test('a flow repository that fails says so, and the others still show', async () => {
  const { deck, worker } = await run({ flowRepos: 'example-kites/kites, example-kites/missing, not a repo' }, { ghGraphql: flowGh() })
  assert.deepEqual(deck.errors.map((e) => e.source), ['flow example-kites/missing'])
  assert.match(deck.errors[0].message, /Could not resolve/)
  assert.ok(deck.d.pages[specPlateId('example-kites/kites', 100)])
  assert.equal(deck.d.sources.flow.ok, false)
  await worker.deactivate()
})

test('tool PATH: the usual folders first, joined the platform\'s way, in the variable the platform spells', () => {
  assert.equal(toolEnv({}, { PATH: '/usr/bin' }, ['/opt/homebrew/bin'], ':').PATH, '/opt/homebrew/bin:/usr/bin')
  const win = toolEnv({ GH_HOST: 'x' }, { Path: 'C:\\Windows;C:\\Program Files\\GitHub CLI' }, [], ';')
  assert.equal(win.Path, 'C:\\Windows;C:\\Program Files\\GitHub CLI')
  assert.equal(win.PATH, undefined, 'no second PATH beside Path')
  assert.equal(win.GH_HOST, 'x')
  assert.equal(toolEnv({}, {}, ['/bin'], ':').PATH, '/bin')
})

// ---------------------------------------------------------------------------------------------
// The GitHub budget

const withRate = (remaining: number, resetAt = '2099-01-01T00:00:00Z') => ({ ...ghAnswer(), data: { ...ghAnswer().data, rateLimit: { remaining, limit: 5000, resetAt } } })
const ghCalls = (r: Rig) => r.calls.filter((c) => c.startsWith('gh ')).length

test('under a quarter of the hour left: the next refreshes read nothing and say until when', async () => {
  const r = rig({ ghGraphql: async (gh, query, vars) => (r.calls.push(`gh ${gh} ${vars.open}`), withRate(1000)) })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  assert.equal((await worker.request('deck.get', { refresh: true })).prs.length, 7)
  await settle()
  const before = ghCalls(r)
  const deck = await worker.request('deck.get', { refresh: true })
  assert.equal(ghCalls(r), before, 'paused: no GitHub call')
  assert.equal(deck.prs.length, 7, 'the last read stays on the deck')
  const budget = deck.errors.find((e) => e.source === 'github budget')
  assert.match(budget?.message ?? '', /^1000 of 5000 GitHub points left this hour: paused until /)
  await worker.deactivate()
})

test('plenty left: every refresh reads, and nothing is said about the budget', async () => {
  const r = rig({ ghGraphql: async (gh, query, vars) => (r.calls.push(`gh ${gh} ${vars.open}`), withRate(4000)) })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  await worker.request('deck.get', { refresh: true })
  await settle()
  const before = ghCalls(r)
  const deck = await worker.request('deck.get', { refresh: true })
  assert.equal(ghCalls(r), before + 1)
  assert.deepEqual(deck.errors, [])
  await worker.deactivate()
})

test('GitHub refusing for its rate limit: the next refresh waits instead of asking again', async () => {
  let refuse = false
  const r = rig({
    ghGraphql: async (gh, query, vars) => {
      r.calls.push(`gh ${gh} ${vars.open}`)
      if (refuse) throw new Error('gh: API rate limit already exceeded for user ID 1.')
      return ghAnswer()
    }
  })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  await worker.request('deck.get', { refresh: true })
  await settle()
  refuse = true
  const refused = await worker.request('deck.get', { refresh: true })
  assert.deepEqual(refused.errors.map((e) => e.source).sort(), ['github', 'github budget'])
  await settle()
  const before = ghCalls(r)
  const deck = await worker.request('deck.get', { refresh: true })
  assert.equal(ghCalls(r), before, 'backing off: no GitHub call')
  assert.match(deck.errors.find((e) => e.source === 'github budget')!.message, /^GitHub refused for its rate limit: paused until /)
  await worker.deactivate()
})

test('review-thread authors are looked up once, then kept', async () => {
  const lookups: string[] = []
  const threaded = () => {
    const a = ghAnswer()
    a.data.open.nodes[0].reviewThreads = { nodes: [{ id: 'PRRT_one', isResolved: false }, { id: 'PRRT_two', isResolved: false }] }
    return a
  }
  const r = rig({
    ghGraphql: async (gh, query, vars) => {
      if (query.includes('nodes(ids:')) {
        lookups.push(query)
        return { data: { nodes: [{ id: 'PRRT_one', comments: { nodes: [{ author: { __typename: 'Bot', login: 'review-bot' } }] } }, { id: 'PRRT_two', comments: { nodes: [{ author: { __typename: 'User', login: 'robin-example' } }] } }] } }
      }
      r.calls.push(`gh ${gh} ${vars.open}`)
      return threaded()
    }
  })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  const first = await worker.request('deck.get', { refresh: true })
  assert.equal(lookups.length, 1)
  assert.match(lookups[0], /"PRRT_one","PRRT_two"/)
  const card = first.prs.find((p) => p.url === ghAnswer().data.open.nodes[0].url)!
  assert.equal(card.botThreads, 1)
  assert.equal(card.humanThreads, 1)
  await settle()
  await worker.request('deck.get', { refresh: true })
  assert.equal(lookups.length, 1, 'known authors are not asked for again')
  await worker.deactivate()
})

test('a flow repository that has not changed is not read again', async () => {
  let issueAt = '2030-06-07T10:00:00Z'
  const reads: string[] = []
  const probes: string[] = []
  const gh = flowGh()
  const { worker } = await run(
    { flowRepos: 'example-kites/kites' },
    {
      ghGraphql: async (g, query, vars) => {
        if (query.includes('r0: repository(')) {
          probes.push(query)
          return { data: { rateLimit: { remaining: 4000, limit: 5000, resetAt: '2099-01-01T00:00:00Z' }, r0: { defaultBranchRef: { name: 'main' }, labelsMd: null, issues: { nodes: [{ updatedAt: issueAt }] }, pullRequests: { nodes: [{ updatedAt: '2030-06-07T09:00:00Z' }] } } } }
        }
        reads.push(query)
        return gh(g, query, vars)
      }
    }
  )
  const fullRead = reads.length
  assert.ok(fullRead > 0, 'the first refresh reads the flow')
  // Start-up and the first request may both have refreshed; the second found nothing new.
  const probed = probes.length
  const second = await worker.request('deck.get', { refresh: true })
  assert.equal(probes.length, probed + 1)
  assert.equal(reads.length, fullRead, 'unchanged: only the change check ran')
  assert.ok(second.d.pages[specPlateId('example-kites/kites', 100)], 'the kept flow still shows')
  issueAt = '2030-06-07T10:05:00Z'
  await worker.request('deck.get', { refresh: true })
  assert.equal(reads.length, fullRead * 2, 'an issue changed: read again')
  await worker.deactivate()
})

test('a flow read older than half an hour is read again, changed or not', async () => {
  let now = 1_000
  const reads: string[] = []
  const gh = flowGh()
  const probe = { data: { r0: { defaultBranchRef: { name: 'main' }, labelsMd: null, issues: { nodes: [{ updatedAt: '2030-06-07T10:00:00Z' }] }, pullRequests: { nodes: [] } } } }
  const { worker } = await run({ flowRepos: 'example-kites/kites' }, { now: () => now, ghGraphql: async (g, query, vars) => (query.includes('r0: repository(') ? probe : (reads.push(query), gh(g, query, vars))) })
  const fullRead = reads.length
  now += 29 * 60_000
  await worker.request('deck.get', { refresh: true })
  assert.equal(reads.length, fullRead, 'still fresh')
  now += 2 * 60_000
  await worker.request('deck.get', { refresh: true })
  assert.equal(reads.length, fullRead * 2, 'old: read again')
  await worker.deactivate()
})

test('a refusal during the PR read: the flow is not read, and the back-off does not grow on its own', async () => {
  let refuse = false
  let now = 1_000
  const flowReads: string[] = []
  const gh = flowGh()
  const r = rig({
    now: () => now,
    ghGraphql: async (g, query, vars) => {
      if (query.includes('search(query:$open')) {
        r.calls.push(`gh ${g} ${vars.open}`)
        if (refuse) throw new Error('gh: API rate limit already exceeded for user ID 1.')
        return ghAnswer()
      }
      flowReads.push(query)
      return gh(g, query, vars)
    }
  })
  const host = mockHost({ results: { 'statusBar.update': { ok: true } }, settings: { ...SETTINGS, flowRepos: 'example-kites/kites' } as never })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  await worker.request('deck.get', { refresh: true })
  await settle()
  refuse = true
  const before = flowReads.length
  const refused = await worker.request('deck.get', { refresh: true })
  assert.equal(flowReads.length, before, 'paused by the PR read: no flow call, not even the change check')
  assert.ok(refused.d.pages[specPlateId('example-kites/kites', 100)], 'the last flow read still shows')
  assert.ok(!refused.errors.some((e) => e.source.startsWith('flow ')), 'a skipped flow is not an error')
  // The first back-off is 5 minutes: after it, GitHub is asked again.
  refuse = false
  now += 5 * 60_000 + 1
  const resumed = await worker.request('deck.get', { refresh: true })
  assert.ok(!resumed.errors.some((e) => e.source === 'github budget'), 'resumed after exactly one back-off')
  await worker.deactivate()
})

test('a flow read that failed and is then kept unchanged no longer shows its old error', async () => {
  let fail = true
  const gh = flowGh()
  const probe = { data: { r0: { defaultBranchRef: { name: 'main' }, labelsMd: null, issues: { nodes: [{ updatedAt: '2030-06-07T10:00:00Z' }] }, pullRequests: { nodes: [] } } } }
  const { worker } = await run(
    { flowRepos: 'example-kites/kites' },
    {
      ghGraphql: async (g, query, vars) => {
        if (query.includes('r0: repository(')) return probe
        if (fail && query.includes('subIssues')) throw new Error('gh: HTTP 502')
        return gh(g, query, vars)
      }
    }
  )
  fail = false
  const read = await worker.request('deck.get', { refresh: true })
  assert.deepEqual(read.errors, [], 'read again after the failure, and it worked')
  const kept = await worker.request('deck.get', { refresh: true })
  assert.deepEqual(kept.errors, [])
  await worker.deactivate()
})

// --- review actions -------------------------------------------------------------------------------

test('Request Copilot review asks GitHub for an Adaptive-effort Copilot review of that PR, and says why when it cannot', async () => {
  const runs: string[][] = []
  let refuse = false
  const r = rig({
    ghRun: async (gh, args) => {
      runs.push([gh, ...args])
      if (refuse) throw new Error('gh: A Copilot review is already pending (HTTP 409)')
      return '{}'
    }
  })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host: hostWithStatusBar() })
  const deck = await worker.request('deck.get', {})
  const pr = deck.prs[0]
  const out = await worker.request('deck.act', { kind: 'copilotReview', url: pr.url })
  assert.equal(out.ok, true)
  assert.deepEqual(runs, [['gh', 'api', '-X', 'POST', `repos/${pr.repo}/pulls/${pr.number}/copilot-code-review`, '-f', 'review_effort=adaptive']])

  refuse = true
  const again = await worker.request('deck.act', { kind: 'copilotReview', url: pr.url })
  assert.equal(again.ok, false)
  assert.match(again.message, /already pending \(HTTP 409\)/)

  const gone = await worker.request('deck.act', { kind: 'copilotReview', url: 'https://github.com/someone/else/pull/1' })
  assert.equal(gone.ok, false)
  assert.equal(runs.length, 2, 'a PR not on the deck is never asked about')
  await worker.deactivate()
})

test('Start agent review creates a workspace on the PR branch in its Orca project, with the picked agent and the review prompt', async () => {
  const r = rig({
    ...detecting,
    ghGraphql: async (gh, query, vars) => (query.includes('search(query:$open') ? scoped(vars) : flowGh()(gh, query, vars)),
    orcaAgents: async () => [
      { id: 'claude', name: 'Claude', default: true },
      { id: 'codex', name: 'Codex', default: false }
    ]
  })
  const host = mockHost({ results: { 'statusBar.update': { ok: true }, 'project.list': PROJECTS, 'workspace.create': { workspaceId: 'w9' } }, settings: {} })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', { refresh: true })
  const listed = await worker.request('deck.agents')
  assert.deepEqual(listed.agents.map((a) => a.id), ['claude', 'codex'])

  const pr = deck.prs.find((p) => p.repo === 'example-kites/infra')!
  const out = await worker.request('deck.act', { kind: 'agentReview', url: pr.url, agent: 'codex' })
  assert.equal(out.ok, true)
  assert.equal(out.message, `Codex is reviewing #${pr.number} in workspace review-infra-${pr.number}`)
  assert.deepEqual(host.callsOf('workspace.create'), [
    { projectId: 'p2', name: `review-infra-${pr.number}`, baseBranch: `origin/${pr.head}`, agent: 'codex', prompt: reviewPrompt('', pr) }
  ])

  const odd = await worker.request('deck.act', { kind: 'agentReview', url: pr.url, agent: 'codex; rm -rf /' })
  assert.equal(odd.ok, false)
  assert.equal(host.callsOf('workspace.create').length, 1)
  await worker.deactivate()
})

test('an agent review needs the repository to be an Orca project, and the agent list says why it is empty', async () => {
  const r = rig({
    orcaAgents: async () => {
      throw new Error('orca: no runtime')
    }
  })
  const host = mockHost({ results: { 'statusBar.update': { ok: true }, 'workspace.create': { workspaceId: 'w9' } }, settings: SETTINGS as never })
  const worker = await mountWorker({ default: createActivate(r.deps), deactivate }, { host })
  const deck = await worker.request('deck.get', {})
  const out = await worker.request('deck.act', { kind: 'agentReview', url: deck.prs[0].url, agent: 'claude' })
  assert.equal(out.ok, false)
  assert.match(out.message, /is not a project in Orca/)
  assert.equal(host.callsOf('workspace.create').length, 0)
  const listed = await worker.request('deck.agents')
  assert.deepEqual(listed.agents, [])
  assert.match(listed.message ?? '', /no runtime/)
  await worker.deactivate()
})

test('the agent list reads orca agent installed, default first, and the prompt fills in the PR', () => {
  const answer = { ok: true, result: { agents: [{ id: 'codex', name: 'Codex', default: false }, { id: 'claude', name: 'Claude', default: true }, { name: 'no id' }] } }
  assert.deepEqual(agentsFrom(answer), [
    { id: 'claude', name: 'Claude', default: true },
    { id: 'codex', name: 'Codex', default: false }
  ])
  assert.deepEqual(agentsFrom({ ok: false }), [])
  const pr = { url: 'https://github.com/o/r/pull/7', repo: 'o/r', number: 7, title: 'Kites fly', head: 'pat/kites', base: 'main' }
  assert.equal(reviewPrompt('{repo}#{number} {head}->{base} {unknown}', pr), 'o/r#7 pat/kites->main {unknown}')
  assert.match(reviewPrompt('  ', pr), /^Review pull request https:\/\/github\.com\/o\/r\/pull\/7 \(o\/r#7, "Kites fly"\)\. This workspace is a new branch started from its branch, pat\/kites\./)
  assert.match(REVIEW_PROMPT, /Do not push, comment on GitHub, approve or merge/)
})
