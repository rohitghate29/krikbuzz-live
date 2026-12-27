import { readFile } from 'node:fs/promises'
import pg from 'pg'

// Two versions run at once during a deploy, and Supabase's free plan allows 15 connections in all.
const POOL_SIZE = 7

export function createPool(connectionString: string) {
  // Idle connections are kept, because opening them during a rush of fans delays everyone.
  const pool = new pg.Pool({ connectionString, max: POOL_SIZE, idleTimeoutMillis: 0 })
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('Idle database connection failed:', err.message))
  return pool
}

/**
 * Opens every connection now, so the first rush of fans does not wait for them. If the database is short
 * of connections, the app starts with fewer and opens the rest later.
 */
export async function warmUp(pool: pg.Pool) {
  const connections = await Promise.allSettled(Array.from({ length: POOL_SIZE }, () => pool.connect()))
  for (const connection of connections) if (connection.status === 'fulfilled') connection.value.release()
  const failed = connections.find((connection) => connection.status === 'rejected')
  if (failed) console.warn('Started with fewer database connections:', failed.reason.message)
}

export async function migrate(pool: pg.Pool) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  // One transaction with a lock, because two instances can start at the same time.
  await pool.query(`BEGIN; SELECT pg_advisory_xact_lock(727001); ${schema}; COMMIT;`)
}
