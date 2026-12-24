import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import WebSocket from 'ws'
import { z } from 'zod'
import type { ChatMessage } from '../shared/messages.ts'
import { createLlm, type Llm } from '../server/llm.ts'
import { createModerator, isBlocklisted } from '../server/moderation.ts'
import { createRateLimit } from '../server/rateLimit.ts'
import { base, call, createMatch, fakeAi, fan, local, pool } from './harness.ts'

const signUp = async (): Promise<string> => (await call('/api/auth/signup', { body: fan() })).body.token
const say = (token: string | undefined, text: unknown, id = 'demo') => call(`/api/matches/${id}/chat`, { token, body: { text } })

test('blocklist catches abuse, including disguised words', () => {
  const abusive = [
    'fuck you', 'FUUUCK off', 'f.u.c.k', 'f u c k this', 'f**k', 'fučk', 'fu\u200bck', 'b1tch', 'you b@stard', 'what an a$$hole',
    'tu chutiya hai', 'madarchod', 'bhenchooood', 'saale harami', 'चूतिया है ये', 'kill yourself', 'I will kill you',
    'you are an idiot', "you're such a loser", 'go die',
  ]
  for (const text of abusive) assert.ok(isBlocklisted(text), `should block: ${text}`)
})

test('blocklist leaves cricket talk alone', () => {
  const fine = [
    'he smashed him over midwicket', 'that bowler got murdered', 'kill the run rate!', 'killer yorker', 'what a shot!!!',
    'KON 145/4 in 15.3', '4 4 6 W 1 1', '100* for Rudra', 'this pitch is dead', 'I love you guys', 'Scunthorpe', 'shiitake',
    'die hard fan here', 'brilliant assist', 'दादा क्या शॉट है', 'kya maara hai yaar', 'Rand is a currency', '💚🏏', 'you are the best',
    'this over is trash', 'randip on strike',
  ]
  for (const text of fine) assert.ok(!isBlocklisted(text), `should allow: ${text}`)
})

test('the AI decides what the blocklist does not, and an outage does not close the chat', async () => {
  const answer = (abusive: boolean): Llm => async ({ schema }) => schema.parse({ abusive })
  assert.equal(await createModerator(answer(true))('subtle insult'), true)
  assert.equal(await createModerator(answer(false))('nice ball'), false)
  // The AI cannot overrule the blocklist.
  assert.equal(await createModerator(answer(false))('fuck you'), true)
  const broken: Llm = async () => {
    throw new Error('test outage')
  }
  for (const llm of [broken, null]) {
    assert.equal(await createModerator(llm)('nice ball'), false)
    assert.equal(await createModerator(llm)('fuck you'), true)
  }
})

