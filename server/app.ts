import { fileURLToPath } from 'node:url'
import express, { type ErrorRequestHandler } from 'express'
import type pg from 'pg'
import { ZodError } from 'zod'
import type { BallMessage } from '../shared/messages.ts'
import { createAsk } from './ask.ts'
import { createAuth } from './auth.ts'
import type { Hub } from './hub.ts'
import { createChat } from './chat.ts'
import type { Commentator } from './commentary.ts'
import type { Llm } from './llm.ts'
import { createMatches } from './matches.ts'
import { createModerator } from './moderation.ts'
import { createPredictions } from './predictions.ts'
import type { Push } from './push.ts'
import type { Summaries } from './summary.ts'

const dist = fileURLToPath(new URL('../dist', import.meta.url))

const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof ZodError) return void res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid request' })
  // Body parser errors, such as malformed or oversized JSON, carry a 4xx status.
  if (err.status >= 400 && err.status < 500) return void res.status(err.status).json({ error: 'Invalid request' })
  console.error(err)
  res.status(500).json({ error: 'Something went wrong. Try again.' })
}

type Parts = {
  pool: pg.Pool
  jwtSecret: string
  hub: Hub
  // Answers fans who are waiting.
  llm: Llm | null
  // Called after each ball an admin bowls.
  onBall: (ball: BallMessage) => unknown
  comment?: Commentator
  push: Push
  summaries: Summaries
}

export function createApp({ pool, jwtSecret, hub, llm, onBall, comment, push, summaries }: Parts) {
  const app = express()
  const auth = createAuth(pool, jwtSecret)

  app.disable('x-powered-by')
  // One proxy (the host's) sits in front, so req.ip is the fan and not the proxy.
  app.set('trust proxy', 1)
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    })
    next()
  })
  app.use(express.json({ limit: '10kb' }))

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' })
  })
  // Lets the app work out how old a ball is, even if the phone's clock is wrong.
  app.get('/api/time', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ now: Date.now() })
  })
  app.use('/api/auth', auth.router)
  app.use(
    '/api/matches',
    createMatches(pool, auth, onBall, comment),
    createPredictions(pool, auth),
    createChat(pool, auth, hub, createModerator(llm)),
    createAsk(pool, auth, llm),
    summaries.router,
  )
  app.use('/api', push.router)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' })
  })

  app.use(express.static(dist))
  app.use(handleError)
  return app
}
