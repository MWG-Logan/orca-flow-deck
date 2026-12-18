// Your open PRs as plates: one plate per PR, or per stack of PRs (a PR whose base is another open
// PR's branch sits on it, prs.ts). Pure. dview.ts places each plate in the rail and draws its page;
// the Pocock flow adds its own plates (flowview.ts).
import { plainTitle } from './events'
import type { NextStep, PrItem, PrView } from './prs'

export type PrPlate = {
  /** `pr:<url of the stack's bottom PR>`. */
  id: string
  /** The bottom PR's title in plain words; a stack says how many it holds. */
  name: string
  repo: string
  /** Bottom first. */
  prs: PrItem[]
  /** Who the plate waits on: the reviewers you asked, CI, the merge queue. */
  waitingOn: string[]
  /** The one next step that moves the plate: the most urgent of its PRs'. */
  next: NextStep
  /** The newest update of any of its PRs (ISO). */
  updatedAt: string
}

const TONE_RANK: Record<NextStep['tone'], number> = { danger: 0, warning: 1, success: 2, accent: 3, neutral: 4 }

export function prPlates(view: PrView): PrPlate[] {
  return view.lanes.flatMap((lane) =>
    lane.groups.map((g): PrPlate => {
      const first = g.items[0]
      const waitingOn = [...new Set(g.items.filter((i) => i.next.owner !== 'you').flatMap((i) => i.next.who.split(/,\s*/)))]
      const next = [...g.items].sort((a, b) => TONE_RANK[a.next.tone] - TONE_RANK[b.next.tone])[0].next
      return {
        id: `pr:${first.url}`,
        name: g.stack ? `${plainTitle(first.title)} (stack of ${g.items.length})` : plainTitle(first.title),
        repo: g.repo,
        prs: g.items,
        waitingOn,
        next,
        updatedAt: g.items.map((i) => i.updatedAt).sort().pop() ?? ''
      }
    })
  )
}
