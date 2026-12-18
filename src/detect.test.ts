// What an empty setting stands for (detect.ts), on made-up remotes and repositories.
import { assert, test } from 'orca/testing'
import { effective, githubRepoOf, NOTHING, repoFromRemotes } from './detect'
import { mergeAnswers, prSearchBatches, SEARCH_MAX } from './model'
import { ghSmall } from './fixtures/github'

test('a github.com remote in any shape git takes gives owner/name; any other host gives nothing', () => {
  for (const url of ['https://github.com/example-kites/kites.git', 'https://github.com/example-kites/kites', 'https://pat@github.com/example-kites/kites.git', 'git@github.com:example-kites/kites.git', 'ssh://git@github.com/example-kites/kites.git', 'https://github.com/example-kites/kites/'])
    assert.equal(githubRepoOf(url), 'example-kites/kites', url)
  assert.equal(githubRepoOf('https://github.com/example-kites/kites.web.git'), 'example-kites/kites.web')
  assert.equal(githubRepoOf('https://gitlab.com/example-kites/kites.git'), null)
  assert.equal(githubRepoOf('https://github.com.evil.example/a/b'), null)
})

test('origin wins, then upstream, then any other remote; none on GitHub gives nothing', () => {
  const config = ['remote.fork.url https://github.com/pat-example/kites.git', 'remote.upstream.url https://github.com/example-kites/kites.git', 'remote.origin.url https://github.com/example-kites/kites-mirror.git'].join('\n')
  assert.equal(repoFromRemotes(config), 'example-kites/kites-mirror')
  assert.equal(repoFromRemotes(config.split('\n').slice(0, 2).join('\r\n')), 'example-kites/kites')
  assert.equal(repoFromRemotes('remote.fork.url git@github.com:pat-example/kites.git'), 'pat-example/kites')
  assert.equal(repoFromRemotes('remote.origin.url https://dev.azure.com/kites/_git/kites'), null)
  assert.equal(repoFromRemotes(''), null)
})

test('a filled-in setting wins; an empty one is filled from what was found, and says so', () => {
  const found = { login: 'pat-example', repos: ['example-kites/kites', 'example-kites/infra'], flowRepos: ['example-kites/kites'] }
  assert.deepEqual(effective({ author: '', repos: [], flowRepos: [] }, found), { author: 'pat-example', repos: found.repos, flowRepos: found.flowRepos, from: { author: 'detected', repos: 'detected', flowRepos: 'detected' } })
  assert.deepEqual(effective({ author: 'robin-example', repos: ['o/r'], flowRepos: [] }, found).from, { author: 'setting', repos: 'setting', flowRepos: 'detected' })
  assert.deepEqual(effective({ author: '', repos: [], flowRepos: [] }, NOTHING), { author: '', repos: [], flowRepos: [], from: { author: 'none', repos: 'none', flowRepos: 'none' } })
})

test('the searches go in batches that each fit GitHub\'s limit, every one scoped, each repository once', () => {
  assert.equal(prSearchBatches('pat-example', ['example-kites/kites'], '2030-06-07').length, 1)
  const many = Array.from({ length: 15 }, (_, i) => `example-kites/repository-number-${i}`)
  const batches = prSearchBatches('pat-example', many, '2030-06-07')
  assert.ok(batches.length > 1)
  for (const b of batches) assert.ok(Object.values(b).every((q) => q.length <= SEARCH_MAX && q.includes('repo:')))
  const named = batches.flatMap((b) => b.open.match(/repo:\S+/g) ?? [])
  assert.deepEqual(named, many.map((r) => `repo:${r}`))
})

test('mergeAnswers joins the batches and keeps each PR once', () => {
  const a = JSON.parse(JSON.stringify(ghSmall))
  const merged = mergeAnswers([a, JSON.parse(JSON.stringify(ghSmall))])
  assert.equal(merged.data!.open!.nodes.length, a.data.open.nodes.length)
  assert.equal(merged.data!.history!.nodes.length, a.data.history.nodes.length)
})
