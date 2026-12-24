import { useRef, useState, type FormEvent } from 'react'
import type { User } from '../../server/auth.ts'
import { api } from './api.ts'

const IDEAS = ['Who is the top scorer?', 'What was the last wicket?', 'How many runs are needed?', 'Who has the most wickets?']

type Exchange = { id: number; question: string; answer?: string; failed?: boolean }

export function Ask({ id, user, onLogin }: { id: string; user: User | null; onLogin: () => void }) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const nextId = useRef(0)

  async function ask(question: string) {
    if (!user) return onLogin()
    if (!question.trim() || busy) return
    const exchange = { id: nextId.current++, question: question.trim() }
    setExchanges((old) => [exchange, ...old].slice(0, 20))
    setBusy(true)
    let result: Partial<Exchange>
    try {
      result = { answer: (await api<{ answer: string }>(`/matches/${id}/ask`, { question })).answer }
      setText('')
    } catch (err) {
      result = { answer: (err as Error).message, failed: true }
    }
    setExchanges((old) => old.map((e) => (e.id === exchange.id ? { ...e, ...result } : e)))
    setBusy(false)
  }

  return (
    <div className="ask">
      <h2>Ask the match</h2>
      <p>Answers come only from this match's live data.</p>
      <form
        className="inline-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void ask(text)
        }}
      >
        <label className="sr-only" htmlFor="ask-text">
          Your question
        </label>
        <input
          id="ask-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={300}
          placeholder="Ask about this match"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" disabled={busy || !text.trim()}>
          Ask
        </button>
      </form>
      <div className="ideas">
        {IDEAS.map((idea) => (
          <button key={idea} type="button" disabled={busy} onClick={() => void ask(idea)}>
            {idea}
          </button>
        ))}
      </div>
      <ol className="answers" aria-live="polite">
        {exchanges.map((e) => (
          <li key={e.id}>
            <b>{e.question}</b>
            <p className={e.failed ? 'error' : ''}>{e.answer ?? 'Looking it up…'}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}
