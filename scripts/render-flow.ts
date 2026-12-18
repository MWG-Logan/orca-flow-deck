// Draws the deck from live Pocock flows, as plain HTML files: the home page and each spec's page.
// Read-only: gh GraphQL queries only. The flow alone, without your PRs.
//
//   node scripts/render-flow.ts owner/name [owner/name ...] [--out folder]     (default ./render)
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, resolve } from 'node:path'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
})
const { parseFlow, readFlow } = await import('../src/flow.ts')
const { buildDeck } = await import('../src/model.ts')
const { DECK_CSS, freshView, renderDeck } = await import('../src/deck-html.ts')

const args = process.argv.slice(2)
const outAt = args.indexOf('--out')
const out = resolve(outAt >= 0 ? args[outAt + 1] : 'render')
const repos = args.filter((a, i) => (outAt < 0 || (i !== outAt && i !== outAt + 1)) && /^[\w.-]+\/[\w.-]+$/.test(a))
if (!repos.length) {
  console.error('usage: node scripts/render-flow.ts owner/name [owner/name ...] [--out folder]')
  process.exit(2)
}

const gql = (query: string, vars: Record<string, string>) =>
  new Promise<unknown>((ok, fail) => {
    const a = ['api', 'graphql', '-f', `query=${query}`]
    for (const [k, v] of Object.entries(vars)) a.push('-f', `${k}=${v}`)
    execFile('gh', a, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => (error && !stdout ? fail(new Error(stderr || error.message)) : ok(JSON.parse(stdout))))
  })

const now = Date.now()
const flows = []
for (const repo of repos) flows.push(parseFlow(await readFlow(gql, repo)))
const deck = buildDeck({ now, today: new Date(now).toISOString().slice(0, 10), ctx: { repos: [] }, gh: null, ghAt: null, errors: [], flows, flowAt: now, on: { github: false, flow: true } })

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Flow deck</title><style>${DECK_CSS}</style></head><body>${body}</body></html>`
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'flow-home.html'), page(renderDeck(deck, now, freshView())))
const specs = Object.values(deck.d.pages).filter((p) => p.flow)
for (const p of specs) writeFileSync(join(out, `flow-${p.id.replace(/[^\w]+/g, '-')}.html`), page(renderDeck(deck, now, { ...freshView(), plate: p.id })))
console.log(`wrote ${1 + specs.length} pages to ${out}: ${deck.d.counts.plates} plates, ${deck.d.moves.length} moves`)
