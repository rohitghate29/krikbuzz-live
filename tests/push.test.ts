import assert from 'node:assert/strict'
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import * as webpush from 'web-push'
import type { BallMessage } from '../shared/messages.ts'
import { createPush } from '../server/push.ts'
import { alertFailure, call, createMatch, local, pool, push, sentAlerts } from './harness.ts'

function subscription(endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`) {
  const browser = createECDH('prime256v1')
  browser.generateKeys()
  return { endpoint, keys: { p256dh: browser.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }
}
const wicketIn = (matchId: string) =>
  ({
    matchId,
    bowler: 'B Bowler',
    wicket: { kind: 'caught', out: 'A Batter', fielder: 'C Catcher' },
    score: { runs: 45, wickets: 3, overs: '6.2' },
  }) as BallMessage
const sentTo = (endpoint: string) => sentAlerts.filter((alert) => alert.endpoint === endpoint)
const rowFor = async (endpoint: string) => (await pool.query('SELECT * FROM push_subscriptions WHERE endpoint = $1', [endpoint])).rows[0]

test('only real push services are accepted, so the server cannot be aimed at other addresses', async () => {
  for (const endpoint of [
    'http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://evil.com/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8080/x', 'https://user@fcm.googleapis.com/x', 'nonsense',
  ]) assert.equal((await call('/api/matches/demo/alerts', { body: subscription(endpoint) })).status, 400, endpoint)
  assert.equal((await call('/api/matches/demo/alerts', { body: { endpoint: 'https://fcm.googleapis.com/x' } })).status, 400)
  assert.equal((await call('/api/matches/nope/alerts', { body: subscription() })).status, 404)
})

test('wicket alerts: right match, spaced out, and stopped on request', local, async () => {
  const [id, other] = await Promise.all([createMatch(), createMatch()])
  const mine = subscription()
  assert.equal((await call(`/api/matches/${id}/alerts`, { body: mine })).status, 201)

  await push.alertFans({ ...wicketIn(id), wicket: null })
  await push.alertFans(wicketIn(other))
  assert.equal(sentTo(mine.endpoint).length, 0)

  // Two servers seeing the same wicket, then another one straight after: still one alert.
  await Promise.all([push.alertFans(wicketIn(id)), push.alertFans(wicketIn(id))])
  await push.alertFans(wicketIn(id))
  assert.equal(sentTo(mine.endpoint).length, 1)
  assert.deepEqual(JSON.parse(sentTo(mine.endpoint)[0]!.payload), {
    title: 'WICKET! A Batter',
    body: 'c C Catcher b B Bowler. 45/3 after 6.2 overs.',
  })

  await pool.query("UPDATE push_subscriptions SET last_sent_at = now() - interval '3 minutes' WHERE endpoint = $1", [mine.endpoint])
  await push.alertFans(wicketIn(id))
  assert.equal(sentTo(mine.endpoint).length, 2)

  assert.equal((await call(`/api/matches/${id}/alerts/stop`, { body: { endpoint: mine.endpoint } })).status, 200)
  assert.equal(await rowFor(mine.endpoint), undefined)
})

test('alerts end after their time, and dead subscriptions are removed', local, async () => {
  const id = await createMatch()
  const [expired, gone, flaky] = [subscription(), subscription(), subscription()]
  await call(`/api/matches/${id}/alerts`, { body: expired })
  await pool.query("UPDATE push_subscriptions SET expires_at = now() - interval '1 second' WHERE endpoint = $1", [expired.endpoint])
  try {
    await call(`/api/matches/${id}/alerts`, { body: gone })
    alertFailure.statusCode = 410
    await push.alertFans(wicketIn(id))
    await call(`/api/matches/${id}/alerts`, { body: flaky })
    alertFailure.statusCode = 503
    await push.alertFans(wicketIn(id))
  } finally {
    alertFailure.statusCode = null
  }
  assert.equal(sentTo(expired.endpoint).length, 0)
  assert.equal(await rowFor(expired.endpoint), undefined)
  assert.equal(await rowFor(gone.endpoint), undefined)
  assert.ok(await rowFor(flaky.endpoint))
})

test('site keys survive a restart and can sign a real push request', local, async () => {
  const key = async () => (await call('/api/push/key')).body.key
  const before = await key()
  await Promise.all([createPush(pool, 'https://example.com'), createPush(pool, 'https://example.com')])
  assert.equal(await key(), before)
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'vapid'")
  const request = webpush.generateRequestDetails(subscription(), 'hello', {
    vapidDetails: { subject: 'https://example.com', ...rows[0].value },
  })
  assert.match(String(request.headers.Authorization), /^vapid t=.+, k=.+/)
})
