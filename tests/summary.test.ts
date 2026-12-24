import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import WebSocket from 'ws'
import { newMatch, type Match } from '../shared/cricket.ts'
import type { BallMessage, InningsSummary } from '../shared/messages.ts'
import { fixtures } from '../server/fixtures.ts'
import type { Llm } from '../server/llm.ts'
import { announce } from '../server/predictions.ts'
import { bowl, playBall } from '../server/simulator.ts'
import { createSummaries, endsInnings, highlightsOf, problemWithHeadline, summarise } from '../server/summary.ts'
import { base, call, createMatch, hub, local, pool } from './harness.ts'

const teams = fixtures[0]!.teams
const reply = (answer: unknown): Llm => async ({ schema }) => schema.parse(answer)

/** Plays one match and returns the state at the end of each innings. */
function playMatch() {
  let match = newMatch(teams, 1, 0)
  const ends: { match: Match; ball: BallMessage }[] = []
  for (let seq = 1; !match.result; seq++) {
    const next = playBall('demo', match, seq)
    match = next.match
    if (endsInnings(next.message)) ends.push({ match, ball: next.message })
  }
  return ends
}

test('each match has exactly two innings ends, with at least three true highlights each', () => {
  for (let i = 0; i < 100; i++) {
    const ends = playMatch()
    assert.deepEqual(ends.map(({ ball }) => ball.innings), [1, 2])
    for (const { match, ball } of ends) {
      const facts = highlightsOf(match, ball.innings)
      const inn = match.innings[ball.innings - 1]!
      assert.ok(new Set(facts).size >= 3)
      assert.ok(facts.some((fact) => fact.includes(`going for ${Math.max(...inn.overRuns)} run`)))
      const top = Math.max(...inn.batters.map((b) => b.runs))
      if (top) assert.ok(facts[0]!.includes(`top-scored with ${top} off`))
    }
  }
})

test('the AI picks highlights and writes the headline, but cannot add numbers or names', async () => {
  const [{ match, ball }] = playMatch() as [{ match: Match; ball: BallMessage }]
  const facts = highlightsOf(match, 1)
  const good = await summarise(match, ball, reply({ headline: '{team} set {opponent} a testing chase after a lively innings', picks: [3, 1, 2] }))
  assert.equal(good.headline, 'Konkan Kestrels set Deccan Drummers a testing chase after a lively innings')
  assert.equal(good.headlineBy, 'ai')
  assert.deepEqual(good.highlights, [facts[2], facts[0], facts[1]])

  for (const headline of [
    '{team} pile on 250 runs against {opponent}', '{team} race to a hundred in quick time', 'Rudra leads the way for {team} today',
    '{team} post the highest total of the season', '{captain} wins it for {team} in style', 'Too short',
  ]) {
    assert.ok(problemWithHeadline(headline, match), headline)
    const summary = await summarise(match, ball, reply({ headline, picks: [99, -1, 2, 2] }))
    assert.equal(summary.headlineBy, 'template')
    assert.deepEqual(summary.highlights, [facts[1], facts[0], facts[2]])
  }
  const broken: Llm = async () => {
    throw new Error('test outage')
  }
  for (const llm of [broken, null]) assert.deepEqual((await summarise(match, ball, llm)).highlights, facts.slice(0, 3))
})

test('a summary is saved and sent live when an innings ends', local, async () => {
  const id = await createMatch()
  const got: InningsSummary[] = []
  const socket = new WebSocket(`${base!.replace('http', 'ws')}/ws?matchId=${id}`)
  socket.on('message', (data) => {
    const message = JSON.parse(String(data))
    if (message.type === 'summary') got.push(message)
  })
  await new Promise((resolve) => socket.once('open', resolve))
  const summaries = createSummaries(pool, reply({ headline: '{team} give {opponent} plenty to think about', picks: [1, 2, 3] }))

  for (;;) {
    const ball = (await bowl(pool, id))!
    await announce(pool, hub, ball, undefined, summaries)
    if (endsInnings(ball)) break
  }
  for (let i = 0; i < 200 && !got.length; i++) await wait(10)
  assert.equal(got.length, 1)
  assert.equal(got[0]!.highlights.length, 3)
  assert.deepEqual((await call(`/api/matches/${id}/summaries`)).body.summaries, got)
  assert.equal((await call('/api/matches/nope/summaries')).status, 404)
  socket.close()
})
