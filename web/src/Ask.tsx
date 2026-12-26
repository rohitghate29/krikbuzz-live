import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { User } from '../../server/auth.ts'
import { api } from './api.ts'
import { Icon } from './Icon.tsx'
import { canListen, listen, speak } from './voice.ts'

// Short labels for questions the server knows without the AI.
const IDEAS = [
  { label: 'Top scorer?', question: 'Who is the top scorer?' },
  { label: 'Last wicket?', question: 'What was the last wicket?' },
  { label: 'Most wickets?', question: 'Who has taken the most wickets?' },
  { label: 'Run rate?', question: 'What is the run rate?' },
]

type Answer = { answer: string; refused: boolean; figure: string | null }
type Exchange = { id: number; question: string; failed?: boolean } & Partial<Answer>

type Props = { id: string; user: User | null; onLogin: () => void; onCard: () => void }

export function Ask({ id, user, onLogin, onCard }: Props) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [isListening, setIsListening] = useState(false)
  const listening = useRef<ReturnType<typeof listen>>(null)
  const nextId = useRef(0)

  useEffect(() => () => listening.current?.stop(), [])

  async function askByVoice() {
    if (!user) return onLogin()
    if (isListening) return listening.current?.stop()
    setVoiceError('')
    setIsListening(true)
    try {
      listening.current = listen()
      const question = await listening.current.heard
      if (question) await ask(question, true)
    } catch (err) {
      setVoiceError((err as Error).message)
    }
    setIsListening(false)
  }

  async function ask(question: string, isSpoken = false) {
    if (!user) return onLogin()
    if (!question.trim() || busy) return
    const exchange = { id: nextId.current++, question: question.trim() }
    setExchanges((old) => [exchange, ...old].slice(0, 20))
    setBusy(true)
    let result: Partial<Exchange>
    try {
      result = await api<Answer>(`/matches/${id}/ask`, { question })
      setText('')
    } catch (err) {
      result = { answer: (err as Error).message, failed: true }
    }
    // A spoken question gets a spoken answer.
    if (isSpoken) speak(result.answer!)
    setExchanges((old) => old.map((e) => (e.id === exchange.id ? { ...e, ...result } : e)))
    setBusy(false)
  }

  return (
    <div className="ask">
      <h2>Ask the match</h2>
      <p className="soft">Answers come only from this match's live data.</p>
      <ol className="answers" aria-live="polite">
        {exchanges.map((e) => (
          <li key={e.id} className={e.refused ? 'refused' : ''}>
            <h3>{e.question}</h3>
            <div>
              {e.figure && <strong aria-hidden="true">{e.figure}</strong>}
              <p className={e.failed ? 'error' : ''}>{e.answer ?? 'Looking it up…'}</p>
            </div>
            {e.answer && !e.failed && !e.refused && (
              <button type="button" className="link" onClick={onCard}>
                See the scorecard
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="ask-controls">
        <div className="ideas">
          {IDEAS.map(({ label, question }) => (
            <button key={label} type="button" disabled={busy} onClick={() => void ask(question)}>
              {label}
            </button>
          ))}
        </div>
        {canListen && (
          <div className="voice">
            <button
              type="button"
              className={isListening ? 'mic listening' : 'mic'}
              aria-label={isListening ? 'Stop listening' : 'Ask by voice'}
              disabled={busy}
              onClick={() => void askByVoice()}
            >
              <Icon name="Ask" size={34} />
            </button>
            <p>
              <b>{isListening ? 'Listening. Tap to stop' : 'Tap and ask out loud'}</b>
              <br />
              <span className="soft">The answer is read back to you.</span>
            </p>
          </div>
        )}
        <p className="error" role="alert">
          {voiceError}
        </p>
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
            placeholder={canListen ? 'Or type your question' : 'Type your question'}
            autoComplete="off"
            enterKeyHint="send"
          />
          <button type="submit" className="send" aria-label="Ask" disabled={busy || !text.trim()}>
            <Icon name="Send" />
          </button>
        </form>
      </div>
    </div>
  )
}
