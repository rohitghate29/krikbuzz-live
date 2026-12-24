import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { currentInnings, formatOvers, runRate, target, type Match } from '../shared/cricket.ts'
import type { Auth } from './auth.ts'
import type { Commentator } from './commentary.ts'
import { DEMO_ID } from './fixtures.ts'
import type { Hub } from './hub.ts'
import { announce } from './predictions.ts'
import type { Push } from './push.ts'
import { bowl } from './simulator.ts'
import { Since } from './validation.ts'

type MatchRow = { id: string; running: boolean; last_seq: number; state: Match }

const Simulate = z.object({
  action: z.enum(['start', 'stop', 'ball'], 'action must be start, stop or ball').default('start'),
})

function summary({ id, running, last_seq, state }: MatchRow) {
  const innings = currentInnings(state)
  return {
    id,
    status: running ? 'live' : state.result ? 'completed' : last_seq ? 'paused' : 'upcoming',
    teams: state.teams.map(({ name, short }) => ({ name, short })),
    runNo: state.runNo,
    lastSeq: last_seq,
    innings: state.innings.length,
    batting: state.teams[innings.team].short,
    score: {
      runs: innings.runs,
      wickets: innings.wickets,
      overs: formatOvers(innings.legalBalls),
      runRate: runRate(innings.runs, innings.legalBalls),
      target: target(state),
    },
    result: state.result,
  }
}

export type MatchDetail = ReturnType<typeof summary> & { scorecard: Match }

export function createMatches(pool: pg.Pool, { requireUser, requireAdmin }: Auth, hub: Hub, comment?: Commentator, push?: Push) {
  const router = Router()
  const find = async (id: unknown) =>
    (await pool.query<MatchRow>('SELECT id, running, last_seq, state FROM matches WHERE id = $1', [id])).rows[0]
  const notFound = { error: 'No such match' }

  router.get('/', async (_req, res) => {
    const { rows } = await pool.query<MatchRow>(
      'SELECT id, running, last_seq, state FROM matches ORDER BY id = $1 DESC, id',
      [DEMO_ID],
    )
    res.json({ matches: rows.map(summary) })
  })

  router.get('/:id', async (req, res) => {
    const row = await find(req.params.id)
    if (!row) return void res.status(404).json(notFound)
    const match: MatchDetail = { ...summary(row), scorecard: row.state }
    res.json({ match })
  })

  router.get('/:id/balls', async (req, res) => {
    const since = Since.parse(req.query.since) ?? 0
    if (!(await find(req.params.id))) return void res.status(404).json(notFound)
    const { rows } = await pool.query('SELECT message FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq', [
      req.params.id,
      since,
    ])
    res.json({ balls: rows.map((row) => row.message) })
  })

  router.post('/:id/simulate', requireUser, requireAdmin, async (req, res) => {
    const { action } = Simulate.parse(req.body ?? {})
    const id = String(req.params.id)
    if (!(await find(id))) return void res.status(404).json(notFound)
    if (action === 'stop' && id === DEMO_ID) {
      return void res.status(409).json({ error: 'The demo match is always live and cannot be stopped' })
    }
    if (action === 'ball') {
      const ball = await bowl(pool, id, comment)
      if (ball) await announce(pool, hub, ball, push)
    } else await pool.query('UPDATE matches SET running = $2 WHERE id = $1', [id, action === 'start'])
    res.json({ match: summary((await find(id))!) })
  })

  return router
}
