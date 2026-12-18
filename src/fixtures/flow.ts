// A made-up Pocock flow on GitHub for the flow tests: the kite shop again, no real repository,
// issue or person.
//
// Spec #100 "Wind alerts 2.0", worked on the integration branch feat/2.0 (draft PR #200 into dev):
//   #101 gust model             merged in #201, still open (GitHub only closes on main)
//   #102 alert rules            blocked by #101 -> GitHub says blocked, but #101 has landed
//   #103 alert page             blocked by #102 -> really blocked
//   #104 push sender            open PR #202
//   #105 copy for the alerts    needs-info: not ready, though nothing blocks it
//   #106 old chart removal      closed
//   #110 the map, a nested spec with #111 (landed in #203) and #112 (closed)
// Loose: #120 ready-for-human, #121 needs-triage.
import type { FlowRaw, GqlIssue, GqlPull } from '../flow'

export const REPO = 'example-kites/kites'
const url = (n: number) => `https://github.com/${REPO}/issues/${n}`

export function issue(number: number, o: { title?: string; state?: 'OPEN' | 'CLOSED'; labels?: string[]; parent?: number; subs?: number; blockedBy?: [number, 'OPEN' | 'CLOSED'][] } = {}): GqlIssue {
  return {
    number,
    title: o.title ?? `Ticket ${number}`,
    url: url(number),
    state: o.state ?? 'OPEN',
    labels: { nodes: (o.labels ?? []).map((name) => ({ name })) },
    parent: o.parent ? { number: o.parent } : null,
    subIssuesSummary: { total: o.subs ?? 0, completed: 0 },
    blockedBy: { nodes: (o.blockedBy ?? []).map(([number, state]) => ({ number, state })) }
  }
}

export function pull(number: number, o: { title?: string; head: string; base?: string; merged?: boolean; draft?: boolean; body?: string; closes?: number[] }): GqlPull {
  return {
    number,
    title: o.title ?? `PR ${number}`,
    url: `https://github.com/${REPO}/pull/${number}`,
    state: o.merged ? 'MERGED' : 'OPEN',
    isDraft: !!o.draft,
    headRefName: o.head,
    baseRefName: o.base ?? 'feat/2.0',
    mergedAt: o.merged ? '2030-06-09T12:00:00Z' : null,
    body: o.body ?? '',
    author: { login: 'robin-example' },
    closingIssuesReferences: { nodes: (o.closes ?? []).map((number) => ({ number })) }
  }
}

const SPEC_LABELS = ['enhancement', 'ready-for-agent']
export const raw: FlowRaw = {
  repo: REPO,
  defaultBranch: 'main',
  triageLabelsMd: null,
  issues: [
    issue(100, { title: 'Spec: Wind alerts 2.0', labels: SPEC_LABELS, subs: 7 }),
    issue(101, { parent: 100, labels: ['ready-for-agent'] }),
    issue(102, { parent: 100, labels: ['ready-for-agent'], blockedBy: [[101, 'OPEN']] }),
    issue(103, { parent: 100, labels: ['ready-for-agent'], blockedBy: [[102, 'OPEN']] }),
    issue(104, { parent: 100, labels: ['ready-for-agent'] }),
    issue(105, { parent: 100, labels: ['needs-info'] }),
    issue(110, { parent: 100, labels: ['ready-for-human'], subs: 2 }),
    issue(111, { parent: 110, labels: ['ready-for-agent'] }),
    issue(120, { labels: ['ready-for-human'] }),
    issue(121, { labels: ['needs-triage'] })
  ],
  subIssues: {
    100: [101, 102, 103, 104, 105, 110].map((n) => issue(n, { parent: 100 })).concat(issue(106, { parent: 100, state: 'CLOSED' })),
    110: [issue(111, { parent: 110 }), issue(112, { parent: 110, state: 'CLOSED' })]
  },
  pulls: [
    pull(200, { title: 'feat: wind alerts 2.0 integration', head: 'feat/2.0', base: 'dev', draft: true, body: 'Integration branch for spec #100.\n\nCloses #100, closes #103' }),
    pull(201, { title: 'feat(model): gust model (#101)', head: 'feat/101-gust-model', merged: true }),
    pull(202, { title: 'feat(push): push sender', head: 'feat/104-push-sender' }),
    pull(203, { title: 'feat(map): tiles', head: 'map-tiles', merged: true, body: 'Fixes: #111' })
  ]
}
// The sub-issue lists carry no labels or blockers of their own here; the open-issue list does.
for (const subs of Object.values(raw.subIssues)) for (const s of subs) Object.assign(s, raw.issues.find((i) => i.number === s.number) ?? {})
