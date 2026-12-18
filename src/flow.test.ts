// The Pocock flow from GitHub: triage label mapping, linking PRs to tickets, the real status of each
// ticket once landed work is counted, nested specs, blocking order, and the fetch's paging. A made-up
// kite shop again: no real repository, issue or person.
import { assert, test } from 'orca/testing'
import { blockingOrder, CANONICAL, parseFlow, parseTriageLabels, readFlow, toFlowPr, type Ticket, flowProbeQuery, flowSignatures } from './flow'
import { issue, pull, raw, REPO } from './fixtures/flow'

const flow = parseFlow(raw)
const spec = flow.specs.find((s) => s.number === 100)!
const byNumber = (n: number): Ticket => spec.tickets.find((t) => t.number === n) ?? flow.loose.find((t) => t.number === n)!

test('triage labels: the repo mapping wins, canonical names fill the rest', () => {
  const md = ['| Role | GitHub label | Meaning |', '| --- | --- | --- |', '| `needs-triage` | `triage: new` | x |', '| `ready-for-agent` | `afk` | y |', '| `bug` | `bug` | z |'].join('\n')
  assert.deepEqual(parseTriageLabels(md), { ...CANONICAL, needsTriage: 'triage: new', readyForAgent: 'afk' })
  assert.deepEqual(parseTriageLabels(null), CANONICAL)
})

test('a PR is linked by closing refs, "Closes #n" in its body, its branch and a (#n) title', () => {
  assert.deepEqual(toFlowPr(pull(1, { head: 'x', closes: [7] })).tickets, [7])
  assert.deepEqual(toFlowPr(pull(1, { head: 'x', body: 'Closes #8, and fixes #9. Resolved #10' })).closes, [8, 9, 10])
  assert.deepEqual(toFlowPr(pull(1, { head: 'fix/42-thing' })).tickets, [42])
  assert.deepEqual(toFlowPr(pull(1, { head: 'x', title: 'fix(web): grids (#43)' })).tickets, [43])
  assert.deepEqual(toFlowPr(pull(1, { head: 'x', title: 'see #44 and part of #45' })).tickets, [], 'a mention is not a link')
  assert.deepEqual(toFlowPr(pull(1, { head: 'dependabot/nuget/api/dev/Foo-1.0.0' })).tickets, [])
})

test('the integration PR is the open PR that closes the spec', () => {
  assert.deepEqual(spec.integration, { branch: 'feat/2.0', base: 'dev', pr: 200, draft: true })
})

test('a merged PR lands a ticket that GitHub still shows open', () => {
  assert.equal(byNumber(101).status, 'landed')
  assert.deepEqual(byNumber(101).prs, [201])
  assert.deepEqual(flow.landedOpen.map((t) => t.number), [101, 111])
})

test('a blocker that has landed no longer blocks, though GitHub says it does', () => {
  const t = byNumber(102)
  assert.equal(t.status, 'frontier')
  assert.equal(t.ghBlocked, true)
  assert.deepEqual(t.waitingOn, [])
  assert.deepEqual(flow.freedByLanding.map((x) => x.number), [102])
})

test('a blocker that has not landed still blocks, and the open integration PR does not carry it', () => {
  assert.equal(byNumber(103).status, 'blocked', 'PR #200 says it closes #103, but it is the integration PR')
  assert.deepEqual(byNumber(103).prs, [])
  assert.deepEqual(byNumber(103).waitingOn, [102])
})

test('an unlabelled ticket is untriaged, not ready; a spec says when its tickets were cut short', () => {
  const f = parseFlow({ ...raw, issues: [...raw.issues, issue(122)] })
  assert.equal(f.loose.find((t) => t.number === 122)!.status, 'triage')
  assert.equal(spec.truncated, false)
  const big = parseFlow({ ...raw, issues: raw.issues.map((i) => (i.number === 100 ? { ...i, subIssuesSummary: { total: 140 } } : i)) })
  assert.equal(big.specs.find((s) => s.number === 100)!.truncated, true)
})

test('an open PR, a closed ticket, and needs-info that is not ready', () => {
  assert.equal(byNumber(104).status, 'in-pr')
  assert.equal(spec.tickets.find((t) => t.number === 106)!.status, 'done')
  assert.equal(byNumber(105).status, 'triage')
  assert.ok(!flow.frontier.some((t) => t.number === 105))
})

test('a spec inside a spec lands when all its tickets have settled', () => {
  assert.equal(byNumber(110).status, 'landed', '#111 landed and #112 closed')
  const open = parseFlow({ ...raw, pulls: raw.pulls.filter((p) => p.number !== 203) })
  const nested = open.specs.find((s) => s.number === 100)!.tickets.find((t) => t.number === 110)!
  assert.equal(nested.status, 'blocked')
  assert.deepEqual(nested.waitingOn, [111])
})

test('counts, the frontier and the triage queues', () => {
  assert.deepEqual(spec.counts, { done: 1, landed: 2, 'in-pr': 1, blocked: 1, triage: 1, frontier: 1, total: 7 })
  assert.deepEqual(flow.frontier.map((t) => t.number), [102, 120], 'a human ticket can be on the frontier too')
  assert.deepEqual(flow.triage.readyForHuman.map((t) => t.number), [120], 'the nested spec #110 is a spec, not work')
  assert.deepEqual(flow.triage.needsTriage.map((t) => t.number), [121])
  assert.deepEqual(flow.triage.needsInfo.map((t) => t.number), [105])
  assert.deepEqual(flow.loose.map((t) => t.number), [120, 121])
  assert.deepEqual(flow.openPrs.map((p) => p.number), [202, 200])
})

