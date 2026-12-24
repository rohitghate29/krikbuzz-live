import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import type pg from 'pg'
import * as webpush from 'web-push'
import { z } from 'zod'
import { howOut } from '../shared/cricket.ts'
import { ALERT_HOURS, type BallMessage } from '../shared/messages.ts'

// The demo loses a wicket about once a minute, all day long, so alerts are spaced out and run out.
const SPACING = '2 minutes'

// The server sends requests to these addresses, so only real push services are allowed. Otherwise
// anyone could point it at a private address.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)+push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com|([\w-]+\.)*push\.apple\.com)$/

function isPushService(endpoint: string) {
  const url = URL.parse(endpoint)
  return url?.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.test(url.hostname)
}

const Endpoint = z.string('endpoint is required').max(1000).refine(isPushService, 'That is not a known push service')
const Subscription = z.object({
  endpoint: Endpoint,
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}=*$/), auth: z.string().regex(/^[\w-]{20,30}=*$/) }),
})
type Subscription = z.infer<typeof Subscription>

type Send = (subscription: Subscription, payload: string) => Promise<unknown>
export type Push = Awaited<ReturnType<typeof createPush>>

/** The keys that identify this site to push services. Made once and kept, or every subscription would break. */
async function loadKeys(pool: pg.Pool) {
  await pool.query("INSERT INTO settings (key, value) VALUES ('vapid', $1) ON CONFLICT DO NOTHING", [webpush.generateVAPIDKeys()])
  const { rows } = await pool.query<{ value: webpush.VapidKeys }>("SELECT value FROM settings WHERE key = 'vapid'")
  return rows[0]!.value
}

/** siteUrl tells push services who is sending. */
export async function createPush(pool: pg.Pool, siteUrl: string, send?: Send) {
  const { publicKey, privateKey } = await loadKeys(pool)
  const vapidDetails = { subject: siteUrl, publicKey, privateKey }
  // An alert that cannot be delivered within a minute is old news.
  send ??= (subscription, payload) => webpush.sendNotification(subscription, payload, { vapidDetails, TTL: 60, urgency: 'high', timeout: 10_000 })

  const router = Router()

  router.get('/push/key', (_req, res) => {
    res.json({ key: publicKey })
  })

  const limit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Try again in a minute.' },
  })

  // No login is needed, because watching does not need one either.
  router.post('/matches/:id/alerts', limit, async (req, res) => {
    const subscription = Subscription.parse(req.body)
    const { rowCount } = await pool.query(
      `INSERT INTO push_subscriptions (endpoint, match_id, subscription, expires_at)
       SELECT $1, id, $3, now() + make_interval(hours => $4) FROM matches WHERE id = $2
       ON CONFLICT (endpoint) DO UPDATE
       SET match_id = excluded.match_id, subscription = excluded.subscription, expires_at = excluded.expires_at`,
      [subscription.endpoint, req.params.id, subscription, ALERT_HOURS],
    )
    if (!rowCount) return void res.status(404).json({ error: 'No such match' })
    res.status(201).json({ ok: true })
  })

  router.post('/matches/:id/alerts/stop', limit, async (req, res) => {
    const { endpoint } = z.object({ endpoint: Endpoint }).parse(req.body)
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint])
    res.json({ ok: true })
  })

  /** Tells subscribed fans about a wicket. Does nothing for any other ball. */
  async function alertFans(ball: BallMessage) {
    if (!ball.wicket) return
    await pool.query('DELETE FROM push_subscriptions WHERE expires_at < now()')
    // Marked as sent before sending, so two servers cannot both alert the same fan.
    const { rows } = await pool.query<{ subscription: Subscription }>(
      `UPDATE push_subscriptions SET last_sent_at = now()
       WHERE match_id = $1 AND (last_sent_at IS NULL OR last_sent_at < now() - $2::interval) RETURNING subscription`,
      [ball.matchId, SPACING],
    )
    const { runs, wickets, overs } = ball.score
    const payload = JSON.stringify({
      title: `WICKET! ${ball.wicket.out}`,
      body: `${howOut(ball)}. ${runs}/${wickets} after ${overs} overs.`,
    })
    // shortcut: sends to everyone at once, use a queue when there are thousands of subscribers.
    await Promise.all(
      rows.map(({ subscription }) =>
        send!(subscription, payload).catch(async (err) => {
          // The fan turned alerts off in the browser or removed the app.
          if (err.statusCode === 404 || err.statusCode === 410) {
            await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [subscription.endpoint])
          } else console.error('Could not send an alert:', err.statusCode ?? '', err.message)
        }),
      ),
    )
  }

  return { router, alertFans }
}
