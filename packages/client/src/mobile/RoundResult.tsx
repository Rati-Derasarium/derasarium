import { useEffect, useRef, type ReactNode } from 'react'
import { TrophyIcon } from '../components/icons'

export default function RoundResult({ title, children, onReplay, onLibrary, replayLabel = 'Play again', showTrophy = true }: {
  title: string
  children: ReactNode
  onReplay: () => void
  onLibrary: () => void
  replayLabel?: string
  showTrophy?: boolean
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <section className="mobile-result" aria-labelledby="mobile-result-title">
      {showTrophy && <span className="mobile-result__icon"><TrophyIcon size={27} /></span>}
      <h2 ref={heading} tabIndex={-1} id="mobile-result-title">{title}</h2>
      {children}
      <div className="mobile-result__actions">
        <button type="button" className="mobile-btn mobile-btn--primary" onClick={onReplay}>{replayLabel}</button>
        <button type="button" className="mobile-btn" onClick={onLibrary}>Back to games</button>
      </div>
    </section>
  )
}