test('blocking order: in layers, each by number; a cycle still finishes', () => {
  assert.deepEqual(spec.tickets.map((t) => t.number), [101, 104, 105, 106, 110, 102, 103])
  const t = (number: number, blockedBy: number[]) => ({ number, blockedBy }) as Ticket
  assert.deepEqual(blockingOrder([t(1, [3]), t(2, []), t(3, [2])]).map((x) => x.number), [2, 3, 1])
  assert.deepEqual(blockingOrder([t(1, [2]), t(2, [1]), t(3, [])]).map((x) => x.number), [3, 1, 2])
})

test('readFlow pages through open issues, batches sub-issues and reads the label file', async () => {
  const calls: { query: string; vars: Record<string, string> }[] = []
  const gql = async (query: string, vars: Record<string, string>) => {
    calls.push({ query, vars })
    if (query.includes('issues(first:100')) {
      const firstPage = !vars.after
      return {
        data: {
          repository: {
            defaultBranchRef: firstPage ? { name: 'main' } : undefined,
            labelsMd: firstPage ? { text: '| `ready-for-agent` | `afk` | x |' } : undefined,
            issues: {
              pageInfo: { hasNextPage: firstPage, endCursor: firstPage ? 'c1' : null },
              nodes: firstPage ? [issue(100, { subs: 1 })] : [issue(101, { parent: 100 })]
            }
          }
        }
      }
    }
    if (query.includes('s100: issue')) return { data: { repository: { s100: { subIssues: { nodes: [issue(101, { parent: 100 })] } } } } }
    // Merged PRs: two pages, then the page limit stops the walk with more to read.
    const page = vars.after ? Number(vars.after.slice(1)) : 0
    return { data: { repository: { open: page ? undefined : { nodes: [] }, merged: { pageInfo: { hasNextPage: true, endCursor: `m${page + 1}` }, nodes: [pull(500 + page, { head: 'x', merged: true })] } } } }
  }
  const got = await readFlow(gql, REPO, 10, 2)
  assert.equal(calls.length, 5)
  assert.deepEqual(got.pulls.map((p) => p.number), [500, 501])
  assert.equal(got.mergedComplete, false)
  assert.equal(calls[1].vars.after, 'c1')
  assert.deepEqual(got.issues.map((i) => i.number), [100, 101])
  assert.deepEqual(Object.keys(got.subIssues), ['100'])
  assert.equal(parseFlow(got).roles.readyForAgent, 'afk')
  await assert.rejects(readFlow(async () => ({ errors: [{ message: 'Could not resolve to a Repository' }] }), REPO), /Could not resolve/)
  await assert.rejects(readFlow(gql, 'no-slash'), /owner\/name/)
})

test('the change check: one cheap query for every flow repository, and a signature per repository', () => {
  const q = flowProbeQuery(['example-kites/kites', 'example-kites/infra'])
  assert.match(q, /rateLimit\{remaining limit resetAt\}/)
  assert.match(q, /r0: repository\(owner:"example-kites",name:"kites"\)/)
  assert.match(q, /r1: repository\(owner:"example-kites",name:"infra"\)/)
  assert.match(q, /issues\(first:1,orderBy:\{field:UPDATED_AT,direction:DESC\}\)/)
  assert.match(q, /pullRequests\(first:1,orderBy:\{field:UPDATED_AT,direction:DESC\}\)/)
  assert.match(q, /object\(expression:"HEAD:docs\/agents\/triage-labels\.md"\)\{oid\}/)
  assert.throws(() => flowProbeQuery(['not a repo']))

  const repo = (issue: string, pull: string, oid: string | null) => ({ defaultBranchRef: { name: 'main' }, labelsMd: oid ? { oid } : null, issues: { nodes: [{ updatedAt: issue }] }, pullRequests: { nodes: [{ updatedAt: pull }] } })
  const a = flowSignatures(['example-kites/kites', 'example-kites/infra'], { data: { r0: repo('2030-06-07T10:00:00Z', '2030-06-07T09:00:00Z', 'abc'), r1: null } })
  assert.equal(typeof a['example-kites/kites'], 'string')
  assert.equal(a['example-kites/infra'], null, 'a repository GitHub did not answer for has no signature')
  const same = flowSignatures(['example-kites/kites'], { data: { r0: repo('2030-06-07T10:00:00Z', '2030-06-07T09:00:00Z', 'abc') } })
  assert.equal(same['example-kites/kites'], a['example-kites/kites'])
  for (const changed of [repo('2030-06-07T10:05:00Z', '2030-06-07T09:00:00Z', 'abc'), repo('2030-06-07T10:00:00Z', '2030-06-07T09:05:00Z', 'abc'), repo('2030-06-07T10:00:00Z', '2030-06-07T09:00:00Z', 'def')])
    assert.notEqual(flowSignatures(['example-kites/kites'], { data: { r0: changed } })['example-kites/kites'], a['example-kites/kites'])
})
