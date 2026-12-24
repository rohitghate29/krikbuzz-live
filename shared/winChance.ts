import { currentInnings, OVERS, target, type Match } from './cricket.ts'
import { outcomeWeights, type Outcome } from './outcomes.ts'

const GAMES = 400
const BALLS = OVERS * 6

// Average runs from each kind of ball in server/generator.ts.
const RUNS: Record<Outcome, number> = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 6: 6, wicket: 0, wide: 1.2, noBall: 2.5, bye: 1.35, legBye: 1.35 }

/** Running totals of the weights, for each batting position and over, so that picking a ball is quick. */
const TABLES = Array.from({ length: 11 }, (_, position) =>
  Array.from({ length: OVERS }, (_, over) => {
    let sum = 0
    return outcomeWeights(position, over).map(([outcome, weight]) => ({ outcome, upTo: (sum += weight) }))
  }),
)

/** Repeatable random numbers (mulberry32), so every fan sees the same percentage for the same ball. */
function randomFrom(seed: number) {
  return () => {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Start = { runs: number; wickets: number; legalBalls: number; batting: [number, number] }
const FRESH: Start = { runs: 0, wickets: 0, legalBalls: 0, batting: [0, 1] }

function playOut(random: () => number, from: Start, goal: number) {
  let { runs, wickets, legalBalls } = from
  // Who is in matters: a good early batter may still be there when the tail arrives.
  const batting = [...from.batting]
  while (wickets < 10 && legalBalls < BALLS && runs < goal) {
    const facing = random() < 0.5 ? 0 : 1
    const table = TABLES[batting[facing]!]![Math.floor(legalBalls / 6)]!
    const at = random() * table.at(-1)!.upTo
    const { outcome } = table.find(({ upTo }) => at < upTo)!
    runs += RUNS[outcome]
    if (outcome === 'wicket') batting[facing] = Math.min(10, ++wickets + 1)
    if (outcome !== 'wide' && outcome !== 'noBall') legalBalls++
  }
  return Math.floor(runs)
}

/**
 * The chance, from 0 to 100, that the first team wins, found by playing out the rest of the match many
 * times. It runs in the browser, so it costs the server nothing. A tie counts as half a win each.
 */
export function winChance(match: Match) {
  const inn = currentInnings(match)
  const random = randomFrom(match.runNo * 1_000_003 + match.innings.length * 10_007 + inn.runs * 1009 + inn.legalBalls * 11 + inn.wickets)
  const order = match.teams[inn.team].players
  const position = (name: string | null) => Math.max(0, order.indexOf(name ?? ''))
  const now: Start = { ...inn, batting: [position(inn.striker), position(inn.nonStriker)] }
  let battingWins = 0
  for (let game = 0; game < GAMES; game++) {
    let difference: number
    const goal = target(match)
    if (goal !== null) difference = playOut(random, now, goal) - (goal - 1)
    else {
      const total = playOut(random, now, Infinity)
      difference = total - playOut(random, FRESH, total + 1)
    }
    battingWins += difference > 0 ? 1 : difference === 0 ? 0.5 : 0
  }
  const chance = Math.round((battingWins * 100) / GAMES)
  // Only a finished match is certain.
  const shown = match.result ? chance : Math.min(99, Math.max(1, chance))
  return inn.team === 0 ? shown : 100 - shown
}
