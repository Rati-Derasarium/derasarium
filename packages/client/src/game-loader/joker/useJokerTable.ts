import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import type { ClientToServerEvents, JokerEnter, JokerMove, JokerView, ServerToClientEvents } from '@derasarium/shared'
import { API_URL } from '../../lib/api'
import { getGuestProof } from '../../lib/guestId'

type Transport = Socket<ServerToClientEvents, ClientToServerEvents>
type Status = 'connecting' | 'ready' | 'offline'
const saved = 'derasarium.joker.seated.v1'

function remember(value: boolean) {
  try {
    if (value) sessionStorage.setItem(saved, '1')
    else sessionStorage.removeItem(saved)
  } catch {
    /* Manual resume is available without session storage. */
  }
}

function seated() {
  try {
    return sessionStorage.getItem(saved) === '1'
  } catch {
    return false
  }
}

export function useJokerTable() {
  const transport = useRef<Transport | null>(null)
  const resume = useRef(seated() || location.hash === '#resume')
  const resuming = useRef(false)
  const [attempt, retry] = useState(0)
  const [view, setView] = useState<JokerView | null>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [quote, setQuote] = useState<{ code: string; fee: number } | null>(null)
  const [until, setUntil] = useState(0)
  const watchdog = useRef<number | undefined>(undefined)
  const wait = useCallback(() => {
    clearTimeout(watchdog.current)
    setPending(true)
    setError('')
    watchdog.current = window.setTimeout(() => {
      setPending(false)
      setError('No reply from the table. Reconnect to check your seat.')
    }, 8000)
  }, [])
  useEffect(() => {
    let current = true
    const socket: Transport = io(API_URL, {
      autoConnect: false,
      withCredentials: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 3500,
      timeout: 8000,
      forceNew: true,
    })
    transport.current = socket
    const release = () => {
      clearTimeout(watchdog.current)
      setPending(false)
    }
    let retryTimer: number | undefined
    const unavailable = () => {
      if (!current) return
      release()
      setStatus('offline')
    }
    socket.on('connect', () => {
      setStatus('ready')
      setError('')
      if (resume.current) {
        wait()
        resuming.current = true
        socket.emit('joker:enter', { kind: 'resume' })
      }
    })
    socket.on('disconnect', (reason) => {
      unavailable()
      if (current && resume.current && reason === 'io server disconnect') {
        retryTimer = window.setTimeout(() => {
          if (current) socket.connect()
        }, 1500)
      }
    })
    socket.on('connect_error', unavailable)
    socket.on('joker:quote', (offer) => {
      release()
      setQuote(offer)
    })
    socket.on('joker:error', (message) => {
      release()
      setError(message)
    })
    socket.on('joker:state', (state) => {
      release()
      setError(!state && resuming.current ? 'No active table to resume.' : '')
      resuming.current = false
      setUntil(Date.now() + (state?.rejoiningMs ?? state?.remainingMs ?? 0))
      // Keep the distinguishing part of guest names visible even on narrow seats.
      setView(
        state && {
          ...state,
          players: state.players.map((p) => ({ ...p, name: p.name.replace(/^Guest_([a-f0-9]{4})$/, '#$1') })),
        },
      )
      resume.current = !!state
      remember(!!state)
      if (state && location.hash) history.replaceState(null, '', location.pathname)
    })
    // The server gives a validated account session precedence over the guest proof.
    void getGuestProof()
      .then((guestTicket) => {
        if (!current) return
        socket.auth = { purpose: 'joker', guestTicket }
        socket.connect()
      })
      .catch(unavailable)
    const timeout = window.setTimeout(() => {
      if (!socket.connected) unavailable()
    }, 10000)
    return () => {
      current = false
      clearTimeout(retryTimer)
      clearTimeout(timeout)
      clearTimeout(watchdog.current)
      socket.removeAllListeners()
      socket.disconnect()
      transport.current = null
    }
  }, [attempt, wait])

  function send(action: JokerEnter | JokerMove | 'leave') {
    const socket = transport.current
    if (!socket?.connected || pending) return
    wait()
    // Do not buffer a decision across reconnects. The new private snapshot is authoritative.
    resuming.current = action !== 'leave' && action.kind === 'resume'
    if (action === 'leave') {
      if (view) socket.emit('joker:leave', { id: view.id })
    } else if (action.kind === 'bid' || action.kind === 'play') socket.emit('joker:move', action)
    else socket.emit('joker:enter', action)
  }
  function reconnect() {
    setStatus('connecting')
    setError('')
    retry((n) => n + 1)
  }
  return { view, until, status, error, pending, send, reconnect, quote, setQuote }
}
