import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newMatch } from '../shared/cricket.ts'
import { advance, ballLabel, describeBall, dropOldestOver, groupByOver, whatYouMissed } from '../shared/follow.ts'
import type { BallMessage } from '../shared/messages.ts'
import { fixtures } from '../server/fixtures.ts'
import { playBall } from '../server/simulator.ts'

/** Plays through several matches, as the demo does. */
function play(count: number) {
  let match = newMatch(fixtures[0]!.teams, 1, 0)
  const balls: BallMessage[] = []
  for (let seq = 1; seq <= count; seq++) {
    const next = playBall('demo', match, seq)
    match = next.match
    balls.push(next.message)
  }
  return { match, balls }
}

const ball = (part: Partial<BallMessage>) =>
  ({ striker: 'A', bowler: 'B', runs: 0, batRuns: 0, extra: null, wicket: null, ...part }) as BallMessage

test('following the balls gives the same scorecard as the server, across several matches', () => {
  const { match, balls } = play(900)
  assert.ok(match.runNo >= 3)
  assert.deepEqual(balls.reduce(advance, newMatch(fixtures[0]!.teams, 1, 0)), match)
})

test('overs are grouped newest first and dropped whole', () => {
  const { balls } = play(600)
  const overs = groupByOver(balls)
  assert.equal(overs.flat().length, 600)
  assert.equal(overs[0]![0]!.seq, 600)
  for (const over of overs.slice(1)) {
    const legal = over.filter((b) => b.legal).length
    // An over is only short when the innings ended in it.
    assert.ok(legal === 6 || over[0]!.result || over[0]!.score.wickets === 10)
  }
  const rest = dropOldestOver(balls)
  assert.deepEqual([rest[0]!.over, rest[0]!.ball], [2, 1])
  assert.deepEqual(dropOldestOver(balls.slice(0, 3)), [])
})

test('ball labels and descriptions', () => {
  const cases: [Partial<BallMessage>, string, string][] = [
    [{}, '0', 'No run'],
    [{ runs: 1, batRuns: 1 }, '1', '1 run'],
    [{ runs: 4, batRuns: 4 }, '4', 'FOUR'],
    [{ runs: 1, extra: { type: 'wide', runs: 1 } }, '1wd', 'Wide'],
    [{ runs: 7, batRuns: 6, extra: { type: 'noBall', runs: 1 } }, '7nb', 'No-ball. SIX'],
    [{ runs: 2, extra: { type: 'legBye', runs: 2 } }, '2lb', '2 leg byes'],
    [{ wicket: { kind: 'caught', out: 'A', fielder: 'B' } }, 'W', 'OUT! A c & b B'],
    [{ runs: 1, batRuns: 1, wicket: { kind: 'run out', out: 'A', fielder: 'C' } }, 'W+1', 'OUT! A run out (C). 1 run'],
  ]
  for (const [part, label, text] of cases) assert.deepEqual([ballLabel(ball(part)), describeBall(ball(part))], [label, text])
})

test('a returning fan is told what they missed', () => {
  const { match, balls } = play(60)
  assert.equal(whatYouMissed(match, balls, 60), null)
  assert.equal(whatYouMissed(match, balls, 55), null)
  const missed = balls.slice(40)
  const text = whatYouMissed(match, balls, 40)!
  const runs = missed.reduce((sum, b) => sum + b.runs, 0)
  const wickets = missed.filter((b) => b.wicket).length
  assert.match(text, new RegExp(`^You missed 20 balls: ${runs} runs? and ${wickets} wickets?\\.`))
  const { score } = balls.at(-1)!
  assert.ok(text.endsWith(`${score.runs}/${score.wickets} after ${score.overs} overs.`))
  // Older balls are gone, so it must not claim to cover everything.
  assert.match(whatYouMissed(match, balls.slice(30), 5)!, /^In the last 30 balls/)
})
