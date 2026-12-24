import { existsSync } from 'node:fs'
import EmbeddedPostgres from 'embedded-postgres'

// Real Postgres for local work, so Docker is not needed. Data lives in .pgdata.
const db = new EmbeddedPostgres({
  databaseDir: '.pgdata',
  user: 'postgres',
  password: 'postgres',
  port: 5433,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  postgresFlags: ['-c', 'listen_addresses=localhost'],
})

if (!existsSync('.pgdata/PG_VERSION')) await db.initialise()
await db.start()

const client = db.getPgClient()
await client.connect()
for (const name of ['krikbuzz', 'krikbuzz_test']) {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
  if (!rowCount) await db.createDatabase(name)
}
await client.end()
console.log('Postgres ready on localhost:5433. Press Ctrl+C to stop.')
