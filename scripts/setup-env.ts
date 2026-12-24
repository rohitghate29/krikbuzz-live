import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const env = readFileSync('.env.example', 'utf8')
  .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${randomBytes(32).toString('hex')}`)
  .replace(/^ADMIN_PASSWORD=$/m, `ADMIN_PASSWORD=${randomBytes(12).toString('hex')}`)

// wx: never overwrite an existing .env.
writeFileSync('.env', env, { flag: 'wx' })
console.log('Wrote .env')
