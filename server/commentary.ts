import type pg from 'pg'
import { z } from 'zod'
import { describeBall } from '../shared/follow.ts'
import type { BallMessage } from '../shared/messages.ts'
import type { Llm } from './llm.ts'
import { isBlocklisted } from './moderation.ts'

// The AI writes lines for a kind of ball, with {batter}, {bowler} and {fielder} left as gaps. The server
// fills the gaps from the ball. The AI never sees a name or a score, so it cannot get one wrong, and
// saved lines are reused, because the demo bowls more balls in a day than any free AI quota allows.

type Kind = { facts: string; claims?: string; wanted: number; fielder?: true; wicket?: true }

// "claims" are the number and scoring words this kind of ball makes true. All others are refused.
const KINDS = {
  dot: { facts: 'No run was scored.', wanted: 40 },
  single: { facts: 'The batter scored one run.', claims: 'one|single', wanted: 40 },
  two: { facts: 'The batter scored two runs.', claims: 'two|couple|brace', wanted: 20 },
  three: { facts: 'The batter scored three runs.', claims: 'three', wanted: 10 },
  four: { facts: 'The batter hit a four.', claims: 'four|boundary', wanted: 30 },
  six: { facts: 'The batter hit a six.', claims: 'six|maximum', wanted: 20 },
  wide: { facts: 'The ball was a wide. The batting side gets extras.', wanted: 10 },
  noBall: { facts: 'It was a no-ball.', wanted: 10 },
  noBallFour: { facts: 'It was a no-ball and the batter hit it for four.', claims: 'four|boundary', wanted: 10 },
  noBallSix: { facts: 'It was a no-ball and the batter hit it for six.', claims: 'six|maximum', wanted: 10 },
  bye: { facts: 'The batter missed it and the batting side ran byes.', wanted: 10 },
  legBye: { facts: 'It came off the pads and the batting side ran leg byes.', wanted: 10 },
  bowled: { facts: 'WICKET. The batter was bowled by the bowler.', wicket: true, wanted: 10 },
  lbw: { facts: 'WICKET. The batter was out lbw to the bowler.', wicket: true, wanted: 10 },
  caught: { facts: 'WICKET. The batter was caught by the fielder.', wicket: true, fielder: true, wanted: 20 },
  caughtAndBowled: { facts: 'WICKET. The batter was caught by the bowler.', wicket: true, wanted: 10 },
  stumped: { facts: 'WICKET. The batter was stumped by the wicketkeeper, who is {fielder}.', wicket: true, fielder: true, wanted: 10 },
  runOut: { facts: 'WICKET. The batter was run out by the fielder.', wicket: true, fielder: true, wanted: 10 },
} satisfies Record<string, Kind>
export type KindName = keyof typeof KINDS
export const FACTS = Object.fromEntries(Object.entries(KINDS).map(([name, kind]) => [name, kind.facts])) as Record<KindName, string>

export function kindOf({ wicket, extra, batRuns, bowler }: BallMessage): KindName {
  if (wicket) {
    if (wicket.kind === 'run out') return 'runOut'
    if (wicket.kind === 'caught' && wicket.fielder === bowler) return 'caughtAndBowled'
    return wicket.kind
  }
  if (extra?.type === 'noBall') return batRuns === 4 ? 'noBallFour' : batRuns === 6 ? 'noBallSix' : 'noBall'
  if (extra) return extra.type
  return ({ 0: 'dot', 1: 'single', 2: 'two', 3: 'three', 4: 'four', 6: 'six' } as const)[batRuns as 0 | 1 | 2 | 3 | 4 | 6]
}

const words = (list: string) => new RegExp(`\\b(${list})\\b`, 'gi')
const CLAIMS = words(
  'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifty|hundred|century|half-century|milestone|' +
    'single|couple|brace|double|boundary|maximum|hat-trick|first|second|third|last|final|another|again|consecutive|maiden|duck|' +
    'over|innings|target|chase|record',
)
const WICKET_WORDS = words("wicket|wickets|dismissed|dismissal|departs|gone|out|caught|bowled|stumped|lbw")
// Where and how the ball went is not in the data, so naming it would be making it up.
const INVENTED = words(
  'covers?|point|mid-?(on|off|wicket)|midwicket|square|fine leg|third man|slips?|gully|long-?(on|off)|leg side|off side|straight|' +
    'yorkers?|bouncers?|googly|spin|spinning|swing|swinging|seam|pace|full toss|short ball|length|' +
    'drive|drives|drove|driven|pull|pulls|pulled|cut|cuts|hook|hooks|sweep|sweeps|swept|reverse|flick|flicks|edge|edges|edged|' +
    'defends?|defended|defence|defensive|push(es|ed)?|nudges?|nudged|blocks?|blocked|taps?|tapped|pats?|patted|stroke|direct hit|dives?|diving|screamer|finger|' +
    'breakthrough|partnership|crowd|stands|night|sky|sun|captain|debut|umpire|replay|review|kmph|mph|metres|meters',
)

