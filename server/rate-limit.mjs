/**
 * Small in-memory rate limiter for the sign-in, password reset and account activation routes.
 * Counters live in this process only: a restart clears them, which is fine for short lock-outs.
 */
export function createRateLimiter({ now = () => Date.now(), maxKeys = 20_000 } = {}) {
  const buckets = new Map()

  function prune(at) {
    if (buckets.size < maxKeys) return
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= at && bucket.blockedUntil <= at) buckets.delete(key)
    }
  }

  function bucketFor(key, windowMs, at) {
    let bucket = buckets.get(key)
    if (!bucket || (bucket.resetAt <= at && bucket.blockedUntil <= at)) {
      prune(at)
      bucket = { count: 0, resetAt: at + windowMs, blockedUntil: 0 }
      buckets.set(key, bucket)
    } else if (bucket.resetAt <= at) {
      bucket.count = 0
      bucket.resetAt = at + windowMs
    }
    return bucket
  }

  /** Milliseconds until `key` may try again, or 0 when it is not blocked. */
  function blockedFor(key) {
    const bucket = buckets.get(key)
    const at = now()
    return bucket && bucket.blockedUntil > at ? bucket.blockedUntil - at : 0
  }

  /**
   * Count a failure (a wrong password or code). Reaching `limit` failures inside `windowMs`
   * blocks the key for `blockMs`. Returns how many failures are left before the block.
   */
  function fail(key, { limit, windowMs, blockMs }) {
    const at = now()
    const bucket = bucketFor(key, windowMs, at)
    bucket.count += 1
    if (bucket.count >= limit) {
      bucket.blockedUntil = at + blockMs
      bucket.count = 0
      bucket.resetAt = at + windowMs
      return { blocked: true, remaining: 0, retryAfterMs: blockMs }
    }
    return { blocked: false, remaining: limit - bucket.count, retryAfterMs: 0 }
  }

  /**
   * Take one use of an allowance (for example "3 emails every 15 minutes").
   * Returns false, without counting, once the allowance is used up.
   */
  function take(key, { limit, windowMs }) {
    const at = now()
    const bucket = bucketFor(key, windowMs, at)
    if (bucket.count >= limit) return { allowed: false, retryAfterMs: Math.max(0, bucket.resetAt - at) }
    bucket.count += 1
    return { allowed: true, retryAfterMs: 0 }
  }

  function clear(key) {
    buckets.delete(key)
  }

  return { blockedFor, fail, take, clear }
}

/** "5 minutes", "1 minute", "30 seconds": a wait time in words for on-screen messages. */
export function waitInWords(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000))
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}
