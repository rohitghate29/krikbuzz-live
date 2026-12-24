import type pg from 'pg'

/**
 * Allows a number of attempts in any window of time. Returns 0, or how many ms to wait.
 * Kept in the database, so the limit is the same whichever server instance a fan reaches.
 */
export function createRateLimit(pool: pg.Pool, name: string, limit: number, windowMs: number) {
  return async (key: string) => {
    if (Math.random() < 0.01) {
      await pool.query("DELETE FROM rate_limits WHERE attempts[cardinality(attempts)] < now() - interval '1 hour'")
    }
    // One statement, so attempts made at the same instant wait for each other and are all counted.
    const { rows } = await pool.query<{ allowed: boolean; wait: number }>(
      `INSERT INTO rate_limits AS r (key, attempts, allowed) VALUES ($1, ARRAY[clock_timestamp()], true)
       ON CONFLICT (key) DO UPDATE SET (attempts, allowed) = (
         SELECT CASE WHEN count(*) < $2 THEN array_append(array_agg(t ORDER BY t), clock_timestamp()) ELSE array_agg(t ORDER BY t) END,
                count(*) < $2
         FROM unnest(r.attempts) t WHERE t > clock_timestamp() - make_interval(secs => $3)
       )
       RETURNING allowed, ceil(1000 * ($3 - extract(epoch FROM clock_timestamp() - attempts[1])))::int AS wait`,
      [`${name}:${key}`, limit, windowMs / 1000],
    )
    return rows[0]!.allowed ? 0 : Math.max(1, rows[0]!.wait)
  }
}
