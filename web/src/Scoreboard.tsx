import { currentInnings, formatOvers, OVERS, runRate, target, type Match } from '../../shared/cricket.ts'
import { describeBall, isSameOver } from '../../shared/follow.ts'
import { winChance } from '../../shared/winChance.ts'
import type { BallMessage } from '../../shared/messages.ts'
import { useMemo } from 'react'
import { Alerts } from './Alerts.tsx'
import { BallMark } from './BallMark.tsx'

/** Digits on hanging number plates, like a hand-worked scoreboard. A plate drops in when it changes. */
function Plates({ value }: { value: number }) {
  const digits = String(value)
  return (
    <span className="plates" aria-hidden="true">
      {[...digits].map((digit, i) => (
        <span key={`${digits.length - i}-${digit}`} className="plate">
          {digit}
        </span>
      ))}
    </span>
  )
}

/** Only big moments are read aloud. Every ball would be a non-stop announcement. */
function announcement(match: Match, balls: BallMessage[]) {
  const ball = balls.findLast((b) => b.wicket || b.result || (b.legal && b.score.overs.endsWith('.0')))
  if (!ball) return ''
  const score = `${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`
  if (ball.result) return `${ball.result}. Final score ${score}`
  return ball.wicket ? `${describeBall(ball)}. ${score}` : `End of over ${ball.over}. ${score}`
}

type Props = { id: string; match: Match; balls: BallMessage[]; connected: boolean; delay: number | null }

export function Scoreboard({ id, match, balls, connected, delay }: Props) {
  const inn = currentInnings(match)
  const team = match.teams[inn.team]
  const chance = useMemo(() => winChance(match), [match])
  const first = match.innings.length === 2 ? match.innings[0]! : null
  const goal = target(match)
  const ballsLeft = OVERS * 6 - inn.legalBalls
  const need = goal && goal - inn.runs
  const last = balls.at(-1)
  const lastResult = balls.findLast((ball) => ball.result && ball.runNo < match.runNo)?.result
  const bowlerName = inn.bowler ?? inn.lastBowler
  const bowler = inn.bowlers.find((b) => b.name === bowlerName)

  let chase = `First innings of ${OVERS} overs`
  if (match.result) chase = match.result
  else if (need) {
    chase = `Need ${need} from ${ballsLeft} balls. Required rate ${runRate(need, ballsLeft).toFixed(2)}`
  }

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-top">
        <h1>
          {match.teams[0].name} v {match.teams[1].name}
        </h1>
        <span className="connection">
          {connected && delay !== null && <span title="Time from the ball being bowled to reaching you">{delay} ms</span>}
          <span className={connected ? 'pill' : 'pill pill-off'}>{connected ? 'Live' : 'Reconnecting'}</span>
        </span>
      </div>

      <div className="score">
        <span className="batting">{team.name}</span>
        <span className="sr-only">
          {inn.runs} for {inn.wickets}
        </span>
        <span className="figures">
          <Plates value={inn.runs} />
          <span className="slash" aria-hidden="true">
            /
          </span>
          <Plates value={inn.wickets} />
        </span>
        <dl className="rates">
          <div>
            <dt>Overs</dt>
            <dd>{formatOvers(inn.legalBalls)}</dd>
          </div>
          <div>
            <dt>Run rate</dt>
            <dd>{runRate(inn.runs, inn.legalBalls).toFixed(2)}</dd>
          </div>
          {first && (
            <div>
              <dt>{match.teams[first.team].short}</dt>
              <dd>
                {first.runs}/{first.wickets}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <p className="chase">{chase}</p>

      <div className="chance">
        <p>
          <span>
            {match.teams[0].short} {chance}%
          </span>
          <span>Win chance</span>
          <span>
            {match.teams[1].short} {100 - chance}%
          </span>
        </p>
        <div className="chance-bar" aria-hidden="true">
          <span style={{ width: `${chance}%` }} />
        </div>
      </div>

      <div className="crease">
        <ul aria-label="Batting now">
          {[inn.striker, inn.nonStriker].map((name, i) => {
            const batter = inn.batters.find((b) => b.name === name)
            return (
              batter && (
                <li key={batter.name}>
                  <span>
                    {batter.name}
                    {i === 0 && <span className="on-strike"> on strike</span>}
                  </span>
                  <span>
                    <b>{batter.runs}</b> ({batter.balls})
                  </span>
                </li>
              )
            )
          })}
        </ul>
        {bowler && (
          <p>
            <span>
              {bowler.name} <span className="on-strike">bowling</span>
            </span>
            <span>
              <b>
                {bowler.wickets}/{bowler.runs}
              </b>{' '}
              ({formatOvers(bowler.balls)})
            </span>
          </p>
        )}
      </div>

      {last && (
        <div className="this-over">
          <span>Over {last.over}</span>
          <ol aria-label={`Balls in over ${last.over}`}>
            {balls
              .filter((ball) => isSameOver(ball, last))
              .map((ball) => (
                <li key={ball.seq}>
                  <BallMark ball={ball} />
                </li>
              ))}
          </ol>
        </div>
      )}
      {!connected && last && (
        <p className="saved">
          Score from {new Date(last.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. It will update
          when you are back online.
        </p>
      )}
      {lastResult && <p className="last-result">Last match: {lastResult}</p>}
      <Alerts id={id} />
      <p className="sr-only" role="status">
        {connected ? announcement(match, balls) : 'Connection lost. Reconnecting.'}
      </p>
    </section>
  )
}
