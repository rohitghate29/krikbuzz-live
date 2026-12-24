import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { MAX_CHAT_LENGTH, type ChatMessage } from '../shared/messages.ts'
import type { Auth } from './auth.ts'
import type { Hub } from './hub.ts'
import type { Moderator } from './moderation.ts'

const LIMIT = 5
const WINDOW_MS = 10_000

const Chat = z.object({
  text: z
    .string('Write a message')
    .trim()
    // Postgres text cannot hold this character.
    .refine((text) => !text.includes('\0'), 'That message has characters we cannot save')
    .min(1, 'Write a message')
    .max(MAX_CHAT_LENGTH, `Use at most ${MAX_CHAT_LENGTH} characters`),
})

/** Allows a number of attempts in any window of time. Returns 0, or how many ms to wait. */
export function createRateLimit(limit: number, windowMs: number, now = Date.now) {
  // shortcut: counted per server instance, move to Redis when a second instance is added.
  const attempts = new Map<string, number[]>()
  return (key: string) => {
    const cutoff = now() - windowMs
    if (attempts.size > 10_000) {
      for (const [other, times] of attempts) if (times.at(-1)! <= cutoff) attempts.delete(other)
    }
    const recent = (attempts.get(key) ?? []).filter((time) => time > cutoff)
    if (recent.length >= limit) return recent[0]! - cutoff
    attempts.set(key, [...recent, now()])
    return 0
  }
}

export function createChat(pool: pg.Pool, { requireUser }: Auth, hub: Hub, isAbusive: Moderator) {
  const router = Router()
  const waitTime = createRateLimit(LIMIT, WINDOW_MS)
  const exists = async (id: unknown) => (await pool.query('SELECT 1 FROM matches WHERE id = $1', [id])).rowCount

  router.get('/:id/chat', async (req, res) => {
    if (!(await exists(req.params.id))) return void res.status(404).json({ error: 'No such match' })
    const { rows } = await pool.query<ChatMessage>(
      `SELECT * FROM (
         SELECT 'chat' AS type, match_id AS "matchId", chat_messages.id, user_id AS "userId", name, text,
                chat_messages.created_at AS at
         FROM chat_messages JOIN users ON users.id = user_id
         WHERE match_id = $1 ORDER BY chat_messages.id DESC LIMIT 50
       ) latest ORDER BY id`,
      [req.params.id],
    )
    res.json({ messages: rows })
  })

  router.post('/:id/chat', requireUser, async (req, res) => {
    const { text } = Chat.parse(req.body)
    const matchId = String(req.params.id)
    const user = req.user!
    if (!(await exists(matchId))) return void res.status(404).json({ error: 'No such match' })

    // Counted before moderation, so blocked messages use up the limit too and the AI is not flooded.
    const wait = waitTime(user.id)
    if (wait) {
      const seconds = Math.ceil(wait / 1000)
      res.set('Retry-After', String(seconds))
      return void res.status(429).json({ error: `You are sending messages too fast. Wait ${seconds} seconds.` })
    }
    if (await isAbusive(text)) {
      return void res.status(422).json({ error: 'That message was blocked. Keep the chat friendly.' })
    }

    const { rows } = await pool.query<{ id: number; at: Date }>(
      'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at AS at',
      [matchId, user.id, text],
    )
    const { id, at } = rows[0]!
    const message: ChatMessage = { type: 'chat', matchId, id, userId: user.id, name: user.name, text, at: at.toISOString() }
    hub.broadcast(message)
    res.status(201).json({ message })
  })

  return router
}
