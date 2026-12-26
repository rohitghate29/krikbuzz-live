import { useMemo } from 'react'
import { formatOvers, howOut, OVERS, type Match } from '../../shared/cricket.ts'
import type { Moment } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'
import { winChance } from '../../shared/winChance.ts'

/** A row of the biggest moments of this innings, newest first. */
export function Moments({ moments, onOpen }: { moments: Moment[]; onOpen: (moment: Moment) => void }) {
  if (!moments.length) return null
  return (
    <section className="moments" aria-labelledby="moments-title">
      <h2 id="moments-title">Big moments</h2>
      <ul>
        {moments.map((moment) => (
          <li key={`${moment.kind}-${moment.seq}`}>
            <button type="button" className={`moment ${moment.kind}`} onClick={() => onOpen(moment)}>
              <span>{moment.at}</span>
              <strong>{moment.label}</strong>
              <span>{moment.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The big red view of one wicket. */
export function Wicket({ ball, match, isLatest }: { ball: BallMessage; match: Match; isLatest: boolean }) {
  const inn = ball.runNo === match.runNo ? match.innings[ball.innings - 1] : undefined
  const out = inn?.batters.find((b) => b.name === ball.wicket!.out)
  const inningsGoesOn = !ball.result && ball.score.overs !== formatOvers(OVERS * 6)
  // The two openers come first, so wicket 1 brings in the third name.
  const next = inningsGoesOn ? inn?.batters[ball.score.wickets + 1]?.name : undefined
  // The chance is worked out from the match as it is now, so it is only true of the latest ball.
  const chance = useMemo(() => (isLatest ? winChance(match) : null), [isLatest, match])
  return (
    <div className="wicket-view">
      <span>
        Ball {ball.over - 1}.{ball.ball}
      </span>
      <strong className="out">OUT</strong>
      <p>
        <strong>
          {ball.wicket!.out} {out && `${out.runs} (${out.balls})`}
        </strong>
        {howOut(ball)}
      </p>
      <dl>
        <div>
          <dt>Score</dt>
          <dd>
            {ball.score.runs}/{ball.score.wickets}
          </dd>
        </div>
        {chance !== null && (
          <div>
            <dt>Win chance</dt>
            <dd>
              {match.teams[chance >= 50 ? 0 : 1].short} {Math.max(chance, 100 - chance)}%
            </dd>
          </div>
        )}
      </dl>
      {next && (
        <p>
          <b>{next}</b> is the new batter.
        </p>
      )}
    </div>
  )
}
