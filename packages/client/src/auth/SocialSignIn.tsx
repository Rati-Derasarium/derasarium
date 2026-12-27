import { fragment } from './socialReturn'
import { useEffect, useEffectEvent, useState } from 'react'
import { useAuth } from './AuthContext'
import { API_URL, apiFetch, ApiError } from '../lib/api'

type Provider = 'google' | 'apple'
export type Enrollment = {
  step: 'link' | 'signup'
  provider: Provider
  email: string
  verificationToken: string
}
type Props = {
  onClose: () => void
  onEnroll: (proof: Enrollment) => void
  onError: (error: string | null) => void
  disabled: boolean
}
const key = 'derasarium.social.verifier'
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
function target() {
  if (location.pathname === '/delete-account') return 'delete'
  if (location.pathname !== '/mobile/online') return 'web'
  if (navigator.userAgent.includes('DerasariumPlayer/6')) return 'native'
  // Earlier app builds have a closed navigation allowlist and no system-browser handoff.
  if (/; wv\)/.test(navigator.userAgent) ||
      (/iPhone|iPad|Macintosh.*Mobile/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent) &&
       !matchMedia('(display-mode: standalone)').matches)) return null
  return 'mobile'
}

export default function SocialSignIn({ onClose, onEnroll, onError, disabled }: Props) {
  const { loading, finishSignIn } = useAuth()
  const [options, setOptions] = useState<{ providers: Provider[]; verifier: string; challenge: string }>()
  const [busy, setBusy] = useState(false)
  const destination = target()

  useEffect(() => {
    if (!destination || !crypto.subtle || location.hostname === 'localhost' || location.hostname === 'www.derasarium.com') return
    const abort = new AbortController()
    async function prepare() {
      const { providers } = await apiFetch<{ providers: Provider[] }>('/api/auth/social/providers', {
        signal: abort.signal, cache: 'no-store',
      })
      const available = (['google', 'apple'] as const).filter(p => providers.includes(p))
      if (!available.length) return
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
      if (!abort.signal.aborted) setOptions({ providers: available, verifier, challenge: base64url(new Uint8Array(bytes)) })
    }
    void prepare().catch(() => { /* Password sign-in remains available. */ })
    return () => abort.abort()
  }, [destination])

  const finish = useEffectEvent(async (ticket: string) => {
    if (busy) return
    try {
      const verifier = sessionStorage.getItem(key)
      sessionStorage.removeItem(key)
      if (ticket === 'cancelled') { onError('Sign-in cancelled. You can try again.'); return }
      if (!verifier || !/^[\w-]{43}$/.test(ticket)) {
        onError('Sign-in could not finish. Please try again.')
        return
      }
      setBusy(true)
      onError(null)
      const result = await finishSignIn({ ticket, verifier })
      if ('user' in result) onClose()
      else onEnroll(result)
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Sign-in could not finish. Please try again.')
    } finally {
      setBusy(false)
    }
  })

  useEffect(() => {
    if (loading) return
    const ticket = fragment.exec(location.hash)?.[1]
    if (ticket && destination !== 'native') {
      history.replaceState(history.state, '', location.pathname + location.search)
      void finish(ticket)
    }
    if (destination !== 'native') return
    const receive = (event: Event) => {
      const value: unknown = (event as CustomEvent).detail
      if (typeof value === 'string') void finish(value)
    }
    window.addEventListener('derasarium:social', receive)
    return () => window.removeEventListener('derasarium:social', receive)
  }, [destination, loading])

  if (busy) return <p role="status">Finishing sign-in…</p>
  if (!options || !destination || disabled || loading) return null
  return <div className="player-auth__providers">
    {options.providers.map(provider => <a key={provider}
      data-provider={provider}
      referrerPolicy="no-referrer"
      href={API_URL + '/api/auth/social/' + provider + '/start?target=' + destination + '&challenge=' + options.challenge}
      onClick={event => {
        try {
          sessionStorage.setItem(key, options.verifier)
          onError(null)
        } catch {
          event.preventDefault()
          onError('Allow temporary browser storage or sign in with your password.')
        }
      }}
    >
      <img src={'/' + provider + '-signin.png'} alt={'Sign in with ' + (provider === 'google' ? 'Google' : 'Apple')} width="180" height="40" />
    </a>)}
    <span>or use your password</span>
  </div>
}
