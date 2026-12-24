import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyBall, currentInnings, formatOvers, newMatch, runRate, type Delivery, type Match } from '../shared/cricket.ts'
import { fixtures } from '../server/fixtures.ts'
import { nextDelivery } from '../server/generator.ts'

const teams = fixtures[0]!.teams
const [A, B, C] = teams[0].players as [string, string, string]
const attack = teams[1].players.slice(5)
const start = () => newMatch(teams, 1, 0)

/** Bowls a ball at whoever is on strike, changing bowler each over. */
function bowl(match: Match, ball: Partial<Delivery> = {}) {
  const inn = currentInnings(match)
  const bowlers = inn.team === 0 ? attack : teams[0].players.slice(5)
  return applyBall(match, {
    striker: inn.striker!,
    nonStriker: inn.nonStriker!,
    bowler: bowlers[Math.floor(inn.legalBalls / 6) % 6]!,
    batRuns: 0,
    extra: null,
    wicket: null,
    ...ball,
  })
}
const times = (match: Match, n: number, ball?: Partial<Delivery>) => {
  for (let i = 0; i < n; i++) match = bowl(match, ball)
  return match
}
const out = (match: Match) => bowl(match, { wicket: { kind: 'bowled', out: currentInnings(match).striker! } })
const batter = (match: Match, name: string) => match.innings[0]!.batters.find((b) => b.name === name)!

test('overs and run rate use balls, not decimals', () => {
  assert.equal(formatOvers(117), '19.3')
  assert.equal(formatOvers(6), '1.0')
  assert.equal(runRate(156, 117), 8)
  assert.equal(runRate(5, 0), 0)
})

test('wides and no-balls add runs but not legal balls', () => {
  let m = bowl(start(), { extra: { type: 'wide', runs: 1 } })
  m = bowl(m, { batRuns: 4, extra: { type: 'noBall', runs: 1 } })
  const inn = m.innings[0]!
  assert.deepEqual([inn.runs, inn.legalBalls], [6, 0])
  // A wide is not a ball faced. A no-ball is.
  assert.deepEqual([batter(m, A).runs, batter(m, A).balls, batter(m, A).fours], [4, 1, 1])
  assert.deepEqual([inn.bowlers[0]!.runs, inn.bowlers[0]!.balls], [6, 0])
})

test('byes and leg-byes count for the team, not the batter or bowler', () => {
  let m = bowl(start(), { extra: { type: 'bye', runs: 4 } })
  m = bowl(m, { extra: { type: 'legBye', runs: 2 } })
  const inn = m.innings[0]!
  assert.deepEqual([inn.runs, inn.legalBalls, inn.bowlers[0]!.runs], [6, 2, 0])
  assert.deepEqual([batter(m, A).runs, batter(m, A).balls], [0, 2])
})

test('strike changes on odd runs and at the end of an over', () => {
  const strike = (m: Match) => m.innings[0]!.striker
  assert.equal(strike(bowl(start(), { batRuns: 1 })), B)
  assert.equal(strike(bowl(start(), { batRuns: 2 })), A)
  assert.equal(strike(bowl(start(), { extra: { type: 'wide', runs: 1 } })), A)
  assert.equal(strike(bowl(start(), { extra: { type: 'wide', runs: 2 } })), B)
  assert.equal(strike(bowl(start(), { extra: { type: 'legBye', runs: 1 } })), B)
  assert.equal(strike(times(start(), 6)), B)
  assert.equal(strike(bowl(times(start(), 5), { batRuns: 1 })), A)
})

test('a run-out is not the bowler\'s wicket and completed runs count', () => {
  const m = bowl(start(), { batRuns: 1, wicket: { kind: 'run out', out: B, fielder: attack[0] } })
  const inn = m.innings[0]!
  assert.deepEqual([inn.runs, inn.wickets, inn.bowlers[0]!.wickets], [1, 1, 0])
  // One run plus the unfinished one: A is back on strike, C replaces B at the far end.
  assert.deepEqual([inn.striker, inn.nonStriker], [A, C])
})

