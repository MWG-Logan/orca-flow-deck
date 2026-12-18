// The deck as HTML: a pure function of the Deck and the frame's view state, so it is tested in Node and
// the frame only swaps it in. One page, no tabs: the plate rail, and the work in the middle (or one
// plate's page in its place). The look is in d-css.ts.
//
// Every control carries data attributes the frame reads:
//   data-plate-open="<id>"   open a plate's page       data-home         back to Home
//   data-rf="<filter>"       rail filter               data-fold="<k>"   fold or unfold a group
//   data-feed="<cat>"        Activity filter           data-setup        show quiet lines
//   data-pfeed="<cat>"       a plate page's filter     data-feedmore     the older Activity groups
//   data-url                 open a link               data-copymove     copy a Your move command
import { groupOf, type ActCat, type ActEvent } from './activity'
import { BASE_CSS } from './d-css'
import type { DView, PlatePage, RailGroup, RailGroupId } from './dview'
import type { Step } from './ladder'
import type { Deck } from './model'
import { clock, mmdd, type MoveItem, type WhyBit } from './yourmove'

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** "10s ago", "1m ago", "2h ago", "3d ago". */
export function ago(at: number | null, now: number): string {
  if (!at) return 'never'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`
}

/** "2m", "1h10m", "6d": a Your move row's age. */
export function age(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}h${m % 60}m` : `${h}h`
  return `${Math.floor(h / 24)}d`
}

export type RailFilter = 'all' | 'you' | 'stale'
export type FeedFilter = 'all' | ActCat

export type ViewState = {
  /** The open plate's id; none is Home. */
  plate?: string
  rail: RailFilter
  q: string
  folds: Record<string, boolean>
  feed: FeedFilter
  setup: boolean
  feedMore: boolean
  pfeed: 'all' | 'needs' | 'pr'
  /** The Your move row whose review menu is open. */
  menu?: string
  /** The installed agents for an agent review (the worker's `deck.agents`), once asked; why none, if so. */
  agents?: { id: string; name: string }[]
  agentsNote?: string
  /** The agent picked for an agent review; the first listed until one is picked. */
  agent?: string
}

export const freshView = (): ViewState => ({ rail: 'all', q: '', folds: {}, feed: 'all', setup: false, feedMore: false, pfeed: 'all' })

const DOT: Record<string, string> = { you: 'var(--you)', run: 'var(--run)', team: 'var(--team)', crit: 'var(--crit)', park: 'var(--park)' }
const GROUP_COLOR: Record<RailGroupId, string> = { you: 'var(--you)', running: 'var(--run)', others: 'var(--team)', stale: 'var(--crit)' }
const plateChip = (d: DView, id: string | null, name: string | null) => (id && name ? `<span class="chip plate" style="--pc:${d.colors[id] ?? 'var(--park)'}" data-plate-open="${esc(id)}">${esc(shortChip(name))}</span>` : '')