test('AI client: uses the second provider when the first fails, and never waits past its deadline', async () => {
  let reply: Record<string, () => Promise<[number, string]>> = {}
  const server = createServer(async (req, res) => {
    const [status, content] = await reply[req.url!]!()
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  const provider = (path: string) => ({ name: path, url: `http://localhost:${(server.address() as AddressInfo).port}${path}`, key: 'k', model: 'm', effort: 'low' })
  const llm = createLlm([provider('/a'), provider('/b')])!
  const ask = (timeoutMs = 2000) => llm({ system: 's', user: 'u', schema: z.object({ n: z.number() }), timeoutMs })
  const good = async (): Promise<[number, string]> => [200, '{"n": 2}']

  try {
    for (const bad of [[429, '{}'], [200, 'not json'], [200, '{"n": "two"}']] as [number, string][]) {
      reply = { '/a': async () => bad, '/b': good }
      assert.deepEqual(await ask(), { n: 2 })
    }
    reply = { '/a': async () => [500, ''], '/b': async () => [500, ''] }
    await assert.rejects(ask(), /\/a: HTTP 500.*\/b: HTTP 500/)

    reply = { '/a': () => wait(1500).then(good), '/b': good }
    const start = Date.now()
    await assert.rejects(ask(200))
    assert.ok(Date.now() - start < 1000)
  } finally {
    server.closeAllConnections()
    server.close()
  }
  assert.equal(createLlm([]), null)
})

test('rate limit counts any 10 seconds, not fixed slots', local, async () => {
  const waitTime = createRateLimit(pool, 'test', 5, 10_000)
  const key = randomUUID()
  const passTime = (seconds: number) =>
    pool.query('UPDATE rate_limits SET attempts = ARRAY(SELECT t - make_interval(secs => $2) FROM unnest(attempts) t) WHERE key = $1', [`test:${key}`, seconds])
  assert.equal(await waitTime(key), 0)
  await passTime(8)
  for (let i = 0; i < 4; i++) assert.equal(await waitTime(key), 0)
  const wait = await waitTime(key)
  assert.ok(wait > 0 && wait <= 2000, `${wait}`)
  assert.equal(await waitTime(randomUUID()), 0)
  // Only the first attempt is now old enough to be forgotten, which frees one place.
  await passTime(2.5)
  assert.equal(await waitTime(key), 0)
  assert.ok((await waitTime(key)) > 5000)
})

test('the sixth message in 10 seconds is a 429, and blocked messages count', async () => {
  const token = await signUp()
  const start = Date.now()
  const statuses = []
  for (const text of ['one', 'two', 'fuck you', 'four', 'five', 'six']) statuses.push((await say(token, text)).status)
  assert.ok(Date.now() - start < 10_000, 'sending took too long for the limit to matter')
  assert.deepEqual(statuses, [201, 201, 422, 201, 201, 429])
  // Another fan is not affected.
  assert.equal((await say(await signUp(), 'hello')).status, 201)
})

test('sending at the same instant does not get round the limit', async () => {
  const token = await signUp()
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => say(token, `message ${i}`)))
  assert.equal(results.filter((r) => r.status === 201).length, 5)
  assert.equal(results.filter((r) => r.status === 429).length, 7)
})

test('chat needs a login, a real match and a sensible message', async () => {
  const token = await signUp()
  assert.equal((await say(undefined, 'hi')).status, 401)
  assert.equal((await say(token, 'hi', 'nope')).status, 404)
  for (const text of ['', '   ', undefined, 5, 'x'.repeat(281), 'a\0b']) assert.equal((await say(token, text)).status, 400)
  assert.equal((await call('/api/matches/nope/chat')).status, 404)
})

test('an abusive display name is refused', async () => {
  assert.equal((await call('/api/auth/signup', { body: { ...fan(), name: 'Fuck You' } })).status, 422)
})

test('messages reach every fan of that match live, and blocked ones reach nobody', local, async () => {
  const [id, other] = await Promise.all([createMatch(), createMatch()])
  const listen = async (matchId: string) => {
    const got: ChatMessage[] = []
    const socket = new WebSocket(`${base!.replace('http', 'ws')}/ws?matchId=${matchId}`)
    socket.on('message', (data) => got.push(JSON.parse(String(data))))
    await new Promise((resolve) => socket.once('open', resolve))
    return { got, socket }
  }
  const [a, b, elsewhere] = await Promise.all([listen(id), listen(id), listen(other)])
  const token = await signUp()

  const normal = fakeAi.answer
  fakeAi.answer = async ({ user, schema }) => schema.parse({ abusive: user.includes('subtle insult') })
  try {
    assert.equal((await say(token, 'a subtle insult', id)).status, 422)
  } finally {
    fakeAi.answer = normal
  }
  const { status, body } = await say(token, '  <b>What a match!</b> 🏏 ', id)
  assert.equal(status, 201)
  assert.equal(body.message.text, '<b>What a match!</b> 🏏')
  for (let i = 0; i < 100 && !(a.got.length && b.got.length); i++) await wait(10)
  await wait(50)

  assert.deepEqual([a.got, b.got, elsewhere.got], [[body.message], [body.message], []])
  assert.deepEqual((await call(`/api/matches/${id}/chat`)).body.messages, [body.message])
  assert.ok(!JSON.stringify(body.message).includes('@example.com'))
  for (const { socket } of [a, b, elsewhere]) socket.close()
})
