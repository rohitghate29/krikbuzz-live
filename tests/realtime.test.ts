import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import WebSocket from 'ws'
import { newMatch } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { seedAdmin } from '../server/auth.ts'
import { fixtures } from '../server/fixtures.ts'
import { bowl } from '../server/simulator.ts'
import { base, call, fan, hub, local, pool } from './harness.ts'

/** Each test gets its own match, so tests in other files cannot add balls to it. */
async function createMatch() {
  const id = `test-${randomUUID()}`
  await pool.query('INSERT INTO matches (id, running, state) VALUES ($1, false, $2)', [id, newMatch(fixtures[0]!.teams, 1, 0)])
  return id
}

async function bowlLive(id: string, count = 1) {
  for (let i = 0; i < count; i++) hub.publish((await bowl(pool, id))!)
}

async function connect(id: string, since?: number) {
  const query = since === undefined ? '' : `&since=${since}`
  const socket = new WebSocket(`${base!.replace('http', 'ws')}/ws?matchId=${id}${query}`)
  const balls: BallMessage[] = []
  const delays: number[] = []
  socket.on('message', (data) => {
    const ball = JSON.parse(String(data))
    balls.push(ball)
    delays.push(Date.now() - Date.parse(ball.at))
  })
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
  return {
    socket,
    delays,
    seqs: () => balls.map((ball) => ball.seq),
    balls,
    async until(seq: number) {
      for (let i = 0; i < 500 && (balls.at(-1)?.seq ?? 0) < seq; i++) await wait(10)
    },
  }
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

test('50 fans get every ball, in order, within a second', local, async () => {
  const id = await createMatch()
  const fans = await Promise.all(Array.from({ length: 50 }, () => connect(id, 0)))
  await bowlLive(id, 20)
  await Promise.all(fans.map((f) => f.until(20)))
  for (const f of fans) {
    assert.deepEqual(f.seqs(), range(1, 20))
    assert.ok(Math.max(...f.delays) < 1000, `slowest ball took ${Math.max(...f.delays)} ms`)
    f.socket.close()
  }
  const stored = (await call(`/api/matches/${id}/balls`)).body.balls
  assert.deepEqual(fans[0]!.balls, stored)
})

test('fans who join or return mid-over get missed balls before live ones, with no gaps or repeats', local, async () => {
  const id = await createMatch()
  await bowlLive(id, 30)
  const bowling = bowlLive(id, 120)
  const fans = await Promise.all(
    range(0, 39).map(async (i) => {
      await wait(i * 8)
      const since = i % 30
      return { since, fan: await connect(id, since) }
    }),
  )
  await bowling
  await Promise.all(fans.map(({ fan: f }) => f.until(150)))
  for (const { since, fan: f } of fans) {
    assert.deepEqual(f.seqs(), range(since + 1, 150))
    f.socket.close()
  }
})

test('balls that never reached the hub, or arrive out of order, are repaired', local, async () => {
  const id = await createMatch()
  const f = await connect(id, 0)
  await bowlLive(id)
  const [second, third, fourth] = [await bowl(pool, id), await bowl(pool, id), await bowl(pool, id)]
  hub.publish(fourth!)
  hub.publish(second!)
  hub.publish(third!)
  hub.publish(fourth!)
  await bowlLive(id)
  await f.until(5)
  await wait(50)
  assert.deepEqual(f.seqs(), range(1, 5))
  f.socket.close()
})

test('odd "since" values: none, from the future, and older than what is stored', local, async () => {
  const id = await createMatch()
  await bowlLive(id, 10)
  await pool.query('DELETE FROM balls WHERE match_id = $1 AND seq <= 5', [id])
  const [none, future, old] = await Promise.all([connect(id), connect(id, 9999), connect(id, 2)])
  await bowlLive(id)
  await Promise.all([none, future, old].map((f) => f.until(11)))
  assert.deepEqual(none.seqs(), [11])
  assert.deepEqual(future.seqs(), [11])
  assert.deepEqual(old.seqs(), range(6, 11))
  for (const f of [none, future, old]) f.socket.close()
})

test('bad connections are refused', local, async () => {
  const id = await createMatch()
  const status = (path: string) =>
    new Promise((resolve) => {
      const socket = new WebSocket(base!.replace('http', 'ws') + path)
      socket.once('unexpected-response', (_req, res) => resolve(res.statusCode)).on('error', () => {})
    })
  assert.equal(await status('/ws?matchId=nope&since=0'), 404)
  assert.equal(await status('/ws'), 404)
  assert.equal(await status(`/ws?matchId=${id}&since=-1`), 400)
  assert.equal(await status(`/ws?matchId=${id}&since=abc`), 400)
  assert.equal(await status(`/other?matchId=${id}`), 404)
})

test('a fan who stops reading is cut off without delaying others', local, async () => {
  const id = await createMatch()
  const [slow, healthy] = await Promise.all([connect(id, 0), connect(id, 0)])
  const closed = new Promise((resolve) => slow.socket.once('close', resolve))
  slow.socket.pause()
  const ball = (await bowl(pool, id))!
  // Oversized balls fill the buffer quickly.
  const padded = { ...ball, padding: 'x'.repeat(500_000) }
  for (const seq of range(1, 40)) {
    hub.publish({ ...padded, seq })
    await wait(5)
  }
  await healthy.until(40)
  assert.deepEqual(healthy.seqs(), range(1, 40))
  slow.socket.resume()
  await closed
  assert.ok(slow.balls.length < 40)
  healthy.socket.close()
})

test('a ball bowled by an admin reaches fans', local, async () => {
  const id = await createMatch()
  const admin = fan()
  await seedAdmin(pool, admin.email, admin.password)
  const { token } = (await call('/api/auth/login', { body: admin })).body
  const f = await connect(id, 0)
  await call(`/api/matches/${id}/simulate`, { token, body: { action: 'ball' } })
  await f.until(1)
  assert.deepEqual(f.seqs(), [1])
  f.socket.close()
})
