import { useEffect, useRef, useState } from 'react'
import type { User } from '../../server/auth.ts'
import { ApiError, api, clearToken, getToken } from './api.ts'
import { AuthForm } from './AuthForm.tsx'
import { Icon } from './Icon.tsx'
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

  const label = { in: 'Your account', guest: 'Log in', loading: 'Loading your account', error: 'Retry login' }[session.status]
  const account = (
    <button
      type="button"
      className={session.status === 'in' ? 'icon-button on' : 'icon-button'}
      aria-label={label}
      title={session.status === 'error' ? session.message : label}
      disabled={session.status === 'loading'}
      onClick={() => (session.status === 'error' ? void restore() : dialog.current?.showModal())}
    >
      <Icon name="User" />
    </button>
  )

  return (
    <>
      <MatchCentre
        id="demo"
        user={session.status === 'in' ? session.user : null}
        onLogin={() => dialog.current?.showModal()}
        account={account}
      />

      <dialog ref={dialog} aria-labelledby="auth-title">
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          <Icon name="Close" />
        </button>
        {session.status === 'guest' && (
          <AuthForm
            onDone={(user) => {
              dialog.current?.close()
              setSession({ status: 'in', user })
            }}
          />
        )}
        {session.status === 'in' && (
          <section className="auth">
            <h2 id="auth-title">{session.user.name}</h2>
            <p>
              {session.user.email}
              {session.user.role === 'admin' && ' (admin)'}
            </p>
            <button
              type="button"
              onClick={() => {
                dialog.current?.close()
                clearToken()
                setSession({ status: 'guest' })
              }}
            >
              Log out
            </button>
          </section>
        )}
      </dialog>
    </>
  )
}
