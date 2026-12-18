// The deck's one frame, for both surfaces: the sidebar panel and the fullscreen custom editor for
// `*.flowdeck` files (whose text is ignored: it is only a handle to open). It asks the worker for the
// deck, redraws on `deck.changed`, keeps the view (open plate, rail filter and folds, the Activity
// filter) across redraws, and answers every click.
//
// Keys: `/` finds a plate, Enter in the search opens the first match, Esc clears the search, then
// goes back Home.
// Links open with shell.openExternal; Copy goes to the worker (`deck.act`), which is the only side
// that can reach the clipboard. A review row's ▾ menu asks the worker for a Copilot review or an
// agent review (`deck.act` too); the agents come from `deck.agents`, asked the first time a menu opens.
import type { OrcaFrameApi } from 'orca/frame'
import { DECK_CSS, esc, freshView, renderDeck, type ViewState } from './deck-html'
import type { Deck } from './model'

declare const orca: OrcaFrameApi

const STORE = 'flow-deck.view'
const view: ViewState = freshView()
let current: Deck | null = null
let root: HTMLElement
let toastTimer: ReturnType<typeof setTimeout> | undefined

// The rail's folds outlive a reload.
try {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<ViewState>
  if (saved.folds && typeof saved.folds === 'object') view.folds = saved.folds
} catch {
  // A fresh view.
}
const save = () => {
  try {
    localStorage.setItem(STORE, JSON.stringify({ folds: view.folds }))
  } catch {
    // Storage may be off; the view still works.
  }
}

function draw(): void {
  if (!current) return
  // A redraw (every deck.changed, every 30 s) must not lose the search box's focus or caret.
  const active = document.activeElement as HTMLInputElement | null
  const keep = active?.dataset.keep
  const caret = keep && active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null
  const scroll = window.scrollY
  root.innerHTML = renderDeck(current, Date.now(), view)
  window.scrollTo({ top: scroll })
  const el = keep ? root.querySelector<HTMLInputElement>(`[data-keep="${keep}"]`) : null
  if (el) {
    el.focus()
    if (caret) el.setSelectionRange(caret[0], caret[1])
  }
  save()
}

function toast(message: string, ok = true): void {
  document.querySelector('.toast')?.remove()
  const el = document.createElement('div')
  el.className = `toast${ok ? '' : ' bad'}`
  el.textContent = message
  document.body.append(el)
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.remove(), 2600)
}

async function load(refresh: boolean): Promise<void> {
  try {
    current = (await orca.plugin.request('deck.get', { refresh }, { timeoutMs: 120_000 })) as Deck
    if (view.plate && !current.d.pages[view.plate]) view.plate = undefined
    draw()
  } catch (error) {
    root.innerHTML = `<div class="errors"><p><b>Worker failed</b>: ${esc(String(error instanceof Error ? error.message : error))}</p></div>`
  }
}

async function openUrl(url: string): Promise<void> {
  // shell.openExternal needs the click itself as its user gesture.
  const result = (await orca.host.call('shell.openExternal', { url }).catch(() => null)) as { opened?: boolean } | null
  if (result && result.opened === false) toast('Orca did not open the link', false)
}

async function copy(text: string): Promise<void> {
  try {
    const out = (await orca.plugin.request('deck.act', { kind: 'copy', text }, { timeoutMs: 30_000 })) as { ok: boolean; message: string }
    toast(out.message, out.ok)
  } catch (error) {
    toast(String(error instanceof Error ? error.message : error), false)
  }
}

let acting = false

/** Asks the worker for a review, says how it went, and closes the menu when it worked. */
async function review(input: { kind: 'copilotReview'; url: string } | { kind: 'agentReview'; url: string; agent: string }): Promise<void> {
  if (acting) return
  acting = true
  try {
    const out = (await orca.plugin.request('deck.act', input, { timeoutMs: 60_000 })) as { ok: boolean; message: string }
    toast(out.message, out.ok)
    if (out.ok) {
      view.menu = undefined
      draw()
    }
  } catch (error) {
    toast(String(error instanceof Error ? error.message : error), false)
  } finally {
    acting = false
  }
}

async function loadAgents(): Promise<void> {
  try {
    const out = (await orca.plugin.request('deck.agents', undefined, { timeoutMs: 30_000 })) as { agents: { id: string; name: string }[]; message?: string }
    view.agents = out.agents
    view.agentsNote = out.message
  } catch (error) {
    view.agents = []
    view.agentsNote = String(error instanceof Error ? error.message : error)
  }
  draw()
}

// --- plates and Home ---------------------------------------------------------------------------

function openPlate(id: string): void {
  if (!current?.d.pages[id]) return
  view.plate = id
  view.pfeed = 'all'
  draw()
  window.scrollTo({ top: 0 })
}

function goHome(): void {
  view.plate = undefined
  draw()
  window.scrollTo({ top: 0 })
}

// --- keys --------------------------------------------------------------------------------------

