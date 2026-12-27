import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, apiFetch } from '../lib/api'
import './deletion.css'

const endpoint = '/api/account/deletion-request'
type Receipt = { id: string; createdAt: string }
type Result = { request: Receipt | null }

export function DeletionDetails() {
  return <div className="deletion-details">
    <p>Request permanent deletion of your Derasarium account and associated personal data. Once deleted, you’ll lose access to your profile, game history and coins.</p>
    <p>We review requests manually and aim to complete them within 30 days. We may need to keep records for legal obligations, fraud prevention or unresolved disputes.</p>
    <p>Uninstalling the app won’t delete your account. Clear local game preferences separately in your device or browser settings.</p>
  </div>
}

function failure(error: unknown, writing: boolean) {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 409) return 'Your session changed. Reload and sign in to the correct account.'
    if (error.status === 429) return 'Too many attempts. Please wait before trying again.'
    if (writing && error.status === 400) return 'Check your current password and confirm the request again.'
  }
  return writing ? 'We couldn’t confirm the request. Check its status before trying again.'
    : 'We couldn’t check your request. Check your connection and try again.'
}

export default function DeletionRequest({ userId, username }: { userId: string; username: string }) {
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(true)
  const [sending, setSending] = useState(false)
  const [retry, setRetry] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    let mounted = true
    setChecking(true)
    setError('')
    setRetry(false)
    void apiFetch<Result>(endpoint + '?expectedUserId=' + encodeURIComponent(userId), { cache: 'no-store', signal: controller.signal })
      .then(result => {
        if (mounted) setReceipt(result.request)
      })
      .catch((e: unknown) => {
        if (!mounted) return
        setError(failure(e, false))
        setRetry(true)
      })
      .finally(() => {
        window.clearTimeout(timeout)
        if (mounted) setChecking(false)
      })
    return () => {
      mounted = false
      controller.abort()
      pending.current?.abort()
      window.clearTimeout(timeout)
    }
  }, [attempt, userId])

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || checking || receipt || retry) return
    const form = event.currentTarget
    const data = new FormData(form)
    const currentPassword = data.get('currentPassword')
    if (!currentPassword || data.get('confirm') !== 'yes') return
    const controller = new AbortController()
    pending.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    setSending(true)
    setError('')
    form.reset()
    try {
      const result = await apiFetch<Result>(endpoint, {
        method: 'POST', cache: 'no-store', signal: controller.signal,
        body: JSON.stringify({ currentPassword, confirm: true, expectedUserId: userId }),
      })
      if (!result.request?.id) throw new Error('Missing receipt')
      setReceipt(result.request)
    } catch (e) {
      setError(failure(e, true))
      setRetry(!(e instanceof ApiError && (e.status === 400 || e.status === 429)))
    } finally {
      window.clearTimeout(timeout)
      setSending(false)
      pending.current = null
    }
  }

  if (checking) return <p role="status">Checking request status…</p>
  if (receipt) return <section className="deletion-receipt" role="status" data-deletion-receipt>
    <h2>Deletion requested</h2>
    <p>We received your request for <strong>{username}</strong>. Your account is still active while we review it.</p>
    <p>We aim to complete requests within 30 days. Keep this reference for your records.</p>
    <time dateTime={receipt.createdAt}>{new Date(receipt.createdAt).toLocaleDateString('en-US', { dateStyle: 'long' })}</time>
    <code>{receipt.id}</code>
  </section>

  return <div className="deletion-request">
    <DeletionDetails />
    {error && <p role="alert">{error}</p>}
    {retry ? <button type="button" className="ac-btn ac-btn--secondary" onClick={() => setAttempt(n => n + 1)}>Check status</button>
      : <form onSubmit={request} data-deletion-form>
        <label>Current password for <strong>{username}</strong>
          <input type="password" name="currentPassword" className="ac-input" required autoComplete="current-password" disabled={sending} />
        </label>
        <label className="deletion-confirm">
          <input type="checkbox" name="confirm" value="yes" required disabled={sending} />
          <span>I want to permanently delete this account and its associated personal data.</span>
        </label>
        <button className="ac-btn ac-btn--danger-confirm" type="submit" disabled={sending}>
          {sending ? 'Sending…' : 'Request account deletion'}
        </button>
      </form>}
  </div>
}
