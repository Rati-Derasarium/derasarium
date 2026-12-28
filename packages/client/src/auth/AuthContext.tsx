import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CURRENT_POLICY_VERSIONS, type PublicUser, type SignupAcceptedPolicies } from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'
import { clearSignupGameIntent, readSignupGameIntent } from '../lib/analyticsAttribution'
import { clearCapturedReferralCode, readCapturedReferralCode } from '../lib/referralAttribution'

import type { Enrollment } from './SocialSignIn'

type SignInProof = { ticket: string; verifier: string } | { verificationToken: string; password: string }

const SESSION_SIGNAL = 'derasarium_session_changed'

export type SendRegistrationCodePrecheck = {
  username?: string
  password?: string
  acceptedPolicies?: SignupAcceptedPolicies
  turnstileToken?: string
}

export type SendRegistrationCodeResult = {
  message: string
  email: string
  expiresInSeconds: number
  resendCooldownSeconds: number
  devCode?: string
}

export type VerifyRegistrationCodeResult = {
  verified: boolean
  email: string
  verificationToken: string
  expiresInSeconds: number
}

type AuthContextValue = {
  user: PublicUser | null
  loading: boolean
  sessionUnavailable: boolean
  error: string | null
  clearError: () => void
  sendRegistrationCode: (
    email: string,
    precheck?: SendRegistrationCodePrecheck,
  ) => Promise<SendRegistrationCodeResult>
  verifyRegistrationCode: (email: string, code: string) => Promise<VerifyRegistrationCodeResult>
  signUp: (
    username: string,
    password: string,
    email: string,
    acceptedPolicies?: SignupAcceptedPolicies,
    verificationToken?: string,
    referral?: { code: string; source: 'manual' | 'auto' },
    turnstileToken?: string,
  ) => Promise<{ user: PublicUser; verificationMessage?: string }>
  finishSignIn: (proof: SignInProof) => Promise<{ user: PublicUser } | Enrollment>
  logIn: (username: string, password: string) => Promise<void>
  logOut: () => Promise<void>
  refreshUser: () => Promise<void>
  verifyEmail: (token: string) => Promise<PublicUser>
  resendVerification: (email?: string) => Promise<string>
  forgotPassword: (emailOrUsername: string) => Promise<string>
  resetPassword: (token: string, newPassword: string) => Promise<string>
  changePassword: (currentPassword: string, newPassword: string) => Promise<string>
}

