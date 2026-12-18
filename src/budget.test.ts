// The GitHub budget: when the deck stops reading, and when it starts again.
import { assert, test } from 'orca/testing'
import { afterAnswer, afterError, BACKOFF_MAX, BACKOFF_START, isRateLimited, OPEN, paused, pausedMessage, rateLimitOf } from './budget'

const NOW = Date.parse('2030-06-07T12:00:00Z')
const RESET = '2030-06-07T12:40:00Z'

test('the rate limit is read from any answer that asked for it', () => {
  assert.deepEqual(rateLimitOf({ data: { rateLimit: { remaining: 4000, limit: 5000, resetAt: RESET } } }), { remaining: 4000, limit: 5000, resetAt: RESET })
  assert.equal(rateLimitOf({ data: {} }), null)
  assert.equal(rateLimitOf(null), null)
})

test('plenty left: keep reading', () => {
  const b = afterAnswer(OPEN, { remaining: 1251, limit: 5000, resetAt: RESET }, NOW)
  assert.equal(paused(b, NOW), false)
})

test('under a quarter of the hour left: pause until GitHub resets the hour', () => {
  const b = afterAnswer(OPEN, { remaining: 1249, limit: 5000, resetAt: RESET }, NOW)
  assert.equal(paused(b, NOW), true)
  assert.equal(paused(b, Date.parse(RESET)), false, 'reads again from the reset')
  assert.match(pausedMessage(b), /^1249 of 5000 GitHub points left this hour: paused until \d{1,2}:\d{2}/)
})

test('GitHub refusing for its rate limit backs off, doubling up to an hour', () => {
  assert.equal(isRateLimited('gh: API rate limit already exceeded for user ID 2997336.'), true)
  assert.equal(isRateLimited('You have exceeded a secondary rate limit'), true)
  assert.equal(isRateLimited('gh: HTTP 502'), false)
  let b = afterError(OPEN, 'gh: API rate limit already exceeded for user ID 1.', NOW)
  assert.equal(b.until, NOW + BACKOFF_START)
  assert.match(pausedMessage(b), /^GitHub refused for its rate limit: paused until /)
  b = afterError(b, 'API rate limit exceeded', NOW)
  assert.equal(b.until, NOW + 2 * BACKOFF_START)
  for (let i = 0; i < 10; i++) b = afterError(b, 'API rate limit exceeded', NOW)
  assert.equal(b.until, NOW + BACKOFF_MAX)
})

test('another error leaves the budget as it was', () => {
  assert.equal(afterError(OPEN, 'gh: HTTP 502', NOW), OPEN)
})

test('a good answer with room to spare ends the back-off', () => {
  const backedOff = afterError(OPEN, 'API rate limit exceeded', NOW)
  const b = afterAnswer(backedOff, { remaining: 4900, limit: 5000, resetAt: RESET }, NOW + BACKOFF_START)
  assert.deepEqual(b, OPEN)
})