/** A plate chip's name: the plate's, without a closing quote and cut to fit ("QR tags "Scan on"" -> "QR tags"). */
export function shortChip(name: string): string {
  const cut = name.replace(/\s*["“][^"”]*["”]\s*$/, '')
  return cut.length > 26 ? `${cut.slice(0, 25).trimEnd()}…` : cut
}

// --- header ------------------------------------------------------------------------------------

function header(deck: Deck, d: DView, now: number): string {
  const c = d.counts
  const s = d.sources
  const dot = (ok: boolean) => `<i${ok ? '' : ' class="bad"'}>●</i>`
  // A source the settings leave off is not named at all.
  const all = [
    { s: s.github, name: 'GitHub', live: 'GitHub' },
    { s: s.flow, name: 'flow', live: 'flow' }
  ].filter((x) => x.s.on)
  return `<div class="top">
 <div class="brand">Flow Deck<small>${[`${c.plates} plate${c.plates === 1 ? '' : 's'}`, ...all.map((x) => `${x.name} ${ago(x.s.at, now)}`)].join(' · ')}</small></div>
 <div class="stats"><span class="stat you"><b>${c.you}</b> your move</span><span class="stat run"><b>${c.running}</b> running</span><span class="stat wait"><b>${c.others}</b> with others</span><span class="stat crit"><b>${c.stale}</b> stale</span><span class="stat"><b>${c.today}</b> today</span></div>
 <div class="grow"></div><span class="src">${all.length ? `live: ${all.map((x) => `${dot(x.s.ok)} ${x.live}`).join(' · ')}` : ''}</span><button type="button" class="btn sm ghost" id="refresh" title="Read every source again">↻</button>
</div>${deck.errors.length ? `<div class="errors">${deck.errors.map((e) => `<p><b>${esc(e.source)}</b> ${esc(e.message)}</p>`).join('')}</div>` : ''}`
}

// --- rail --------------------------------------------------------------------------------------

function spark(levels: number[]): string {
  return `<span class="spark">${levels.map((l) => `<i${l ? ` class="h${l}"` : ''}></i>`).join('')}</span>`
}

function rail(d: DView, v: ViewState): string {
  const c = d.counts
  const q = v.q.trim().toLowerCase()
  const chip = (id: RailFilter, label: string, cls = '') => `<button type="button" class="${[v.rail === id ? 'on' : '', cls].filter(Boolean).join(' ')}" data-rf="${id}">${label}</button>`
  const filters = `<div class="rfil">${chip('all', `All ${c.plates}`)}${chip('you', `You ${c.youPlates}`)}${c.stale ? chip('stale', `● ${c.stale} stale`, 'stl') : ''}</div>`
  const shown = (g: RailGroup) => (v.rail === 'all' ? true : v.rail === 'you' ? g.id === 'you' : g.id === 'stale')
  const out: string[] = []
  for (const g of d.rail) {
    if (!shown(g)) continue
    const rows = q ? g.rows.filter((r) => r.name.toLowerCase().includes(q)) : g.rows
    if (!rows.length) continue
    // With a plate open, With others and Stale start folded.
    const foldKey = `rail-${g.id}`
    const holdsOpen = !!v.plate && rows.some((r) => r.id === v.plate)
    const foldedByDefault = !!v.plate && !holdsOpen && (g.id === 'others' || g.id === 'stale')
    const folded = q ? false : (v.folds[foldKey] ?? foldedByDefault)
    const foldable = g.id === 'others' || g.id === 'stale'
    const tail = foldable ? `<span class="grow"></span><span class="fl">${folded ? '▸' : '▾'}</span>` : ''
    out.push(`<div class="rail-g${foldable ? ' fold' : ''}"${GROUP_COLOR[g.id] ? ` style="color:${GROUP_COLOR[g.id]}"` : ''}${foldable ? ` data-fold="${foldKey}"` : ''}>${esc(g.title)} <span class="c">${rows.length}</span>${tail}</div>`)
    if (folded) continue
    for (const r of rows) {
      const badge = r.badge ? `<span class="n ${r.badge.tone}">${esc(r.badge.text)}</span>` : '<span></span>'
      out.push(`<div class="rp${v.plate === r.id ? ' sel' : ''}" data-plate-open="${esc(r.id)}" title="${esc(r.name)}"><span class="dot" style="background:${DOT[r.dot]}"></span><span class="nm">${esc(r.name)}</span>${badge}<span class="ln">${spark(r.spark)}<span class="s">${esc(r.sub)}</span></span></div>`)
    }
  }
  if (q && !out.length) out.push(`<div class="rail-empty">No plate matches "${esc(v.q)}"</div>`)
  return `<aside class="rail">
 <label class="search"><input type="text" data-keep="search" value="${esc(v.q)}" placeholder="Find a plate…" spellcheck="false" autocomplete="off"><span class="kbd">/</span></label>
 ${filters}
 ${out.join('\n ')}
</aside>`
}

// --- Your move ---------------------------------------------------------------------------------

function whyHtml(d: DView, bits: WhyBit[]): string {
  const out: string[] = []
  bits.forEach((b, i) => {
    const prev = bits[i - 1]
    if (i > 0 && prev.kind !== 'pr') out.push('<span class="sep">|</span>')
    if (b.kind === 'pr') out.push(`<span class="pr" data-url="${esc(b.url)}"><span class="ref">${esc(b.ref)}</span><span class="ck ${b.ck}"></span><span class="rv ${b.rvTone}">${esc(b.rv)}</span></span>`)
    else if (b.kind === 'plate') out.push(plateChip(d, b.id, b.name))
    else out.push(`<span>${esc(b.text)}</span>`)
  })
  return out.join('')
}

/** The button of a Your move row, wired to what it does. */
export function moveButton(m: MoveItem): string {
  const cls = 'btn primary'
  if (m.action.kind === 'open') return `<button type="button" class="${cls}" data-url="${esc(m.action.url)}">${esc(m.button)}</button>`
  return `<button type="button" class="${cls}" data-copymove="${esc(m.id)}">${esc(m.button)}</button>`
}

/** A review row's menu: Copilot at Adaptive effort, or an agent picked from Orca's installed ones. */
export function reviewMenu(m: MoveItem, v: ViewState): string {
  if (m.action.kind !== 'open') return ''
  const url = esc(m.action.url)
  const agents = v.agents
  const picked = v.agent && agents?.some((a) => a.id === v.agent) ? v.agent : agents?.[0]?.id
  const agentPart = !agents
    ? '<span class="small">Listing Orca\'s agents…</span>'
    : agents.length
      ? `<select data-agentpick aria-label="Agent for the review">${agents.map((a) => `<option value="${esc(a.id)}"${a.id === picked ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select><button type="button" class="btn sm" data-agentreview="${url}">Start agent review</button>`
      : `<span class="small">${esc(v.agentsNote || 'Orca lists no agents')}</span>`
  return `<div class="revmenu"><button type="button" class="btn sm" data-copilot="${url}">Request Copilot review (Adaptive)</button><span class="sep">|</span>${agentPart}</div>`
}

function moveRow(d: DView, m: MoveItem, now: number, v: ViewState): string {
  const review = m.kind === 'review' && m.action.kind === 'open'
  const open = review && v.menu === m.id
  const more = review ? `<button type="button" class="btn primary more" data-revmenu="${esc(m.id)}" aria-expanded="${open}" title="Request a review">▾</button>` : ''
  const button = review ? `<span class="split">${moveButton(m)}${more}</span>` : moveButton(m)
  return `<div class="ny"><span class="bar"></span><div><div class="what"><span class="verb">${esc(m.verb)}</span> ${esc(m.what)}</div><div class="why">${whyHtml(d, m.why)}</div></div><div class="act">${button}<span class="age">${m.at ? age(now - m.at) : ''}</span></div>${open ? reviewMenu(m, v) : ''}</div>`
}

function yourMove(d: DView, now: number, v: ViewState): string {
  const rows = d.moves.map((m) => moveRow(d, m, now, v)).join('\n')
  const s = d.sources
  const from = [s.github.on ? 'your PRs' : '', s.flow.on ? 'the flow' : ''].filter(Boolean)
  const none = from.length
    ? 'Nothing waits on you. Every open thing is with a reviewer, CI or someone else.'
    : "Nothing is set up yet, and nothing was found: gh is not signed in, or no Git project in Orca has a GitHub remote. Sign in with gh auth login, or set your GitHub login and repositories in Orca's settings for this plugin."
  return `<section class="sec you">
 <div class="sec-h"><h2>Your move</h2><span class="count">${d.moves.length}</span><span class="hint">only where you act next${from.length ? ` · from ${from.join(' and ')}` : ''}</span></div>
 <div class="sec-b">${rows || `<div class="empty">${none}</div>`}</div>
</section>`
}

// --- Activity ----------------------------------------------------------------------------------

const ICON: Record<ActEvent['icon'], [string, string]> = { you: ['you', '!'], pr: ['pr', '⤵'], ok: ['pr', '✓'], me: ['me', '↩'], bad: ['bad', '✕'] }
const LEGEND: { id: FeedFilter; label: string; color: string | null }[] = [
  { id: 'all', label: 'All', color: null },
  { id: 'needs', label: 'Needs you', color: 'var(--you)' },
  { id: 'pr', label: 'Pull requests', color: 'var(--violet)' },
  { id: 'you', label: 'You', color: 'var(--dim)' }
]

function evRow(d: DView, e: ActEvent): string {
  const [cls, glyph] = ICON[e.icon]
  const tag = e.plateId ? plateChip(d, e.plateId, e.plate) : e.span > 1 ? `<span class="chip">${e.span} plates</span>` : ''
  const btn = e.url && e.open ? `<button type="button" class="btn sm ghost" data-url="${esc(e.url)}">${esc(e.open)}</button>` : ''
  const text = e.text ? ` ${esc(e.text)}` : ''
  return `<div class="ev${e.needs ? ' needs' : ''}${e.quiet ? ' dim' : ''}"><span class="tm">${clock(e.at)}</span><span class="ic ${cls}">${glyph}</span><span class="tx"><b>${esc(e.lead)}</b>${text}${e.sub ? `<span class="sub">${esc(e.sub)}</span>` : ''}</span><span class="tag">${tag}${btn}</span></div>`
}

const RECENT_GROUPS = new Set(['Last hour', 'Earlier this evening', 'This afternoon'])

function activity(d: DView, now: number, v: ViewState): string {
  const pool = d.activity.filter((e) => v.setup || !e.quiet)
  const counts: Record<string, number> = { all: pool.length }
  for (const e of pool) counts[e.cat] = (counts[e.cat] ?? 0) + 1
  const legend = LEGEND.map((f) => `<button type="button" class="f${v.feed === f.id ? ' on' : ''}" data-feed="${f.id}">${f.color ? `<span class="sw" style="background:${f.color}"></span>` : ''}${f.label} <i>${counts[f.id] ?? 0}</i></button>`).join('')
  const list = pool.filter((e) => v.feed === 'all' || e.cat === v.feed)
  const groups = new Map<string, ActEvent[]>()
  for (const e of list) {
    const g = groupOf(e.at, now)
    groups.set(g, [...(groups.get(g) ?? []), e])
  }
  const recent = [...groups].filter(([g]) => RECENT_GROUPS.has(g))
  const older = [...groups].filter(([g]) => !RECENT_GROUPS.has(g))
  // With nothing recent (a quiet morning), the older groups show without asking.
  const showOlder = v.feedMore || !recent.length
  const body = [...recent, ...(showOlder ? older : [])].map(([g, es]) => `<div class="fgrp">${esc(g)}</div>\n${es.map((e) => evRow(d, e)).join('\n')}`).join('\n')
  const more =
    older.length && !showOlder
      ? `<button type="button" class="more-x feedmore" data-feedmore>Show ${older.map(([g, es]) => `${g.toLowerCase()} (${es.length})`).join(' and ')} ▾</button>`
      : older.length && v.feedMore && recent.length
        ? `<button type="button" class="more-x feedmore" data-feedmore>Show less ▴</button>`
        : ''
  return `<section class="sec">
 <div class="sec-h"><h2>Activity</h2><span class="count">${pool.length}</span><span class="hint">last 36h · ${v.setup ? 'quiet lines shown' : 'quiet lines hidden'}</span></div>
 <div class="legend">${legend}<span class="grow"></span><button type="button" class="small setup" data-setup>${v.setup ? '☑' : '☐'} show quiet lines</button></div>
 ${body || '<div class="empty">Nothing in the last 36 hours.</div>'}
 ${more}
</section>`
}

// --- a plate's page ----------------------------------------------------------------------------


function pipeCells(steps: Step[]): string {
  return steps.map((s) => `<span class="s${s.state === 'todo' ? '' : ` ${s.state}`}" title="${esc(s.text)}">${esc(s.text)}</span>`).join('')
}

/** Rows of one rung, with PRs of one repo whose steps read the same folded into one ("flows #10, #13"). */
export function foldRows(rows: { label: string; url: string; steps: Step[] }[]): { label: string; url: string; steps: Step[] }[] {
  const out: { label: string; url: string; steps: Step[]; key: string }[] = []
  for (const r of rows) {
    const key = r.steps.map((s, i) => (i === 4 ? s.state : `${s.state}:${s.text}`)).join('|')
    const repo = r.label.split(' ')[0]
    const prev = out.at(-1)
    if (prev && prev.key === key && prev.label.split(' ')[0] === repo && r.steps[4]?.state === 'd') {
      prev.label = `${prev.label}, ${r.label.split(' ').pop()}`
      prev.steps = prev.steps.map((s, i) => (i === 4 ? r.steps[4] : s))
      continue
    }
    out.push({ ...r, key })
  }
  return out.map(({ key: _k, ...r }) => r)
}

function ladderHtml(p: PlatePage): string {
  const l = p.ladder
  if (!l || !l.rungs.length) return `<div class="ladder"><div class="empty">${p.flow ? 'No open tickets.' : 'Nothing to draw.'} ${esc(p.summary)}</div></div>`
  // Rungs with no steps (tickets, PRs) get no step header.
  const head = l.steps.length ? `<div class="pipe ph"><span class="lbl">PR</span>${l.steps.map((n) => `<span class="s na">${n}</span>`).join('')}</div>` : ''
  const rungs = l.rungs
    .map((r) => {
      const chips = r.chips.map((c) => `<span class="jr" data-url="${esc(c.url)}"><span class="key">${esc(c.key)}</span><span class="st ${c.cat}">${esc(c.status)}</span></span>`).join('')
      const who = r.who ? `<span class="chip you">${esc(r.who)}</span>` : ''
      const note = r.note ? `<span class="small">${esc(r.note)}</span>` : ''
      const pipes = foldRows(r.rows)
        .map((row) => `<div class="pipe"><span class="lbl" data-url="${esc(row.url)}" title="${esc(row.label)}">${esc(row.label)}</span>${pipeCells(row.steps)}</div>`)
        .join('')
      return `<div class="rung ${r.state}"><span class="o"></span><div>
 <div class="hd"><span class="ti">${esc(r.title)}</span>${chips}${who}${note}</div>
 ${r.sub ? `<div class="sub">${esc(r.sub)}</div>` : ''}
 ${pipes}
</div></div>`
    })
    .join('\n')
  return `<div class="ladder" style="--steps:${l.steps.length}">${head}\n${rungs}</div>`
}

function plateFeed(p: PlatePage, v: ViewState, now: number): string {
  const pool = p.events.filter((e) => !e.quiet)
  const list = pool.filter((e) => v.pfeed === 'all' || (v.pfeed === 'needs' ? e.cat === 'needs' : e.cat === 'pr' || e.cat === 'you')).slice(0, 12)
  const f = (id: ViewState['pfeed'], label: string, color: string | null) => `<button type="button" class="f${v.pfeed === id ? ' on' : ''}" data-pfeed="${id}">${color ? `<span class="sw" style="background:${color}"></span>` : ''}${label}</button>`
  const today = new Date(now).toDateString()
  const rows = list
    .map((e) => {
      const [cls, glyph] = ICON[e.icon]
      const tm = new Date(e.at).toDateString() === today ? clock(e.at) : mmdd(e.at)
      return `<div class="ev pev"><span class="tm">${tm}</span><span class="ic ${cls}">${glyph}</span><span class="tx">${esc(`${e.lead.replace(/:$/, '')}${e.text ? `: ${e.text}` : ''}`)}</span></div>`
    })
    .join('\n')
  return `<section class="sec"><div class="sec-h"><h2>Activity here</h2><span class="count">${pool.length}</span></div>
 <div class="legend pl">${f('all', 'All', null)}${f('needs', 'Needs you', 'var(--you)')}${f('pr', 'PRs', 'var(--violet)')}</div>
 ${rows || '<div class="empty">Nothing in the last 36 hours.</div>'}
</section>`
}

function platePage(p: PlatePage, now: number, v: ViewState): string {
  const l = p.ladder
  const epic = l?.epic ? `<span class="jr" data-url="${esc(l.epic.url)}"><span class="key">${esc(l.epic.key)}</span><span class="st ${l.epic.cat}">${esc(l.epic.status)}</span></span>` : ''
  const pr = l?.progress
  const bar = pr
    ? `<div style="margin-top:14px"><div class="blk-h" style="margin-bottom:6px">Spec <span class="hint">${pr.done} of ${pr.total} tickets landed or done${pr.rev ? ` · ${pr.rev} in PRs` : ''}${pr.prog ? ` · ${pr.prog} ready` : ''}${pr.todo ? ` · ${pr.todo} blocked or in triage` : ''}</span></div>` +
      `
 <div class="pbar" style="height:8px;max-width:820px">${[
   [pr.done, 'var(--ok)'],
   [pr.rev, 'var(--violet)'],
   [pr.prog, 'var(--blue)'],
   [pr.todo, '#34373e']
 ]
   .filter(([n]) => (n as number) > 0)
   .map(([n, c]) => `<i style="width:${((100 * (n as number)) / pr.total).toFixed(1)}%;background:${c}"></i>`)
   .join('')}</div></div>`
    : ''
  const m = p.move
  const whyText = m
    ? m.why
        .filter((b) => b.kind !== 'plate')
        .map((b) => (b.kind === 'pr' ? b.rv : b.kind === 'text' ? b.text : ''))
        .filter(Boolean)
        .join(' · ')
    : ''
  const nextbox = m
    ? `<div class="nextbox" style="align-self:start"><div class="k">Your move</div><div class="w">${esc(`${m.verb} ${m.what}`)}</div><div style="display:flex;gap:8px;align-items:center">${moveButton(m)}<span class="small">${esc(whyText)}</span></div></div>`
    : `<div class="nextbox other" style="align-self:start"><div class="k">Who has it</div><div class="w">${esc(p.ball ?? '')}</div></div>`
  return `<div class="crumb"><button type="button" class="bk" data-home>‹ Home</button><span>/</span><b>${esc(p.name)}</b><span class="grow"></span><span>Esc goes back</span></div>
<div class="phero">
 <div>
  <div style="display:flex;gap:8px;align-items:center"><span class="chip ${p.stateChip.tone}"><span class="d"></span>${esc(p.stateChip.text)}</span>${epic}<span class="small">· ${esc(p.moved)} · ${esc(p.detail)}</span></div>
  <div class="t">${esc(p.name)}</div>
  <div style="color:var(--dim);max-width:820px">${esc(p.summary)}</div>
  ${bar}
 </div>
 ${nextbox}
</div>
<div class="pcols">
 <section class="sec">
  <div class="sec-h"><h2>Path to done</h2><span class="hint">${p.flow ? (p.flow.kind === 'spec' ? 'tickets in blocking order · status from GitHub, landed work counted' : 'ready first, then in PRs, triage and blocked') : 'the PRs of the stack, bottom first'}</span></div>
  ${ladderHtml(p)}
 </section>
 <div style="display:flex;flex-direction:column;gap:16px">
  ${plateFeed(p, v, now)}
 </div>
</div>`
}

// --- the page ----------------------------------------------------------------------------------

export function renderDeck(deck: Deck, now: number, v: ViewState): string {
  const d = deck.d
  const page = v.plate ? d.pages[v.plate] : undefined
  const main = page ? platePage(page, now, v) : `${yourMove(d, now, v)}\n${activity(d, now, v)}`
  return `<div class="deck">${header(deck, d, now)}
<div class="D">
${rail(d, v)}
<main class="main">${main}</main>
</div></div>`
}

/** On top of the base look: controls as buttons, empty states, the toast. */
const EXTRA_CSS = `
html,body{background:var(--bg)}
.deck{min-height:100vh;display:flex;flex-direction:column;--accent:var(--you);--ink:var(--text);--ink-2:var(--dim);--ink-3:var(--mute);--surface:var(--panel2);--ground:var(--bg)}
.D{flex:1;min-height:0}
.D .rail{overflow:auto}
.rfil button,.legend button.f{font:inherit;cursor:pointer}
.rfil button{font-size:11px;border:1px solid var(--line2);border-radius:20px;padding:1px 8px;color:var(--dim);white-space:nowrap;background:none}
.rfil button.on{border-color:var(--blue);color:var(--text)}
.rfil button.stl{border-color:rgba(240,106,114,.45);color:var(--crit);background:var(--critbg)}
.rfil button:hover{color:var(--text)}
.search input{all:unset;flex:1;min-width:0;color:var(--text);font-size:12px}
.search input::placeholder{color:var(--mute)}
.search:focus-within{border-color:var(--blue)}
.rail-g.fold{cursor:pointer}.rail-g .fl{text-transform:none;letter-spacing:0;font-weight:400}
.rail-empty{padding:10px 14px;color:var(--mute);font-size:12px}
.chip.plate[data-plate-open],.pr[data-url],.jr[data-url],.lbl[data-url],.li[data-plate-open]{cursor:pointer}
.chip.plate[data-plate-open]:hover{color:var(--text)}
.legend button.f{background:none}
.legend button.f:hover{color:var(--text)}
.legend .setup{border:0;background:none;cursor:pointer;font:inherit;font-size:11.5px;color:var(--mute)}
button.more-x{width:100%;border:0;border-top:1px dashed var(--line2);background:none;cursor:pointer;font:inherit;font-size:11.5px;color:var(--mute);justify-content:center}
button.more-x:hover{color:var(--text)}
.empty{padding:12px 14px;color:var(--mute);font-size:12.5px}
.ny-c{padding:0 14px 10px 16px;border-bottom:1px solid var(--line)}
.nextbox.other{border-color:rgba(138,164,255,.3);background:var(--teambg)}
.nextbox.other .k{color:var(--team)}
.crumb .bk{cursor:pointer;font:inherit;font-size:12.5px}
.pipe.ph{margin:4px 0 0 34px}
.pipe.ph .lbl{color:var(--mute)}
.pipe.ph .s{border:0;color:var(--mute);height:14px}
.pipe .s.bad{background:var(--critbg);color:var(--crit)}
.pev{grid-template-columns:40px 18px 1fr}
.pev .tx{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.legend.pl{padding:8px 12px;display:flex}
.ev.pev .tx{white-space:normal;overflow:visible;text-overflow:clip;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.src i.bad{color:var(--crit)}
#refresh{padding:2px 6px}
.errors{border-bottom:1px solid var(--crit);padding:6px 20px;color:var(--crit);font-size:12.5px}.errors p{margin:2px 0}
.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1d1f24;color:#e7e8eb;border:1px solid #2e3036;border-radius:8px;padding:7px 14px;font-size:12.5px;z-index:9;box-shadow:0 6px 24px rgba(0,0,0,.35)}
.toast.bad{border-color:#f06a72;color:#f06a72}
`

export const DECK_CSS = `${BASE_CSS}\n${EXTRA_CSS}`
