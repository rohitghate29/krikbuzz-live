import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import type pg from 'pg'
import { createApp } from '../server/app.ts'
import { createAuth, seedAdmin } from '../server/auth.ts'
import { createPool, migrate } from '../server/db.ts'

// Set BASE_URL to run the contract tests against a deployed site instead of a local server.
const { BASE_URL, TEST_DATABASE_URL } = process.env
const local = { skip: BASE_URL ? 'needs direct database access' : false }
const secret = 'test-secret-that-is-long-enough-to-use'

let base = BASE_URL?.replace(/\/$/, '')
let pool: pg.Pool
let server: Server | undefined

before(async () => {
  if (base) return
  if (!TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL or BASE_URL')
  pool = createPool(TEST_DATABASE_URL)
  await Promise.all([migrate(pool), migrate(pool)])
  server = createApp(pool, secret).listen(0)
  await new Promise((resolve) => server!.once('listening', resolve))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

after(async () => {
  server?.close()
  await pool?.end()
})

async function call(path: string, options: { body?: unknown; token?: string } = {}) {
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

const fan = () => ({ email: `fan-${randomUUID()}@example.com`, password: 'correct horse', name: 'Test Fan' })

test('health returns exactly the contract body', async () => {
  assert.deepEqual(await call('/api/health'), { status: 200, body: { status: 'ok' } })
})

test('unknown API paths return a JSON 404', async () => {
  assert.equal((await call('/api/nope')).status, 404)
})

test('signup, login and token use', async () => {
  const input = fan()
  const signup = await call('/api/auth/signup', { body: input })
  assert.equal(signup.status, 201)
  assert.deepEqual(Object.keys(signup.body.user).sort(), ['email', 'id', 'name', 'role'])
  assert.equal(signup.body.user.role, 'fan')

  const login = await call('/api/auth/login', { body: { ...input, email: ` ${input.email.toUpperCase()} ` } })
  assert.equal(login.status, 200)
  assert.deepEqual(login.body.user, signup.body.user)

  const me = await call('/api/auth/me', { token: login.body.token })
  assert.deepEqual(me.body.user, signup.body.user)
})

test('signup ignores a role sent by the client', async () => {
  const { body } = await call('/api/auth/signup', { body: { ...fan(), role: 'admin' } })
  assert.equal(body.user.role, 'fan')
})

test('an email can only sign up once, even in parallel and in another case', async () => {
  const input = fan()
  const results = await Promise.all(
    [input.email, input.email.toUpperCase(), input.email].map((email) =>
      call('/api/auth/signup', { body: { ...input, email } }),
    ),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409])
})

test('bad input is a 400 with a readable message', async () => {
  for (const body of [{}, { ...fan(), email: 'nope' }, { ...fan(), password: 'short' }, { ...fan(), name: ' ' }, '{bad']) {
    const res = await call('/api/auth/signup', { body })
    assert.equal(res.status, 400)
    assert.equal(typeof res.body.error, 'string')
  }
})

test('wrong password and unknown email look the same', async () => {
  const input = fan()
  await call('/api/auth/signup', { body: input })
  const wrong = await call('/api/auth/login', { body: { ...input, password: 'wrong password' } })
  const unknown = await call('/api/auth/login', { body: fan() })
  assert.equal(wrong.status, 401)
  assert.deepEqual(wrong, unknown)
})

test('repeated failed logins are blocked for that email only', async () => {
  const input = fan()
  await Promise.all(Array.from({ length: 10 }, () => call('/api/auth/login', { body: input })))
  assert.equal((await call('/api/auth/login', { body: input })).status, 429)
  assert.equal((await call('/api/auth/login', { body: fan() })).status, 401)
})

test('missing, forged, unsigned and expired tokens are rejected', local, async () => {
  const { body } = await call('/api/auth/signup', { body: fan() })
  const subject = body.user.id
  const bad = [
    undefined,
    'garbage',
    jwt.sign({}, 'another-secret-that-is-long-enough', { subject }),
    jwt.sign({}, '', { subject, algorithm: 'none' }),
    jwt.sign({}, secret, { subject, expiresIn: -1 }),
    jwt.sign({}, secret, { subject: randomUUID() }),
  ]
  for (const token of bad) assert.equal((await call('/api/auth/me', { token })).status, 401)
})

test('admin guard: 401 for guests, 403 for fans, open to the seeded admin', local, async () => {
  const auth = createAuth(pool, secret)
  const guarded = express()
    .get('/', auth.requireUser, auth.requireAdmin, (_req, res) => void res.json({ ok: true }))
    .listen(0)
  try {
    const url = `http://localhost:${(guarded.address() as AddressInfo).port}/`
    const status = async (token?: string) =>
      (await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).status

    // Someone signs up with the admin's email before the first seed.
    const input = fan()
    const squatter = await call('/api/auth/signup', { body: input })
    assert.equal(await status(), 401)
    assert.equal(await status(squatter.body.token), 403)

    await seedAdmin(pool, input.email, 'the real admin password')
    assert.equal((await call('/api/auth/login', { body: input })).status, 401)
    const admin = await call('/api/auth/login', { body: { ...input, password: 'the real admin password' } })
    assert.equal(admin.body.user.role, 'admin')
    assert.equal(await status(admin.body.token), 200)
  } finally {
    guarded.close()
  }
})
