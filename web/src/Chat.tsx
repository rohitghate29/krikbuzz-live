import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { MAX_CHAT_LENGTH, type BallMessage, type ChatMessage } from '../../shared/messages.ts'
import type { User } from '../../server/auth.ts'
import { api } from './api.ts'
import { Icon } from './Icon.tsx'
import type { OnEvent } from './MatchCentre.tsx'

const KEEP = 200

type Props = {
  id: string
  // Shown between the messages, at the time they fell.
  wickets: BallMessage[]
  connected: boolean
  onEvent: OnEvent
  isOpen: boolean
  user: User | null
  onLogin: () => void
}

/** Adds messages that are not there yet. The same one can arrive live, from history and as a reply to sending it. */
function merge(old: ChatMessage[], added: ChatMessage[]) {
  const byId = new Map([...old, ...added].map((message) => [message.id, message]))
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-KEEP)
}

export function Chat({ id, wickets, connected, onEvent, isOpen, user, onLogin }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const followsNewest = useRef(true)

  useEffect(() => onEvent((event) => event.type === 'chat' && setMessages((old) => merge(old, [event]))), [onEvent])

  // Runs again after a lost connection, to pick up what was said meanwhile.
  useEffect(() => {
    if (!connected) return
    let stale = false
    api<{ messages: ChatMessage[] }>(`/matches/${id}/chat`).then(
      (history) => {
        if (stale) return
        setMessages((old) => merge(old, history.messages))
        setStatus('ready')
      },
      () => !stale && setStatus((old) => (old === 'loading' ? 'failed' : old)),
    )
    return () => {
      stale = true
    }
  }, [id, connected])

  // Stay at the newest message, unless the fan has scrolled up to read.
  useLayoutEffect(() => {
    if (isOpen && followsNewest.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages, wickets.length, isOpen, error])

  // Turning the phone changes the height of the list.
  const hasMessages = messages.length > 0
  useEffect(() => {
    const el = list.current
    if (!el) return
    const observer = new ResizeObserver(() => followsNewest.current && (el.scrollTop = el.scrollHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMessages])

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    setError('')
    try {
      const { message } = await api<{ message: ChatMessage }>(`/matches/${id}/chat`, { text })
      followsNewest.current = true
      setMessages((old) => merge(old, [message]))
      setText('')
    } catch (err) {
      // The text stays in the box, so the fan can change it or try again.
      setError((err as Error).message)
    }
    setSending(false)
    input.current?.focus()
  }

  const started = messages[0]?.at ?? ''
  // Only the latest one between two messages, or a quiet chat would fill up with wickets.
  const fellBetween = (from: string, to: string) => wickets.findLast(({ at }) => at > from && at <= to)

  return (
    <div className="chat">
      <h2>Fan chat</h2>
      {messages.length ? (
        <ol
          ref={list}
          className="messages"
          role="log"
          aria-label="Fan chat"
          tabIndex={0}
          onScroll={(event) => {
            const el = event.currentTarget
            if (el.clientHeight) followsNewest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          {messages.map((message, i) => (
            <Fragment key={message.id}>
              <Wicket ball={fellBetween(messages[i - 1]?.at ?? started, message.at)} />
              <li className={message.userId === user?.id ? 'mine' : ''}>
                <span>
                  <b>{message.name}</b>{' '}
                  <time dateTime={message.at}>
                    {new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </time>
                </span>
                <p>{message.text}</p>
              </li>
            </Fragment>
          ))}
          <Wicket ball={fellBetween(messages.at(-1)!.at, '~')} />
        </ol>
      ) : (
        <p className="empty" role="status">
          {status === 'loading' && 'Loading the chat…'}
          {status === 'failed' && 'Older messages did not load. New ones will still show up here.'}
          {status === 'ready' && 'Nobody has said anything yet. Start the chat.'}
        </p>
      )}

      <p id="chat-error" className="error" role="alert">
        {error}
      </p>
      {user ? (
        <form className="inline-form" onSubmit={send}>
          <label className="sr-only" htmlFor="chat-text">
            Your message
          </label>
          <input
            ref={input}
            id="chat-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_CHAT_LENGTH}
            placeholder="Say something"
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby="chat-error"
          />
          <button type="submit" className="send" aria-label={sending ? 'Sending' : 'Send'} disabled={sending || !text.trim()}>
            <Icon name="Send" />
          </button>
        </form>
      ) : (
        <button type="button" onClick={onLogin}>
          Log in to chat
        </button>
      )}
    </div>
  )
}

function Wicket({ ball }: { ball: BallMessage | undefined }) {
  if (!ball) return null
  return (
    <li className="fell">
      <span>{ball.wicket!.out} is out</span>
      <span>
        {ball.score.runs}/{ball.score.wickets}
      </span>
    </li>
  )
}
