import { Router } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { formatOvers, OVERS, runRate, type Match } from '../shared/cricket.ts'
import type { BallMessage, InningsSummary } from '../shared/messages.ts'
import type { Llm } from './llm.ts'
import { isBlocklisted } from './moderation.ts'

// The server writes the highlights from the scorecard, numbers included. The AI picks the three most
// interesting ones and writes a headline, which may not contain any number or name of its own.

const count = (n: number, unit: string, plural = `${unit}s`) => `${n} ${n === 1 ? unit : plural}`

export const endsInnings = (ball: BallMessage) =>
  ball.result !== null || ball.score.wickets === 10 || ball.score.overs === `${OVERS}.0`

/** True statements about an innings, the usually most interesting ones first. There are always at least three. */
export function highlightsOf(match: Match, inningsNo: number) {
  const inn = match.innings[inningsNo - 1]!
  const found: string[] = []
  const batters = inn.batters.toSorted((a, b) => b.runs - a.runs || a.balls - b.balls)
  const bowlers = inn.bowlers.toSorted((a, b) => b.wickets - a.wickets || a.runs - b.runs)
  const [top, second] = batters
  const best = bowlers[0]!

  if (top!.runs) {
    const { name, runs, balls, fours, sixes } = top!
    found.push(`${name} top-scored with ${runs} off ${count(balls, 'ball')}, with ${count(fours, 'four')} and ${count(sixes, 'six', 'sixes')}.`)
  }
  if (best.wickets) found.push(`${best.name} took ${best.wickets}/${best.runs} in ${formatOvers(best.balls)} overs.`)
  const most = Math.max(...inn.overRuns)
  found.push(`Over ${inn.overRuns.indexOf(most) + 1} was the most expensive, going for ${count(most, 'run')}.`)
  if (second && second.runs >= 20) found.push(`${second.name} added ${second.runs} off ${count(second.balls, 'ball')}.`)
  const tidy = inn.bowlers
    .filter((b) => b.balls >= 12 && b !== best)
    .sort((a, b) => a.runs / a.balls - b.runs / b.balls)[0]
  if (tidy) found.push(`${tidy.name} gave away only ${runRate(tidy.runs, tidy.balls).toFixed(1)} runs an over.`)
  const total = (key: 'fours' | 'sixes') => inn.batters.reduce((sum, b) => sum + b[key], 0)
  found.push(`The innings had ${count(total('fours'), 'four')} and ${count(total('sixes'), 'six', 'sixes')}.`)
  const { wide, noBall, bye, legBye } = inn.extras
  found.push(`Extras added ${count(wide + noBall + bye + legBye, 'run')}.`)
  return found
}

// Numbers, records and partnerships are not in the facts the AI is given.
const CLAIMS =
  /\b(partnerships?|stands?|season|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|century|half-century|dozen|hat-trick|double|triple|record|highest|lowest|biggest|fastest|ever|history)\b/i

/** Returns why a headline cannot be used, or null. */
export function problemWithHeadline(headline: string, match: Match) {
  const text = headline.replaceAll('{team}', 'X').replaceAll('{opponent}', 'X')
  if (headline.length < 20 || headline.length > 160) return 'wrong length'
  if (/[{}<>\n]/.test(text)) return 'unknown gap or symbol'
  if (/\d/.test(text) || CLAIMS.test(text)) return 'number or claim'
  const names = match.teams.flatMap((team) => [team.name, team.short, ...team.players]).flatMap((name) => name.split(' '))
  if (names.some((name) => new RegExp(`\\b${name}\\b`, 'i').test(text))) return 'name'
  if (isBlocklisted(text)) return 'abusive'
  return null
}

