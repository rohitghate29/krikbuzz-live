import { ballLabel, describeBall } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'

export function BallMark({ ball }: { ball: BallMessage }) {
  const kind = ball.wicket ? 'wicket' : ball.batRuns === 6 ? 'six' : ball.batRuns === 4 ? 'four' : ball.runs ? '' : 'dot'
  return (
    <span className={`mark ${kind}`}>
      <span aria-hidden="true">{ballLabel(ball)}</span>
      <span className="sr-only">{describeBall(ball)}</span>
    </span>
  )
}
