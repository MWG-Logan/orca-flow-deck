// The GitHub budget the deck reads against. GitHub gives a user 5,000 GraphQL points an hour, shared
// with gh and everything else signed in as them, and refuses all of it once they are gone. So the
// deck stops reading while less than a quarter of the hour is left (until GitHub resets the hour),
// and backs off when GitHub refuses for its rate limit (the per-minute limits never show in the
// hourly count). Pure: the worker keeps the Budget and asks before every read.

export type RateLimit = { remaining: number; limit: number; resetAt: string }

/** Paused until `until` (ms), for `reason`; `backoffMs` is the last back-off, doubled on the next refusal. */
export type Budget = { until: number | null; reason: string; backoffMs: number }

export const OPEN: Budget = { until: null, reason: '', backoffMs: 0 }

/** The share of the hour that must be left to keep reading. */
export const LOW_SHARE = 0.25
export const BACKOFF_START = 5 * 60_000
export const BACKOFF_MAX = 60 * 60_000

/** `rateLimit{remaining limit resetAt}` from an answer that asked for it. */
export function rateLimitOf(answer: unknown): RateLimit | null {
  const r = (answer as { data?: { rateLimit?: Partial<RateLimit> | null } } | null)?.data?.rateLimit
  if (!r || typeof r.remaining !== 'number' || typeof r.limit !== 'number' || typeof r.resetAt !== 'string') return null
  return { remaining: r.remaining, limit: r.limit, resetAt: r.resetAt }
}

/** After an answer: pause until the reset when the hour runs low; otherwise reading goes on, any back-off over. */
export function afterAnswer(b: Budget, rate: RateLimit | null, now: number): Budget {
  if (!rate) return b
  if (rate.remaining < rate.limit * LOW_SHARE) {
    const reset = Date.parse(rate.resetAt)
    return { until: Number.isFinite(reset) ? reset : now + BACKOFF_START, reason: `${rate.remaining} of ${rate.limit} GitHub points left this hour`, backoffMs: 0 }
  }
  return paused(b, now) ? b : OPEN
}

/** gh's words when GitHub refuses for a rate limit, primary or secondary. */
export const isRateLimited = (message: string): boolean => /rate limit|abuse detection/i.test(message)

/** After a failed read: a rate-limit refusal backs off (5 minutes, doubling, at most an hour); any other error changes nothing. */
export function afterError(b: Budget, message: string, now: number): Budget {
  if (!isRateLimited(message)) return b
  const backoffMs = Math.min(BACKOFF_MAX, b.backoffMs ? b.backoffMs * 2 : BACKOFF_START)
  return { until: now + backoffMs, reason: 'GitHub refused for its rate limit', backoffMs }
}

export const paused = (b: Budget, now: number): boolean => b.until !== null && now < b.until

/** What the deck says while paused. */
export function pausedMessage(b: Budget): string {
  const at = b.until === null ? '' : new Date(b.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return `${b.reason}: paused until ${at}`
}
