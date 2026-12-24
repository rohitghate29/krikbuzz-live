import { useEffect, useState } from 'react'
import type { InningsSummary as Summary } from '../../shared/messages.ts'
import { api } from './api.ts'
import type { OnEvent } from './MatchCentre.tsx'

/** The latest finished innings. Shows nothing until there is one. */
export function InningsSummary({ id, connected, onEvent }: { id: string; connected: boolean; onEvent: OnEvent }) {
  const [summary, setSummary] = useState<Summary | null>(null)

  useEffect(() => onEvent((event) => event.type === 'summary' && setSummary(event)), [onEvent])

  useEffect(() => {
    if (!connected) return
    let stale = false
    api<{ summaries: Summary[] }>(`/matches/${id}/summaries`).then(
      ({ summaries }) => !stale && summaries[0] && setSummary(summaries[0]),
      // It is an extra, so the feed below is enough if it does not load.
      () => {},
    )
    return () => {
      stale = true
    }
  }, [id, connected])

  if (!summary) return null
  return (
    <section className="summary" aria-labelledby="summary-title">
      <h2 id="summary-title">
        {summary.team} {summary.score}
      </h2>
      <p>{summary.headline}</p>
      <ul>
        {summary.highlights.map((highlight) => (
          <li key={highlight}>{highlight}</li>
        ))}
      </ul>
      {summary.result && <p className="summary-result">{summary.result}</p>}
    </section>
  )
}
