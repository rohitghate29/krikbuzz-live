import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyBall, currentInnings, newMatch, type Match } from '../shared/cricket.ts'
import { winChance } from '../shared/winChance.ts'
import { fixtures } from '../server/fixtures.ts'
import { nextDelivery } from '../server/generator.ts'

const teams = fixtures[0]!.teams
const change = (match: Match, part: Partial<ReturnType<typeof currentInnings>>) => {
  const copy = structuredClone(match)
  Object.assign(currentInnings(copy), part)
  return copy
}

test('win chance moves the right way and is the same for every fan', () => {
  const start = newMatch(teams, 1, 0)
  assert.equal(winChance(start), winChance(structuredClone(start)))
  assert.ok(winChance(start) > 35 && winChance(start) < 65, `start: ${winChance(start)}`)
  assert.ok(winChance(change(start, { runs: 120, legalBalls: 60 })) > 85)
  assert.ok(winChance(change(start, { runs: 30, wickets: 7, legalBalls: 60 })) < 15)

  const chase = { ...start, innings: [change(start, { runs: 160, legalBalls: 120 }).innings[0]!, { ...start.innings[0]!, team: 1 as const }] }
  // The second team is batting, so a good chase lowers the first team's chance.
  assert.equal(winChance(change(chase, { runs: 158, wickets: 2, legalBalls: 100 })), 1)
  assert.equal(winChance(change(chase, { runs: 60, wickets: 9, legalBalls: 100 })), 99)
  assert.equal(winChance({ ...change(chase, { runs: 161 }), result: 'won' }), 0)
})

test('win chance is honest: teams given about 70% win about 70% of the time', () => {
  const groups = new Map<number, { predicted: number; won: number; n: number }>()
  for (let game = 0; game < 250; game++) {
    let match = newMatch(teams, game + 1, Math.random() < 0.5 ? 0 : 1)
    const guesses: number[] = []
    for (let ball = 0; !match.result; ball++) {
      if (ball % 40 === 20) guesses.push(winChance(match))
      match = applyBall(match, nextDelivery(match))
    }
    const won = match.result === 'Match tied' ? 0.5 : match.result.startsWith(teams[0].name) ? 1 : 0
    for (const guess of guesses) {
      const key = Math.min(3, Math.floor(guess / 25))
      const group = groups.get(key) ?? { predicted: 0, won: 0, n: 0 }
      groups.set(key, { predicted: group.predicted + guess / 100, won: group.won + won, n: group.n + 1 })
    }
  }
  const report = [...groups].sort().map(([, g]) => `said ${((100 * g.predicted) / g.n).toFixed(0)}% won ${((100 * g.won) / g.n).toFixed(0)}% (${g.n})`)
  console.log(report.join(', '))
  for (const g of groups.values()) assert.ok(Math.abs(g.predicted - g.won) / g.n < 0.13, report.join(', '))
})
