import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useAuth } from '../auth/AuthContext'

export function useSessionResume(enabled: boolean) {
  const { refreshUser } = useAuth()
  const [checking, setChecking] = useState(false)
  const [connected, setConnected] = useState(navigator.onLine)
  const pending = useRef(false)
  const checkAgain = useRef(false)
  const idle = useRef(enabled)

  useLayoutEffect(() => {
    idle.current = enabled
    return () => { idle.current = false }
  }, [enabled])

  const check = useCallback(async () => {
    if (!idle.current || pending.current || document.visibilityState !== 'visible' || !navigator.onLine) return
    pending.current = true
    // Window focus can precede a click on the old account controls.
    flushSync(() => setChecking(true))
    try {
      // The commit may also apply an interaction that had already started play.
      while (idle.current && navigator.onLine) {
        checkAgain.current = false
        await refreshUser()
        if (!checkAgain.current) break
      }
    } finally {
      pending.current = false
      setChecking(false)
    }
  }, [refreshUser])

  useEffect(() => {
    const disconnect = () => setConnected(false)
    const reconnect = () => {
      setConnected(true)
      if (pending.current) checkAgain.current = true
      else void check()
    }
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    return () => {
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reconnect)
    }
  }, [check])
  useEffect(() => {
    if (!enabled) return
    // A single return can fire both focus and visibilitychange. Coalesce those
    // notifications, but never trust a reply issued before another absence.
    let away = document.visibilityState !== 'visible'
    const leave = () => { away = true }
    const resume = (restored = false) => {
      if (document.visibilityState !== 'visible') { leave(); return }
      if (pending.current && (away || restored)) checkAgain.current = true
      away = false
      void check()
    }
    const refresh = () => resume()
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) resume(true)
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('blur', leave)
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', restore)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', restore)
    }
  }, [check, enabled])
  return { connected, checking, check }
}
