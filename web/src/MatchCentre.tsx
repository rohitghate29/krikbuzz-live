import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { currentInnings, formatOvers } from '../../shared/cricket.ts'
import { BallFeed } from './BallFeed.tsx'
import { followMatch, type LiveMatch } from './followMatch.ts'
import { Scoreboard } from './Scoreboard.tsx'
import { Scorecard } from './Scorecard.tsx'

const tabs = ['Balls', 'Scorecard'] as const

export function MatchCentre({ id }: { id: string }) {
  const [live, setLive] = useState<LiveMatch>({ phase: 'loading' })
  const [tab, setTab] = useState(0)
  const following = useRef<ReturnType<typeof followMatch>>(null)
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    const follow = (following.current = followMatch(id, setLive))
    return follow.stop
  }, [id])

  if (live.phase === 'loading') {
    return (
      <div className="board board-empty" role="status">
        Loading the match…
      </div>
    )
  }
  if (live.phase === 'error') {
    return (
      <div className="notice" role="alert">
        <h1>The match did not load</h1>
        <p>We could not reach the match. Check your connection. We will keep trying.</p>
        <button type="button" onClick={() => following.current?.reconnectNow()}>
          Try again now
        </button>
      </div>
    )
  }

  const { match, balls, connected } = live
  const innings = currentInnings(match)

  function onTabKey(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const next = (tab + step + tabs.length) % tabs.length
    setTab(next)
    tabButtons.current[next]?.focus()
  }

  return (
    <div className="centre">
      <Scoreboard match={match} balls={balls} connected={connected} />
      <div className="panels">
        <div className="tabbar">
          <div role="tablist" aria-label="Match details" onKeyDown={onTabKey}>
            {tabs.map((name, i) => (
              <button
                key={name}
                ref={(el) => {
                  tabButtons.current[i] = el
                }}
                type="button"
                role="tab"
                id={`tab-${i}`}
                aria-selected={tab === i}
                aria-controls={`panel-${i}`}
                tabIndex={tab === i ? 0 : -1}
                onClick={() => setTab(i)}
              >
                {name}
              </button>
            ))}
          </div>
          {/* Repeats the score so it stays in view while scrolling. */}
          <span className="mini-score" aria-hidden="true">
            {match.teams[innings.team].short} {innings.runs}/{innings.wickets} ({formatOvers(innings.legalBalls)})
          </span>
        </div>
        <div role="tabpanel" id="panel-0" aria-labelledby="tab-0" tabIndex={0} hidden={tab !== 0}>
          <BallFeed match={match} balls={balls} />
        </div>
        <div role="tabpanel" id="panel-1" aria-labelledby="tab-1" tabIndex={0} hidden={tab !== 1}>
          <Scorecard match={match} />
        </div>
      </div>
    </div>
  )
}
