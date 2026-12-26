import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyBall, newMatch, type Match } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { seedAdmin } from '../server/auth.ts'
import { bowl, seedMatches, startSimulator } from '../server/simulator.ts'
import { call, fan, local, pool } from './harness.ts'

if (!local.skip) {
  // The demo is not deleted, because other test files use it at the same time.
  await pool.query("DELETE FROM matches WHERE id = 'exhibition'")
  await pool.query("UPDATE matches SET next_ball_at = now() WHERE id = 'demo'")
  await seedMatches(pool)
}

const ballsSince = async (since: number, id = 'demo'): Promise<BallMessage[]> =>
  (await call(`/api/matches/${id}/balls?since=${since}`)).body.balls
const assertNoGaps = (balls: BallMessage[]) =>
  balls.forEach((ball, i) => assert.equal(ball.seq, balls[0]!.seq + i))

test('the demo match bowls at least every 3 seconds, across two server instances', async () => {
  const stops = local.skip ? [] : [startSimulator(pool, () => {}), startSimulator(pool, () => {})]
  try {
    const from = (await call('/api/matches/demo')).body.match.lastSeq
    await new Promise((resolve) => setTimeout(resolve, 11_000))
    const balls = await ballsSince(from)
    assert.ok(balls.length >= 3 && balls.length <= 6, `${balls.length} balls in 11 seconds`)
    assert.equal(balls[0]!.seq, from + 1)
    assertNoGaps(balls)
    for (let i = 1; i < balls.length; i++) {
      const gap = Date.parse(balls[i]!.at) - Date.parse(balls[i - 1]!.at)
      assert.ok(gap <= 3000, `${gap} ms between balls`)
    }
  } finally {
    await Promise.all(stops.map((stop) => stop()))
  }
})

test('match list and unknown matches', async () => {
  const { body } = await call('/api/matches')
  assert.equal(body.matches[0].id, 'demo')
  assert.equal(body.matches[0].status, 'live')
  assert.equal((await call('/api/matches/nope')).status, 404)
  assert.equal((await call('/api/matches/nope/balls')).status, 404)
})

test('since is validated', async () => {
  for (const since of ['x', '-1', '1.5', '99999999999']) {
    assert.equal((await call(`/api/matches/demo/balls?since=${since}`)).status, 400)
  }
  assert.deepEqual(await ballsSince(2 ** 31 - 1), [])
})

test('simulate: 401 for guests, 403 for fans', async () => {
  const { body } = await call('/api/auth/signup', { body: fan() })
  assert.equal((await call('/api/matches/demo/simulate', { body: {} })).status, 401)
  assert.equal((await call('/api/matches/demo/simulate', { body: {}, token: body.token })).status, 403)
})

test('an admin can run the exhibition match but not stop the demo', local, async () => {
  const admin = fan()
  await seedAdmin(pool, admin.email, admin.password)
  const { token } = (await call('/api/auth/login', { body: admin })).body
  const simulate = (id: string, action?: string) => call(`/api/matches/${id}/simulate`, { token, body: { action } })

  assert.equal((await simulate('exhibition', 'ball')).body.match.status, 'paused')
  assert.equal((await ballsSince(0, 'exhibition')).length, 1)
  assert.equal((await simulate('exhibition')).body.match.status, 'live')
  assert.equal((await simulate('exhibition', 'stop')).body.match.status, 'paused')
  assert.equal((await simulate('demo')).status, 200)
  assert.equal((await simulate('demo', 'stop')).status, 409)
  assert.equal((await simulate('demo', 'explode')).status, 400)
  assert.equal((await simulate('nope')).status, 404)
})

test('parallel bowling loses nothing, and replaying the balls rebuilds the scorecard', local, async () => {
  // Extra balls must not push the next automatic one into the future.
  const dueIn = async () =>
    (await pool.query<{ s: number }>("SELECT extract(epoch FROM next_ball_at - now())::float AS s FROM matches WHERE id = 'demo'")).rows[0]!.s

  // Enough balls to finish several matches, so it crosses innings, results and old-match clean-up.
  for (let i = 0; i < 160; i++) await Promise.all(Array.from({ length: 10 }, () => bowl(pool, 'demo')))

  assert.ok((await dueIn()) <= 2.5, 'extra balls stalled the match')
  await pool.query("UPDATE matches SET next_ball_at = now() + interval '1 hour' WHERE id = 'demo'")
  await seedMatches(pool)
  assert.ok((await dueIn()) <= 0, 'a restart did not unfreeze the match')

  const balls = await ballsSince(0)
  const { match } = (await call('/api/matches/demo')).body
  assertNoGaps(balls)
  assert.equal(balls.at(-1)!.seq, match.lastSeq)
  assert.ok(match.runNo > 4, `only reached match ${match.runNo}`)
  assert.equal(balls[0]!.runNo, match.runNo - 3)

  const current = balls.filter((ball) => ball.runNo === match.runNo)
  const scorecard: Match = match.scorecard
  let replay = newMatch(scorecard.teams, scorecard.runNo, scorecard.innings[0]!.team)
  for (const ball of current) {
    replay = applyBall(replay, ball)
    const innings = replay.innings[ball.innings - 1]!
    assert.deepEqual([ball.score.runs, ball.score.wickets], [innings.runs, innings.wickets])
    assert.equal(ball.over, innings.overRuns.length)
  }
  assert.deepEqual(replay, scorecard)

  // A finished match is followed by the next one on the very next ball.
  const last = balls.findIndex((ball) => ball.result)
  assert.deepEqual([balls[last + 1]!.runNo, balls[last + 1]!.innings, balls[last + 1]!.over], [balls[last]!.runNo + 1, 1, 1])
})
