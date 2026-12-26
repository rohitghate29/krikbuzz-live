import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { currentInnings, formatOvers, type Match } from '../../shared/cricket.ts'
import { bigMoments, hitOf, type Moment } from '../../shared/follow.ts'
import type { BallMessage } from '../../shared/messages.ts'
import type { User } from '../../server/auth.ts'
import { Alerts } from './Alerts.tsx'
import { Ask } from './Ask.tsx'
import { BallFeed } from './BallFeed.tsx'
import type { Hit } from './Celebration.tsx'
import { Chat } from './Chat.tsx'
import { followMatch, type LiveEvent, type LiveMatch } from './followMatch.ts'
import { Icon } from './Icon.tsx'
import { InningsSummary } from './InningsSummary.tsx'
import { Missed } from './Missed.tsx'
import { Modal } from './Modal.tsx'
import { Moments, Wicket } from './Moments.tsx'
import { PickCard, Standings, usePredictions } from './Predict.tsx'
import { Commentary, MatchState, Stage } from './Scoreboard.tsx'
import { Scorecard } from './Scorecard.tsx'
import { useMedia } from './useMedia.ts'

/** Calls back with each live event until the returned function is called. */
export type OnEvent = (listener: (event: LiveEvent) => void) => () => void

const TABS = ['Live', 'Predict', 'Chat', 'Ask', 'Card'] as const
type Tab = (typeof TABS)[number]

// A short drop in the connection is only marked "Reconnecting".
const OFFLINE_AFTER_MS = 3000
// Shorter than the gap between two balls.
const CELEBRATION_MS = 2300

type Props = {
  id: string
  user: User | null
  onLogin: () => void
  // The button that opens the login or the account.
  account: ReactNode
}
type Following = ReturnType<typeof followMatch>

export function MatchCentre(props: Props) {
  const { id, account } = props
  const [live, setLive] = useState<LiveMatch>({ phase: 'loading' })
  const following = useRef<Following>(null)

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

  if (live.phase === 'ready') {
    return (
      <Centre
        {...props}
        live={live}
        onEvent={onEvent}
        onRetry={() => following.current?.reconnectNow()}
        onSeen={() => following.current?.dismissMissed()}
      />
    )
  }
  return (
    <>
      <header className="plain-head">
        <span className="brand">
          <img src="/ball.svg" alt="" width="24" height="24" />
          Krikbuzz Live
        </span>
        {account}
      </header>
      {live.phase === 'loading' ? (
        <p className="notice" role="status">
          Loading the match…
        </p>
      ) : (
        <div className="notice" role="alert">
          <h1>The match did not load</h1>
          <p>We could not reach the match. Check your connection. We will keep trying.</p>
          <button type="button" onClick={() => following.current?.reconnectNow()}>
            Try again now
          </button>
        </div>
      )}
    </>
  )
}

type CentreProps = Props & {
  live: Extract<LiveMatch, { phase: 'ready' }>
  onEvent: OnEvent
  onRetry: () => void
  onSeen: () => void
}

