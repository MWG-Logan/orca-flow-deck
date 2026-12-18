// The Pocock flow on the page (flow.ts reads it). Each spec becomes a plate: a rail row, and a page
// whose path to done is the spec's tickets in blocking order with their real status. Each repository
// also gets a backlog plate for the open tickets no spec holds. Your move gains what only you can do:
// triage new issues, pick up tickets ready for a human, ship a spec whose tickets have all landed,
// and close landed tickets that GitHub still counts as blockers.
//
// Pure: it adds to a DView that buildDView made, and draws nothing itself.

import type { Flow, Spec, Ticket, TicketStatus } from './flow'
import type { ChipCat, Ladder, Rung } from './ladder'
import { plateColor, type DView, type PlatePage, type RailGroupId, type RailRow } from './dview'
import type { MoveItem } from './yourmove'

const CAT: Record<TicketStatus, ChipCat> = { done: 'done', landed: 'done', 'in-pr': 'rev', frontier: 'prog', blocked: 'todo', triage: 'todo' }
const WORD: Record<TicketStatus, string> = { done: 'done', landed: 'landed', 'in-pr': 'in PR', frontier: 'ready', blocked: 'blocked', triage: 'triage' }
const TONE: Record<'you' | 'running' | 'others', 'you' | 'run' | 'team'> = { you: 'you', running: 'run', others: 'team' }

export const specPlateId = (repo: string, n: number) => `flow:${repo}#${n}`
export const backlogPlateId = (repo: string) => `flow:${repo}`

const issueUrl = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`
const pullUrl = (repo: string, n: number) => `https://github.com/${repo}/pull/${n}`
const labelSearch = (repo: string, label: string) => `https://github.com/${repo}/issues?q=${encodeURIComponent(`is:open label:"${label}"`)}`
const refs = (ns: number[]) => ns.map((n) => `#${n}`).join(', ')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const specName = (title: string) => title.replace(/^spec:\s*/i, '').trim() || title

/** What a rung says under a ticket's title. */
function ticketSub(t: Ticket, roles: Flow['roles']): string | null {
  const prs = refs(t.prs)
  switch (t.status) {
    case 'done':
      return null
    case 'landed':
      return t.prs.length ? `landed in ${prs}; still open on GitHub` : 'every ticket under it has landed; still open on GitHub'
    case 'in-pr':
      return `in ${prs}`
    case 'blocked':
      return `waits on ${refs(t.waitingOn)}`
    case 'triage':
      return t.role === 'info' ? `waiting for information (${roles.needsInfo})` : t.role === 'triage' ? `needs triage (${roles.needsTriage})` : 'no triage label yet'
    case 'frontier':
      return t.role === 'human' ? 'ready for a human' : 'ready for an agent'
  }
}

function rungsOf(repo: string, tickets: Ticket[], roles: Flow['roles']): Rung[] {
  let seenCur = false
  return tickets.map((t) => {
    const settled = t.status === 'done' || t.status === 'landed'
    // The first ticket that is moving (in a PR, else ready) is where the spec stands.
    const moving = t.status === 'in-pr' || t.status === 'frontier'
    const state: Rung['state'] = settled ? 'dn' : moving && !seenCur ? 'cur' : 'fut'
    if (state === 'cur') seenCur = true
    return {
      id: `#${t.number}`,
      title: t.title,
      chips: [{ key: `#${t.number}`, status: WORD[t.status], cat: CAT[t.status], url: t.url || issueUrl(repo, t.number) }],
      state,
      who: null,
      sub: ticketSub(t, roles),
      note: null,
      rows: []
    }
  })
}

function progressOf(tickets: Ticket[]): Ladder['progress'] {
  if (!tickets.length) return null
  const n = (...s: TicketStatus[]) => tickets.filter((t) => s.includes(t.status)).length
  return { done: n('done', 'landed'), rev: n('in-pr'), prog: n('frontier'), todo: n('blocked', 'triage'), total: tickets.length }
}

/** Landed tickets that some open, unsettled ticket still lists as a blocker on GitHub. */
function landedBlockers(flow: Flow, among: Ticket[]): Ticket[] {
  const open = [...flow.specs.flatMap((s) => s.tickets), ...flow.loose].filter((t) => t.open && t.status !== 'landed' && t.status !== 'done')
  const blocking = new Set(open.flatMap((t) => t.blockedBy))
  return among.filter((t) => t.status === 'landed' && blocking.has(t.number))
}

