// Pull requests of a made-up kite maker, as GitHub's GraphQL answers them. Everything the fixtures
// describe is invented: the company, its people, its repos, its tickets and its dates (June 2030).
import type { GqlAnswer, GqlPr } from '../model'

// The deck shows local times; the tests read the same ones on every machine.
process.env.TZ = 'UTC'

export const ORG = 'example-kites'
export const REPOS = [`${ORG}/kites`, `${ORG}/infra`, `${ORG}/deploys`, `${ORG}/patterns`]
export const ME = 'pat-example'

/** "https://github.com/example-kites/infra/pull/71" from "infra#71". */
export const prUrl = (ref: string) => {
  const [repo, n] = ref.split('#')
  return `https://github.com/${ORG}/${repo}/pull/${n}`
}

const bot = { __typename: 'Bot', login: 'claude' }
const person = (login: string) => ({ __typename: 'User', login })

export type PrSpec = {
  base?: string
  head?: string
  draft?: boolean
  merge?: string
  updated?: string
  /** GitHub's review decision. */
  decision?: string | null
  /** Asked reviewers still to answer. */
  asked?: string[]
  /** When you asked them. */
  askedAt?: string
  approved?: { by: string; at: string }[]
  /** Unresolved threads the review bot opened. */
  botThreads?: number
  botReviewed?: boolean
  checks?: string[]
  /** Only other people may merge into the base branch. */
  gated?: boolean
  merged?: string
  oid?: string
}

const CHECKS = ['build', 'lint', 'typecheck', 'unit tests', 'e2e tests', 'preview']

