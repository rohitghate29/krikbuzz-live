import { useEffect, useRef, useState } from 'react'
import type { User } from '../../server/auth.ts'
import { ApiError, api, clearToken, getToken } from './api.ts'
import { AuthForm } from './AuthForm.tsx'
import { MatchCentre } from './MatchCentre.tsx'

type Session = { status: 'loading' } | { status: 'guest' } | { status: 'error'; message: string } | { status: 'in'; user: User }

export function App() {
  const [session, setSession] = useState<Session>(getToken() ? { status: 'loading' } : { status: 'guest' })
  const dialog = useRef<HTMLDialogElement>(null)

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

  const failed = session.status === 'error'
  useEffect(() => {
    if (!failed) return
    const retry = () => void restore()
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed])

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
        {session.status === 'loading' && <span role="status">Loading your account…</span>}
        {session.status === 'guest' && (
          <button type="button" className="quiet" onClick={() => dialog.current?.showModal()}>
            Log in
          </button>
        )}
        {session.status === 'error' && (
          <button type="button" className="quiet" title={session.message} onClick={() => void restore()}>
            Retry login
          </button>
        )}
      </header>

      <main>
        <MatchCentre
          id="demo"
          user={session.status === 'in' ? session.user : null}
          onLogin={() => dialog.current?.showModal()}
        />
      </main>

      <dialog ref={dialog} aria-labelledby="auth-title">
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          ×
        </button>
        {session.status === 'guest' && (
          <AuthForm
            onDone={(user) => {
              dialog.current?.close()
              setSession({ status: 'in', user })
            }}
          />
        )}
      </dialog>
    </>
  )
}
