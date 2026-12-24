import { useState, type FormEvent } from 'react'
import type { User } from '../../server/auth.ts'
import { api, setToken } from './api.ts'

export function AuthForm({ onDone }: { onDone: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const signup = mode === 'signup'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      const { token, user } = await api<{ token: string; user: User }>(`/auth/${mode}`, fields)
      setToken(token)
      onDone(user)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <section className="auth" aria-labelledby="auth-title">
      <h2 id="auth-title">{signup ? 'Create your account' : 'Log in to play along'}</h2>
      <p>You need an account to predict overs and chat. Watching is open to everyone.</p>
      <form onSubmit={submit}>
        {signup && (
          <label>
            Name
            <input name="name" autoComplete="name" required maxLength={50} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={signup ? 'new-password' : 'current-password'}
            required
            minLength={signup ? 8 : undefined}
            maxLength={128}
            aria-describedby={signup ? 'password-hint' : undefined}
          />
        </label>
        {signup && (
          <small id="password-hint">At least 8 characters</small>
        )}
        <p className="error" role="alert">
          {error}
        </p>
        <button type="submit" disabled={busy}>
          {busy ? 'One moment…' : signup ? 'Create account' : 'Log in'}
        </button>
      </form>
      <p className="switch">
        {signup ? 'Already have an account?' : 'New here?'}{' '}
        <button
          type="button"
          className="link"
          onClick={() => {
            setMode(signup ? 'login' : 'signup')
            setError('')
          }}
        >
          {signup ? 'Log in' : 'Create an account'}
        </button>
      </p>
    </section>
  )
}
