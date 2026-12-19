// Draws the deck from the test fixtures (src/fixtures), as plain HTML files: the home page and one
// spec's page. No network: it is where media/cover.png and the screenshots come from.
//
//   node scripts/render-demo.ts [--out folder]     (default ./render)
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, resolve } from 'node:path'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
})
const { parseFlow } = await import('../src/flow.ts')
const { buildDeck } = await import('../src/model.ts')
const { DECK_CSS, freshView, renderDeck } = await import('../src/deck-html.ts')
const { raw } = await import('../src/fixtures/flow.ts')
const { ghMonday, ME, REPOS } = await import('../src/fixtures/github.ts')

const outAt = process.argv.indexOf('--out')
const out = resolve(outAt >= 0 ? process.argv[outAt + 1] : 'render')
const now = Date.parse('2030-06-10T09:00:00Z')
const deck = buildDeck({ now, today: '2030-06-10', ctx: { repos: REPOS }, gh: ghMonday, ghAt: now, errors: [], me: ME, people: { 'robin-example': 'Robin', 'sam-example': 'Sam' }, flows: [parseFlow(raw)], flowAt: now })

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Flow deck</title><style>${DECK_CSS}</style></head><body>${body}</body></html>`
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'demo-home.html'), page(renderDeck(deck, now, freshView())))
// The spec with tickets still to land, so its path to done shows every state.
const spec = Object.values(deck.d.pages).find((p) => p.flow && p.id.endsWith('#100')) ?? Object.values(deck.d.pages).find((p) => p.flow)
if (spec) writeFileSync(join(out, 'demo-spec.html'), page(renderDeck(deck, now, { ...freshView(), plate: spec.id })))
console.log(`wrote the demo deck to ${out}: ${deck.d.counts.plates} plates, ${deck.d.moves.length} moves`)
