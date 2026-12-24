import { createApp } from './app.ts'
import { seedAdmin } from './auth.ts'
import { createPool, migrate, warmUp } from './db.ts'
import { createHub } from './hub.ts'
import { announce } from './predictions.ts'
import { seedMatches, startSimulator } from './simulator.ts'

const { DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = '3000' } = process.env
if (!DATABASE_URL) throw new Error('DATABASE_URL is not set')
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')

const pool = createPool(DATABASE_URL)
await migrate(pool)
await seedMatches(pool)
await warmUp(pool)
if (ADMIN_EMAIL && ADMIN_PASSWORD) await seedAdmin(pool, ADMIN_EMAIL, ADMIN_PASSWORD)

const hub = createHub(pool)
const server = createApp(pool, JWT_SECRET, hub).listen(Number(PORT), (err) => {
  if (err) throw err
  console.log(`Krikbuzz Live on http://localhost:${PORT}`)
})

hub.attach(server)
const stopSimulator = startSimulator(pool, (ball) => announce(pool, hub, ball))

process.once('SIGTERM', () => {
  hub.close()
  server.close(async () => {
    await stopSimulator()
    await pool.end()
  })
})