async function sessionRequest<T>(path: string, options: RequestInit = {}) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 12000)
  try {
    return await apiFetch<T>(path, { ...options, signal: controller.signal, cache: 'no-store' })
  } finally {
    window.clearTimeout(timeout)
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

// The standalone player must confirm identity with the server on every launch.
export function AuthProvider({ children, mobileSession = false }: { children: ReactNode; mobileSession?: boolean }) {
  const [sessionUnavailable, setSessionUnavailable] = useState(false)
  const sessionRevision = useRef(0)
  const invalidateSession = useCallback(() => { sessionRevision.current++ }, [])
  const [user, setUser] = useState<PublicUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const updateUser = useCallback((u: PublicUser | null, notify = false) => {
    sessionRevision.current++
    setSessionUnavailable(false)
    setUser(u)
    setLoading(false)
    if (notify) {
      // Only a change signal crosses tabs. Never persist a player profile or balance.
      try { localStorage.setItem(SESSION_SIGNAL, crypto.randomUUID()) } catch { /* Storage may be disabled. */ }
    }
  }, [])

  const refreshUser = useCallback(async () => {
    const revision = ++sessionRevision.current
    try {
      const res = await sessionRequest<{ user: PublicUser }>('/api/auth/me')
      if (revision === sessionRevision.current) updateUser(res.user)
    } catch (e) {
      if (revision !== sessionRevision.current) return
      // A temporary outage must not tear down a reconnecting mobile game.
      if (mobileSession && !(e instanceof ApiError && [401, 403].includes(e.status))) {
        setSessionUnavailable(true)
        setLoading(false)
      } else updateUser(null)
    }
  }, [mobileSession, updateUser])

  useEffect(() => {
    try { localStorage.removeItem('derasarium_auth_user') } catch { /* Old cache is never read. */ }
    void refreshUser()
    function revalidate() {
      setUser(null)
      setLoading(true)
      void refreshUser()
    }
    function changed(event: StorageEvent) {
      // Mobile rechecks on resume only while idle. A notification must not unmount a live duel.
      if (!mobileSession && event.key === SESSION_SIGNAL) revalidate()
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted && !mobileSession) revalidate()
    }
    window.addEventListener('storage', changed)
    window.addEventListener('pageshow', restored)
    return () => {
      invalidateSession()
      window.removeEventListener('storage', changed)
      window.removeEventListener('pageshow', restored)
    }
  }, [mobileSession, refreshUser, invalidateSession])

  function clearError() {
    setError(null)
  }

  async function sendRegistrationCode(
    email: string,
    precheck?: SendRegistrationCodePrecheck,
  ): Promise<SendRegistrationCodeResult> {
    setError(null)
    const payload = {
      email,
      ...(precheck?.username !== undefined ? { username: precheck.username } : {}),
      ...(precheck?.password !== undefined ? { password: precheck.password } : {}),
      ...(precheck?.acceptedPolicies !== undefined ? { acceptedPolicies: precheck.acceptedPolicies } : {}),
      ...(precheck?.turnstileToken ? { 'cf-turnstile-response': precheck.turnstileToken } : {}),
    }
    try {
      return await apiFetch<SendRegistrationCodeResult>('/api/auth/register/send-code', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to send verification code')
      throw e
    }
  }

  async function verifyRegistrationCode(email: string, code: string): Promise<VerifyRegistrationCodeResult> {
    setError(null)
    try {
      return await apiFetch<VerifyRegistrationCodeResult>('/api/auth/register/verify-code', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Verification code failed')
      throw e
    }
  }

  async function signUp(
    username: string,
    password: string,
    email: string,
    acceptedPolicies?: SignupAcceptedPolicies,
    verificationToken?: string,
    referral?: { code: string; source: 'manual' | 'auto' },
    turnstileToken?: string,
  ) {
    setError(null)
    const policies = acceptedPolicies ?? {
      termsVersion: CURRENT_POLICY_VERSIONS.TERMS,
      privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
    }
    const attributedGameId = readSignupGameIntent()
    const trimmedManualRef = referral?.code?.trim() || ''
    const fallbackCapturedRef = !trimmedManualRef ? readCapturedReferralCode() : null
    const effectiveReferralCode = trimmedManualRef || fallbackCapturedRef || ''
    const effectiveReferralSource = trimmedManualRef ? (referral?.source ?? 'manual') : fallbackCapturedRef ? 'auto' : undefined
    try {
      const res = await apiFetch<{ user: PublicUser; verificationMessage?: string }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          email,
          acceptedPolicies: policies,
          verificationToken,
          ...(attributedGameId ? { attributedGameId } : {}),
          ...(effectiveReferralCode ? { referralCode: effectiveReferralCode, referralCodeSource: effectiveReferralSource } : {}),
          ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
        }),
      })
      clearSignupGameIntent()
      clearCapturedReferralCode()
      updateUser(res.user, true)
      return res
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign up failed')
      throw e
    }
  }

  async function finishSignIn(proof: SignInProof) {
    setError(null)
    const path = 'ticket' in proof ? '/api/auth/social/complete' : '/api/auth/social/link'
    const result = await apiFetch<{ user: PublicUser } | Enrollment>(path, {
      method: 'POST', body: JSON.stringify(proof), cache: 'no-store',
    })
    if ('user' in result) updateUser(result.user, true)
    return result
  }

  async function logIn(username: string, password: string) {
    setError(null)
    try {
      const res = await apiFetch<{ user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      })
      updateUser(res.user, true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Log in failed')
      throw e
    }
  }

  async function logOut() {
    await sessionRequest('/api/auth/logout', { method: 'POST' })
    updateUser(null, true)
  }

  async function verifyEmail(token: string): Promise<PublicUser> {
    setError(null)
    try {
      const res = await apiFetch<{ user: PublicUser; message: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token }),
      })
      // An email-verification link does not create a login session.
      await refreshUser()
      return res.user
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Email verification failed')
      throw e
    }
  }

  async function resendVerification(email?: string): Promise<string> {
    setError(null)
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      })
      return res.message
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to resend verification email')
      throw e
    }
  }

  async function forgotPassword(emailOrUsername: string): Promise<string> {
    setError(null)
    try {
      const body = emailOrUsername.includes('@')
        ? { email: emailOrUsername }
        : { username: emailOrUsername }
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      return res.message
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Password reset request failed')
      throw e
    }
  }

  async function resetPassword(token: string, newPassword: string): Promise<string> {
    setError(null)
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      })
      updateUser(null, true)
      return res.message
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Password reset failed')
      throw e
    }
  }

  async function changePassword(currentPassword: string, newPassword: string): Promise<string> {
    setError(null)
    try {
      const res = await apiFetch<{ success: boolean; message: string }>('/api/account/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      return res.message
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Password change failed'
      setError(msg)
      throw e
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionUnavailable,
        error,
        clearError,
        sendRegistrationCode,
        verifyRegistrationCode,
        signUp,
        finishSignIn,
        logIn,
        logOut,
        refreshUser,
        verifyEmail,
        resendVerification,
        forgotPassword,
        resetPassword,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
