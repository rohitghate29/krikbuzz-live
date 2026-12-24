import { useEffect, useRef, useState } from 'react'
import { currentInnings, type Match } from '../../shared/cricket.ts'
import { BUCKETS, nextOver, type Bucket, type LeaderboardEntry, type Prediction } from '../../shared/predictions.ts'
import type { User } from '../../server/auth.ts'
import { api } from './api.ts'

type Props = {
  id: string
  match: Match
  connected: boolean
  // The latest one sent live, or null before the first over ends.
  liveLeaderboard: LeaderboardEntry[] | null
  user: User | null
  onLogin: () => void
}
type Over = { runNo: number; innings: number; over: number }

const isOver = (a: Over, b: Over) => a.runNo === b.runNo && a.innings === b.innings && a.over === b.over
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

export function Predict({ id, match, connected, liveLeaderboard, user, onLogin }: Props) {
  const [mine, setMine] = useState<Prediction[]>([])
  const [board, setBoard] = useState<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const waiting = useRef(false)
  const lastLive = useRef(liveLeaderboard)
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
    if (overEnded && liveLeaderboard && !waiting.current) {
      setBoard((old) => ({ leaderboard: liveLeaderboard, me: old?.me ?? null }))
      return
    }
    // Spread out, so thousands of fans do not ask at the same instant.
    const timer = setTimeout(load, overEnded ? Math.random() * 1000 : 0)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [id, user, connected, liveLeaderboard])

  async function pick(over: Over, bucket: Bucket) {
    setSaving(true)
    setError('')
    try {
      const body = { innings: over.innings, over: over.over, bucket }
      const { prediction } = await api<{ prediction: Prediction }>(`/matches/${id}/predictions`, body)
      setMine((old) => [prediction, ...old])
    } catch (err) {
      setError((err as Error).message)
    }
    setSaving(false)
  }

  const next = nextOver(match)
  const picked = next && mine.find((p) => isOver(p, next))
  const inn = currentInnings(match)
  const ballsLeft = inn.bowler ? 6 - (inn.legalBalls % 6) : 0
  const current = { runNo: match.runNo, innings: match.innings.length, over: inn.overRuns.length }
  const riding = inn.bowler && mine.find((p) => isOver(p, current))
  const past = mine.filter((p) => p.points !== null).slice(0, 6)
  const top = board?.leaderboard.slice(0, 10) ?? []

  return (
    <div className="predict">
      <section aria-labelledby="pick-title">
        {next ? (
          <>
            <h2 id="pick-title">
              How many runs in over {next.over}
              {next.innings !== match.innings.length && !match.result ? ' of the next innings' : ''}?
            </h2>
            <p>
              {ballsLeft ? `Locks in ${plural(ballsLeft, 'ball')}. ` : 'Locks on the next ball. '}
              10 points if you are right, 3 if you are one group off.
            </p>
            <div className="buckets" role="group" aria-labelledby="pick-title">
              {BUCKETS.map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  className={picked?.bucket === bucket ? 'picked' : ''}
                  aria-pressed={picked?.bucket === bucket}
                  disabled={saving || Boolean(picked)}
                  onClick={() => (user ? void pick(next, bucket) : onLogin())}
                >
                  {bucket}
                </button>
              ))}
            </div>
            <p role="status">
              {picked ? `You picked ${picked.bucket} for over ${picked.over}. Good luck!` : user ? 'One pick per over, and it cannot be changed.' : 'Log in to make your pick.'}
            </p>
          </>
        ) : (
          <>
            <h2 id="pick-title">Last over of the match</h2>
            <p>Predictions open again when the next match starts.</p>
          </>
        )}
        <p className="error" role="alert">
          {error}
        </p>
        {riding && (
          <p>
            <b>Over {riding.over} is on.</b> You picked {riding.bucket}, and it has gone for{' '}
            {plural(inn.overRuns.at(-1)!, 'run')} so far.
          </p>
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

      <section aria-labelledby="leaders-title">
        <h2 id="leaders-title">Leaderboard</h2>
        {!board && !failed && <p role="status">Loading the leaderboard…</p>}
        {!board && failed && <p role="alert">The leaderboard did not load. It will try again after this over.</p>}
        {board && !top.length && <p>Nobody has predicted yet. Be the first on the board.</p>}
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
