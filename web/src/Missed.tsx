import { currentInnings, type Match } from '../../shared/cricket.ts'
import { groupByOver, isSameOver, type Missed as MissedBalls } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'
import type { Prediction } from '../../shared/predictions.ts'
import { BallMark } from './BallMark.tsx'

const MAX_OVERS = 3

type Props = { missed: MissedBalls; match: Match; mine: Prediction[]; onWicket: (ball: BallMessage) => void }

/** What a returning fan missed: where they left, where it is now, and the balls in between. */
export function Missed({ missed, match, mine, onWicket }: Props) {
  const { balls, before, isAll, runs, wickets } = missed
  const now = currentInnings(match)
  const overs = groupByOver(balls)
  const shown = overs.slice(0, MAX_OVERS).reverse()
  const wicket = balls.findLast((ball) => ball.wicket)
  const paid = mine.find((p) => p.points && balls.some((ball) => isSameOver(ball, p)))
  return (
    <>
      <div className="then-now">
        {before && (
          <p>
            You left at
            <strong>
              {before.runs}/{before.wickets}
            </strong>
          </p>
        )}
        <p>
          Now
          <strong>
            {now.runs}/{now.wickets}
          </strong>
        </p>
      </div>
      <h2>
        {isAll ? 'You missed' : 'In the last'} {balls.length} balls
      </h2>
      <p className="soft">
        {runs} {runs === 1 ? 'run' : 'runs'} and {wickets} {wickets === 1 ? 'wicket' : 'wickets'}.{' '}
        {overs.length > MAX_OVERS ? `Here are the last ${MAX_OVERS} overs. The rest are in the feed.` : 'Here they are, in order.'}
      </p>
      <ul className="missed-overs">
        {shown.map((over) => (
          <li key={over[0]!.seq}>
            <span>Over {over[0]!.over}</span>
            {over.toReversed().map((ball) => (
              <BallMark key={ball.seq} ball={ball} />
            ))}
          </li>
        ))}
      </ul>
      {wicket && (
        <button type="button" className="moment wicket" onClick={() => onWicket(wicket)}>
          <strong>Out</strong>
          <span>
            {wicket.wicket!.out}, ball {wicket.over - 1}.{wicket.ball}
          </span>
        </button>
      )}
      {paid && (
        <p className="paid">
          <span>
            <b>Your pick for over {paid.over} came in</b>
            <br />
            You said {paid.bucket}, it went for {paid.overRuns}.
          </span>
          <strong>+{paid.points}</strong>
        </p>
      )}
    </>
  )
}
