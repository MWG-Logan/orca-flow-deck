// Review-thread authors, read once per thread. The deck needs each thread's first author (a bot's
// thread, or a person's), and it never changes. Asking for it on every read cost most of the PR
// query: GitHub counts each thread's comment list as a request of its own, 100 threads on each of
// 100 PRs. So the PR query reads only each thread's id and isResolved, the worker looks up the
// authors of threads it has not seen (`nodes(ids:)`, 100 at a time), keeps them, and puts them back
// into the answer, so the model reads threads exactly as before. Pure.
import type { GqlAnswer, GqlPr } from './model'

export type Author = { __typename?: string; login?: string } | null
/** Thread id -> its first comment's author; null for a thread with none, or one GitHub no longer has. */
export type ThreadAuthors = Map<string, Author>

/** The most ids one lookup asks for. */
export const LOOKUP_MAX = 100

type Thread = NonNullable<GqlPr['reviewThreads']>['nodes'][number]

function* threadsOf(answer: GqlAnswer | null | undefined): Generator<Thread> {
  for (const key of ['open', 'history'] as const) {
    for (const node of answer?.data?.[key]?.nodes ?? []) for (const t of (node as GqlPr).reviewThreads?.nodes ?? []) yield t
  }
}

/** The authors an answer already carries (one stored before a restart, say), added to `into`. */
export function knownAuthors(answer: GqlAnswer | null | undefined, into: ThreadAuthors = new Map()): ThreadAuthors {
  for (const t of threadsOf(answer)) if (t.id && t.comments) into.set(t.id, t.comments.nodes[0]?.author ?? null)
  return into
}

/** The threads in the answer whose author is not known yet, each once. */
export function unknownThreadIds(answer: GqlAnswer, known: ThreadAuthors): string[] {
  const ids = new Set<string>()
  for (const t of threadsOf(answer)) if (t.id && !t.comments && !known.has(t.id)) ids.add(t.id)
  return [...ids]
}

const NODE_ID = /^[A-Za-z0-9_=-]+$/

/** The first comment's author of each thread, the ids written into the query (gh passes variables as strings). */
export function threadAuthorQuery(ids: string[]): string {
  for (const id of ids) if (!NODE_ID.test(id)) throw new Error(`not a node id: ${id.slice(0, 40)}`)
  return `query{nodes(ids:${JSON.stringify(ids)}){... on PullRequestReviewThread{id comments(first:1){nodes{author{__typename login}}}}}}`
}

/** The lookup's answer, by position: a thread GitHub returned no node for is known as nobody. */
export function authorsFromAnswer(answer: unknown, ids: string[]): ThreadAuthors {
  const nodes = (answer as { data?: { nodes?: ({ comments?: { nodes?: { author?: Author }[] } } | null)[] } } | null)?.data?.nodes
  if (!Array.isArray(nodes)) throw new Error('thread authors: no nodes in the answer')
  return new Map(ids.map((id, i) => [id, nodes[i]?.comments?.nodes?.[0]?.author ?? null]))
}

/** The answer with each known author back in its thread, as GitHub would have answered with comments(first:1). */
export function withThreadAuthors(answer: GqlAnswer, known: ThreadAuthors): GqlAnswer {
  const fill = (node: GqlPr | Record<string, never>) => {
    const pr = node as GqlPr
    if (!pr.reviewThreads?.nodes?.length) return node
    const nodes = pr.reviewThreads.nodes.map((t) => (t.comments || !t.id || !known.has(t.id) ? t : { ...t, comments: { nodes: [{ author: known.get(t.id) ?? null }] } }))
    return { ...pr, reviewThreads: { ...pr.reviewThreads, nodes } }
  }
  const data = answer.data ?? {}
  return { ...answer, data: { ...data, open: data.open && { nodes: data.open.nodes.map(fill) }, history: data.history && { nodes: data.history.nodes.map(fill) } } }
}

/** Only the authors of threads still in the answer: the map never outgrows what the deck shows. */
export function pruneAuthors(known: ThreadAuthors, answer: GqlAnswer): ThreadAuthors {
  const live = new Set<string>()
  for (const t of threadsOf(answer)) if (t.id) live.add(t.id)
  return new Map([...known].filter(([id]) => live.has(id)))
}
