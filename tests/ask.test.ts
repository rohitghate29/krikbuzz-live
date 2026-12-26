import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newMatch, type Match } from '../shared/cricket.ts'
import type { BallMessage } from '../shared/messages.ts'
import { answerQuery, commonIntent, figureOf, type Query } from '../server/ask.ts'
import { fixtures } from '../server/fixtures.ts'
import { bowl, playBall } from '../server/simulator.ts'
import { call, createMatch, fakeAi, fan, local, pool } from './harness.ts'

const teams = fixtures[0]!.teams
const signUp = async (): Promise<string> => (await call('/api/auth/signup', { body: fan() })).body.token
const ask = (token: string | undefined, question: unknown, id = 'demo') => call(`/api/matches/${id}/ask`, { token, body: { question } })

async function withAi<T>(answer: typeof fakeAi.answer, run: () => Promise<T>) {
  const normal = fakeAi.answer
  fakeAi.answer = answer
  try {
    return await run()
  } finally {
    fakeAi.answer = normal
  }
}
const route = (...queries: Query[]): typeof fakeAi.answer => async ({ schema }) => schema.parse({ queries })

test('common questions are recognised, but not when they ask for something else', () => {
  const known: [string, string][] = [
    ['who is the top scorer?', 'topScorer'],
    ["Who's the top scorer of the match so far?", 'topScorer'],
    ['What is the score?', 'score'],
    ['SCORE', 'score'],
    ['Who has the most wickets', ''],
    ['who has taken the most wickets?', 'topWicketTaker'],
    ['What was the last wicket?', 'lastWicket'],
    ['How many runs are needed?', 'chase'],
    ['Who is batting right now?', 'atCrease'],
  ]
  for (const [question, intent] of known) assert.equal(commonIntent(question) ?? '', intent, question)
  for (const question of [
    'Who is the top scorer in IPL history?',
    'what is the score of the India match',
    'who won the 2011 World Cup',
    'who won the toss',
    'who is the top scorer in this match for Deccan',
  ]) assert.equal(commonIntent(question), null, question)
})

test('answers match a recount of the balls, at every stage of a match', () => {
  let match: Match = newMatch(teams, 1, 0)
  const balls: BallMessage[] = []
  const say = (query: Query) => answerQuery(match, query, balls)!
  assert.match(say({ intent: 'topScorer' }), /Nobody/)
  assert.match(say({ intent: 'lastWicket' }), /No wicket/)
  assert.match(say({ intent: 'currentOver' }), /not been bowled/)

  while (!match.result) {
    const next = playBall('demo', match, balls.length + 1)
    match = next.match
    balls.push(next.message)

    const runs = new Map<string, number>()
    const wickets = new Map<string, number>()
    for (const b of balls) {
      runs.set(b.striker, (runs.get(b.striker) ?? 0) + b.batRuns)
      if (b.wicket && b.wicket.kind !== 'run out') wickets.set(b.bowler, (wickets.get(b.bowler) ?? 0) + 1)
    }
    const best = Math.max(...runs.values())
    if (best) for (const [name, n] of runs) assert.equal(say({ intent: 'topScorer' }).includes(`${name} (${n} off`), n === best)
    const most = Math.max(0, ...wickets.values())
    if (most) for (const [name, n] of wickets) assert.equal(say({ intent: 'topWicketTaker' }).includes(`${name} (${n}/`), n === most)

    if (best) assert.equal(figureOf('topScorer', say({ intent: 'topScorer' })), `${best}`)
    if (most) assert.equal(figureOf('topWicketTaker', say({ intent: 'topWicketTaker' }))?.split('/')[0], `${most}`)

    const last = balls.at(-1)!
    const inOver = balls.filter((b) => b.innings === last.innings && b.over === last.over)
    const overAnswer = say({ intent: 'over', over: last.over, innings: last.innings })
    const total = inOver.reduce((sum, b) => sum + b.runs, 0)
    assert.equal(figureOf('over', overAnswer), `${total}`)
    assert.match(overAnswer, new RegExp(`for ${total} runs? and ${inOver.filter((b) => b.wicket).length} wicket`))
    if (!last.result && last.innings === match.innings.length) {
      assert.equal(figureOf('score', say({ intent: 'score' })), `${last.score.runs}/${last.score.wickets}`)
      assert.equal(figureOf('runRate', say({ intent: 'runRate' })), last.score.runRate.toFixed(2))
      assert.ok(say({ intent: 'score' }).includes(`${last.score.runs}/${last.score.wickets} after ${last.score.overs}`))
    }
    if (last.innings === 2 && !match.result) {
      assert.equal(figureOf('chase', say({ intent: 'chase' })), `${last.score.target! - last.score.runs}`)
      assert.ok(say({ intent: 'chase' }).includes(`need ${last.score.target! - last.score.runs} run`))
    }
    const wicket = balls.findLast((b) => b.wicket)
    if (wicket) assert.ok(say({ intent: 'lastWicket' }).includes(wicket.wicket!.out))
  }
  assert.ok(say({ intent: 'result' }).includes(match.result))
  for (const intent of ['atCrease', 'biggestOver', 'runRate', 'extras', 'boundaries', 'chase'] as const) assert.ok(say({ intent }))
})

