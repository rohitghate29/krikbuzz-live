import { readFile } from 'node:fs/promises'
import pg from 'pg'

const POOL_SIZE = 10

export function createPool(connectionString: string) {
  // Idle connections are kept, because opening them during a rush of fans delays everyone.
  const pool = new pg.Pool({ connectionString, max: POOL_SIZE, idleTimeoutMillis: 0 })
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('Idle database connection failed:', err.message))
  return pool
}

/** Opens every connection now, so the first rush of fans does not wait for them. */
export async function warmUp(pool: pg.Pool) {
  const connections = await Promise.all(Array.from({ length: POOL_SIZE }, () => pool.connect()))
  for (const connection of connections) connection.release()
}

export async function migrate(pool: pg.Pool) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  // One transaction with a lock, because two instances can start at the same time.
  await pool.query(`BEGIN; SELECT pg_advisory_xact_lock(727001); ${schema}; COMMIT;`)
}