/** Returns why a line cannot be used, or null if it states nothing beyond what happened. */
export function problemWith(line: string, name: KindName): string | null {
  const kind: Kind = KINDS[name]
  const text = line.replace(/\{(batter|bowler|fielder)\}/g, (gap) => (gap === '{fielder}' && !kind.fielder ? gap : 'Name'))
  if (/[{}<>\n]/.test(text)) return 'unknown gap or symbol'
  if (!/\{(batter|bowler)\}/.test(line)) return 'names nobody'
  if (line.length < 20 || line.length > 140) return 'wrong length'
  if (/\d/.test(text)) return 'number'
  const allowed = new Set(kind.claims?.split('|'))
  const claim = text.match(CLAIMS)?.find((word) => !allowed.has(word.toLowerCase()))
  if (claim) return `claims "${claim}"`
  if (!kind.wicket && WICKET_WORDS.test(text)) {
    WICKET_WORDS.lastIndex = 0
    return 'talks of a wicket'
  }
  const invented = text.match(INVENTED)
  if (invented) return `invents "${invented[0]}"`
  if (isBlocklisted(text)) return 'abusive'
  return null
}

function fill(line: string, ball: BallMessage) {
  // In a run-out, the batter in the story is the one who was out.
  const names = { batter: ball.wicket?.out ?? ball.striker, bowler: ball.bowler, fielder: ball.wicket?.fielder ?? '' }
  return line.replace(/\{(batter|bowler|fielder)\}/g, (_gap, who: keyof typeof names) => names[who])
}

export type Commentary = Pick<BallMessage, 'commentary' | 'commentaryBy'>
export type Commentator = (ball: BallMessage) => Commentary

export const plainCommentary: Commentator = (ball) => ({
  commentary: `${ball.bowler} to ${ball.striker}: ${describeBall(ball)}.`,
  commentaryBy: 'template',
})

const Lines = z.object({ lines: z.array(z.string()) })
const BATCH = 10
const SYSTEM = `You write ball-by-ball cricket commentary: lively, warm and natural, as an Indian TV commentator would say it.
You get the facts of one kind of ball. Write ${BATCH} different lines for it, each a single sentence of 6 to 18 words.
Use {batter} and {bowler} exactly as written where the names go. Use {fielder} only if the facts mention a fielder or {fielder}.
Say only what the facts say. Do not mention the score, other balls, the over, the kind of delivery, how the batter played it, where the ball went, how the fielder moved, the crowd, or anything about the players.
Do not use any number that is not in the facts. Do not use gendered words such as he, she, his or her.
Reply with JSON only: {"lines": ["...", "..."]}`

/** Asks the AI for one batch. The lines still have to be checked with problemWith. */
export async function requestLines(llm: Llm, kind: KindName) {
  const user = `Facts: ${KINDS[kind].facts}`
  const { lines } = await llm({ system: SYSTEM, user, schema: Lines, timeoutMs: 60_000, temperature: 1 })
  return [...new Set(lines.map((line) => line.trim()))]
}

export async function createCommentary(pool: pg.Pool, llm: Llm | null) {
  const lines = new Map<string, string[]>()

  async function loadLines() {
    const { rows } = await pool.query<{ kind: string; line: string }>('SELECT kind, line FROM commentary_lines ORDER BY line')
    lines.clear()
    for (const { kind, line } of rows) {
      // Checked again, so stricter rules also apply to lines saved earlier.
      if (kind in KINDS && !problemWith(line, kind as KindName)) lines.set(kind, [...(lines.get(kind) ?? []), line])
    }
  }
  await loadLines()

  const recent = new Map<string, string[]>()
  const failures = new Map<string, number>()

  /** Instant, because it only picks from lines already written. It never waits for the AI. */
  const comment: Commentator = (ball) => {
    const kind = kindOf(ball)
    const all = lines.get(kind)
    if (!all?.length) return plainCommentary(ball)
    // Lines used lately are skipped, so fans do not hear the same one twice in a row.
    const used = recent.get(kind) ?? []
    const fresh = all.filter((line) => !used.includes(line))
    const line = fresh[Math.floor(Math.random() * fresh.length)]!
    recent.set(kind, [line, ...used].slice(0, Math.floor(all.length * 0.7)))
    return { commentary: fill(line, ball), commentaryBy: 'ai' }
  }

  /** Writes one batch for the kind that is furthest from having enough. Returns false when all have enough. */
  async function writeMore() {
    if (!llm) return false
    // Another instance may have written some meanwhile.
    await loadLines()
    const share = (kind: KindName) => (lines.get(kind)?.length ?? 0) / KINDS[kind].wanted
    // Kinds that failed go to the back, so one difficult kind cannot hold up all the others.
    const order = (kind: KindName) => share(kind) + (failures.get(kind) ?? 0)
    const kind = (Object.keys(KINDS) as KindName[]).filter((k) => share(k) < 1).sort((a, b) => order(a) - order(b))[0]
    if (!kind) return false
    // Undone below if it works.
    failures.set(kind, (failures.get(kind) ?? 0) + 1)
    const known = lines.get(kind) ?? []
    const good = (await requestLines(llm, kind)).filter((line) => !known.includes(line) && !problemWith(line, kind))
    if (!good.length) throw new Error(`no usable lines for ${kind}`)
    await pool.query(
      'INSERT INTO commentary_lines (kind, line) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING',
      [kind, good],
    )
    lines.set(kind, [...known, ...good])
    failures.delete(kind)
    return true
  }

  /** Writes lines in the background until every kind of ball has enough. */
  function start() {
    let timer: NodeJS.Timeout
    async function next() {
      // Slow enough to leave most of a free quota unused.
      let wait = 6000
      try {
        if (!(await writeMore())) return
      } catch (err) {
        console.error('Could not write commentary, will retry:', (err as Error).message)
        wait = 60_000
      }
      timer = setTimeout(next, wait).unref()
    }
    void next()
    return () => clearTimeout(timer)
  }

  return { comment, writeMore, start }
}