const Answer = z.object({ headline: z.string(), picks: z.array(z.number()) })
const SYSTEM = `You write the headline when a cricket innings ends, and choose its best moments.
You get the result of the innings and a numbered list of facts.
"headline": one lively sentence of 8 to 20 words that sums up the innings and agrees with the facts. Write {team} for the batting side and {opponent} for the other side. Do not write any number, in digits or words, and do not name any player or real team.
"picks": the numbers of the 3 facts fans would find most interesting, best first.
Say nothing the facts do not support, such as partnerships, records or how the innings started. Reply with JSON only: {"headline": "...", "picks": [1, 2, 3]}`

export async function summarise(match: Match, ball: BallMessage, llm: Llm | null): Promise<InningsSummary> {
  const inn = match.innings[ball.innings - 1]!
  const team = match.teams[inn.team].name
  const opponent = match.teams[inn.team === 0 ? 1 : 0].name
  const facts = highlightsOf(match, ball.innings)
  const score = `${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)})`
  const summary: InningsSummary = {
    type: 'summary',
    matchId: ball.matchId,
    runNo: ball.runNo,
    innings: ball.innings,
    team,
    score,
    headline: `${team} finished on ${inn.runs}/${inn.wickets} in ${formatOvers(inn.legalBalls)} overs.`,
    headlineBy: 'template',
    highlights: facts.slice(0, 3),
    result: ball.result,
  }
  if (!llm) return summary
  // One more try, because about one headline in three breaks a rule.
  for (let attempt = 1; attempt <= 2 && summary.headlineBy !== 'ai'; attempt++) try {
    const situation = ball.result
      ? `{team} chased ${match.innings[0]!.runs + 1} and made ${score}. Result: ${ball.result.replaceAll(team, '{team}').replaceAll(opponent, '{opponent}')}.`
      : `{team} batted first and made ${score}. {opponent} will now chase.`
    const { headline, picks } = await llm({
      system: SYSTEM,
      user: `${situation}\n${facts.map((fact, i) => `${i + 1}. ${fact}`).join('\n')}`,
      schema: Answer,
      timeoutMs: 20_000,
      temperature: 0.7,
    })
    const chosen = [...new Set(picks.map((n) => facts[n - 1]).filter((fact) => fact !== undefined))]
    // Topped up from the usual order if the AI picked too few real facts.
    summary.highlights = [...new Set([...chosen, ...facts])].slice(0, 3)
    const problem = problemWithHeadline(headline, match)
    if (problem) throw new Error(`headline refused: ${problem}`)
    summary.headline = headline.replaceAll('{team}', team).replaceAll('{opponent}', opponent)
    summary.headlineBy = 'ai'
  } catch (err) {
    console.error(`Innings headline attempt ${attempt} failed:`, (err as Error).message)
  }
  return summary
}

export function createSummaries(pool: pg.Pool, llm: Llm | null) {
  const router = Router()

  router.get('/:id/summaries', async (req, res) => {
    const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id])
    if (!rowCount) return void res.status(404).json({ error: 'No such match' })
    const { rows } = await pool.query<{ summary: InningsSummary }>(
      'SELECT summary FROM innings_summaries WHERE match_id = $1 ORDER BY run_no DESC, innings DESC LIMIT 4',
      [req.params.id],
    )
    res.json({ summaries: rows.map((row) => row.summary) })
  })

  /** Writes, saves and returns the summary if this ball ended an innings. */
  async function afterBall(ball: BallMessage) {
    if (!endsInnings(ball)) return null
    // Read at once. After a result, the next ball starts a new match and replaces this scorecard.
    const { rows } = await pool.query<{ state: Match }>('SELECT state FROM matches WHERE id = $1', [ball.matchId])
    const match = rows[0]?.state
    if (match?.runNo !== ball.runNo) return null
    const summary = await summarise(match, ball, llm)
    await pool.query('INSERT INTO innings_summaries (match_id, run_no, innings, summary) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [
      ball.matchId,
      ball.runNo,
      ball.innings,
      summary,
    ])
    return summary
  }

  return { router, afterBall }
}
export type Summaries = ReturnType<typeof createSummaries>