/** One PR node of the batched query, open unless it has a `merged` time. */
export function pr(ref: string, title: string, x: PrSpec = {}): GqlPr {
  const url = prUrl(ref)
  return {
    number: Number(ref.split('#')[1]),
    title,
    url,
    state: x.merged ? 'MERGED' : 'OPEN',
    isDraft: x.draft ?? false,
    isInMergeQueue: false,
    mergedAt: x.merged ?? null,
    updatedAt: x.updated ?? x.merged ?? '2030-06-06T15:00:00Z',
    baseRefName: x.base ?? 'main',
    headRefName: x.head ?? `pat/${ref.replace('#', '-')}`,
    mergeQueueEntry: null,
    repository: { nameWithOwner: `${ORG}/${ref.split('#')[0]}` },
    reviewDecision: x.decision === undefined ? (x.approved ? 'APPROVED' : 'REVIEW_REQUIRED') : x.decision,
    mergeStateStatus: x.merge ?? 'BLOCKED',
    mergeCommit: x.merged ? { oid: x.oid ?? `merge-${ref.replace('#', '-')}` } : null,
    baseRef: { refUpdateRule: { requiredApprovingReviewCount: 1, requiredStatusCheckContexts: [], viewerCanPush: !x.gated } },
    reviewRequests: { nodes: (x.asked ?? []).map((login) => ({ requestedReviewer: { login } })) },
    latestReviews: { nodes: (x.approved ?? []).map((a) => ({ author: { login: a.by }, state: 'APPROVED' })) },
    reviews: {
      nodes: [
        ...((x.botReviewed ?? true) ? [{ author: bot, state: 'COMMENTED', submittedAt: x.updated ?? null }] : []),
        ...(x.approved ?? []).map((a) => ({ author: person(a.by), state: 'APPROVED', submittedAt: a.at }))
      ]
    },
    comments: { nodes: [] },
    timelineItems: { nodes: x.askedAt ? [...(x.asked ?? []), ...(x.approved ?? []).map((a) => a.by)].map((login) => ({ createdAt: x.askedAt, actor: { login: ME }, requestedReviewer: { login } })) : [] },
    reviewThreads: { nodes: Array.from({ length: x.botThreads ?? 0 }, () => ({ isResolved: false, comments: { nodes: [{ author: bot }] } })) },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: (x.checks ?? CHECKS).map((name) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS' })) } } } }] }
  }
}

export const answer = (open: GqlPr[], merged: GqlPr[] = [], history: GqlPr[] = []): GqlAnswer => ({ data: { open: { nodes: open }, merged: { nodes: merged }, history: { nodes: [...merged, ...history] } } })

// ---------------------------------------------------------------------------------------------
// Friday 2030-06-07: three stacks, a few single PRs, and what merged that day.

/** Five drafts on one another: the forecast board. The bottom one conflicts with main. */
const board = [
  pr('kites#281', 'KITE-67 feat(shop-admin): forecast board, read side', { draft: true, merge: 'DIRTY', decision: 'REVIEW_REQUIRED', head: 'pat/forecast-board-1', updated: '2030-06-07T20:10:00Z' }),
  pr('kites#282', 'KITE-67 feat(shop-admin): forecast board, filters', { draft: true, base: 'pat/forecast-board-1', head: 'pat/forecast-board-2', updated: '2030-06-07T20:11:00Z' }),
  pr('kites#283', 'KITE-67 feat(shop-admin): forecast board, saved views', { draft: true, base: 'pat/forecast-board-2', head: 'pat/forecast-board-3', updated: '2030-06-07T20:12:00Z' }),
  pr('kites#311', 'KITE-67 feat(shop-admin): forecast board, drag to reorder', { draft: true, base: 'pat/forecast-board-3', head: 'pat/forecast-board-4', updated: '2030-06-07T20:13:00Z' }),
  pr('kites#312', 'KITE-67 feat(shop-admin): forecast board, print view', { draft: true, base: 'pat/forecast-board-4', head: 'pat/forecast-board-5', updated: '2030-06-07T20:14:00Z' })
]
/** Three open PRs nobody was asked to review. */
const reflectors = [
  pr('kites#187', 'LOFT-90 feat(storefront): reflectors, the catalog entry', { head: 'pat/reflectors-a-catalog', updated: '2030-06-05T15:00:00Z' }),
  pr('kites#188', 'LOFT-90 feat(storefront): reflectors, the order form', { base: 'pat/reflectors-a-catalog', head: 'pat/reflectors-b-order-form', updated: '2030-06-05T16:00:00Z' }),
  pr('kites#189', 'LOFT-90 feat(storefront): reflectors, the packing slip', { base: 'pat/reflectors-b-order-form', head: 'pat/reflectors-c-packing-slip', updated: '2030-06-05T17:00:00Z' })
]
/** An approved draft at the bottom, conflicts above it, and four bot threads at the top. */
const alerts = [
  pr('kites#132', 'KITE-40 feat(shop-admin): wind alerts settings page', { draft: true, approved: [{ by: 'robin-example', at: '2030-05-20T15:00:00Z' }], merge: 'CLEAN', head: 'pat/kite-40-alert-settings', updated: '2030-06-03T15:00:00Z' }),
  pr('kites#194', 'KITE-40 feat(shop-admin): alert history', { draft: true, merge: 'DIRTY', base: 'pat/kite-40-alert-settings', head: 'pat/kite-40-alert-history', updated: '2030-06-03T16:00:00Z' }),
  pr('kites#245', 'KITE-66 feat(shop-admin): gust score, the data', { draft: true, base: 'pat/kite-40-alert-history', head: 'pat/gust-score-data', updated: '2030-06-04T15:00:00Z' }),
  pr('kites#246', 'KITE-65 feat(shop-admin): gust score, the chart', { draft: true, base: 'pat/gust-score-data', head: 'pat/gust-score-chart', updated: '2030-06-04T16:00:00Z' }),
  pr('kites#249', 'KITE-64 feat(shop-admin): score calm days as their own line', { draft: true, botThreads: 4, base: 'pat/gust-score-chart', head: 'pat/calm-days-64', updated: '2030-06-04T17:00:00Z' })
]
const anchors = pr('infra#218', 'LOFT-95 feat(storefront): storage for the sail photos', { head: 'pat/sail-photo-storage', updated: '2030-06-05T18:00:00Z' })
const scheduler = pr('deploys#48', 'KITE-50 feat(winder): switch the winder to the new spool planner (QA)', { base: 'qa', asked: ['robin-example'], askedAt: '2030-06-06T15:00:00Z', decision: null, updated: '2030-06-06T15:00:00Z' })
const gauge = pr('infra#71', 'KITE-86 chore(stock): newer image for the stock counter', { asked: ['robin-example'], askedAt: '2030-06-05T15:00:00Z', updated: '2030-06-05T15:00:00Z' })
const mergedFriday = [
  pr('kites#232', 'LOFT-59: ci: fail the build when source maps leak', { merged: '2030-06-07T19:30:00Z' }),
  pr('patterns#13', 'KITE-106 check the seams on the returns pattern', { merged: '2030-06-07T18:30:00Z', checks: ['lint', 'validate'], botReviewed: false }),
  pr('patterns#12', 'KITE-86 stock events to the shop channel', { merged: '2030-06-07T17:30:00Z', checks: ['lint', 'validate'], botReviewed: false })
]

/** Seven open PRs, one of each kind, and three merged the same day. */
export const ghSmall = answer([board[0], reflectors[0], reflectors[2], scheduler, gauge, alerts[4], alerts[0]], mergedFriday)
/** The three stacks and a lone PR: fourteen open PRs. */
export const ghStacks = answer([...board, ...reflectors, ...alerts, anchors])

// ---------------------------------------------------------------------------------------------
// Monday 2030-06-10, 5:18 PM: two PRs to merge, one gated, two in review, and a month of merges.

const robin = (at: string) => [{ by: 'robin-example', at }]
const openMonday = [
  pr('kites#289', 'KITE-121 feat(packing): pick the scan moment for packing tags', { approved: robin('2030-06-10T15:50:00Z'), askedAt: '2030-06-10T14:40:00Z', merge: 'CLEAN', updated: '2030-06-10T15:50:00Z' }),
  pr('infra#76', 'KITE-119 chore(till): pin image v2030.0610.2 with the gift-wrap step', { approved: robin('2030-06-10T15:49:00Z'), askedAt: '2030-06-10T15:35:00Z', merge: 'CLEAN', updated: '2030-06-10T15:49:00Z', checks: ['lint', 'validate', 'plan qa', 'plan prod', 'policy', 'docs'] }),
  pr('deploys#53', 'KITE-50 feat(winder): switch the winder (production) to the new spool planner', { base: 'production', gated: true, approved: robin('2030-06-10T15:48:00Z'), askedAt: '2030-06-10T13:00:00Z', updated: '2030-06-10T15:48:00Z', checks: ['lint', 'render'] }),
  pr('kites#290', 'KITE-97 feat(contacts): shop mailbox domains', { asked: ['robin-example'], askedAt: '2030-06-10T16:25:00Z', head: 'pat/mailbox-domains', updated: '2030-06-10T16:25:00Z' }),
  pr('kites#295', 'KITE-98 feat(contacts): what each mailbox domain is used for', { base: 'pat/mailbox-domains', asked: ['robin-example'], askedAt: '2030-06-10T16:26:00Z', head: 'pat/mailbox-domains-labels', updated: '2030-06-10T16:26:00Z' }),
  ...board.map((p) => ({ ...p, mergeStateStatus: 'BLOCKED' })),
  ...reflectors.map((p) => ({ ...p, isDraft: true }))
]
const mergedMonday = [
  pr('kites#270', 'KITE-103 feat(till): a gift-wrap step', { merged: '2030-06-10T12:07:00Z', approved: robin('2030-06-10T11:50:00Z'), oid: 'aaa270' }),
  pr('kites#273', 'KITE-113 feat(gusts): gust safety model', { merged: '2030-06-10T16:32:00Z', approved: [{ by: 'sam-example', at: '2030-06-10T16:20:00Z' }], oid: 'aaa273' })
]
const history = [
  pr('kites#221', 'KITE-105 feat(till): a reminder for unpaid orders', { merged: '2030-06-06T15:00:00Z', approved: robin('2030-06-06T14:00:00Z'), oid: 'aaa221' }),
  pr('infra#61', 'KITE-105 chore(till): pin image v2030.0606.1 with the unpaid reminder', { merged: '2030-06-06T19:00:00Z', approved: robin('2030-06-06T18:30:00Z'), checks: ['lint', 'validate'] }),
  pr('patterns#7', 'KITE-104 check the seams on the delta pattern', { merged: '2030-06-05T15:00:00Z', checks: ['lint', 'validate'], botReviewed: false }),
  pr('patterns#10', 'KITE-106 check the seams on the box pattern', { merged: '2030-06-07T16:00:00Z', checks: ['lint', 'validate'], botReviewed: false }),
  pr('patterns#13', 'KITE-106 check the seams on the returns pattern', { merged: '2030-06-07T18:30:00Z', checks: ['lint', 'validate'], botReviewed: false }),
  pr('infra#71', 'KITE-86 chore(stock): newer image for the stock counter', { merged: '2030-06-04T18:00:00Z', approved: robin('2030-06-04T17:00:00Z') }),
  pr('infra#52', 'KITE-86 feat(stock): stock log storage', { merged: '2030-06-05T18:00:00Z', approved: robin('2030-06-05T17:00:00Z') }),
  pr('infra#42', 'KITE-86 feat(stock): low-stock alarms', { merged: '2030-06-07T15:00:00Z', approved: robin('2030-06-07T14:00:00Z') })
]
export const ghMonday = answer(openMonday, mergedMonday, history)
