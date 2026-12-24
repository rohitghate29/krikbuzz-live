// Connects many fans to a running site and checks that each one gets every ball, in order.
// Usage: npm run load-test -- [url] [clients] [seconds]
// Several addresses, separated by commas, spread the fans over several server instances.
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from 'ws'

const [url = 'http://localhost:3000', clients = '50', seconds = '30'] = process.argv.slice(2)
const bases = url.split(',').map((address) => address.replace(/\/$/, ''))
const base = bases[0]!
let connections = 0
const count = Number(clients)
const RECONNECTORS = Math.ceil(count / 5)

type Fan = { seqs: number[]; socket?: WebSocket }
const arrivals = new Map<number, { at: number; first: number; last: number }>()

function connect(fan: Fan, since: number) {
  return new Promise<void>((resolve, reject) => {
    const socket = (fan.socket = new WebSocket(`${bases[connections++ % bases.length]!.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`))
    const openedAt = Date.now()
    socket.once('open', resolve).once('error', reject)
    socket.on('message', (data) => {
      const now = Date.now()
      const ball = JSON.parse(String(data))
      if (ball.type !== 'ball') return
      fan.seqs.push(ball.seq)
      // Replayed balls are old, so only live ones count towards delivery time.
      if (Date.parse(ball.at) < openedAt) return
      const seen = arrivals.get(ball.seq)
      if (seen) seen.last = now
      else arrivals.set(ball.seq, { at: Date.parse(ball.at), first: now, last: now })
    })
  })
}

const start = (await (await fetch(`${base}/api/matches/demo`)).json()).match.lastSeq
const fans: Fan[] = Array.from({ length: count }, () => ({ seqs: [] }))
await Promise.all(fans.map((fan) => connect(fan, start)))
console.log(`${count} fans connected at ball ${start}. Watching for ${seconds} seconds...`)

const third = (Number(seconds) * 1000) / 3
await wait(third)
const dropped = fans.slice(0, RECONNECTORS)
for (const fan of dropped) fan.socket!.terminate()
await wait(third)
await Promise.all(dropped.map((fan) => connect(fan, fan.seqs.at(-1) ?? start)))
await wait(third)
for (const fan of fans) fan.socket!.close()

const { balls } = await (await fetch(`${base}/api/matches/demo/balls?since=${start}`)).json()
const expected: number[] = balls.map((ball: { seq: number }) => ball.seq)
// The last ball may have been bowled just as the fans left.
const required = expected.slice(0, -1).join()
const broken = fans.filter((fan) => fan.seqs.slice(0, expected.length - 1).join() !== required)

const live = [...arrivals.values()]
const spread = live.map((ball) => ball.last - ball.first)
const delay = live.map((ball) => ball.last - ball.at)
console.log(`Balls bowled: ${expected.length}, live balls measured: ${live.length}`)
console.log(`Fans with every ball in order: ${count - broken.length}/${count} (${RECONNECTORS} dropped and reconnected)`)
console.log(`Slowest gap between first and last fan: ${Math.max(...spread)} ms`)
console.log(`Slowest delivery to the last fan: ${Math.max(...delay)} ms (needs this computer's clock to match the server's)`)

const ok = !broken.length && live.length > 2 && Math.max(...spread) < 1000
console.log(ok ? 'PASS' : 'FAIL')
process.exit(ok ? 0 : 1)
