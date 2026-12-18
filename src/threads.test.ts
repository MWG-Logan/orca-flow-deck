// Review-thread authors: read once per thread, kept, and put back into the answer.
import { assert, test } from 'orca/testing'
import { answer, pr } from './fixtures/github'
import { prsFromGql, type GqlAnswer, type GqlPr } from './model'
import { authorsFromAnswer, knownAuthors, pruneAuthors, threadAuthorQuery, unknownThreadIds, withThreadAuthors } from './threads'

const bot = { __typename: 'Bot', login: 'review-bot' }
const person = { __typename: 'User', login: 'robin-example' }

/** An open PR whose threads came back as the PR query reads them now: an id and isResolved, no comments. */
function bare(ref: string, ids: string[]): GqlPr {
  return { ...pr(ref, 'feat: a thing', { botReviewed: false }), reviewThreads: { nodes: ids.map((id) => ({ id, isResolved: false })) } }
}

test('the threads whose author is not known yet are the ones to look up, each once', () => {
  const gh = answer([bare('kites#1', ['T1', 'T2']), bare('kites#2', ['T2', 'T3'])])
  assert.deepEqual(unknownThreadIds(gh, new Map([['T1', bot]])), ['T2', 'T3'])
  assert.deepEqual(unknownThreadIds(gh, new Map([['T1', bot], ['T2', null], ['T3', person]])), [], 'a known ghost author (null) is not asked again')
})

test('a thread that already carries its first comment needs no lookup, and seeds what is known', () => {
  const carried: GqlPr = { ...pr('kites#3', 'fix: x'), reviewThreads: { nodes: [{ id: 'T9', isResolved: false, comments: { nodes: [{ author: bot }] } }] } }
  const gh = answer([carried])
  assert.deepEqual(unknownThreadIds(gh, new Map()), [])
  assert.deepEqual([...knownAuthors(gh)], [['T9', bot]])
})

test('the lookup inlines the ids and refuses one that is not shaped like a node id', () => {
  const q = threadAuthorQuery(['PRRT_kwDOAbc123', 'PRRT_x-y='])
  assert.match(q, /nodes\(ids:\["PRRT_kwDOAbc123","PRRT_x-y="\]\)/)
  assert.match(q, /comments\(first:1\)/)
  assert.throws(() => threadAuthorQuery(['bad" id']))
})

test('the lookup answer maps back by position; a missing thread is known as nobody', () => {
  const got = authorsFromAnswer({ data: { nodes: [{ id: 'T1', comments: { nodes: [{ author: bot }] } }, null, { id: 'T3', comments: { nodes: [] } }] } }, ['T1', 'T2', 'T3'])
  assert.deepEqual([...got], [['T1', bot], ['T2', null], ['T3', null]])
})

test('known authors go back into the answer, so bot threads count as they did before', () => {
  const gh = answer([bare('kites#4', ['T1', 'T2'])])
  assert.equal(prsFromGql(gh).open[0].botReviewed, false, 'without authors no thread reads as a bot')
  const full = withThreadAuthors(gh, new Map([['T1', bot], ['T2', person]]))
  const threads = (full.data!.open!.nodes[0] as GqlPr).reviewThreads!.nodes
  assert.deepEqual(threads.map((t) => t.comments?.nodes[0]?.author?.login), ['review-bot', 'robin-example'])
  const card = prsFromGql(full).open[0]
  assert.equal(card.botReviewed, true)
  assert.equal(card.unresolvedThreads, 2)
  assert.equal(card.botThreads, 1)
})

test('merged PRs in the history get their thread authors too', () => {
  const merged: GqlPr = { ...bare('kites#5', ['H1']), state: 'MERGED', mergedAt: '2030-06-07T10:00:00Z' }
  const gh: GqlAnswer = { data: { open: { nodes: [] }, history: { nodes: [merged] } } }
  assert.deepEqual(unknownThreadIds(gh, new Map()), ['H1'])
  const full = withThreadAuthors(gh, new Map([['H1', bot]]))
  assert.equal((full.data!.history!.nodes[0] as GqlPr).reviewThreads!.nodes[0].comments!.nodes[0].author!.login, 'review-bot')
})

test('only the threads still in the answer are kept', () => {
  const gh = answer([bare('kites#6', ['T1'])])
  assert.deepEqual([...pruneAuthors(new Map([['T1', bot], ['GONE', person]]), gh).keys()], ['T1'])
})
