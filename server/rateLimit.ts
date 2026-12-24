/** Allows a number of attempts in any window of time. Returns 0, or how many ms to wait. */
export function createRateLimit(limit: number, windowMs: number, now = Date.now) {
  // shortcut: counted per server instance, move to Redis when a second instance is added.
  const attempts = new Map<string, number[]>()
  return (key: string) => {
    const cutoff = now() - windowMs
    if (attempts.size > 10_000) {
      for (const [other, times] of attempts) if (times.at(-1)! <= cutoff) attempts.delete(other)
    }
    const recent = (attempts.get(key) ?? []).filter((time) => time > cutoff)
    if (recent.length >= limit) return recent[0]! - cutoff
    attempts.set(key, [...recent, now()])
    return 0
  }
}
