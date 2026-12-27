import { TowerAudio } from '@derasarium/games/stack-tower/audio'
import { TowerRun } from '@derasarium/games/stack-tower/rules'
import type { TowerScene } from '@derasarium/games/stack-tower/scene'
import { useLayoutEffect, useRef, useState } from 'react'
import RoundResult from './RoundResult'

const TICK_MS = 1000 / 60
const DROP_COOLDOWN_TICKS = 9

export default function OfflineTower({ seed, paused, sound, onToggleSound, onFinish, onReplay, onLibrary }: {
  seed: number
  paused: boolean
  sound: boolean
  onToggleSound: () => void
  onFinish: () => void
  onReplay: () => void
  onLibrary: () => void
}) {
  const [run] = useState(() => new TowerRun(seed))
  const [score, setScore] = useState(() => run.snapshot())
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<TowerScene | null>(null)
  const audio = useRef<TowerAudio | null>(null)
  const tickDebt = useRef(0)
  const lastDrop = useRef(-DROP_COOLDOWN_TICKS)

  useLayoutEffect(() => {
    const element = host.current!
    let cancelled = false
    let renderer: TowerScene | undefined
    void import('@derasarium/games/stack-tower/scene').then(({ TowerScene }) => {
      if (cancelled) return
      renderer = new TowerScene(element)
      const fallback = element.querySelector('canvas')?.getContext('2d')
      if (!fallback) throw new Error('Canvas rendering is unavailable')
      renderer.draw(run.snapshot(), true, 0, 0)
      scene.current = renderer
      setStatus('ready')
    }).catch(() => {
      if (cancelled) return
      renderer?.dispose()
      renderer = undefined
      setStatus('error')
      onFinish()
    })

    return () => {
      cancelled = true
      renderer?.dispose()
      scene.current = null
    }
  }, [onFinish, run])

  useLayoutEffect(() => {
    if (status !== 'ready' || paused || score.over) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let previous = performance.now()
    let frame = requestAnimationFrame(draw)

    function draw(now: number) {
      // Advance only foreground frames. A missed frame should not make the block jump.
      tickDebt.current += Math.min(100, Math.max(0, now - previous))
      previous = now
      while (tickDebt.current >= TICK_MS) {
        run.step()
        tickDebt.current -= TICK_MS
      }
      try {
        scene.current?.draw(run.snapshot(), media.matches, 0, 0)
      } catch {
        setStatus('error')
        onFinish()
        return
      }
      frame = requestAnimationFrame(draw)
    }
    return () => cancelAnimationFrame(frame)
  }, [onFinish, paused, run, score.over, status])

  useLayoutEffect(() => {
    if (!sound || paused || score.over || status !== 'ready') return
    return () => {
      audio.current?.dispose()
      audio.current = null
    }
  }, [sound, paused, score.over, status])

  function drop() {
    if (status !== 'ready' || paused || run.over) return
    const { tick } = run.snapshot()
    if (tick - lastDrop.current < DROP_COOLDOWN_TICKS || !run.placeAt(tick)) return
    lastDrop.current = tick
    const next = run.snapshot()
    setScore(next)
    if (sound && !next.over) {
      try {
        const effects = audio.current ?? new TowerAudio()
        audio.current = effects
        effects.volume(0, 0.75)
        effects.unlock()
        effects.place(next)
      } catch {
        // Gameplay continues on devices without usable Web Audio.
      }
    }
    if (next.over) onFinish()
  }

  const height = score.blocks.at(-1)?.level ?? 0
  const last = score.last
  const feedback = last?.grade === 'perfect'
    ? `Perfect ×${score.streak} · +${last.points}`
    : last ? `+${last.points} points` : ''

  return (
    <section className="mobile-tower" aria-label="Stack Tower">
      <div className="mobile-tower__stage" hidden={status === 'error' || score.over}>
        <div className="mobile-tower__visual" ref={host} onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0) drop()
        }} />
        <dl className="mobile-tower__stats">
          <div><dt>Floors</dt><dd>{height}</dd></div>
          <div><dt>Score</dt><dd>{score.score.toLocaleString('en-US')}</dd></div>
        </dl>
        {status === 'loading' && <p className="mobile-tower__loading" role="status">Loading Stack Tower…</p>}
        <p className="mobile-tower__feedback" role="status">{feedback}</p>
      </div>
      {status === 'error' ? (
        <RoundResult title="Stack Tower couldn’t load" showTrophy={false} onReplay={onReplay} onLibrary={onLibrary} replayLabel="Try again">
          <p role="alert">Graphics are unavailable on this device right now.</p>
        </RoundResult>
      ) : score.over ? (
        <RoundResult title="Run complete" onReplay={onReplay} onLibrary={onLibrary}>
          <p>{last?.early ? 'That drop was too early.' : 'That drop was too late.'}</p>
          <dl className="mobile-result__stats">
            <div><dt>Floors</dt><dd>{height}</dd></div>
            <div><dt>Score</dt><dd>{score.score.toLocaleString('en-US')}</dd></div>
            <div><dt>Best streak</dt><dd>{score.best}</dd></div>
          </dl>
        </RoundResult>
      ) : (
        <div className="mobile-tower__controls">
          <p>Drop when the block lines up with the floor below.</p>
          <button type="button" data-mobile-drop className="mobile-btn mobile-btn--primary mobile-tower__drop" disabled={paused || status !== 'ready'} onClick={drop}>Drop block</button>
          <button type="button" className="mobile-btn mobile-tower__sound" aria-pressed={sound} onClick={onToggleSound}>Sound {sound ? 'on' : 'off'}</button>
        </div>
      )}
    </section>
  )
}