/** Your move items for one repository's flow. */
export function flowMoves(flow: Flow): MoveItem[] {
  const out: MoveItem[] = []
  const repo = flow.repo
  for (const s of flow.specs) {
    const id = specPlateId(repo, s.number)
    const plate = specName(s.title)
    const stale = landedBlockers(flow, s.tickets)
    if (stale.length) {
      const nums = stale.map((t) => t.number)
      const freed = [...flow.specs.flatMap((x) => x.tickets), ...flow.loose].filter((t) => t.open && t.ghBlocked && t.blockedBy.some((b) => nums.includes(b))).length
      out.push({
        id: `flow-close:${id}`,
        kind: 'fix',
        verb: 'Close',
        what: `${plural(stale.length, 'landed ticket')} GitHub still counts as ${stale.length === 1 ? 'a blocker' : 'blockers'}`,
        why: [{ kind: 'text', text: `${refs(nums)}: closing frees ${plural(freed, 'ticket')} on GitHub` }, { kind: 'plate', id, name: plate }],
        plateId: id,
        plate,
        button: 'Copy close',
        // gh closes one issue per command. The comment is fixed text: nothing from GitHub goes into a shell line.
        action: { kind: 'copy', text: nums.map((n) => `gh issue close ${n} -R ${repo} --comment "Landed; closing so the tickets it blocks show as ready."`).join('\n') },
        at: null,
        weight: 1
      })
    }
    const settled = s.counts.done + s.counts.landed
    if (s.integration?.draft && s.counts.total > 0 && settled === s.counts.total) {
      const url = flow.openPrs.find((p) => p.number === s.integration!.pr)?.url ?? pullUrl(repo, s.integration.pr)
      out.push({
        id: `flow-ship:${id}`,
        kind: 'merge',
        verb: 'Ship',
        what: `mark #${s.integration.pr} ready: every ticket has landed`,
        why: [{ kind: 'text', text: `${s.integration.branch} → ${s.integration.base}` }, { kind: 'plate', id, name: plate }],
        plateId: id,
        plate,
        button: 'Open PR',
        action: { kind: 'open', url },
        at: null,
        weight: 1
      })
    }
  }
  const bid = backlogPlateId(repo)
  const bname = backlogName(repo)
  const triage = flow.triage.needsTriage.length
  if (triage) {
    out.push({
      id: `flow-triage:${repo}`,
      kind: 'decision',
      verb: 'Triage',
      what: `${plural(triage, 'new issue')} in ${repo.split('/')[1]}`,
      why: [{ kind: 'text', text: `labelled ${flow.roles.needsTriage}` }, { kind: 'plate', id: bid, name: bname }],
      plateId: bid,
      plate: bname,
      button: 'Open',
      action: { kind: 'open', url: labelSearch(repo, flow.roles.needsTriage) },
      at: null,
      weight: triage
    })
  }
  const human = flow.frontier.filter((t) => t.role === 'human')
  if (human.length) {
    out.push({
      id: `flow-human:${repo}`,
      kind: 'ask',
      verb: 'Pick up',
      what: `${plural(human.length, 'ticket')} ready for a human`,
      why: [{ kind: 'text', text: `nothing blocks ${human.length === 1 ? 'it' : 'them'}: ${refs(human.slice(0, 5).map((t) => t.number))}${human.length > 5 ? '…' : ''}` }, { kind: 'plate', id: bid, name: bname }],
      plateId: bid,
      plate: bname,
      button: 'Open',
      action: { kind: 'open', url: labelSearch(repo, flow.roles.readyForHuman) },
      at: null,
      weight: human.length
    })
  }
  return out
}

/** When not every merged PR was read, how far back they were: older landings are not seen. */
function windowNote(flow: Flow): string {
  if (flow.mergedSince === null || !Number.isFinite(flow.mergedSince)) return ''
  return ` Merged PRs were read back to ${new Date(flow.mergedSince).toISOString().slice(0, 10)}; a ticket that landed before then shows as not landed.`
}

const backlogName = (repo: string) => `${repo.split('/')[1] ?? repo} backlog`

type FlowPlate = { row: RailRow; group: RailGroupId; page: PlatePage }

function groupOf(moves: number, inPr: number): 'you' | 'running' | 'others' {
  return moves ? 'you' : inPr ? 'running' : 'others'
}

function chipText(g: 'you' | 'running' | 'others'): string {
  return g === 'you' ? 'your move' : g === 'running' ? 'in PRs' : 'with others'
}

