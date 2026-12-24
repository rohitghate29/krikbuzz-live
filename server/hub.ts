import { STATUS_CODES, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'
import type pg from 'pg'
import { WebSocket, WebSocketServer } from 'ws'
import type { BallMessage } from '../shared/messages.ts'
import { createRelay, type LiveMessage } from './relay.ts'
import { Since } from './validation.ts'

const PING_MS = 25_000
const CHECK_MS = 1000
// A full replay is about 0.5 MB. A client further behind than this is cut off and can reconnect.
const MAX_BUFFERED = 2 * 1024 * 1024

type Outgoing = { seq: number; data: string }
type Client = {
  socket: WebSocket
  matchId: string
  // The last ball sent to this client.
  lastSeq: number
  // Balls that arrive during a replay wait here. Null means the client is live.
  waiting: Outgoing[] | null
  alive: boolean
}

export type Hub = ReturnType<typeof createHub>

export function createHub(pool: pg.Pool, redisUrl?: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const rooms = new Map<string, Set<Client>>()

  function deliver(socket: WebSocket, data: string) {
    if (socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > MAX_BUFFERED) return socket.terminate()
    socket.send(data)
  }

  function send(client: Client, { seq, data }: Outgoing) {
    client.lastSeq = seq
    deliver(client.socket, data)
  }

  /** Sends everything stored after the client's last ball, then the balls that arrived meanwhile. */
  async function catchUp(client: Client) {
    client.waiting ??= []
    try {
      for (;;) {
        const { rows } = await pool.query<Outgoing>(
          'SELECT seq, message::text AS data FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq',
          [client.matchId, client.lastSeq],
        )
        // Nothing below awaits, so no ball can slip in between the replay and going live.
        for (const row of rows) send(client, row)
        // The same ball can be waiting twice, once from Redis and once from the database check.
        const bySeq = new Map(client.waiting.map((ball) => [ball.seq, ball]))
        const waiting = [...bySeq.values()].filter((ball) => ball.seq > client.lastSeq).sort((a, b) => a.seq - b.seq)
        client.waiting = []
        const gap = waiting.some((ball, i) => ball.seq !== client.lastSeq + 1 + i)
        if (gap) continue
        for (const ball of waiting) send(client, ball)
        client.waiting = null
        return
      }
    } catch (err) {
      console.error('Replay failed, closing the connection so the client retries:', err)
      client.socket.terminate()
    }
  }

  /** Sends a stored ball to the fans on this instance. Safe to call twice or out of order. */
  function publishHere(ball: BallMessage) {
    const outgoing = { seq: ball.seq, data: JSON.stringify(ball) }
    for (const client of rooms.get(ball.matchId) ?? []) {
      if (client.waiting) client.waiting.push(outgoing)
      else if (ball.seq === client.lastSeq + 1) send(client, outgoing)
      // A ball was missed on the way here. The database has it.
      else if (ball.seq > client.lastSeq) void catchUp(client)
    }
  }

  function broadcastHere(message: LiveMessage) {
    const data = JSON.stringify(message)
    for (const { socket } of rooms.get(message.matchId) ?? []) deliver(socket, data)
  }

  const receive = (message: LiveMessage) =>
    message.type === 'ball' ? publishHere(message as BallMessage) : broadcastHere(message)
  const relay = redisUrl ? createRelay(redisUrl, receive) : null

  /** Sends a stored ball to every fan of its match, on every instance. */
  function publish(ball: BallMessage) {
    publishHere(ball)
    relay?.send(ball)
  }

  /** Sends anything that is not a ball. It is not replayed, so a fan who is away misses it. */
  function broadcast(message: LiveMessage) {
    broadcastHere(message)
    relay?.send(message)
  }

  // A safety net for balls bowled by another instance while Redis is down or not set up. Normally the
  // ball has already been sent, so this finds nothing new.
  let isChecking = false
  const check = setInterval(async () => {
    if (isChecking || !rooms.size) return
    isChecking = true
    try {
      const { rows } = await pool.query<{ message: BallMessage }>(
        `SELECT message FROM matches JOIN balls ON match_id = id AND seq = last_seq WHERE id = ANY($1)`,
        [[...rooms.keys()]],
      )
      for (const { message } of rows) publishHere(message)
    } catch (err) {
      console.error('Could not check for missed balls:', (err as Error).message)
    }
    isChecking = false
  }, CHECK_MS)

  function join(socket: WebSocket, matchId: string, since: number) {
    const client: Client = { socket, matchId, lastSeq: since, waiting: [], alive: true }
    const room = rooms.get(matchId) ?? new Set()
    rooms.set(matchId, room.add(client))
    socket.on('pong', () => (client.alive = true))
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      room.delete(client)
      if (!room.size && rooms.get(matchId) === room) rooms.delete(matchId)
    })
    void catchUp(client)
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const refuse = (status: number) =>
      socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    const onError = () => socket.destroy()
    socket.on('error', onError)
    try {
      const url = URL.parse(req.url ?? '', 'http://localhost')
      if (url?.pathname !== '/ws') return refuse(404)
      const matchId = url.searchParams.get('matchId') ?? ''
      const since = Since.safeParse(url.searchParams.get('since') || undefined)
      if (!since.success) return refuse(400)
      const { rows } = await pool.query<{ last_seq: number }>('SELECT last_seq FROM matches WHERE id = $1', [matchId])
      if (!rows[0]) return refuse(404)
      // Without "since" a client gets new balls only. A "since" from the future would otherwise wait forever.
      const from = Math.min(since.data ?? rows[0].last_seq, rows[0].last_seq)
      socket.off('error', onError)
      wss.handleUpgrade(req, socket, head, (ws) => join(ws, matchId, from))
    } catch (err) {
      console.error('WebSocket connection failed:', err)
      refuse(500)
    }
  }

  // Finds connections that died silently, such as a phone that lost signal.
  const ping = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.alive) client.socket.terminate()
        client.alive = false
        client.socket.ping()
      }
    }
  }, PING_MS)

  return {
    publish,
    broadcast,
    attach(server: Server) {
      server.on('upgrade', upgrade)
    },
    close() {
      clearInterval(ping)
      clearInterval(check)
      relay?.close()
      // 1012 means "service restart", so clients know to reconnect.
      for (const socket of wss.clients) socket.close(1012)
      setTimeout(() => wss.clients.forEach((socket) => socket.terminate()), 2000).unref()
    },
  }
}
