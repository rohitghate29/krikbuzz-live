import { OVERS } from './cricket.ts'

export type Outcome = 'wicket' | 'wide' | 'noBall' | 'bye' | 'legBye' | 0 | 1 | 2 | 3 | 4 | 6

/** How likely each kind of ball is. Later batters are weaker, and the last five overs are riskier. */
export function outcomeWeights(battingPosition: number, oversDone: number): [Outcome, number][] {
  const skill = battingPosition < 5 ? 1 : battingPosition < 8 ? 0.75 : 0.45
  const risk = oversDone >= OVERS - 5 ? 1.7 : 1
  return [
    [0, 34],
    [1, 37],
    [2, 7],
    [3, 0.6],
    [4, 11 * skill * risk],
    [6, 5 * skill * risk],
    ['wicket', (4 * risk) / skill],
    ['wide', 3.5],
    ['noBall', 0.6],
    ['bye', 0.6],
    ['legBye', 1.6],
  ]
}