function Centre({ id, user, onLogin, account, live, onEvent, onRetry, onSeen }: CentreProps) {
  const { match, balls, connected, leaderboard, missed, delay } = live
  const innings = currentInnings(match)
  const last = balls.at(-1)

  const isWide = useMedia('(min-width: 60rem)')
  const [chosenTab, setTab] = useState<Tab>('Live')
  // On a wide screen the chat is always beside the match, so it has no tab.
  const tabs: readonly Tab[] = isWide ? TABS.filter((name) => name !== 'Chat') : TABS
  const tab = tabs.includes(chosenTab) ? chosenTab : 'Live'
  const tabButtons = useRef(new Map<Tab, HTMLButtonElement>())
  const { isFull, setFull } = useFullScreen()
  const offline = useOffline(connected)
  const predictions = usePredictions({ id, match, connected, liveLeaderboard: leaderboard, user })
  const moments = useMemo(() => bigMoments(match, balls), [match, balls])
  const wickets = useMemo(() => balls.filter((ball) => ball.wicket), [balls])
  const [openWicket, setOpenWicket] = useState<BallMessage | null>(null)
  const [isMissedOpen, setMissedOpen] = useState(false)

  const [stageVisible, setStageVisible] = useState(true)
  const watchStage = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => setStageVisible(entry!.isIntersecting))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const hit = useHit(match, last, connected && stageVisible)

  // Someone in the middle of a chat or a prediction gets a line of text instead of a full page.
  useEffect(() => {
    if (missed && tab === 'Live' && !isFull) setMissedOpen(true)
  }, [missed])

  function open(name: Tab) {
    setTab(name)
    if (!isWide) scrollTo(0, 0)
  }

  function onTabKey(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!
    open(next)
    tabButtons.current.get(next)?.focus()
  }

  function openMoment({ kind, seq }: Moment) {
    if (kind === 'wicket') return setOpenWicket(balls.find((ball) => ball.seq === seq) ?? null)
    setTab('Live')
    // After the feed is on the page.
    setTimeout(() => document.getElementById(`ball-${seq}`)?.scrollIntoView({ block: 'center' }))
  }

  function closeMissed() {
    setMissedOpen(false)
    onSeen()
  }

  const overview = (
    <>
      <Commentary ball={last} />
      <MatchState match={match} balls={balls} />
      <Moments moments={moments} onOpen={openMoment} />
    </>
  )
  const pickCard = <PickCard match={match} predictions={predictions} user={user} onLogin={onLogin} />
  const panel = (name: Tab) => ({ role: 'tabpanel', id: `panel-${name}`, 'aria-labelledby': `tab-${name}`, hidden: tab !== name })
  const nowOffline = offline && last && (
    <section className="offline-note">
      <p>
        This score is from {new Date(last.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Every ball you
        miss will be here when you are back.
      </p>
      <p className="soft">Predict, Chat and Ask need a connection.</p>
      <button type="button" onClick={onRetry}>
        Try again now
      </button>
    </section>
  )

  return (
    <div className={`centre${isFull ? ' full' : ''}`} data-tab={tab}>
      <div className="stage-area" ref={watchStage}>
        <Stage
          match={match}
          balls={balls}
          connected={connected}
          offline={offline}
          delay={delay}
          size={isFull ? 'full' : isWide || tab === 'Live' ? 'big' : 'compact'}
          hit={hit}
          onFull={() => setFull(true)}
        >
          {isFull ? (
            <button type="button" className="icon-button" aria-label="Leave full screen" onClick={() => setFull(false)}>
              <Icon name="Close" />
            </button>
          ) : isWide || tab === 'Live' ? (
            <>
              <Alerts id={id} />
              {account}
            </>
          ) : (
            <button type="button" className="icon-button" aria-label="Full screen" onClick={() => setFull(true)}>
              <Icon name="Full" />
            </button>
          )}
        </Stage>
      </div>

      <main hidden={isFull}>
        {missed && !isMissedOpen && (
          <aside className="missed-note" aria-label="While you were away">
            <p role="status">{missed.text}</p>
            <button type="button" className="link" onClick={() => setMissedOpen(true)}>
              See them
            </button>
            <button type="button" className="link" onClick={closeMissed}>
              Got it
            </button>
          </aside>
        )}
        {isWide && nowOffline}
        {isWide && overview}

        <nav aria-label="Match">
          <div role="tablist" aria-label="Match" onKeyDown={onTabKey}>
            {tabs.map((name) => (
              <button
                key={name}
                ref={(el) => {
                  if (el) tabButtons.current.set(name, el)
                  else tabButtons.current.delete(name)
                }}
                type="button"
                role="tab"
                id={`tab-${name}`}
                aria-selected={tab === name}
                aria-controls={`panel-${name}`}
                tabIndex={tab === name ? 0 : -1}
                disabled={offline && tab !== name && name !== 'Live' && name !== 'Card'}
                onClick={() => open(name)}
              >
                <Icon name={name} />
                {isWide && name === 'Live' ? 'Balls' : name}
              </button>
            ))}
          </div>
        </nav>
        {/* Repeats the score once the scoreboard has scrolled away. */}
        <span className="mini-score" hidden={stageVisible} aria-hidden="true">
          {match.teams[innings.team].short} {innings.runs}/{innings.wickets} ({formatOvers(innings.legalBalls)})
        </span>

        <div {...panel('Live')}>
          {!isWide && nowOffline}
          {!isWide && overview}
          {!isWide && !offline && pickCard}
          <InningsSummary id={id} connected={connected} onEvent={onEvent} />
          <BallFeed match={match} balls={balls} />
        </div>
        <div {...panel('Predict')}>
          {!isWide && <PickCard match={match} predictions={predictions} user={user} onLogin={onLogin} isBig />}
          <Standings match={match} predictions={predictions} user={user} />
        </div>
        <div {...panel('Ask')}>
          <Ask id={id} user={user} onLogin={onLogin} onCard={() => open('Card')} />
        </div>
        <div {...panel('Card')}>
          <Scorecard match={match} />
        </div>
      </main>

      {/* One chat for every layout, so turning the phone keeps what the fan was typing. */}
      <aside
        className="side"
        {...(isWide || isFull ? { 'aria-label': 'Take part' } : panel('Chat'))}
      >
        {isWide && !isFull && pickCard}
        <Chat
          id={id}
          wickets={wickets}
          connected={connected}
          onEvent={onEvent}
          isOpen={isWide || isFull || tab === 'Chat'}
          user={user}
          onLogin={onLogin}
        />
      </aside>

      {missed && isMissedOpen && (
        <Modal label="While you were away" className="missed" onClose={closeMissed}>
          <Missed missed={missed} match={match} mine={predictions.mine} onWicket={setOpenWicket} />
          <form method="dialog">
            <button type="submit">Back to live</button>
          </form>
        </Modal>
      )}
      {openWicket && (
        <Modal label="Wicket" className="wicket-dialog" onClose={() => setOpenWicket(null)}>
          <Wicket ball={openWicket} match={match} isLatest={openWicket.seq === last?.seq} />
          <form method="dialog">
            {!isWide && !isFull && (
              <button type="submit" onClick={() => (closeMissed(), open('Chat'))}>
                See what fans are saying
              </button>
            )}
            <button type="submit" className="quiet">
              Back to the match
            </button>
          </form>
        </Modal>
      )}
    </div>
  )
}

/** What the latest ball calls for, for a moment, if the fan is watching. Never for a ball from a replay. */
function useHit(match: Match, last: BallMessage | undefined, isWatching: boolean) {
  const [hit, setHit] = useState<Hit | null>(null)
  const before = useRef(last?.seq)
  useEffect(() => {
    const isNext = before.current !== undefined && last?.seq === before.current + 1
    before.current = last?.seq
    const found = isNext && isWatching && !document.hidden ? hitOf(match, last!) : null
    if (!found) return
    setHit(found)
    const timer = setTimeout(() => setHit(null), CELEBRATION_MS)
    return () => {
      clearTimeout(timer)
      setHit(null)
    }
  }, [last?.seq])
  return hit
}

/** True once the connection has been gone for a few seconds. */
function useOffline(connected: boolean) {
  const [offline, setOffline] = useState(!connected && !navigator.onLine)
  useEffect(() => {
    if (connected) return setOffline(false)
    const timer = setTimeout(() => setOffline(true), OFFLINE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [connected])
  return offline
}

/** Full screen, from a button or by turning a phone on its side. */
function useFullScreen() {
  // The width keeps out an upright phone that is short because its keyboard is open.
  const isSideways = useMedia('(orientation: landscape) and (max-height: 31rem) and (min-width: 35rem)')
  const [isFull, setIsFull] = useState(isSideways)
  useEffect(() => setIsFull(isSideways), [isSideways])

  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setIsFull(false)
    const onKey = (event: globalThis.KeyboardEvent) =>
      event.key === 'Escape' && !document.querySelector('dialog[open]') && setIsFull(false)
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  async function setFull(on: boolean) {
    setIsFull(on)
    try {
      if (!on) return void (document.fullscreenElement && (await document.exitFullscreen()))
      await document.documentElement.requestFullscreen()
      // Not in TypeScript's list yet. Phones only.
      await (screen.orientation as unknown as { lock(to: string): Promise<void> }).lock('landscape')
    } catch {
      // iPhones and computers refuse some of this. The page still fills the window.
    }
  }
  return { isFull, setFull }
}
