import type { Match } from '../../shared/cricket.ts'
import { advance, dropOldestOver } from '../../shared/follow.ts'
import type { BallMessage, ChatMessage, InningsSummary } from '../../shared/messages.ts'
import type { LeaderboardEntry, LeaderboardMessage } from '../../shared/predictions.ts'
import type { MatchDetail } from '../../server/matches.ts'
import { api } from './api.ts'

const FEED_BALLS = 90
// The live match bowls every 2.5 seconds, so this much silence means the connection is dead.
const SILENCE_MS = 8000
const MAX_RETRY_MS = 15_000
const SAVE_EVERY_MS = 5000

export type LiveMatch =
  | { phase: 'loading' }
  | { phase: 'error' }
  | { phase: 'ready'; connected: boolean; match: Match; balls: BallMessage[]; leaderboard: LeaderboardEntry[] | null }

/** Live messages that are passed on as they come, because they are not part of the score. */
export type LiveEvent = ChatMessage | InningsSummary

/** Keeps a match up to date until stopped, reconnecting and catching up by itself. */
export function followMatch(
  id: string,
  onChange: (state: LiveMatch) => void,
  onEvent: (event: LiveEvent) => void,
) {
  let match: Match | undefined
  let balls: BallMessage[] = []
  let leaderboard: LeaderboardEntry[] | null = null
  let seq = 0
  let isLive = false
  // True while showing the score saved on this phone, which has to be replaced and not just continued.
  let isSaved = false
  let savedAt = 0
  let connected = false
  let socket: WebSocket | undefined
  let attempts = 0
  let heardAt = 0
  let stopped = false
  // Goes up on every new attempt, so a slow answer to an old one is ignored.
  let attempt = 0
  let retryTimer: number | undefined
  let silenceTimer: number | undefined
  let emitTimer: number | undefined

  // A replay delivers many balls at once. Drawing them together keeps phones smooth.
  function emit() {
    emitTimer ??= window.setTimeout(() => {
      emitTimer = undefined
      if (match) onChange({ phase: 'ready', connected, match, balls, leaderboard })
    }, 30)
  }

  const saveKey = `krikbuzz.saved.${id}`

  /** Keeps the latest score on the phone, for opening the app with no network. */
  function save() {
    if (!match || isSaved) return
    savedAt = Date.now()
    try {
      localStorage.setItem(saveKey, JSON.stringify({ match, balls: balls.slice(-FEED_BALLS) }))
    } catch {
      // Storage is full or turned off. The live score still works.
    }
  }

  function showSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(saveKey) ?? 'null')
      if (!saved) return
      match = saved.match as Match
      balls = saved.balls as BallMessage[]
      isSaved = true
    } catch {
      localStorage.removeItem(saveKey)
    }
  }

  async function load() {
    const { match: detail } = await api<{ match: MatchDetail }>(`/matches/${id}`)
    const from = Math.max(0, detail.lastSeq - FEED_BALLS)
    const recent = (await api<{ balls: BallMessage[] }>(`/matches/${id}/balls?since=${from}`)).balls.filter(
      (ball) => ball.seq <= detail.lastSeq,
    )
    return { detail, recent: from > 0 && recent.length ? dropOldestOver(recent) : recent }
  }

  async function connect() {
    disconnect()
    const current = ++attempt
    if (!match || isSaved) {
      try {
        const { detail, recent } = await load()
        if (current !== attempt) return
        match = detail.scorecard
        seq = detail.lastSeq
        isLive = detail.status === 'live'
        balls = recent
        isSaved = false
        save()
      } catch (err) {
        if (current !== attempt) return
        console.warn('Could not load the match:', err)
        if (!match) showSaved()
        if (!match) onChange({ phase: 'error' })
        return retryLater()
      }
    }
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws?matchId=${id}&since=${seq}`)
    socket = ws
    ws.onopen = () => {
      connected = true
      watchForSilence()
      emit()
    }
    ws.onmessage = (event) => receive(JSON.parse(event.data))
    ws.onclose = retryLater
    watchForSilence()
  }

  function receive(message: BallMessage | LeaderboardMessage | LiveEvent) {
    heardAt = Date.now()
    attempts = 0
    watchForSilence()
    if (message.type === 'chat' || message.type === 'summary') return onEvent(message)
    if (message.type === 'leaderboard') {
      leaderboard = message.leaderboard
      return emit()
    }
    if (message.type !== 'ball' || message.seq <= seq) return
    try {
      // After a very long absence the oldest missed balls are gone.
      if (message.seq !== seq + 1) throw new Error('Missed balls are no longer stored')
      match = advance(match!, message)
    } catch (err) {
      console.warn('Reloading the match:', err)
      match = undefined
      return retryLater()
    }
    seq = message.seq
    balls = [...balls, message]
    if (balls.length > FEED_BALLS * 2) balls = dropOldestOver(balls)
    if (Date.now() - savedAt > SAVE_EVERY_MS) save()
    emit()
  }

  function watchForSilence() {
    clearTimeout(silenceTimer)
    if (isLive) silenceTimer = window.setTimeout(retryLater, SILENCE_MS)
  }

  function disconnect() {
    clearTimeout(retryTimer)
    clearTimeout(silenceTimer)
    connected = false
    if (!socket) return
    // A dead connection can take a long time to close, so do not wait to hear about it.
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
    socket = undefined
  }

  function retryLater() {
    disconnect()
    if (stopped) return
    emit()
    // Random, so fans do not all come back at the same instant after a restart.
    const wait = Math.min(1000 * 2 ** attempts++, MAX_RETRY_MS) * (0.5 + Math.random() / 2)
    retryTimer = window.setTimeout(connect, wait)
  }

  function reconnectNow() {
    attempts = 0
    void connect()
  }
  // Phones pause pages in the background, so check as soon as the fan looks again.
  function onVisible() {
    if (document.visibilityState === 'hidden') save()
    if (document.visibilityState === 'visible' && isLive && Date.now() - heardAt > SILENCE_MS) reconnectNow()
  }

  window.addEventListener('online', reconnectNow)
  window.addEventListener('offline', retryLater)
  document.addEventListener('visibilitychange', onVisible)
  void connect()

  return {
    reconnectNow,
    stop() {
      stopped = true
      attempt++
      disconnect()
      clearTimeout(emitTimer)
      window.removeEventListener('online', reconnectNow)
      window.removeEventListener('offline', retryLater)
      document.removeEventListener('visibilitychange', onVisible)
    },
  }
}
