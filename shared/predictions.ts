import { currentInnings, OVERS, type Match } from './cricket.ts'
import type { BallMessage } from './messages.ts'

export const BUCKETS = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof BUCKETS)[number]

export type Prediction = {
  runNo: number
  innings: number
  over: number
  bucket: Bucket
  // Both are null until the over is finished.
  overRuns: number | null
  points: number | null
}

export type LeaderboardEntry = { rank: number; userId: string; name: string; points: number; predictions: number }
export type LeaderboardMessage = { type: 'leaderboard'; matchId: string; leaderboard: LeaderboardEntry[] }

export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+')

/** 10 points for the right bucket, 3 for the one beside it. */
export function pointsFor(bucket: Bucket, overRuns: number) {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketFor(overRuns)))
  return [10, 3, 0][distance]!
}

/** Where play has got to. Once there is a result, that is the start of the next match. */
function position(match: Match) {
  if (match.result) return { runNo: match.runNo + 1, innings: 1, started: 0 }
  // An over counts as started from its first delivery, even if that is a wide.
  return { runNo: match.runNo, innings: match.innings.length, started: currentInnings(match).overRuns.length }
}

/** Which playing of the match a prediction would count for, or null if that over has already started. */
export function openRun(match: Match, innings: number, over: number) {
  const now = position(match)
  return innings > now.innings || (innings === now.innings && over > now.started) ? now.runNo : null
}

/** The next over fans can predict, or null during the last over of a match. */
export function nextOver(match: Match) {
  const { runNo, innings, started } = position(match)
  if (started < OVERS) return { runNo, innings, over: started + 1 }
  return innings === 1 ? { runNo, innings: 2, over: 1 } : null
}

/** True if this ball finished its over, or finished the innings partway through one. */
export const endsOver = (ball: BallMessage) =>
  (ball.legal && ball.ball === 6) || ball.score.wickets === 10 || ball.result !== null
