import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { currentInnings, formatOvers } from '../../shared/cricket.ts'
import type { User } from '../../server/auth.ts'
import { Ask } from './Ask.tsx'
import { BallFeed } from './BallFeed.tsx'
import { Chat } from './Chat.tsx'
import { followMatch, type LiveEvent, type LiveMatch } from './followMatch.ts'
import { InningsSummary } from './InningsSummary.tsx'
import { Predict } from './Predict.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import { Scorecard } from './Scorecard.tsx'

/** Calls back with each live event until the returned function is called. */
export type OnEvent = (listener: (event: LiveEvent) => void) => () => void

const tabs = ['Balls', 'Predict', 'Chat', 'Ask', 'Scorecard'] as const

export function MatchCentre({ id, user, onLogin }: { id: string; user: User | null; onLogin: () => void }) {
  const [live, setLive] = useState<LiveMatch>({ phase: 'loading' })
  const [tab, setTab] = useState(0)
  const following = useRef<ReturnType<typeof followMatch>>(null)
  const [boardVisible, setBoardVisible] = useState(true)
  const watchBoard = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => setBoardVisible(entry!.isIntersecting))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([])

  const listeners = useRef(new Set<(event: LiveEvent) => void>())
  const onEvent = useCallback<OnEvent>((listener) => {
    listeners.current.add(listener)
    return () => void listeners.current.delete(listener)
  }, [])

  useEffect(() => {
    const tellListeners = (event: LiveEvent) => listeners.current.forEach((listener) => listener(event))
    const follow = (following.current = followMatch(id, setLive, tellListeners))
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

  const { match, balls, connected, leaderboard, missed, delay } = live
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
      <div ref={watchBoard} className="board-area">
        <Scoreboard id={id} match={match} balls={balls} connected={connected} delay={delay} />
      </div>
      <div className="panels">
        {missed && (
          <aside className="missed" aria-label="While you were away">
            <p role="status">{missed}</p>
            <button type="button" className="link" onClick={() => following.current?.dismissMissed()}>
              Got it
            </button>
          </aside>
        )}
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
          {/* Repeats the score once the scoreboard has scrolled away. */}
          <span className="mini-score" hidden={boardVisible} aria-hidden="true">
            {match.teams[innings.team].short} {innings.runs}/{innings.wickets} ({formatOvers(innings.legalBalls)})
          </span>
        </div>
        <div role="tabpanel" id="panel-0" aria-labelledby="tab-0" tabIndex={0} hidden={tab !== 0}>
          <InningsSummary id={id} connected={connected} onEvent={onEvent} />
          <BallFeed match={match} balls={balls} />
        </div>
        <div role="tabpanel" id="panel-1" aria-labelledby="tab-1" tabIndex={0} hidden={tab !== 1}>
          <Predict id={id} match={match} connected={connected} liveLeaderboard={leaderboard} user={user} onLogin={onLogin} />
        </div>
        <div role="tabpanel" id="panel-2" aria-labelledby="tab-2" tabIndex={0} hidden={tab !== 2}>
          <Chat id={id} connected={connected} onEvent={onEvent} isOpen={tab === 2} user={user} onLogin={onLogin} />
        </div>
        <div role="tabpanel" id="panel-3" aria-labelledby="tab-3" tabIndex={0} hidden={tab !== 3}>
          <Ask id={id} user={user} onLogin={onLogin} />
        </div>
        <div role="tabpanel" id="panel-4" aria-labelledby="tab-4" tabIndex={0} hidden={tab !== 4}>
          <Scorecard match={match} />
        </div>
      </div>
    </div>
  )
}
