// The one place that knows how to score. The server, the web app and the tests all use it.

export const OVERS = 20
const MAX_BALLS = OVERS * 6
const MAX_BOWLER_BALLS = MAX_BALLS / 5

export type Team = { name: string; short: string; players: string[] }

export type Delivery = {
  striker: string
  nonStriker: string
  bowler: string
  batRuns: number
  // Wide and no-ball runs include the one-run penalty.
  extra: { type: 'wide' | 'noBall' | 'bye' | 'legBye'; runs: number } | null
  wicket: { kind: 'bowled' | 'caught' | 'lbw' | 'stumped' | 'run out'; out: string; fielder?: string } | null
}

export type Batter = { name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null }
export type Bowler = { name: string; balls: number; runs: number; wickets: number; maidens: number }

export type Innings = {
  team: 0 | 1
  runs: number
  wickets: number
  legalBalls: number
  extras: { wide: number; noBall: number; bye: number; legBye: number }
  batters: Batter[]
  bowlers: Bowler[]
  // Null once the innings ends with nobody left to come in.
  striker: string | null
  nonStriker: string | null
  // Null between overs.
  bowler: string | null
  lastBowler: string | null
  // Every run in each over, extras included. The last entry can be an unfinished over.
  overRuns: number[]
  // Runs charged to the bowler in this over, used for maidens.
  overConceded: number
}

export type Match = { runNo: number; teams: [Team, Team]; innings: Innings[]; result: string | null }

function newInnings(team: 0 | 1, players: string[]): Innings {
  const [striker = '', nonStriker = ''] = players
  return {
    team,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wide: 0, noBall: 0, bye: 0, legBye: 0 },
    batters: [striker, nonStriker].map(newBatter),
    bowlers: [],
    striker,
    nonStriker,
    bowler: null,
    lastBowler: null,
    overRuns: [],
    overConceded: 0,
  }
}

const newBatter = (name: string): Batter => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null })

export function newMatch(teams: [Team, Team], runNo: number, battingFirst: 0 | 1): Match {
  return { runNo, teams, innings: [newInnings(battingFirst, teams[battingFirst].players)], result: null }
}

