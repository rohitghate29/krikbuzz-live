import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'

const CHANNEL = 'krikbuzz:live'

export type LiveMessage = { type: string; matchId: string }

/** Passes live messages between server instances, so a fan gets them whichever instance they are on. */
export function createRelay(url: string, onMessage: (message: LiveMessage) => void) {
  const me = randomUUID()
  const retryStrategy = (attempt: number) => Math.min(attempt * 200, 2000)
  // Without a connection, sending fails at once. Old live messages must not pile up and arrive late.
  const sender = new Redis(url, { retryStrategy, enableOfflineQueue: false, maxRetriesPerRequest: 0 })
  const receiver = new Redis(url, { retryStrategy })

  let wasUp: boolean | null = null
  let reason = 'connection closed'
  const report = (isUp: boolean) => {
    if (isUp !== wasUp) console.log(isUp ? 'Redis connected' : `Redis is down (${reason}). Balls still arrive through the database.`)
    wasUp = isUp
  }
  receiver.on('ready', () => report(true))
  receiver.on('close', () => report(false))
  // Required, or a failed connection would crash the process.
  for (const redis of [sender, receiver]) redis.on('error', (err) => (reason = err.message))

  receiver.subscribe(CHANNEL).catch(() => {})
  receiver.on('message', (_channel, data) => {
    const { from, message } = JSON.parse(data)
    if (from !== me) onMessage(message)
  })

  return {
    send(message: LiveMessage) {
      sender.publish(CHANNEL, JSON.stringify({ from: me, message })).catch(() => {})
    },
    close() {
      sender.disconnect()
      receiver.disconnect()
    },
  }
}