test('unknown players, teams and overs are refused, not guessed', () => {
  const match = newMatch(teams, 1, 0)
  const refused: Query[] = [
    { intent: 'player', player: 'Virat Kohli' },
    { intent: 'player' },
    { intent: 'topScorer', team: 'India' },
    { intent: 'over', over: 21 },
    { intent: 'over', over: 2.5 },
    { intent: 'over' },
  ]
  for (const query of refused) assert.equal(answerQuery(match, query, []), null)
  assert.match(answerQuery(match, { intent: 'player', player: teams[1].players[9] }, [])!, /has not batted or bowled/)
  assert.match(answerQuery(match, { intent: 'boundaries', team: 'DEC' }, [])!, /not batted yet/)
  assert.match(answerQuery(match, { intent: 'over', over: 20 }, [])!, /not been bowled/)
})

test('ask needs a login, a real match and a question', async () => {
  const token = await signUp()
  assert.equal((await ask(undefined, 'score')).status, 401)
  assert.equal((await ask(token, 'score', 'nope')).status, 404)
  for (const question of [undefined, '  ', 7, 'x'.repeat(301)]) assert.equal((await ask(token, question)).status, 400)
  const { status, body } = await ask(token, 'Who is the top scorer?')
  assert.equal(status, 200)
  assert.equal(typeof body.answer, 'string')
})

test('the AI cannot put words or numbers in an answer', local, async () => {
  const id = await createMatch()
  for (let i = 0; i < 30; i++) await bowl(pool, id)
  const token = await signUp()
  const question = 'tell me something interesting'

  // Extra fields from the AI are ignored.
  const sneaky = await withAi(route({ intent: 'score', answer: 'The score is 500/0' } as Query), () => ask(token, question, id))
  assert.ok(!sneaky.body.answer.includes('500') && !sneaky.body.refused)
  assert.ok(sneaky.body.answer.includes(sneaky.body.figure))

  const both = await withAi(route({ intent: 'score' }, { intent: 'topScorer' }), () => ask(token, question, id))
  assert.match(both.body.answer, /overs.*top scorer/)
  assert.equal(both.body.figure, null)

  for (const answer of [route(), route({ intent: 'player', player: 'Sachin Tendulkar' })]) {
    const { status, body } = await withAi(answer, () => ask(token, question, id))
    assert.deepEqual([status, body.refused, /\d/.test(body.answer)], [200, true, false])
  }

  // During an outage, common questions still work and others get an honest reply.
  const outage: typeof fakeAi.answer = async () => {
    throw new Error('test outage')
  }
  await withAi(outage, async () => {
    assert.equal((await ask(token, 'What is the score?', id)).body.refused, false)
    assert.match((await ask(token, question, id)).body.answer, /could not work out/)
  })
})

test('questions are limited to 10 a minute', async () => {
  const token = await signUp()
  const results = []
  for (let i = 0; i < 11; i++) results.push((await ask(token, 'score')).status)
  assert.deepEqual(results, [...Array(10).fill(200), 429])
})
