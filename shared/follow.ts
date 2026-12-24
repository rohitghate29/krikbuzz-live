import { applyBall, howOut, newMatch, type Match } from './cricket.ts'
import type { BallMessage } from './messages.ts'

/** Moves a scorecard on by one received ball, starting the next match when the ball belongs to it. */
export function advance(match: Match, ball: BallMessage): Match {
  if (ball.runNo === match.runNo) return applyBall(match, ball)
  const battingFirst = match.teams[0].players.includes(ball.striker) ? 0 : 1
  return applyBall(newMatch(match.teams, ball.runNo, battingFirst), ball)
}

export const isSameOver = (a: BallMessage, b: BallMessage) =>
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

/** What happened after the last ball a fan saw, or null if they missed less than an over. */
export function whatYouMissed(match: Match, balls: BallMessage[], lastSeen: number) {
  const missed = balls.filter((ball) => ball.seq > lastSeen)
  const last = missed.at(-1)
  if (!last || missed.length < MIN_MISSED) return null
  // Only the latest balls are kept here, so a long absence is described by what is left.
  const isAll = missed[0]!.seq === lastSeen + 1
  const runs = missed.reduce((sum, ball) => sum + ball.runs, 0)
  const out = missed.filter((ball) => ball.wicket).map((ball) => ball.wicket!.out)
  const result = missed.findLast((ball) => ball.result)
  const batting = match.teams.find((team) => team.players.includes(last.striker))!
  return [
    `${isAll ? 'You missed' : 'In the last'} ${missed.length} balls: ${count(runs, 'run')} and ${count(out.length, 'wicket')}.`,
    out.length ? `Out: ${out.slice(-4).join(', ')}${out.length > 4 ? ` and ${out.length - 4} more` : ''}.` : '',
    result ? `${result.result}.` : '',
    `Now ${batting.name} are ${last.score.runs}/${last.score.wickets} after ${last.score.overs} overs.`,
  ]
    .filter(Boolean)
    .join(' ')
}