test('maidens allow byes but not wides', () => {
  assert.equal(times(start(), 6, { extra: { type: 'bye', runs: 4 } }).innings[0]!.bowlers[0]!.maidens, 1)
  assert.equal(times(bowl(start(), { extra: { type: 'wide', runs: 1 } }), 6).innings[0]!.bowlers[0]!.maidens, 0)
})

test('the innings ends at ten wickets', () => {
  let m = start()
  for (let i = 0; i < 10; i++) m = out(m)
  assert.equal(m.innings.length, 2)
  assert.deepEqual([m.innings[0]!.wickets, m.innings[0]!.batters.length], [10, 11])
  assert.equal(m.innings[1]!.team, 1)
})

test('the innings ends after 20 overs, and results are right', () => {
  const first = times(start(), 120, { batRuns: 2 })
  assert.equal(first.innings.length, 2)
  assert.equal(first.innings[0]!.runs, 240)

  assert.equal(times(first, 120).result, 'Konkan Kestrels won by 240 runs')
  assert.equal(times(first, 120, { batRuns: 2 }).result, 'Match tied')
  assert.equal(bowl(times(first, 119, { batRuns: 2 }), { batRuns: 1 }).result, 'Konkan Kestrels won by 1 run')

  // The chase stops on the winning ball, even a wide.
  const nearly = times(first, 40, { batRuns: 6 })
  assert.equal(nearly.result, null)
  const won = bowl(nearly, { extra: { type: 'wide', runs: 1 } })
  assert.equal(won.result, 'Deccan Drummers won by 10 wickets')
  assert.equal(won.innings[1]!.legalBalls, 40)
  assert.throws(() => bowl(won), /match is over/)
})

test('impossible balls are refused', () => {
  assert.throws(() => bowl(start(), { striker: C }), /wrong batters/)
  assert.throws(() => bowl(times(start(), 1), { bowler: attack[1] }), /cannot bowl/)
  assert.throws(() => bowl(times(start(), 6), { bowler: attack[0] }), /cannot bowl/)
  assert.throws(() => bowl(start(), { extra: { type: 'noBall', runs: 1 }, wicket: { kind: 'bowled', out: A } }), /no-ball/)
})

test('applying a ball does not change the match passed in', () => {
  const m = start()
  bowl(m, { batRuns: 4 })
  assert.equal(m.innings[0]!.runs, 0)
})

test('300 random matches all finish and every total adds up', () => {
  let seed = 1
  // mulberry32, so a failure can be repeated.
  const random = () => {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const sum = (items: number[]) => items.reduce((a, b) => a + b, 0)
  let firstInningsRuns = 0

  for (let game = 0; game < 300; game++) {
    let m = newMatch(teams, game + 1, random() < 0.5 ? 0 : 1)
    const log: [Delivery, number][] = []
    while (!m.result) {
      const delivery = nextDelivery(m, random)
      log.push([delivery, m.innings.length - 1])
      m = applyBall(m, delivery)
      assert.ok(log.length < 500, 'match did not finish')
    }
    m.innings.forEach((inn, index) => {
      // Recounted straight from the deliveries, without using the scoring code.
      const balls = log.filter(([, i]) => i === index).map(([d]) => d)
      const runs = sum(balls.map((d) => d.batRuns + (d.extra?.runs ?? 0)))
      const legal = balls.filter((d) => !['wide', 'noBall'].includes(d.extra?.type ?? '')).length
      assert.deepEqual([inn.runs, inn.legalBalls], [runs, legal])
      assert.equal(inn.wickets, balls.filter((d) => d.wicket).length)
      assert.equal(sum(inn.overRuns), runs)
      assert.equal(sum(inn.batters.map((b) => b.runs)) + sum(Object.values(inn.extras)), runs)
      assert.equal(sum(inn.bowlers.map((b) => b.runs)) + inn.extras.bye + inn.extras.legBye, runs)
      assert.equal(sum(inn.bowlers.map((b) => b.balls)), legal)
      assert.equal(inn.batters.filter((b) => b.out).length, inn.wickets)
      assert.ok(legal <= 120 && inn.wickets <= 10 && inn.bowlers.every((b) => b.balls <= 24))
    })
    firstInningsRuns += m.innings[0]!.runs
  }
  const average = firstInningsRuns / 300
  assert.ok(average > 130 && average < 200, `unrealistic average score: ${average}`)
})
