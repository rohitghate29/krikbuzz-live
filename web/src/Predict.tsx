import { useEffect, useId, useRef, useState } from 'react'
import { currentInnings, type Match } from '../../shared/cricket.ts'
import { isSameOver } from '../../shared/follow.ts'
import { BUCKETS, nextOver, recentBuckets, type Bucket, type LeaderboardEntry, type Prediction } from '../../shared/predictions.ts'
import type { User } from '../../server/auth.ts'
import { api } from './api.ts'

type Props = {
  id: string
  match: Match
  connected: boolean
  // The latest one sent live, or null before the first over ends.
  liveLeaderboard: LeaderboardEntry[] | null
  user: User | null
}
type Over = NonNullable<ReturnType<typeof nextOver>>

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** A fan's picks and the leaderboard. Shared, because the pick card is shown in more than one place. */
export function usePredictions({ id, match, connected, liveLeaderboard, user }: Props) {
  const [mine, setMine] = useState<Prediction[]>([])
  const [board, setBoard] = useState<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Tapped but not locked in yet. It only counts for the over it was made for.
  const [choice, setChoice] = useState<{ over: Over; bucket: Bucket } | null>(null)
  const waiting = useRef(false)
  const lastLive = useRef(liveLeaderboard)
  const lastRun = useRef(match.runNo)
  waiting.current = mine.some((p) => p.points === null)

  useEffect(() => {
    if (!connected) return
    let stale = false
    async function load() {
      try {
        const [newBoard, picks] = await Promise.all([
          api<NonNullable<typeof board>>(`/matches/${id}/leaderboard`),
          user ? api<{ predictions: Prediction[] }>(`/matches/${id}/predictions`) : { predictions: [] },
        ])
        if (stale) return
        setBoard(newBoard)
        setMine(picks.predictions)
        setFailed(false)
      } catch {
        if (!stale) setFailed(true)
      }
    }
    // After an over, only fans with a pick to check need to ask. Everyone else was sent the new top ten.
    const overEnded = liveLeaderboard !== lastLive.current
    lastLive.current = liveLeaderboard
    // The leaderboard starts again with each match.
    const isNewMatch = match.runNo !== lastRun.current
    lastRun.current = match.runNo
    if (overEnded && liveLeaderboard && !waiting.current) {
      setBoard((old) => ({ leaderboard: liveLeaderboard, me: old?.me ?? null }))
      return
    }
    // Spread out, so thousands of fans do not ask at the same instant.
    const timer = setTimeout(load, overEnded || isNewMatch ? Math.random() * 1000 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [id, user, connected, liveLeaderboard, match.runNo])

  const next = nextOver(match)
  const picked = next && mine.find((p) => isSameOver(p, next))
  const chosen = next && choice && isSameOver(choice.over, next) ? choice.bucket : null

  async function lock() {
    if (!next || !chosen) return
    setSaving(true)
    setError('')
    try {
      const body = { innings: next.innings, over: next.over, bucket: chosen }
      const { prediction } = await api<{ prediction: Prediction }>(`/matches/${id}/predictions`, body)
      setMine((old) => [prediction, ...old])
    } catch (err) {
      setError((err as Error).message)
    }
    setSaving(false)
  }

  return {
    mine,
    board,
    failed,
    saving,
    error,
    next,
    picked,
    chosen,
    lock,
    choose(bucket: Bucket) {
      setError('')
      if (next) setChoice({ over: next, bucket })
    },
  }
}
export type Predictions = ReturnType<typeof usePredictions>

type PickProps = { match: Match; predictions: Predictions; user: User | null; onLogin: () => void; isBig?: boolean }

export function PickCard({ match, predictions, user, onLogin, isBig }: PickProps) {
  const { next, picked, chosen, saving, error, choose, lock } = predictions
  const inn = currentInnings(match)
  const titleId = useId()
  if (!next) {
    return (
      <section className="pick">
        <h2>Last over of the match</h2>
        <p>Predictions open again when the next match starts.</p>
      </section>
    )
  }

  const ballsLeft = inn.bowler ? 6 - (inn.legalBalls % 6) : 0
  const isNextInnings = next.innings !== match.innings.length && !match.result
  const recent = recentBuckets(match)
  const selected = picked?.bucket ?? chosen
  let label = 'Choose one'
  if (picked) label = `Locked in: ${picked.bucket}`
  else if (chosen) label = !user ? 'Log in to lock it in' : saving ? 'Locking in' : `Lock in ${chosen}`

  return (
    <section className={isBig ? 'pick pick-big' : 'pick'} aria-labelledby={titleId}>
      <div className="pick-head">
        <h2 id={titleId}>
          Runs in over {next.over}
          {isNextInnings ? ' of the next innings' : ''}?
        </h2>
        <span>{ballsLeft ? `Locks in ${plural(ballsLeft, 'ball')}` : 'Locks on the next ball'}</span>
      </div>
      <div className="buckets" role="group" aria-labelledby={titleId}>
        {BUCKETS.map((bucket, i) => (
          <div key={bucket}>
            <button
              type="button"
              className={selected === bucket ? 'chosen' : ''}
              aria-pressed={selected === bucket}
              disabled={saving || Boolean(picked)}
              onClick={() => choose(bucket)}
            >
              {bucket}
            </button>
            {isBig && recent.overs > 0 && (
              <small>
                {recent.counts[i]} of last {plural(recent.overs, 'over')}
              </small>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="lock" disabled={!chosen || saving || Boolean(picked)} onClick={() => (user ? void lock() : onLogin())}>
        {label}
      </button>
      <p className="error" role="alert">
        {error}
      </p>
    </section>
  )
}

type StandingsProps = { match: Match; predictions: Predictions; user: User | null }

/** Everything about predictions except the pick itself. */
export function Standings({ match, predictions, user }: StandingsProps) {
  const { mine, board, failed } = predictions
  const inn = currentInnings(match)
  const current = { runNo: match.runNo, innings: match.innings.length, over: inn.overRuns.length }
  const riding = inn.bowler && !match.result && mine.find((p) => isSameOver(p, current))
  const past = mine.filter((p) => p.points !== null).slice(0, 6)
  const top = board?.leaderboard.slice(0, 10) ?? []

  return (
    <div className="standings">
      {riding && (
        <p className="riding">
          <span>
            <b>Over {riding.over} is on.</b> You picked {riding.bucket}
          </span>
          <b>{inn.overRuns.at(-1)} so far</b>
        </p>
      )}
      <section aria-labelledby="leaders-title">
        <h2 id="leaders-title">Leaderboard</h2>
        {!board && !failed && <p role="status">Loading the leaderboard…</p>}
        {!board && failed && <p role="alert">The leaderboard did not load. It will try again after this over.</p>}
        {board && !top.length && (
          <p>
            {mine.some((p) => p.runNo === match.runNo)
              ? 'Your pick is in. The leaderboard fills up when the over ends.'
              : 'Nobody has predicted in this match yet. Be the first on the board.'}
          </p>
        )}
        {top.length > 0 && (
          <table>
            <thead>
              <tr>
                <th scope="col">Fan</th>
                <th scope="col">Overs</th>
                <th scope="col">Points</th>
              </tr>
            </thead>
            <tbody>
              {top.map((entry) => (
                <Row key={entry.userId} entry={entry} isMe={entry.userId === user?.id} />
              ))}
              {board?.me && user && !top.some((entry) => entry.userId === user.id) && <Row entry={board.me} isMe />}
            </tbody>
          </table>
        )}
      </section>

      {past.length > 0 && (
        <section aria-labelledby="past-title">
          <h2 id="past-title">Your last picks</h2>
          <ul className="past">
            {past.map((p) => (
              <li key={`${p.runNo}-${p.innings}-${p.over}`}>
                <span>
                  Over {p.over}: picked {p.bucket}, went for {p.overRuns}
                </span>
                <b>{p.points ? `+${p.points}` : '0'}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="soft">10 points if you are right, 3 if you are one group off. One pick per over, and it cannot be changed. The leaderboard
        starts again with each match.</p>
    </div>
  )
}

function Row({ entry, isMe }: { entry: LeaderboardEntry; isMe: boolean }) {
  return (
    <tr className={isMe ? 'me' : ''}>
      <th scope="row">
        <span className="rank">{entry.rank}</span> {entry.name}
        {isMe && ' (you)'}
      </th>
      <td>{entry.predictions}</td>
      <td>
        <b>{entry.points}</b>
      </td>
    </tr>
  )
}
