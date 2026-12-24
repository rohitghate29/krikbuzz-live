import { readFile } from 'node:fs/promises'
import pg from 'pg'

export function createPool(connectionString: string) {
  const pool = new pg.Pool({ connectionString })
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('Idle database connection failed:', err.message))
  return pool
}

export async function migrate(pool: pg.Pool) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  // One transaction with a lock, because two instances can start at the same time.
  await pool.query(`BEGIN; SELECT pg_advisory_xact_lock(727001); ${schema}; COMMIT;`)
}
