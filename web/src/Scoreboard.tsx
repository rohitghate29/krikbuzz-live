import { useMemo, type ReactNode } from 'react'
import { currentInnings, formatOvers, OVERS, runRate, target, type Match } from '../../shared/cricket.ts'
import { describeBall, isSameOver } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'
import { winChance } from '../../shared/winChance.ts'
import { BallMark } from './BallMark.tsx'
import { Celebration, type Hit } from './Celebration.tsx'
import { Ground } from './Ground.tsx'
import { Icon } from './Icon.tsx'

/** Only big moments are read aloud. Every ball would be a non-stop announcement. */
function announcement(balls: BallMessage[]) {
  const ball = balls.findLast((b) => b.wicket || b.result || (b.legal && b.score.overs.endsWith('.0')))
  if (!ball) return ''
  const score = `${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`
  if (ball.result) return `${ball.result}. Final score ${score}`
  return ball.wicket ? `${describeBall(ball)}. ${score}` : `End of over ${ball.over}. ${score}`
}

function chaseOf(match: Match) {
  const goal = target(match)
  if (!goal || match.result) return null
  const inn = currentInnings(match)
  const ballsLeft = OVERS * 6 - inn.legalBalls
  return { goal, need: goal - inn.runs, ballsLeft }
}

type StageProps = {
  match: Match
  balls: BallMessage[]
  connected: boolean
  // True once the connection has been gone for a few seconds.
  offline: boolean
  delay: number | null
  size: 'big' | 'compact' | 'full'
  // What to celebrate now, if anything.
  hit: Hit | null
  onFull: () => void
  // Buttons for the top corner.
  children: ReactNode
}

/** The score over a drawn ground. The floodlights go off when the score is old. */
export function Stage({ match, balls, connected, offline, delay, size, hit, onFull, children }: StageProps) {
  const inn = currentInnings(match)
  const last = balls.at(-1)
  const chase = chaseOf(match)
  const score = `${inn.runs}/${inn.wickets}`
  const nickname = (name: string) => name.split(' ').at(-1)

  return (
    <section className={`stage stage-${size}${offline ? ' lights-off' : ''}`} aria-label="Scoreboard">
      <Ground />
      <Celebration hit={hit} />
      <div className="stage-top">
        <span className="brand">
          <img src="/ball.svg" alt="" width="24" height="24" />
          Krikbuzz Live
        </span>
        <h1>
          {nickname(match.teams[0].name)} v {nickname(match.teams[1].name)}
        </h1>
        <span className={connected ? 'pill' : 'pill pill-off'}>{connected ? 'Live' : offline ? 'Offline' : 'Reconnecting'}</span>
        {connected && delay !== null && (
          <span className="delay" title="Time from the ball being bowled to reaching you">
            {delay} ms
          </span>
        )}
        <div className="stage-buttons">{children}</div>
      </div>
      <div className="stage-score">
        <span className="batting">{match.teams[inn.team].name}</span>
        <span className="sr-only">
          {inn.runs} for {inn.wickets}
        </span>
        <strong className={score.length > 4 ? 'figures long' : 'figures'} aria-hidden="true">
          {score}
        </strong>
        <p>
          <b>{formatOvers(inn.legalBalls)} overs</b>
          <span>
            {match.result ?? (chase ? `Need ${chase.need} from ${chase.ballsLeft}` : `Run rate ${runRate(inn.runs, inn.legalBalls).toFixed(2)}`)}
          </span>
        </p>
        {size === 'big' && (
          <button type="button" className="icon-button" aria-label="Full screen" onClick={onFull}>
            <Icon name="Full" />
          </button>
        )}
      </div>
      {last && (
        <ol className="this-over" aria-label={`Balls in over ${last.over}`}>
          {balls
            .filter((ball) => isSameOver(ball, last))
            .map((ball) => (
              <li key={ball.seq}>
                <BallMark ball={ball} />
              </li>
            ))}
        </ol>
      )}
      <p className="sr-only" role="status">
        {connected ? announcement(balls) : 'Connection lost. Reconnecting.'}
      </p>
    </section>
  )
}

/** What the AI said about the latest ball. Shows nothing if it has no line for it. */
export function Commentary({ ball }: { ball: BallMessage | undefined }) {
  if (ball?.commentaryBy !== 'ai') return null
  return (
    <section className="commentary" aria-labelledby="commentary-title">
      <h2 id="commentary-title" className="ai-label">
        AI commentary
      </h2>
      <p>{ball.commentary}</p>
    </section>
  )
}

/** The chase, the win chance and who is in the middle. */
export function MatchState({ match, balls }: { match: Match; balls: BallMessage[] }) {
  const inn = currentInnings(match)
  const chance = useMemo(() => winChance(match), [match])
  const chase = chaseOf(match)
  const lastResult = balls.findLast((ball) => ball.result && ball.runNo < match.runNo)?.result
  const bowler = inn.bowlers.find((b) => b.name === (inn.bowler ?? inn.lastBowler))
  const nickname = (name: string) => name.split(' ').at(-1)

  return (
    <section className="state" aria-label="Match state">
      {chase && (
        <p>
          Chasing {chase.goal}. Run rate {runRate(inn.runs, inn.legalBalls).toFixed(2)}, required{' '}
          {runRate(chase.need, chase.ballsLeft).toFixed(2)}.
        </p>
      )}
      <div className="chance">
        <span>
          <span className="sr-only">Win chance: </span>
          {match.teams[0].short} {chance}%
        </span>
        <div className="chance-bar" aria-hidden="true">
          <span style={{ width: `${chance}%` }} />
        </div>
        <span>
          {match.teams[1].short} {100 - chance}%
        </span>
      </div>
      <dl className="crease">
        {[inn.striker, inn.nonStriker].map((name, i) => {
          const batter = inn.batters.find((b) => b.name === name)
          return (
            batter && (
              <div key={batter.name}>
                <dt title={batter.name}>
                  {nickname(batter.name)}
                  {i === 0 && ', on strike'}
                </dt>
                <dd>
                  <b>{batter.runs}</b> ({batter.balls})
                </dd>
              </div>
            )
          )
        })}
        {bowler && (
          <div>
            <dt title={bowler.name}>{nickname(bowler.name)}, bowling</dt>
            <dd>
              <b>
                {bowler.wickets}/{bowler.runs}
              </b>{' '}
              ({formatOvers(bowler.balls)})
            </dd>
          </div>
        )}
      </dl>
      {lastResult && <p className="soft">Last match: {lastResult}</p>}
    </section>
  )
}
