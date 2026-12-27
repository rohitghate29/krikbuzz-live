import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPool, warmUp } from '../server/db.ts'
import { local, pool } from './harness.ts'

test('the app starts even when the database has few connections left', local, async () => {
  const name = `few_${process.pid}`
  await pool.query(`CREATE ROLE ${name} LOGIN PASSWORD 'few' CONNECTION LIMIT 3`)
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.username = name
  url.password = 'few'
  const few = createPool(url.href)
  try {
    await warmUp(few)
    assert.equal(few.totalCount, 3)
    assert.equal((await few.query('SELECT 1 AS ok')).rows[0].ok, 1)
  } finally {
    await few.end()
    await pool.query(`DROP ROLE ${name}`)
  }
})
