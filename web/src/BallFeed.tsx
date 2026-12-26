import { memo } from 'react'
import type { Match } from '../../shared/cricket.ts'
import { ballLabel, describeBall, groupByOver } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'

const Row = memo(function Row({ ball }: { ball: BallMessage }) {
  const big = ball.wicket ? 'wicket' : ball.batRuns === 6 ? 'six' : ball.batRuns === 4 ? 'four' : ''
  return (
    <li className={`ball-row ${big}`} id={`ball-${ball.seq}`}>
      <span className="ball-no">
        {ball.over - 1}.{ball.ball}
      </span>
      <span className={`mark ${big || (ball.runs ? '' : 'dot')}`} aria-hidden="true">
        {ballLabel(ball)}
      </span>
      <p>
        <strong>{describeBall(ball)}</strong>
        <span>
          {ball.bowler} to {ball.striker}
        </span>
        {ball.commentaryBy === 'ai' && (
          <q>
            <span className="ai-label">AI</span> {ball.commentary}
          </q>
        )}
        {ball.result && <em>{ball.result}</em>}
      </p>
    </li>
  )
})

export function BallFeed({ match, balls }: { match: Match; balls: BallMessage[] }) {
  if (!balls.length) return <p className="empty">No balls yet. The first one will show up here.</p>
  return groupByOver(balls).map((over) => {
    const latest = over[0]!
    const batting = match.teams.find((team) => team.players.includes(latest.striker))!
    const runs = over.reduce((sum, ball) => sum + ball.runs, 0)
    return (
      <section key={`${latest.runNo}-${latest.innings}-${latest.over}`} className="over">
        <h2>
          <span>Over {latest.over}</span>
          <span>
            {runs} {runs === 1 ? 'run' : 'runs'}
          </span>
          <span>
            {batting.short} {latest.score.runs}/{latest.score.wickets}
          </span>
        </h2>
        <ol>
          {over.map((ball) => (
            <Row key={ball.seq} ball={ball} />
          ))}
        </ol>
      </section>
    )
  })
}
