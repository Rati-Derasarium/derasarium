import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import { usePracticeSound } from '../preferences'

export type ArcadeRunProps = {
  seed: number
  paused: boolean
  onFinish: () => void
  onReplay: () => void
  onLibrary: () => void
}

export type Direction = 'up' | 'left' | 'down' | 'right'

export const directions = ['up', 'left', 'down', 'right'] as const

export const directionKeys: Record<string, Direction> = {
  ArrowUp: 'up', ArrowLeft: 'left', ArrowDown: 'down', ArrowRight: 'right',
}

const TICK_SECONDS = 1 / 60

export function useFrame(running: boolean, advance: (seconds: number) => void) {
  const latest = useRef(advance)
  useLayoutEffect(() => { latest.current = advance }, [advance])
  useLayoutEffect(() => {
    if (!running) return
    let active = true
    let previous = performance.now()
    let frame = requestAnimationFrame(tick)

    function tick(now: number) {
      const seconds = Math.min(0.1, Math.max(0, (now - previous) / 1000))
      previous = now
      latest.current(seconds)
      if (active) frame = requestAnimationFrame(tick)
    }
    return () => {
      active = false
      cancelAnimationFrame(frame)
    }
  }, [running])
}

export function useTicks(running: boolean, update: () => void, paint?: (alpha: number) => void) {
  const remainder = useRef(0)
  useFrame(running, (seconds) => {
    remainder.current += seconds
    while (remainder.current >= TICK_SECONDS) {
      remainder.current -= TICK_SECONDS
      update()
    }
    paint?.(remainder.current / TICK_SECONDS)
  })
}

export function useArcadeKeys(active: boolean, onKey: (key: string, repeat: boolean) => boolean) {
  const latest = useRef(onKey)
  useLayoutEffect(() => { latest.current = onKey }, [onKey])
  useLayoutEffect(() => {
    if (!active) return
    function keyDown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) return
      if ((event.key === ' ' || event.key === 'Enter') && event.target instanceof HTMLElement && event.target.closest('button, a')) return
      if (latest.current(event.key, event.repeat)) event.preventDefault()
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [active])
}

export function useSwipe(active: boolean, move: (direction: Direction) => void) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  useLayoutEffect(() => { if (!active) start.current = null }, [active])
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!active || !event.isPrimary || event.button !== 0) return
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const point = start.current
    if (point?.id !== event.pointerId) return
    start.current = null
    const x = event.clientX - point.x
    const y = event.clientY - point.y
    if (!active || Math.max(Math.abs(x), Math.abs(y)) < 18) return
    move(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up'))
  }
  return { onPointerDown, onPointerUp, onPointerCancel: () => { start.current = null } }
}

export function useSound<T>(
  stopped: boolean,
  create: () => T,
  dispose: (audio: T) => void,
) {
  const { sound: enabled, toggleSound } = usePracticeSound()
  const audio = useRef<T | null>(null)
  const release = useRef(dispose)
  useLayoutEffect(() => { release.current = dispose }, [dispose])
  useLayoutEffect(() => {
    if (stopped || !enabled) return
    return () => {
      if (audio.current) release.current(audio.current)
      audio.current = null
    }
  }, [enabled, stopped])
  return {
    audio,
    unlock: () => {
      if (!stopped && enabled) audio.current ??= create()
      return audio.current
    },
    enabled,
    toggle: toggleSound,
  }
}

export function formatClock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