function specPlate(flow: Flow, s: Spec, moves: MoveItem[]): FlowPlate {
  const id = specPlateId(flow.repo, s.number)
  const mine = moves.filter((m) => m.plateId === id)
  const c = s.counts
  const g = groupOf(mine.length, c['in-pr'])
  const settled = c.done + c.landed
  const integ = s.integration ? ` Integration: #${s.integration.pr}, ${s.integration.branch} → ${s.integration.base}${s.integration.draft ? ' (draft)' : ''}.` : ''
  const parts = [`${settled} of ${c.total} tickets landed or done`, c['in-pr'] ? `${c['in-pr']} in PRs` : '', c.frontier ? `${c.frontier} ready` : '', c.triage ? `${c.triage} in triage` : '', c.blocked ? `${c.blocked} blocked` : '']
  const summary = `${parts.filter(Boolean).join(', ')}.${integ}${s.truncated ? ' Only the first 100 tickets were read.' : ''}${windowNote(flow)}`
  const ball = mine.length
    ? null
    : c['in-pr']
      ? `Reviewers and agents: ${plural(c['in-pr'], 'ticket')} in PRs`
      : c.frontier
        ? `Whoever picks up the next ticket: ${c.frontier} ready`
        : settled === c.total
          ? s.integration
            ? `The release: #${s.integration.pr} into ${s.integration.base}`
            : 'Nobody: every ticket has landed'
          : 'Blocked tickets wait on their blockers'
  return {
    group: g,
    row: {
      id,
      name: specName(s.title),
      dot: TONE[g],
      badge: mine.length ? { text: String(mine.length), tone: 'you' } : null,
      spark: [],
      sub: `${settled}/${c.total} landed${c.frontier ? ` · ${c.frontier} ready` : ''}${c.blocked ? ` · ${c.blocked} blocked` : ''}`
    },
    page: {
      id,
      name: specName(s.title),
      group: g,
      stateChip: { text: chipText(g), tone: TONE[g] },
      moved: `${flow.repo} #${s.number}`,
      detail: s.integration ? `${s.integration.branch} → ${s.integration.base}` : 'no integration PR',
      summary,
      move: mine[0] ?? null,
      ball,
      ladder: {
        steps: [],
        epic: { key: `#${s.number}`, summary: s.title, status: settled === c.total ? 'landed' : 'open', cat: settled === c.total ? 'done' : 'prog', url: s.url || issueUrl(flow.repo, s.number) },
        rungs: rungsOf(flow.repo, s.tickets, flow.roles),
        progress: progressOf(s.tickets)
      },
      events: [],
      flow: { repo: flow.repo, kind: 'spec' }
    }
  }
}

/** How many backlog tickets a page lists; the rest are counted. */
export const BACKLOG_RUNGS = 60

function backlogPlate(flow: Flow, moves: MoveItem[]): FlowPlate | null {
  const open = flow.loose.filter((t) => t.status !== 'done')
  if (!open.length) return null
  const id = backlogPlateId(flow.repo)
  const mine = moves.filter((m) => m.plateId === id)
  // Ready first, then in PRs, then triage, then blocked; landed last: they are as good as gone.
  const rank: Record<TicketStatus, number> = { frontier: 0, 'in-pr': 1, triage: 2, blocked: 3, landed: 4, done: 5 }
  const sorted = [...open].sort((a, b) => rank[a.status] - rank[b.status] || a.number - b.number)
  const n = (st: TicketStatus) => open.filter((t) => t.status === st).length
  const g = groupOf(mine.length, n('in-pr'))
  const parts = [`${plural(open.length, 'open ticket')} outside any spec`, n('frontier') ? `${n('frontier')} ready` : '', n('in-pr') ? `${n('in-pr')} in PRs` : '', n('triage') ? `${n('triage')} in triage` : '', n('blocked') ? `${n('blocked')} blocked` : '', n('landed') ? `${n('landed')} landed` : '']
  const shown = sorted.slice(0, BACKLOG_RUNGS)
  return {
    group: g,
    row: { id, name: backlogName(flow.repo), dot: TONE[g], badge: mine.length ? { text: String(mine.length), tone: 'you' } : null, spark: [], sub: `${n('frontier')} ready · ${n('triage')} in triage` },
    page: {
      id,
      name: backlogName(flow.repo),
      group: g,
      stateChip: { text: chipText(g), tone: TONE[g] },
      moved: flow.repo,
      detail: `default branch ${flow.defaultBranch}`,
      summary: `${parts.filter(Boolean).join(', ')}.${sorted.length > shown.length ? ` The first ${shown.length} are listed.` : ''}${windowNote(flow)}`,
      move: mine[0] ?? null,
      ball: mine.length ? null : 'Whoever picks up the next ready ticket',
      ladder: { steps: [], epic: null, rungs: rungsOf(flow.repo, shown, flow.roles), progress: null },
      events: [],
      flow: { repo: flow.repo, kind: 'backlog' }
    }
  }
}

/** The view with every repository's flow added: plates, pages, colours, Your move and counts. */
export function withFlows(view: DView, flows: Flow[]): DView {
  if (!flows.length) return view
  const moves = flows.flatMap(flowMoves)
  const plates = flows.flatMap((f) => [...f.specs.map((s) => specPlate(f, s, moves)), backlogPlate(f, moves)].filter((p): p is FlowPlate => !!p))
  const rail = view.rail.map((g) => ({ ...g, rows: [...g.rows, ...plates.filter((p) => p.group === g.id).map((p) => p.row)] }))
  const rows = (id: RailGroupId) => rail.find((g) => g.id === id)?.rows.length ?? 0
  return {
    ...view,
    rail,
    moves: [...view.moves, ...moves],
    pages: { ...view.pages, ...Object.fromEntries(plates.map((p) => [p.page.id, p.page])) },
    colors: { ...view.colors, ...Object.fromEntries(plates.map((p) => [p.page.id, plateColor(p.page.id)])) },
    counts: {
      ...view.counts,
      you: view.counts.you + moves.length,
      others: rows('others'),
      plates: view.counts.plates + plates.length,
      youPlates: rows('you')
    }
  }
}