export const currentInnings = (match: Match) => match.innings.at(-1)!
export const isLegal = (d: Delivery) => d.extra?.type !== 'wide' && d.extra?.type !== 'noBall'
export const totalRuns = (d: Delivery) => d.batRuns + (d.extra?.runs ?? 0)
export const formatOvers = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`
export const runRate = (runs: number, balls: number) => (balls ? Math.round((runs * 600) / balls) / 100 : 0)
export const target = (match: Match) => (match.innings[1] ? match.innings[0]!.runs + 1 : null)

/** The bowlers allowed to bowl the next ball. */
export function eligibleBowlers(match: Match) {
  const inn = currentInnings(match)
  if (inn.bowler) return [inn.bowler]
  const bowled = (name: string) => inn.bowlers.find((b) => b.name === name)?.balls ?? 0
  return match.teams[inn.team === 0 ? 1 : 0].players.filter(
    (name) => name !== inn.lastBowler && bowled(name) < MAX_BOWLER_BALLS,
  )
}

export function howOut({ bowler, wicket }: Pick<Delivery, 'bowler' | 'wicket'>) {
  switch (wicket!.kind) {
    case 'caught':
      return wicket!.fielder === bowler ? `c & b ${bowler}` : `c ${wicket!.fielder} b ${bowler}`
    case 'stumped':
      return `st ${wicket!.fielder} b ${bowler}`
    case 'lbw':
      return `lbw b ${bowler}`
    case 'bowled':
      return `b ${bowler}`
    case 'run out':
      return `run out (${wicket!.fielder})`
  }
}

function assertPossible(match: Match, d: Delivery) {
  const inn = currentInnings(match)
  const type = d.extra?.type
  const kind = d.wicket?.kind
  const check = (ok: boolean, problem: string) => {
    if (!ok) throw new Error(`Impossible ball: ${problem}`)
  }
  check(!match.result, 'the match is over')
  check(d.striker === inn.striker && d.nonStriker === inn.nonStriker, 'wrong batters')
  check(eligibleBowlers(match).includes(d.bowler), `${d.bowler} cannot bowl now`)
  check(!type || type === 'noBall' || d.batRuns === 0, `bat runs on a ${type}`)
  check(type !== 'wide' || !kind || kind === 'stumped' || kind === 'run out', `${kind} off a wide`)
  check(type !== 'noBall' || !kind || kind === 'run out', `${kind} off a no-ball`)
  check(!kind || kind === 'run out' || totalRuns(d) - (type === 'wide' ? d.extra!.runs : 0) === 0, `runs with ${kind}`)
  check(!kind || d.wicket!.out === d.striker || (kind === 'run out' && d.wicket!.out === d.nonStriker), 'wrong batter out')
}

/** Returns the match after one delivery. The input is not changed. */
export function applyBall(before: Match, d: Delivery): Match {
  assertPossible(before, d)
  const match = structuredClone(before)
  const inn = currentInnings(match)
  const legal = isLegal(d)
  const total = totalRuns(d)
  const type = d.extra?.type

  if (!inn.bowler) {
    inn.bowler = d.bowler
    inn.overRuns.push(0)
    inn.overConceded = 0
  }
  let bowler = inn.bowlers.find((b) => b.name === d.bowler)
  if (!bowler) inn.bowlers.push((bowler = { name: d.bowler, balls: 0, runs: 0, wickets: 0, maidens: 0 }))
  const striker = inn.batters.find((b) => b.name === d.striker)!

  inn.runs += total
  inn.overRuns[inn.overRuns.length - 1]! += total
  if (d.extra) inn.extras[d.extra.type] += d.extra.runs

  striker.runs += d.batRuns
  if (type !== 'wide') striker.balls++
  if (d.batRuns === 4) striker.fours++
  if (d.batRuns === 6) striker.sixes++

  // Byes and leg-byes are not the bowler's fault.
  const conceded = type === 'bye' || type === 'legBye' ? 0 : total
  bowler.runs += conceded
  inn.overConceded += conceded
  if (legal) {
    bowler.balls++
    inn.legalBalls++
  }

  // A run-out happens at the end the batter was running to, so that unfinished run also swaps ends.
  const crossings = total - (legal ? 0 : 1) + (d.wicket?.kind === 'run out' ? 1 : 0)
  if (crossings % 2) swapStrike(inn)

  if (d.wicket) {
    inn.wickets++
    if (d.wicket.kind !== 'run out') bowler.wickets++
    inn.batters.find((b) => b.name === d.wicket!.out)!.out = howOut(d)
    const next = match.teams[inn.team].players[inn.batters.length] ?? null
    if (next) inn.batters.push(newBatter(next))
    if (inn.striker === d.wicket.out) inn.striker = next
    else inn.nonStriker = next
  }

  if (legal && inn.legalBalls % 6 === 0) {
    if (inn.overConceded === 0) bowler.maidens++
    inn.lastBowler = inn.bowler
    inn.bowler = null
    swapStrike(inn)
  }

  finishIfDone(match)
  return match
}

function swapStrike(inn: Innings) {
  ;[inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker]
}

function finishIfDone(match: Match) {
  const inn = currentInnings(match)
  const closed = inn.wickets === 10 || inn.legalBalls === MAX_BALLS
  if (match.innings.length === 1) {
    const chasing = inn.team === 0 ? 1 : 0
    if (closed) match.innings.push(newInnings(chasing, match.teams[chasing].players))
    return
  }
  const first = match.innings[0]!
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  if (inn.runs > first.runs) {
    match.result = `${match.teams[inn.team].name} won by ${plural(10 - inn.wickets, 'wicket')}`
  } else if (closed) {
    match.result =
      inn.runs === first.runs
        ? 'Match tied'
        : `${match.teams[first.team].name} won by ${plural(first.runs - inn.runs, 'run')}`
  }
}