function onKey(event: KeyboardEvent): void {
  // A key with no focused element targets the document, which has no closest().
  const target = (event.target instanceof Element ? event.target : document.body) as HTMLElement
  if (target.dataset.keep === 'search') {
    if (event.key === 'Escape') {
      event.preventDefault()
      view.q = ''
      ;(target as HTMLInputElement).blur()
      return draw()
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const first = root.querySelector<HTMLElement>('.rail .rp[data-plate-open]')?.dataset.plateOpen
      if (first) {
        view.q = ''
        ;(target as HTMLInputElement).blur()
        openPlate(first)
      }
    }
    return
  }
  if (target.closest('input,textarea,select')) return
  if (event.key === '/') {
    event.preventDefault()
    root.querySelector<HTMLInputElement>('[data-keep="search"]')?.focus()
    return
  }
  if (event.key === 'Escape' && view.plate) goHome()
}

// --- clicks ------------------------------------------------------------------------------------

function onClick(event: MouseEvent): void {
  const target = event.target as HTMLElement
  if (target.closest('textarea,input,select')) return
  const link = target.closest<HTMLElement>('[data-url]')
  if (link) {
    event.preventDefault()
    return void openUrl(link.dataset.url ?? '')
  }
  const copyMove = target.closest<HTMLElement>('[data-copymove]')?.dataset.copymove
  if (copyMove) {
    const m = current?.d.moves.find((x) => x.id === copyMove)
    if (m?.action.kind === 'copy') void copy(m.action.text)
    return
  }
  const menu = target.closest<HTMLElement>('[data-revmenu]')?.dataset.revmenu
  if (menu) {
    view.menu = view.menu === menu ? undefined : menu
    draw()
    if (view.menu && !view.agents?.length) void loadAgents()
    return
  }
  const copilot = target.closest<HTMLElement>('[data-copilot]')?.dataset.copilot
  if (copilot) return void review({ kind: 'copilotReview', url: copilot })
  const agentReview = target.closest<HTMLElement>('[data-agentreview]')?.dataset.agentreview
  if (agentReview) {
    const agent = view.agent && view.agents?.some((a) => a.id === view.agent) ? view.agent : view.agents?.[0]?.id
    if (agent) void review({ kind: 'agentReview', url: agentReview, agent })
    return
  }
  if (target.closest('#refresh')) return void load(true)
  if (target.closest('[data-home]')) return goHome()
  const rf = target.closest<HTMLElement>('[data-rf]')?.dataset.rf
  if (rf) {
    view.rail = view.rail === rf && rf !== 'all' ? 'all' : (rf as ViewState['rail'])
    return draw()
  }
  const fold = target.closest<HTMLElement>('[data-fold]')?.dataset.fold
  if (fold) {
    // A fold's default depends on the page (With others and Stale fold with a plate open).
    const isFolded = !!root.querySelector(`[data-fold="${CSS.escape(fold)}"] .fl`)?.textContent?.includes('▸')
    view.folds[fold] = !isFolded
    return draw()
  }
  const feed = target.closest<HTMLElement>('[data-feed]')?.dataset.feed
  if (feed) {
    view.feed = feed as ViewState['feed']
    return draw()
  }
  const pfeed = target.closest<HTMLElement>('[data-pfeed]')?.dataset.pfeed
  if (pfeed) {
    view.pfeed = pfeed as ViewState['pfeed']
    return draw()
  }
  if (target.closest('[data-setup]')) {
    view.setup = !view.setup
    return draw()
  }
  if (target.closest('[data-feedmore]')) {
    view.feedMore = !view.feedMore
    return draw()
  }
  const plate = target.closest<HTMLElement>('[data-plate-open]')?.dataset.plateOpen
  if (plate) return openPlate(plate)
}

async function main(): Promise<void> {
  const style = document.createElement('style')
  style.textContent = DECK_CSS
  document.head.append(style)
  root = document.createElement('div')
  document.body.append(root)
  root.innerHTML = '<div class="empty">Loading the deck…</div>'

  root.addEventListener('click', onClick)
  // The agent picked for a review outlives redraws.
  root.addEventListener('change', (event) => {
    const el = event.target as HTMLSelectElement
    if (el.dataset.agentpick !== undefined) view.agent = el.value
  })
  // The search writes straight into the view.
  root.addEventListener('input', (event) => {
    const el = event.target as HTMLInputElement
    if (el.dataset.keep !== 'search') return
    view.q = el.value
    draw()
  })
  document.addEventListener('keydown', onKey)

  // The editor's document is only a handle, asked for so Orca knows the editor is up. Never wait
  // on it: a sidebar panel has `orca.document` too, and there `get()` never answers.
  void orca.document?.get().catch(() => undefined)
  orca.plugin.on('deck.changed', (deck) => {
    if (!deck) return void load(false)
    current = deck as Deck
    if (view.plate && !current.d.pages[view.plate]) view.plate = undefined
    draw()
  })
  // Relative times ("3m", "1m ago") stay true between worker posts.
  setInterval(draw, 30_000)
  await load(false)
}

void main()
