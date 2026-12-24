import { createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'

/**
 * Speaks just enough of the Redis protocol for publish and subscribe, for computers without Redis.
 * CI runs the same tests against real Redis.
 */
export async function startFakeRedis(port = 0) {
  const subscribers = new Map<Socket, Set<string>>()
  const bulk = (text: string) => `$${Buffer.byteLength(text)}\r\n${text}\r\n`

  function run(socket: Socket, [name = '', ...args]: string[]) {
    switch (name.toUpperCase()) {
      // Version 3 of the protocol, where ">" marks a message that is not a reply.
      case 'HELLO':
        return socket.write(`%1\r\n${bulk('proto')}:3\r\n`)
      case 'INFO':
        return socket.write(bulk('redis_version:7.0.0\r\nloading:0\r\n'))
      case 'SUBSCRIBE':
        subscribers.set(socket, new Set(args))
        return socket.write(`>3\r\n${bulk('subscribe')}${bulk(args[0]!)}:1\r\n`)
      case 'PUBLISH': {
        const listening = [...subscribers].filter(([, channels]) => channels.has(args[0]!))
        for (const [subscriber] of listening) subscriber.write(`>3\r\n${bulk('message')}${bulk(args[0]!)}${bulk(args[1]!)}`)
        return socket.write(`:${listening.length}\r\n`)
      }
      default:
        return socket.write('+OK\r\n')
    }
  }

  /** Reads one command, or returns null if it has not fully arrived. */
  function parse(data: Buffer): { command: string[]; rest: Buffer } | null {
    let at = 0
    const line = () => {
      const end = data.indexOf('\r\n', at)
      if (end < 0) return null
      const text = data.toString('utf8', at, end)
      at = end + 2
      return text
    }
    const size = line()
    if (size === null) return null
    const command: string[] = []
    for (let i = 0; i < Number(size.slice(1)); i++) {
      const length = line()
      if (length === null || data.length < at + Number(length.slice(1)) + 2) return null
      command.push(data.toString('utf8', at, at + Number(length.slice(1))))
      at += Number(length.slice(1)) + 2
    }
    return { command, rest: data.subarray(at) }
  }

  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    let data: Buffer = Buffer.alloc(0)
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => {
      sockets.delete(socket)
      subscribers.delete(socket)
    })
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk])
      for (let next = parse(data); next; next = parse(data)) {
        data = next.rest
        run(socket, next.command)
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    url: `redis://127.0.0.1:${(server.address() as AddressInfo).port}`,
    port: (server.address() as AddressInfo).port,
    stop() {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}
