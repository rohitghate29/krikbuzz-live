import { applyBall, howOut, newMatch, type Match } from './cricket.ts'
import type { BallMessage, Score } from './messages.ts'

/** Moves a scorecard on by one received ball, starting the next match when the ball belongs to it. */
export function advance(match: Match, ball: BallMessage): Match {
  if (ball.runNo === match.runNo) return applyBall(match, ball)
  const battingFirst = match.teams[0].players.includes(ball.striker) ? 0 : 1
  return applyBall(newMatch(match.teams, ball.runNo, battingFirst), ball)
}

type Over = { runNo: number; innings: number; over: number }
export const isSameOver = (a: Over, b: Over) =>
  a.runNo === b.runNo && a.innings === b.innings && a.over === b.over

/** Removes the oldest over, so what is left always starts with a whole over. */
export function dropOldestOver(balls: BallMessage[]) {
  const next = balls.findIndex((ball) => !isSameOver(ball, balls[0]!))
  return next < 0 ? [] : balls.slice(next)
}

/** Groups balls by over, newest over first and newest ball first. */
export function groupByOver(balls: BallMessage[]) {
  const overs: BallMessage[][] = []
  for (const ball of balls) {
    if (overs[0] && isSameOver(overs[0][0]!, ball)) overs[0].unshift(ball)
    else overs.unshift([ball])
  }
  return overs
}

/** The short text on a ball marker, such as 4, W or 2wd. */
export function ballLabel(ball: BallMessage) {
  const suffix = ball.extra && { wide: 'wd', noBall: 'nb', bye: 'b', legBye: 'lb' }[ball.extra.type]
  const runs = suffix ? `${ball.runs}${suffix}` : `${ball.runs}`
  if (!ball.wicket) return runs
  return ball.runs ? `W+${runs}` : 'W'
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** What happened, in plain words and from the ball data only. */
export function describeBall(ball: BallMessage) {
  const parts: string[] = []
  if (ball.wicket) parts.push(`OUT! ${ball.wicket.out} ${howOut(ball)}`)
  if (ball.extra?.type === 'wide') parts.push(ball.runs === 1 ? 'Wide' : `Wide, ${ball.runs} runs in all`)
  if (ball.extra?.type === 'noBall') parts.push('No-ball')
  if (ball.extra?.type === 'bye') parts.push(count(ball.runs, 'bye'))
  if (ball.extra?.type === 'legBye') parts.push(count(ball.runs, 'leg bye'))
  if (ball.batRuns === 4) parts.push('FOUR')
  else if (ball.batRuns === 6) parts.push('SIX')
  else if (ball.batRuns) parts.push(count(ball.batRuns, 'run'))
  return parts.join('. ') || 'No run'
}

const MIN_MISSED = 6

export type Missed = {
  balls: BallMessage[]
  // False if some of the missed balls are no longer kept here.
  isAll: boolean
  runs: number
  wickets: number
  // The score they left at, or null if it is not known or a new innings has started since.
  before: Score | null
  // All of it in a sentence or two.
  text: string
}

/** What happened after the last ball a fan saw, or null if they missed less than an over. */
export function whatYouMissed(match: Match, balls: BallMessage[], lastSeen: number): Missed | null {
  const missed = balls.filter((ball) => ball.seq > lastSeen)
  const last = missed.at(-1)
  if (!last || missed.length < MIN_MISSED) return null
  // Only the latest balls are kept here, so a long absence is described by what is left.
  const isAll = missed[0]!.seq === lastSeen + 1
  const runs = missed.reduce((sum, ball) => sum + ball.runs, 0)
  const out = missed.filter((ball) => ball.wicket).map((ball) => ball.wicket!.out)
  const result = missed.findLast((ball) => ball.result)
  const batting = match.teams.find((team) => team.players.includes(last.striker))!
  const seen = balls.find((ball) => ball.seq === lastSeen)
  const before = seen && seen.runNo === last.runNo && seen.innings === last.innings ? seen.score : null
  const text = [
    `${isAll ? 'You missed' : 'In the last'} ${missed.length} balls: ${count(runs, 'run')} and ${count(out.length, 'wicket')}.`,
    out.length ? `Out: ${out.slice(-4).join(', ')}${out.length > 4 ? ` and ${out.length - 4} more` : ''}.` : '',
    result ? `${result.result}.` : '',
    `Now ${batting.name} are ${last.score.runs}/${last.score.wickets} after ${last.score.overs} overs.`,
  ]
    .filter(Boolean)
    .join(' ')
  return { balls: missed, isAll, runs, wickets: out.length, before, text }
}

/** Which animation a ball gets, if any. A duck is a batter who is out without scoring. */
export function hitOf(match: Match, ball: BallMessage) {
  if (ball.wicket) {
    const out = match.innings[ball.innings - 1]?.batters.find((b) => b.name === ball.wicket!.out)
    return out?.runs === 0 ? 'duck' : 'wicket'
  }
  return ball.batRuns === 6 ? 'six' : ball.batRuns === 4 ? 'four' : null
}

export type Moment = { kind: 'wicket' | 'six' | 'four' | 'over'; seq: number; at: string; label: string; text: string }

const MAX_MOMENTS = 8
const BIG_OVER = 10

/** The latest wickets and boundaries of the innings, and its most expensive over, newest first. */
export function bigMoments(match: Match, balls: BallMessage[]): Moment[] {
  const last = balls.at(-1)
  if (!last || last.runNo !== match.runNo) return []
  const innings = match.innings[last.innings - 1]!
  const inInnings = balls.filter((ball) => ball.runNo === last.runNo && ball.innings === last.innings)
  const nickname = (name: string) => name.split(' ').at(-1)!

  const found = inInnings.flatMap((ball): Moment[] => {
    const base = { seq: ball.seq, at: `${ball.over - 1}.${ball.ball}` }
    if (ball.wicket) {
      const { out } = ball.wicket
      const batter = innings.batters.find((b) => b.name === out)!
      return [{ ...base, kind: 'wicket', label: 'Out', text: `${nickname(out)} ${batter.runs} (${batter.balls})` }]
    }
    if (ball.batRuns === 6) return [{ ...base, kind: 'six', label: 'Six', text: nickname(ball.striker) }]
    if (ball.batRuns === 4) return [{ ...base, kind: 'four', label: 'Four', text: nickname(ball.striker) }]
    return []
  })
  const moments = found.slice(-MAX_MOMENTS)

  const most = Math.max(...innings.overRuns)
  const over = innings.overRuns.indexOf(most) + 1
  const lastOfOver = inInnings.findLast((ball) => ball.over === over)
  if (most >= BIG_OVER && lastOfOver) {
    moments.push({ kind: 'over', seq: lastOfOver.seq, at: `Over ${over}`, label: `${most} runs`, text: 'Biggest over so far' })
  }
  return moments.sort((a, b) => b.seq - a.seq)
}
