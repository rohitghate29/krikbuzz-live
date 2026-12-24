import type { Delivery } from './cricket.ts'

export type Score = { runs: number; wickets: number; overs: string; runRate: number; target: number | null }

/** One delivery, as stored and as sent to fans. */
export type BallMessage = Delivery & {
  type: 'ball'
  matchId: string
  // Goes up by one per ball and never resets, even when the demo match starts again.
  seq: number
  // Which playing of this match the ball belongs to.
  runNo: number
  innings: 1 | 2
  // Both start at 1. A wide or no-ball has the same number as the ball that replaces it.
  over: number
  ball: number
  legal: boolean
  runs: number
  // The score of this innings after the ball.
  score: Score
  result: string | null
  commentary: string
  // "template" means no AI line was ready for this kind of ball.
  commentaryBy: 'ai' | 'template'
  at: string
}

export const MAX_CHAT_LENGTH = 280

export type ChatMessage = {
  type: 'chat'
  matchId: string
  id: number
  userId: string
  name: string
  text: string
  at: string
}

// How long wicket alerts last once a fan turns them on.
export const ALERT_HOURS = 3

export type InningsSummary = {
  type: 'summary'
  matchId: string
  runNo: number
  innings: number
  team: string
  score: string
  headline: string
  headlineBy: 'ai' | 'template'
  highlights: string[]
  // Set when this innings finished the match.
  result: string | null
}
