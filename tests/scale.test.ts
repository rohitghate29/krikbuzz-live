import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import WebSocket from 'ws'
import type { BallMessage } from '../shared/messages.ts'
import { createHub } from '../server/hub.ts'
import { bowl } from '../server/simulator.ts'
import { startFakeRedis } from './fakeRedis.ts'
import { call, createMatch, fan, local, pool, startServer } from './harness.ts'

/** Two separate copies of the app, sharing only the database and Redis. */
async function startTwo(redisUrl?: string) {
  const hubs = [createHub(pool, redisUrl), createHub(pool, redisUrl)]
  const servers: Server[] = hubs.map((hub) => startServer(hub))
  servers.forEach((server, i) => hubs[i]!.attach(server))
  await Promise.all(servers.map((server) => server.listening || new Promise((resolve) => server.once('listening', resolve))))
  const urls = servers.map((server) => `http://localhost:${(server.address() as AddressInfo).port}`)
  return {
    hubs,
    urls,
    stop() {
      for (const hub of hubs) hub.close()
      for (const server of servers) server.close()
    },
  }
}

async function watch(url: string, matchId: string) {
  const messages: { type: string; seq?: number; text?: string }[] = []
  const delays: number[] = []
  const socket = new WebSocket(`${url.replace('http', 'ws')}/ws?matchId=${matchId}&since=0`)
  socket.on('message', (data) => {
    const message = JSON.parse(String(data))
    messages.push(message)
    if (message.type === 'ball') delays.push(Date.now() - Date.parse(message.at))
  })
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
  const seqs = () => messages.filter((m) => m.type === 'ball').map((m) => m.seq)
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 600 && !done(); i++) await wait(10)
  }
  return { socket, messages, delays, seqs, until }
}

const range = (to: number) => Array.from({ length: to }, (_, i) => i + 1)
const play = async (hub: { publish(ball: BallMessage): void }, id: string) => hub.publish((await bowl(pool, id))!)

test('fans on either instance get every ball and message through Redis', local, async () => {
  const fake = process.env.TEST_REDIS_URL ? null : await startFakeRedis()
  const two = await startTwo(process.env.TEST_REDIS_URL ?? fake!.url)
  try {
    await wait(300)
    const id = await createMatch()
    const [a, b] = await Promise.all(two.urls.map((url) => watch(url, id)))
    // The instances take turns to bowl.
    for (let i = 0; i < 20; i++) {
      await play(two.hubs[i % 2]!, id)
      await wait(20)
    }
    for (const f of [a!, b!]) {
      await f.until(() => f.seqs().length >= 20)
      assert.deepEqual(f.seqs(), range(20))
    }
    // Well under the one-second database check, so these came through Redis.
    const sorted = [...a!.delays, ...b!.delays].sort((x, y) => x - y)
    assert.ok(sorted[Math.floor(sorted.length * 0.9)]! < 200, `slow: ${sorted.join(' ')}`)

    const { token } = (await call('/api/auth/signup', { body: fan() })).body
    const said = await fetch(`${two.urls[0]}/api/matches/${id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'hello from the other side' }),
    })
    assert.equal(said.status, 201)
    for (const f of [a!, b!]) {
      await f.until(() => f.messages.some((m) => m.type === 'chat'))
      assert.equal(f.messages.filter((m) => m.type === 'chat').length, 1)
      f.socket.close()
    }
  } finally {
    two.stop()
    await fake?.stop()
  }
})

test('the chat limit is shared, so switching instance does not reset it', local, async () => {
  const two = await startTwo()
  try {
    const id = await createMatch()
    const { token } = (await call('/api/auth/signup', { body: fan() })).body
    const statuses = await Promise.all(
      range(10).map(async (i) => {
        const res = await fetch(`${two.urls[i % 2]}/api/matches/${id}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ text: `message ${i}` }),
        })
        return res.status
      }),
    )
    assert.equal(statuses.filter((status) => status === 201).length, 5)
  } finally {
    two.stop()
  }
})

test('if Redis goes down, no ball is lost, and speed returns when it comes back', local, async () => {
  let redis = await startFakeRedis()
  const two = await startTwo(redis.url)
  try {
    await wait(300)
    const id = await createMatch()
    const far = await watch(two.urls[1]!, id)
    const bowlFar = () => play(two.hubs[0]!, id)
    await bowlFar()
    await far.until(() => far.seqs().length === 1)

    await redis.stop()
    for (let i = 0; i < 3; i++) await bowlFar()
    await far.until(() => far.seqs().length === 4)
    assert.deepEqual(far.seqs(), range(4))

    redis = await startFakeRedis(redis.port)
    await wait(2500)
    far.delays.length = 0
    for (let i = 0; i < 5; i++) {
      await bowlFar()
      await wait(30)
    }
    await far.until(() => far.seqs().length === 9)
    assert.deepEqual(far.seqs(), range(9))
    assert.ok(far.delays.toSorted((x, y) => x - y)[2]! < 200, `slow after recovery: ${far.delays.join(' ')}`)
    far.socket.close()
  } finally {
    two.stop()
    await redis.stop()
  }
})
