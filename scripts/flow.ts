// Reads one repository's Pocock flow through `gh` and prints what the deck would know: each spec's
// path to done, the tickets a merged PR already carries, the real frontier and the triage queues.
// Read-only: GraphQL queries only.
//
//   node scripts/flow.ts owner/name [--json]        (Node 22.18 or newer, gh signed in)
import { execFile } from 'node:child_process'
import { registerHooks } from 'node:module'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
})
const { parseFlow, readFlow } = await import('../src/flow.ts')

const [repo, ...rest] = process.argv.slice(2)
if (!repo) {
  console.error('usage: node scripts/flow.ts owner/name [--json]')
  process.exit(2)
}

const gql = (query: string, vars: Record<string, string>) =>
  new Promise<unknown>((resolve, reject) => {
    const args = ['api', 'graphql', '-f', `query=${query}`]
    for (const [k, v] of Object.entries(vars)) args.push('-f', `${k}=${v}`)
    execFile('gh', args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !stdout) return reject(new Error(stderr || error.message))
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(new Error(`gh answer is not JSON: ${stdout.slice(0, 120)}`))
      }
    })
  })

const flow = parseFlow(await readFlow(gql, repo))
if (rest.includes('--json')) {
  console.log(JSON.stringify(flow, null, 2))
  process.exit(0)
}

const MARK = { done: 'x', landed: 'L', 'in-pr': 'P', blocked: '-', triage: '?', frontier: '>' } as const
const t = (x: { number: number; title: string }) => `#${x.number} ${x.title.slice(0, 72)}`

console.log(`${flow.repo} (default branch ${flow.defaultBranch})\n`)
for (const s of flow.specs) {
  const c = s.counts
  const integ = s.integration ? `#${s.integration.pr} ${s.integration.branch} -> ${s.integration.base}${s.integration.draft ? ' (draft)' : ''}` : 'no integration PR'
  console.log(`SPEC ${t(s)}\n  ${integ}`)
  if (s.truncated) console.log('  (more sub-issues than were read: counts are short)')
  console.log(`  ${c.total} tickets: ${c.done} done, ${c.landed} landed but open, ${c['in-pr']} in a PR, ${c.frontier} ready, ${c.triage} in triage, ${c.blocked} blocked`)
  for (const k of s.tickets) {
    const why = k.status === 'blocked' ? `  waits on ${k.waitingOn.map((n) => `#${n}`).join(', ')}` : k.prs.length ? `  PR ${k.prs.map((n) => `#${n}`).join(', ')}` : ''
    console.log(`   [${MARK[k.status]}] ${t(k)}${k.role ? ` {${k.role}}` : ''}${why}`)
  }
  console.log('')
}
console.log(`Landed but still open: ${flow.landedOpen.length}. GitHub closes them only when their work reaches ${flow.defaultBranch}; a ticket whose commit says no "Closes #n" needs closing by hand.`)
for (const k of flow.landedOpen) console.log(`  ${t(k)}  PR ${k.prs.map((n) => `#${n}`).join(', ')}`)
console.log(`\nReady now (frontier): ${flow.frontier.length}, of which GitHub still shows blocked: ${flow.freedByLanding.length}`)
console.log(`  for an agent: ${flow.frontier.filter((k) => k.role === 'agent').length}, for a human: ${flow.frontier.filter((k) => k.role === 'human').length}`)
console.log(`\nTriage: ${flow.triage.needsTriage.length} needs-triage, ${flow.triage.needsInfo.length} needs-info, ${flow.triage.readyForHuman.length} ready-for-human`)
console.log(`Open PRs: ${flow.openPrs.map((p) => `#${p.number}${p.draft ? ' (draft)' : ''} ${p.head} -> ${p.base}`).join('; ')}`)
