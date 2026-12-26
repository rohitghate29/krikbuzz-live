import { useEffect, useState } from 'react'
import { ALERT_HOURS } from '../../shared/messages.ts'
import { api } from './api.ts'
import { Icon } from './Icon.tsx'

const UNTIL_KEY = 'krikbuzz.alertsUntil'
const isSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Turns wicket notifications on and off. Shows nothing where the browser cannot do it. */
export function Alerts({ id }: { id: string }) {
  const [ready, setReady] = useState(false)
  const [until, setUntil] = useState(Number(localStorage.getItem(UNTIL_KEY)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isOn = until > Date.now()

  useEffect(() => {
    // Never resolves without a service worker, such as in development.
    if (isSupported) void navigator.serviceWorker.ready.then(() => setReady(true))
  }, [])

  function remember(time: number) {
    localStorage.setItem(UNTIL_KEY, String(time))
    setUntil(time)
  }

  async function toggle() {
    setBusy(true)
    setError('')
    try {
      const { pushManager } = await navigator.serviceWorker.ready
      const existing = await pushManager.getSubscription()
      if (isOn) {
        if (existing) await api(`/matches/${id}/alerts/stop`, { endpoint: existing.endpoint })
        await existing?.unsubscribe()
        remember(0)
      } else {
        if ((await Notification.requestPermission()) !== 'granted') {
          throw new Error('Notifications are blocked. Allow them for this site in your browser settings.')
        }
        await existing?.unsubscribe()
        const { key } = await api<{ key: string }>('/push/key')
        const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
        await api(`/matches/${id}/alerts`, subscription.toJSON())
        remember(Date.now() + ALERT_HOURS * 3_600_000)
      }
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  if (!ready) return null
  return (
    <>
      <button
        type="button"
        className={isOn ? 'icon-button on' : 'icon-button'}
        aria-label={isOn ? 'Turn off wicket alerts' : 'Get wicket alerts'}
        title={isOn ? `Wicket alerts are on for up to ${ALERT_HOURS} hours` : 'Get wicket alerts'}
        disabled={busy}
        onClick={() => void toggle()}
      >
        <Icon name="Bell" />
      </button>
      <p className="stage-note" role="alert">
        {error}
      </p>
    </>
  )
}
