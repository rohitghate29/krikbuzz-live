import type pg from 'pg'
import { applyBall, currentInnings, formatOvers, isLegal, newMatch, runRate, target, totalRuns, type Match } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { plainCommentary, type Commentator } from './commentary.ts'
import { DEMO_ID, fixtures } from './fixtures.ts'
import { nextDelivery } from './generator.ts'
import { scoreOver } from './predictions.ts'

const BALL_EVERY = '2.5 seconds'
const POLL_MS = 200
// Older demo matches are deleted, or the balls table would grow by about 34,000 rows a day.
const KEEP_RUNS = 4

const toss = () => (Math.random() < 0.5 ? 0 : 1)

export async function seedMatches(pool: pg.Pool) {
  for (const { id, teams } of fixtures) {
    await pool.query('INSERT INTO matches (id, running, state) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [
      id,
      id === DEMO_ID,
      newMatch(teams, 1, toss()),
    ])
  }
  // A next ball far in the future would leave a match frozen, for example after the database clock changed.
  await pool.query('UPDATE matches SET next_ball_at = now() WHERE next_ball_at > now() + $1::interval', [BALL_EVERY])
}

/** Invents and scores one ball. A finished match is followed by the first ball of the next one. */
export function playBall(matchId: string, before: Match, seq: number, comment: Commentator = plainCommentary) {
  const match = before.result ? newMatch(before.teams, before.runNo + 1, toss()) : before
  const inningsNo = match.innings.length as 1 | 2
  const ballsBefore = currentInnings(match).legalBalls
  const delivery = nextDelivery(match)
  const after = applyBall(match, delivery)
  const innings = after.innings[inningsNo - 1]!

  const message: BallMessage = {
    type: 'ball',
    matchId,
    seq,
    runNo: after.runNo,
    innings: inningsNo,
    over: Math.floor(ballsBefore / 6) + 1,
    ball: (ballsBefore % 6) + 1,
    legal: isLegal(delivery),
    runs: totalRuns(delivery),
    ...delivery,
    score: {
      runs: innings.runs,
      wickets: innings.wickets,
      overs: formatOvers(innings.legalBalls),
      runRate: runRate(innings.runs, innings.legalBalls),
      target: inningsNo === 2 ? target(after) : null,
    },
    result: after.result,
    commentary: '',
    commentaryBy: 'template',
    at: new Date().toISOString(),
  }
  return { match: after, message: { ...message, ...comment(message) } }
}

/**
 * Bowls and stores one ball: in the given match, or in whichever running match is due.
 * The row lock means any number of server instances can call this and each ball is still bowled once.
 */
export async function bowl(pool: pg.Pool, matchId?: string, comment?: Commentator): Promise<BallMessage | null> {
  const db = await pool.connect()
  let failure: Error | undefined
  try {
    await db.query('BEGIN')
    const { rows } = await db.query<{ id: string; last_seq: number; state: Match }>(
      matchId === undefined
        ? `SELECT id, last_seq, state FROM matches WHERE running AND next_ball_at <= now()
           ORDER BY next_ball_at LIMIT 1 FOR UPDATE SKIP LOCKED`
        : 'SELECT id, last_seq, state FROM matches WHERE id = $1 FOR UPDATE',
      matchId === undefined ? [] : [matchId],
    )
    const row = rows[0]
    if (!row) {
      await db.query('COMMIT')
      return null
    }

    const { match, message } = playBall(row.id, row.state, row.last_seq + 1, comment)
    if (match.runNo !== row.state.runNo) {
      await db.query('DELETE FROM balls WHERE match_id = $1 AND run_no <= $2', [row.id, match.runNo - KEEP_RUNS])
    }
    await db.query('INSERT INTO balls (match_id, seq, run_no, message) VALUES ($1, $2, $3, $4)', [
      row.id,
      message.seq,
      message.runNo,
      message,
    ])
    await scoreOver(db, match, message)
    // Timed from the previous due time so the pace does not drift, unless the server was down. Never more
    // than one gap away, or extra balls bowled by an admin would add up and stall the match.
    await db.query(
      `UPDATE matches SET state = $2, last_seq = $3, running = running AND $4,
         next_ball_at = least(greatest(next_ball_at, now() - $5::interval), now()) + $5::interval
       WHERE id = $1`,
      [row.id, match, message.seq, row.id === DEMO_ID || !match.result, BALL_EVERY],
    )
    await db.query('COMMIT')
    return message
  } catch (err) {
    failure = err as Error
    throw err
  } finally {
    // Passing the error closes the connection, which also rolls back.
    db.release(failure)
  }
}

export function startSimulator(pool: pg.Pool, onBall: (ball: BallMessage) => unknown, comment?: Commentator) {
  let stopped = false
  async function run() {
    while (!stopped) {
      try {
        let ball: BallMessage | null
        while (!stopped && (ball = await bowl(pool, undefined, comment))) onBall(ball)
      } catch (err) {
        console.error('Could not bowl a ball, will retry:', err)
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
  }
  const done = run()
  return async () => {
    stopped = true
    await done
  }
}
