import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after } from 'node:test'
import type pg from 'pg'
import { newMatch } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { createApp } from '../server/app.ts'
import type { Llm } from '../server/llm.ts'
import { createPool, migrate } from '../server/db.ts'
import { fixtures } from '../server/fixtures.ts'
import { announce } from '../server/predictions.ts'
import { createSummaries } from '../server/summary.ts'
import { createPush, type Push } from '../server/push.ts'
import { createHub, type Hub } from '../server/hub.ts'
import { seedMatches } from '../server/simulator.ts'

// Set BASE_URL to run the contract tests against a deployed site instead of a local server.
const { BASE_URL, TEST_DATABASE_URL } = process.env
export const local = { skip: BASE_URL ? 'needs direct database access' : false }
export const secret = 'test-secret-that-is-long-enough-to-use'

// Stands in for the AI. A test can replace it to choose the answer or make it fail.
export const fakeAi: { answer: Llm } = { answer: async () => ({ abusive: false }) as never }

// Wicket alerts sent by the server, instead of really sending them.
export const sentAlerts: { endpoint: string; payload: string }[] = []
export const alertFailure: { statusCode: number | null } = { statusCode: null }

export let pool: pg.Pool
export let hub: Hub
export let push: Push
export let base = BASE_URL?.replace(/\/$/, '')
let server: Server | undefined

// Runs on import, so the server is ready before any test file goes further.
if (!base) {
  if (!TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL or BASE_URL')
  pool = createPool(TEST_DATABASE_URL)
  await Promise.all([migrate(pool), migrate(pool)])
  // Any test file can be the first to run on an empty database, as in CI.
  await seedMatches(pool)
  push = await createPush(pool, 'https://example.com', async ({ endpoint }, payload) => {
    if (alertFailure.statusCode) throw Object.assign(new Error('test failure'), { statusCode: alertFailure.statusCode })
    sentAlerts.push({ endpoint, payload })
  })
  hub = createHub(pool)
  server = startServer(hub)
  hub.attach(server)
  await new Promise((resolve) => server!.once('listening', resolve))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
}

after(async () => {
  hub?.close()
  server?.close()
  await pool?.end()
})

export async function call(path: string, options: { body?: unknown; token?: string } = {}) {
  const res = await fetch(base + path, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
    },
    body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body),
  })
  return { status: res.status, body: await res.json() }
}

/** The whole app, with stand-ins for the AI and push services. */
export function startServer(serverHub: Hub) {
  const llm: Llm = (request) => fakeAi.answer(request)
  const summaries = createSummaries(pool, llm)
  const onBall = (ball: BallMessage) => announce(pool, serverHub, ball, push, summaries)
  return createApp({ pool, jwtSecret: secret, hub: serverHub, llm, onBall, push, summaries }).listen(0)
}

/** Each test gets its own match, so tests in other files cannot add balls to it. */
export async function createMatch() {
  const id = `test-${randomUUID()}`
  await pool.query('INSERT INTO matches (id, running, state) VALUES ($1, false, $2)', [id, newMatch(fixtures[0]!.teams, 1, 0)])
  return id
}

export const fan = () => ({ email: `fan-${randomUUID()}@example.com`, password: 'correct horse', name: 'Test Fan' })
