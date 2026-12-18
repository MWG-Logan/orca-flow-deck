// What fits through Orca: one stored value may be at most 262144 bytes of JSON (storage.set throws
// past it) and one panel post 256 KiB (dropped past it). These trim a copy for storage, by size and
// oldest first; what the worker holds in memory, and so what the deck shows, stays whole.

export const VALUE_CAP = 262_144
/** Room left for what grows between two reads. */
export const VALUE_BUDGET = Math.floor(VALUE_CAP * 0.9)

export const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
export const fits = (value: unknown): boolean => bytesOf(value) <= VALUE_BUDGET

/** `items`, in their order, without the oldest ones: at least `over` bytes less, or empty. */
function dropOldest<T>(items: T[], over: number, at: (item: T) => number): T[] {
  const gone = new Set<T>()
  for (const item of [...items].sort((a, b) => at(a) - at(b))) {
    if (over <= 0) break
    over -= bytesOf(item) + 1
    gone.add(item)
  }
  return items.filter((item) => !gone.has(item))
}

/** The noticed changes, without the oldest ones when they do not fit. */
export function fitHistory<H extends { events: { at: number }[] }>(history: H): H {
  const over = bytesOf(history) - VALUE_BUDGET
  return over > 0 ? { ...history, events: dropOldest(history.events, over, (e) => e.at) } : history
}

type Trimmable = {
  gh: { data?: { history?: { nodes?: unknown[] } | null } | null } | null
}

/**
 * The sources as a restart needs them until its first read (seconds later): the merged PRs are the
 * part that grows, so the oldest merges go first.
 */
export function fitSources<S extends Trimmable>(sources: S): S {
  let out = sources
  const nodes = out.gh?.data?.history?.nodes
  let over = bytesOf(out) - VALUE_BUDGET
  if (over > 0 && nodes?.length) {
    const mergedAt = (n: unknown) => Date.parse((n as { mergedAt?: string | null })?.mergedAt ?? '') || 0
    const data = { ...out.gh!.data, history: { ...out.gh!.data!.history, nodes: dropOldest(nodes, over, mergedAt) } }
    out = { ...out, gh: { ...out.gh, data } }
    over = bytesOf(out) - VALUE_BUDGET
  }
  return out
}
