import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { OVERS, type Match } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import {
  BUCKETS,
  endsOver,
  openRun,
  pointsFor,
  type LeaderboardEntry,
  type LeaderboardMessage,
  type Prediction,
} from '../shared/predictions.ts'
import type { Auth } from './auth.ts'
import type { Hub } from './hub.ts'
import type { Push } from './push.ts'
import type { Summaries } from './summary.ts'

const Predict = z.object({
  innings: z.int('innings must be 1 or 2').min(1, 'innings must be 1 or 2').max(2, 'innings must be 1 or 2'),
  over: z.int(`over must be from 1 to ${OVERS}`).min(1, `over must be from 1 to ${OVERS}`).max(OVERS, `over must be from 1 to ${OVERS}`),
  bucket: z.enum(BUCKETS, `bucket must be one of ${BUCKETS.join(', ')}`),
})

const COLUMNS = 'run_no AS "runNo", innings, over, bucket, over_runs AS "overRuns", points'

// Only the playing of the match that is on now counts, so every match starts level. Older points stay stored.
// After a result, the final table is shown until the next match's first ball.
// shortcut: adds up the match's predictions each time, keep a running total per fan once that gets slow.
const RANKED = `
  SELECT rank() OVER (ORDER BY sum(coalesce(points, 0)) DESC)::int AS rank, user_id AS "userId", name,
         sum(coalesce(points, 0))::int AS points, count(points)::int AS predictions
  FROM predictions JOIN users ON users.id = user_id
  WHERE match_id = $1 AND run_no = (SELECT (state ->> 'runNo')::int FROM matches WHERE id = $1)
  GROUP BY user_id, name`

async function topFans(pool: pg.Pool, matchId: string, limit: number) {
  const { rows } = await pool.query<LeaderboardEntry>(`${RANKED} ORDER BY rank, name, user_id LIMIT $2`, [matchId, limit])
  return rows
}

/** Gives out points for an over that has just finished. Runs inside the ball's own transaction. */
export async function scoreOver(db: pg.ClientBase, match: Match, ball: BallMessage) {
  if (!endsOver(ball)) return
  const runs = match.innings[ball.innings - 1]!.overRuns[ball.over - 1]!
  const points = Object.fromEntries(BUCKETS.map((bucket) => [bucket, pointsFor(bucket, runs)]))
  await db.query(
    `UPDATE predictions SET over_runs = $5, points = ($6::jsonb ->> bucket)::int
     WHERE match_id = $1 AND run_no = $2 AND innings = $3 AND over = $4`,
    [ball.matchId, ball.runNo, ball.innings, ball.over, runs, points],
  )
}

/** Sends a stored ball to fans, then wicket alerts, then the new leaderboard if it finished an over. */
export async function announce(pool: pg.Pool, hub: Hub, ball: BallMessage, push?: Push, summaries?: Summaries) {
  hub.publish(ball)
  // Not waited for, because push services can be slow and the next ball is due.
  push?.alertFans(ball).catch((err) => console.error('Could not send wicket alerts:', err))
  // The AI takes a few seconds.
  summaries
    ?.afterBall(ball)
    .then((summary) => summary && hub.broadcast(summary))
    .catch((err) => console.error('Could not write an innings summary:', err))
  if (!endsOver(ball)) return
  try {
    const message: LeaderboardMessage = {
      type: 'leaderboard',
      matchId: ball.matchId,
      leaderboard: await topFans(pool, ball.matchId, 10),
    }
    hub.broadcast(message)
  } catch (err) {
    console.error('Could not send the leaderboard:', err)
  }
}

export function createPredictions(pool: pg.Pool, { identify, requireUser }: Auth) {
  const router = Router()

  router.post('/:id/predictions', requireUser, async (req, res) => {
    const input = Predict.parse(req.body)
    const { rows } = await pool.query<{ state: Match }>('SELECT state FROM matches WHERE id = $1', [req.params.id])
    if (!rows[0]) return void res.status(404).json({ error: 'No such match' })

    // No lock is needed. A ball is only shown to fans after it is saved, so if the saved match says
    // the over has not started, this fan cannot have seen any of it.
    const runNo = openRun(rows[0].state, input.innings, input.over)
    if (runNo === null) return void res.status(409).json({ error: 'That over has already started' })

    const saved = await pool.query<Prediction>(
      `INSERT INTO predictions (match_id, run_no, innings, over, user_id, bucket) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [req.params.id, runNo, input.innings, input.over, req.user!.id, input.bucket],
    )
    if (!saved.rows[0]) return void res.status(409).json({ error: 'You have already predicted that over' })
    res.status(201).json({ prediction: saved.rows[0] })
  })

  router.get('/:id/predictions', requireUser, async (req, res) => {
    const { rows } = await pool.query<Prediction>(
      `SELECT ${COLUMNS} FROM predictions WHERE match_id = $1 AND user_id = $2
       ORDER BY run_no DESC, innings DESC, over DESC LIMIT 20`,
      [req.params.id, req.user!.id],
    )
    res.json({ predictions: rows })
  })

  router.get('/:id/leaderboard', identify, async (req, res) => {
    const id = String(req.params.id)
    const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id])
    if (!rowCount) return void res.status(404).json({ error: 'No such match' })
    const leaderboard = await topFans(pool, id, 100)
    // The fan's own row is always included, since they may be far below the top 100.
    const me = req.user
      ? (await pool.query<LeaderboardEntry>(`SELECT * FROM (${RANKED}) ranked WHERE "userId" = $2`, [id, req.user.id])).rows[0]
      : null
    res.json({ leaderboard, me: me ?? null })
  })

  return router
}
