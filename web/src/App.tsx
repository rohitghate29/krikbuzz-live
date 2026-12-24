import { useEffect, useState } from 'react'
import type { User } from '../../server/auth.ts'
import { ApiError, api, clearToken, getToken } from './api.ts'
import { AuthForm } from './AuthForm.tsx'

type Session = { status: 'loading' } | { status: 'guest' } | { status: 'error'; message: string } | { status: 'in'; user: User }

export function App() {
  const [session, setSession] = useState<Session>(getToken() ? { status: 'loading' } : { status: 'guest' })

  async function restore() {
    setSession({ status: 'loading' })
    try {
      setSession({ status: 'in', user: (await api<{ user: User }>('/auth/me')).user })
    } catch (err) {
      // Only a rejected token logs the fan out. A network failure keeps it for a retry.
      if (err instanceof ApiError && err.status === 401) {
        clearToken()
        setSession({ status: 'guest' })
      } else {
        setSession({ status: 'error', message: (err as Error).message })
      }
    }
  }

  useEffect(() => {
    if (getToken()) void restore()
  }, [])

  return (
    <>
      <header className="topbar">
        <span className="brand">
          <img src="/ball.svg" alt="" width="28" height="28" />
          Krikbuzz Live
        </span>
        {session.status === 'in' && (
          <div className="account">
            <span className="name">{session.user.name}</span>
            {session.user.role === 'admin' && <span className="role">Admin</span>}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                clearToken()
                setSession({ status: 'guest' })
              }}
            >
              Log out
            </button>
          </div>
        )}
      </header>

      <main>
        <section className="match" aria-labelledby="match-title">
          <h1 id="match-title">The scoreboard is on its way</h1>
          <p>Soon you will be able to follow the demo match here, ball by ball.</p>
        </section>

        {session.status === 'loading' && <p role="status">Loading your account…</p>}
        {session.status === 'error' && (
          <div className="notice" role="alert">
            <p>{session.message}</p>
            <button type="button" onClick={() => void restore()}>
              Try again
            </button>
          </div>
        )}
        {session.status === 'guest' && <AuthForm onDone={(user) => setSession({ status: 'in', user })} />}
      </main>
    </>
  )
}
