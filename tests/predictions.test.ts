import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import WebSocket from 'ws'
import { applyBall, currentInnings, newMatch, type Match } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { BUCKETS, endsOver, nextOver, openRun, pointsFor, recentBuckets, type Bucket } from '../shared/predictions.ts'
import { fixtures } from '../server/fixtures.ts'
import { announce } from '../server/predictions.ts'
import { bowl } from '../server/simulator.ts'
import { base, call, createMatch, fan, hub, local, pool } from './harness.ts'

const signUp = async (): Promise<{ token: string; user: { id: string } }> =>
  (await call('/api/auth/signup', { body: fan() })).body
const predict = (id: string, token: string, over: number, bucket: Bucket = '6-10', innings = 1) =>
  call(`/api/matches/${id}/predictions`, { token, body: { innings, over, bucket } })

async function bowlUntil(id: string, done: (ball: BallMessage) => boolean) {
  for (;;) {
    const ball = (await bowl(pool, id))!
    if (done(ball)) return ball
  }
}

test('points: 10 for the right bucket, 3 for the one beside it', () => {
  const points = (runs: number) => BUCKETS.map((bucket) => pointsFor(bucket, runs))
  assert.deepEqual([0, 5].map(points), [[10, 3, 0], [10, 3, 0]])
  assert.deepEqual([6, 10].map(points), [[3, 10, 3], [3, 10, 3]])
  assert.deepEqual([11, 36].map(points), [[0, 3, 10], [0, 3, 10]])
})

test('an over is locked from its first delivery, even a wide', () => {
  const start = newMatch(fixtures[0]!.teams, 4, 0)
  assert.deepEqual(nextOver(start), { runNo: 4, innings: 1, over: 1 })
  assert.equal(openRun(start, 1, 1), 4)

  const { striker, nonStriker } = currentInnings(start)
  const wide = applyBall(start, {
    striker: striker!,
    nonStriker: nonStriker!,
    bowler: fixtures[0]!.teams[1].players[5]!,
    batRuns: 0,
    extra: { type: 'wide', runs: 1 },
    wicket: null,
  })
  assert.equal(openRun(wide, 1, 1), null)
  assert.deepEqual(nextOver(wide), { runNo: 4, innings: 1, over: 2 })
  assert.equal(openRun(wide, 2, 1), 4)

  const inLastOver = (match: Match): Match => {
    const copy = structuredClone(match)
    currentInnings(copy).overRuns = Array(20).fill(1)
    return copy
  }
  assert.deepEqual(nextOver(inLastOver(wide)), { runNo: 4, innings: 2, over: 1 })
  const second = { ...wide, innings: [wide.innings[0]!, wide.innings[0]!] }
  assert.equal(nextOver(inLastOver(second)), null)
  assert.equal(openRun(second, 1, 20), null)
  assert.deepEqual(nextOver({ ...second, result: 'Match tied' }), { runNo: 5, innings: 1, over: 1 })
})

test('recent buckets count only finished overs', () => {
  const start = newMatch(fixtures[0]!.teams, 1, 0)
  const inn = start.innings[0]!
  const withOvers = (overRuns: number[], bowler: string | null, wickets = 2): Match => ({ ...start, innings: [{ ...inn, overRuns, bowler, wickets }] })
  assert.deepEqual(recentBuckets(start), { overs: 0, counts: [0, 0, 0] })
  assert.deepEqual(recentBuckets(withOvers([5, 6, 11], null)), { overs: 3, counts: [1, 1, 1] })
  // The over being bowled is left out, unless the innings has ended in it.
  assert.deepEqual(recentBuckets(withOvers([5, 6, 11], 'A')), { overs: 2, counts: [1, 1, 0] })
  assert.deepEqual(recentBuckets(withOvers([5, 6, 11], 'A', 10)), { overs: 3, counts: [1, 1, 1] })
  assert.deepEqual(recentBuckets(withOvers([20, 1, 1, 1, 1, 1, 1, 1, 1], null)), { overs: 8, counts: [8, 0, 0] })
})

test('predictions need a login, a real match and valid values', async () => {
  const { token } = await signUp()
  const send = (body: unknown, id = 'demo', auth: string | undefined = token) =>
    call(`/api/matches/${id}/predictions`, { token: auth, body })
  const good = { innings: 2, over: 20, bucket: '0-5' }
  assert.equal((await send(good, 'demo', '')).status, 401)
  assert.equal((await send(good, 'nope')).status, 404)
  for (const bad of [{ innings: 3 }, { over: 0 }, { over: 21 }, { over: 1.5 }, { over: '5' }, { bucket: '5-6' }, { bucket: undefined }]) {
    assert.equal((await send({ ...good, ...bad })).status, 400, JSON.stringify(bad))
  }
  assert.equal((await call('/api/matches/nope/leaderboard')).status, 404)
})

