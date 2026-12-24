import { currentInnings, eligibleBowlers, OVERS, type Delivery, type Match } from '../shared/cricket.ts'

type Outcome = 'wicket' | 'wide' | 'noBall' | 'bye' | 'legBye' | 0 | 1 | 2 | 3 | 4 | 6

function pick<T>(random: () => number, options: [T, number][]): T {
  let left = random() * options.reduce((sum, [, weight]) => sum + weight, 0)
  for (const [value, weight] of options) if ((left -= weight) < 0) return value
  return options.at(-1)![0]
}

const any = <T>(random: () => number, items: T[]) => items[Math.floor(random() * items.length)]!

/** Invents a plausible next delivery. */
export function nextDelivery(match: Match, random: () => number = Math.random): Delivery {
  const inn = currentInnings(match)
  const fielders = match.teams[inn.team === 0 ? 1 : 0].players
  const position = match.teams[inn.team].players.indexOf(inn.striker!)
  const over = Math.floor(inn.legalBalls / 6)

  // The last six players bowl. Taking whoever has bowled least means nobody runs out of overs.
  const attack = eligibleBowlers(match).filter((name) => fielders.indexOf(name) >= 5)
  const balls = (name: string) => inn.bowlers.find((b) => b.name === name)?.balls ?? 0
  const fewest = Math.min(...attack.map(balls))
  const bowler = any(random, attack.filter((name) => balls(name) === fewest))

  const base = { striker: inn.striker!, nonStriker: inn.nonStriker!, bowler, batRuns: 0, extra: null, wicket: null }
  const skill = position < 5 ? 1 : position < 8 ? 0.75 : 0.45
  const risk = over >= OVERS - 5 ? 1.7 : 1

  const outcome = pick<Outcome>(random, [
    [0, 34],
    [1, 37],
    [2, 7],
    [3, 0.6],
    [4, 11 * skill * risk],
    [6, 5 * skill * risk],
    ['wicket', (4 * risk) / skill],
    ['wide', 3.5],
    ['noBall', 0.6],
    ['bye', 0.6],
    ['legBye', 1.6],
  ])

  switch (outcome) {
    case 'wide':
      return { ...base, extra: { type: 'wide', runs: pick(random, [[1, 90], [2, 6], [5, 4]]) } }
    case 'noBall':
      return { ...base, batRuns: pick(random, [[0, 45], [1, 30], [4, 15], [6, 10]]), extra: { type: 'noBall', runs: 1 } }
    case 'bye':
    case 'legBye':
      return { ...base, extra: { type: outcome, runs: pick(random, [[1, 85], [2, 5], [4, 10]]) } }
    case 'wicket': {
      const kind = pick<NonNullable<Delivery['wicket']>['kind']>(random, [
        ['caught', 58],
        ['bowled', 20],
        ['lbw', 10],
        ['run out', 8],
        ['stumped', 4],
      ])
      if (kind === 'bowled' || kind === 'lbw') return { ...base, wicket: { kind, out: base.striker } }
      if (kind === 'caught') return { ...base, wicket: { kind, out: base.striker, fielder: any(random, fielders) } }
      const keeper = fielders[0]!
      if (kind === 'stumped') return { ...base, wicket: { kind, out: base.striker, fielder: keeper } }
      const out = random() < 0.5 ? base.striker : base.nonStriker
      return { ...base, batRuns: random() < 0.4 ? 1 : 0, wicket: { kind, out, fielder: any(random, fielders) } }
    }
    default:
      return { ...base, batRuns: outcome }
  }
}
