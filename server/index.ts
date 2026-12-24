import { createApp } from './app.ts'
import { seedAdmin } from './auth.ts'
import { createPool, migrate } from './db.ts'
import { seedMatches, startSimulator } from './simulator.ts'

const { DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = '3000' } = process.env
if (!DATABASE_URL) throw new Error('DATABASE_URL is not set')
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')

const pool = createPool(DATABASE_URL)
await migrate(pool)
await seedMatches(pool)
if (ADMIN_EMAIL && ADMIN_PASSWORD) await seedAdmin(pool, ADMIN_EMAIL, ADMIN_PASSWORD)

const server = createApp(pool, JWT_SECRET).listen(Number(PORT), (err) => {
  if (err) throw err
  console.log(`Krikbuzz Live on http://localhost:${PORT}`)
})

const stopSimulator = startSimulator(pool)

process.once('SIGTERM', () => {
  server.close(async () => {
    await stopSimulator()
    await pool.end()
  })
})