test('one prediction per fan per over, even when sent ten times at once', local, async () => {
  const id = await createMatch()
  const { token } = await signUp()
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => predict(id, token, 1, BUCKETS[i % 3])))
  assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(9).fill(409)])
  assert.equal((await predict(id, token, 2)).status, 201)
  assert.equal((await call(`/api/matches/${id}/predictions`, { token })).body.predictions.length, 2)
})

test('once a ball has been bowled, its over is always locked', local, async () => {
  const fans = await Promise.all(Array.from({ length: 6 }, signUp))
  for (let round = 0; round < 15; round++) {
    const id = await createMatch()
    // Four fans race the first ball. The last two ask after it is saved, so they must always lose.
    const racing = fans.slice(0, 4).map((f) => predict(id, f.token, 1))
    await bowl(pool, id)
    const late = await Promise.all(fans.slice(4).map((f) => predict(id, f.token, 1)))
    assert.deepEqual(late.map((r) => r.status), [409, 409])
    for (const { status } of await Promise.all(racing)) assert.ok(status === 201 || status === 409)
  }
})

test('points arrive after the over, and the leaderboard is sent live', local, async () => {
  const id = await createMatch()
  const fans = await Promise.all(BUCKETS.map(signUp))
  await Promise.all(fans.map((f, i) => predict(id, f.token, 1, BUCKETS[i])))

  const socket = new WebSocket(`${base!.replace('http', 'ws')}/ws?matchId=${id}&since=0`)
  const messages: { type: string; leaderboard?: unknown[] }[] = []
  socket.on('message', (data) => messages.push(JSON.parse(String(data))))
  await new Promise((resolve) => socket.once('open', resolve))

  let runs = 0
  for (let done = false; !done; ) {
    const board = (await call(`/api/matches/${id}/leaderboard`)).body.leaderboard
    assert.ok(board.every((entry: { points: number }) => entry.points === 0), 'points before the over ended')
    const ball = (await bowl(pool, id))!
    await announce(pool, hub, ball)
    runs += ball.runs
    done = endsOver(ball)
  }

  const expected = BUCKETS.map((bucket) => pointsFor(bucket, runs))
  for (const [i, f] of fans.entries()) {
    const { body } = await call(`/api/matches/${id}/leaderboard`, { token: f.token })
    assert.deepEqual([body.me.points, body.me.predictions, body.me.userId], [expected[i], 1, f.user.id])
    assert.deepEqual(body.leaderboard.map((e: { points: number }) => e.points), expected.toSorted((a, b) => b - a))
    assert.deepEqual(Object.keys(body.me).sort(), ['name', 'points', 'predictions', 'rank', 'userId'])
    const { predictions } = (await call(`/api/matches/${id}/predictions`, { token: f.token })).body
    assert.deepEqual(predictions, [{ runNo: 1, innings: 1, over: 1, bucket: BUCKETS[i], overRuns: runs, points: expected[i] }])
  }
  assert.equal((await call(`/api/matches/${id}/leaderboard`)).body.me, null)

  // It can arrive before or after the last ball, because only balls are kept in order.
  const boards = () => messages.filter((m) => m.type === 'leaderboard')
  for (let i = 0; i < 300 && !boards().length; i++) await wait(10)
  await wait(50)
  assert.deepEqual(boards().map((m) => m.leaderboard!.length), [3])
  socket.close()
})

test('when the match repeats, the same over can be predicted again and the leaderboard starts again', local, async () => {
  const id = await createMatch()
  const { token } = await signUp()
  await predict(id, token, 1)
  // An over that may never be bowled must not get points.
  await predict(id, token, 20, '6-10', 2)
  await bowlUntil(id, (ball) => ball.result !== null)

  const board = async () => (await call(`/api/matches/${id}/leaderboard`, { token })).body
  const pointsOf = async (runNo: number) =>
    (await call(`/api/matches/${id}/predictions`, { token })).body.predictions
      .filter((p: { runNo: number }) => p.runNo === runNo)
      .reduce((sum: number, p: { points: number | null }) => sum + (p.points ?? 0), 0)
  // The final table stays up until the next match starts.
  assert.equal((await board()).me.points, await pointsOf(1))

  const again = await predict(id, token, 1)
  assert.equal(again.status, 201)
  assert.equal(again.body.prediction.runNo, 2)
  const first = (await bowl(pool, id))!
  assert.equal(first.runNo, 2)
  // Same fan, new match: nothing is carried over.
  const { me } = await board()
  assert.deepEqual([me.points, me.predictions], [0, 0])
  await bowlUntil(id, endsOver)

  const { predictions } = (await call(`/api/matches/${id}/predictions`, { token })).body
  for (const p of predictions) assert.equal(p.points, p.overRuns === null ? null : pointsFor(p.bucket, p.overRuns))
  assert.equal((await board()).me.points, await pointsOf(2))
  // The first match's picks are still stored.
  assert.equal(predictions.filter((p: { runNo: number }) => p.runNo === 1).length, 2)
})
