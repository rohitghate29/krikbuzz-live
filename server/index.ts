import type { BallMessage } from '../shared/messages.ts'
import { createApp } from './app.ts'
import { seedAdmin } from './auth.ts'
import { createCommentary } from './commentary.ts'
import { createPool, migrate, warmUp } from './db.ts'
import { createHub } from './hub.ts'
import { createLlm, providersFrom } from './llm.ts'
import { announce } from './predictions.ts'
import { createPush } from './push.ts'
import { seedMatches, startSimulator } from './simulator.ts'
import { createSummaries } from './summary.ts'

const { DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = '3000' } = process.env
if (!DATABASE_URL) throw new Error('DATABASE_URL is not set')
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')

const pool = createPool(DATABASE_URL)
await migrate(pool)
await seedMatches(pool)
await warmUp(pool)
if (ADMIN_EMAIL && ADMIN_PASSWORD) await seedAdmin(pool, ADMIN_EMAIL, ADMIN_PASSWORD)

const llm = createLlm(providersFrom(process.env))
if (!llm) console.warn('No GROQ_API_KEY or GEMINI_API_KEY is set, so AI features are off')

const backgroundLlm = createLlm(providersFrom(process.env, true))
const commentary = await createCommentary(pool, backgroundLlm)
const summaries = createSummaries(pool, backgroundLlm)
// Each host sets its own variable.
const { RAILWAY_PUBLIC_DOMAIN, RENDER_EXTERNAL_URL } = process.env
const siteUrl = RENDER_EXTERNAL_URL ?? (RAILWAY_PUBLIC_DOMAIN ? `https://${RAILWAY_PUBLIC_DOMAIN}` : 'https://example.com')
const push = await createPush(pool, siteUrl)
const hub = createHub(pool, process.env.REDIS_URL)
const onBall = (ball: BallMessage) => announce(pool, hub, ball, push, summaries)
const server = createApp({ pool, jwtSecret: JWT_SECRET, hub, llm, onBall, comment: commentary.comment, push, summaries }).listen(Number(PORT), (err) => {
  if (err) throw err
  console.log(`Krikbuzz Live on http://localhost:${PORT}`)
})

hub.attach(server)
const stopSimulator = startSimulator(pool, onBall, commentary.comment)
const stopWriting = commentary.start()

process.once('SIGTERM', () => {
  stopWriting()
  hub.close()
  server.close(async () => {
    await stopSimulator()
    await pool.end()
  })
})
