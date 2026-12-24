import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newMatch } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { createCommentary, kindOf, plainCommentary, problemWith, type KindName } from '../server/commentary.ts'
import { fixtures } from '../server/fixtures.ts'
import type { Llm } from '../server/llm.ts'
import { playBall } from '../server/simulator.ts'
import { local, pool } from './harness.ts'

function play(count: number, comment = plainCommentary) {
  let match = newMatch(fixtures[0]!.teams, 1, 0)
  return Array.from({ length: count }, (_, i) => {
    const next = playBall('demo', match, i + 1, comment)
    match = next.match
    return next.message
  })
}

test('lines that state anything beyond the ball are refused', () => {
  const bad: [string, KindName, RegExp][] = [
    ['{batter} finds the gap for 1 run off {bowler}', 'single', /number/],
    ['{batter} hits {bowler} for six runs, amazing', 'four', /six/],
    ['{batter} brings up a brilliant fifty off {bowler}', 'four', /fifty/],
    ['{batter} does it again to poor {bowler}', 'four', /again/],
    ['{batter} drives {bowler} beautifully for four', 'four', /drives/],
    ['{batter} sends {bowler} over long-on for a maximum', 'six', /over|long-on/],
    ['{bowler} nearly gets the wicket of {batter} there', 'dot', /wicket/],
    ['{fielder} stops it well, no run for {batter}', 'dot', /gap/],
    ['{team} are on top as {batter} scores a single', 'single', /gap/],
    ['What a lovely piece of cricket that was', 'dot', /nobody/],
    ['{batter} <b>smashes</b> {bowler} for four', 'four', /symbol/],
  ]
  for (const [line, kind, reason] of bad) assert.match(problemWith(line, kind) ?? 'accepted', reason, line)

  const good: [string, KindName][] = [
    ['Four! {batter} gets the better of {bowler} in style', 'four'],
    ['{bowler} keeps {batter} quiet, nothing doing there', 'dot'],
    ['Gone! {fielder} holds on and {batter} has to walk back', 'caught'],
  ]
  for (const [line, kind] of good) assert.equal(problemWith(line, kind), null, line)
})

test('every ball the simulator can bowl has a kind and plain commentary', () => {
  for (const ball of play(3000)) {
    assert.doesNotThrow(() => problemWith('{batter} faces {bowler} in this one', kindOf(ball)))
    assert.ok(ball.commentary.includes(ball.bowler) && ball.commentaryBy === 'template')
  }
})

test('AI lines are checked, saved, reused, and filled in with the names from the ball', local, async () => {
  await pool.query('DELETE FROM commentary_lines')
  let calls = 0
  const llm: Llm = async ({ schema }) => {
    calls++
    return schema.parse({
      lines: [`{batter} and {bowler} meet, take ${'abcdefghijklmnopqrstuvwxyz'[calls % 26]}${calls > 26 ? 'x'.repeat(Math.floor(calls / 26)) : ''}`, '{batter} hits 7 off {bowler} somehow'],
    })
  }
  const commentary = await createCommentary(pool, llm)
  assert.equal(commentary.comment(play(1)[0]!).commentaryBy, 'template')
  for (let i = 0; i < 40; i++) assert.equal(await commentary.writeMore(), true)

  // A restart uses the saved lines without asking the AI.
  const restarted = await createCommentary(pool, null)
  assert.equal(await restarted.writeMore(), false)
  for (const ball of play(1000, restarted.comment)) {
    assert.equal(ball.commentaryBy, 'ai', kindOf(ball))
    assert.ok(!/[{}\d]/.test(ball.commentary), ball.commentary)
    assert.ok(ball.commentary.includes(ball.wicket?.out ?? ball.striker) && ball.commentary.includes(ball.bowler))
  }
})

test('a failing or slow AI never delays a ball', local, async () => {
  await pool.query('DELETE FROM commentary_lines')
  const stuck: Llm = () => new Promise(() => {})
  const commentary = await createCommentary(pool, stuck)
  const stop = commentary.start()
  const start = Date.now()
  const balls: BallMessage[] = play(200, commentary.comment)
  assert.ok(balls.every((ball) => ball.commentary))
  assert.ok(Date.now() - start < 1000)
  stop()
  const useless = await createCommentary(pool, async ({ schema }) => schema.parse({ lines: ['rubbish 99'] }))
  await assert.rejects(useless.writeMore(), /no usable lines/)

  // One kind of ball that never works must not stop the others.
  const picky: Llm = async ({ user, schema }) =>
    schema.parse({ lines: [user.includes('leg byes') ? 'rubbish 99' : '{batter} and {bowler} do battle here'] })
  const commentary2 = await createCommentary(pool, picky)
  for (let i = 0; i < 20; i++) await commentary2.writeMore().catch(() => {})
  const { rows } = await pool.query('SELECT count(DISTINCT kind)::int AS kinds FROM commentary_lines')
  assert.equal(rows[0].kinds, 17)
})
