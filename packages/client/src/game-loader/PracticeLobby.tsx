import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRightIcon, CloseIcon, PlayIcon, UsersIcon } from '../components/icons'
import GameArtwork from '../components/GameArtwork'
import './practice-lobby.css'

// The menu supplies the presentation only. Each game owns its choices, clock and saved progress.
const paths = {
  chess: 'M6 20h13M7 17h11c-2-2-2-5-2-7 0-4-3-6-7-7l.5 3L4 11l2.5 2.5L11 11c0 3-2 4-4 6ZM10 8h.2',
  checkers: 'M4 10V7l4 2 4-5 4 5 4-2v3l-2 4H6ZM6 17h12M7 20h10',
  connect: 'M4 9v11h16V9M8 9v11M12 9v11M16 9v11M4 14h16M10 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  settings:
    'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m-6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5',
  puzzle: 'M4 5h6a2.5 2.5 0 1 1 5 0h4v5a2.5 2.5 0 1 1 0 5v5h-5a2.5 2.5 0 1 0-5 0H4v-5a2.5 2.5 0 1 0 0-5Z',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0ZM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 2v5m-4 1h8',
  book: 'M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1Zm0 0v14',
  target: 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 7-7m-3 3V5l3-3v3h3l-3 3Z',
  clock: 'M21 13a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 8v5l3 2M10 2h4',
  rise: 'M3 17l7-7 4 4 7-8m-6 0h6v6',
  bolt: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  grid: 'M4 4h16v16H4ZM4 9h16M4 15h16M9 4v16M15 4v16',
  word: 'M3 17 8 5l5 12M5 13h6m5-6h5m-5 5h5m-5 5h3',
  clue: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
  vault: 'M4 4h16v16H4ZM4 8H2m2 8H2M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-4-4V6m0 12v-2m4-4h2M6 12h2',
  diamond: 'M2 9l5-5h10l5 5-10 12Zm0 0h20M12 4 8 9l4 12 4-12-4-5',
  eye: 'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  infinity: 'M12 12c3-5 4-5 6-5 5 0 5 10 0 10-2 0-3 0-6-5S8 7 6 7c-5 0-5 10 0 10 2 0 3 0 6-5Z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v6l4 2',
  training: 'M2 9l10-5 10 5-10 5ZM6 11v5q6 5 12 0v-5m3-1v6',
  snake: 'M3 17q0 3 3 3h9a3 3 0 1 0 0-6H8a3 3 0 1 1 0-6h5m0-2q5-3 8 2-3 5-8 2ZM17 8h.1',
  prism: 'M4 3h10v5h5v5h-5v5H9V8H4ZM9 8h5v5H9m-5 8h16',
  tile: 'M4 4h7v7H4Zm9 9h7v7h-7ZM4 14v6h6m-6 0 6-6m4-10h6v6m-6 0 6-6',
} as const

type Glyph = keyof typeof paths | 'players'

function PracticeIcon({ name }: { name: Glyph }) {
  if (name === 'players') return <UsersIcon size={19} />
  return (
    <svg
      aria-hidden="true"
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

type LobbyProps = {
  gameId: string
  title: string
  description: ReactNode
  children: ReactNode
  footer?: ReactNode
}

export function PracticeLobby({ gameId, title, description, children, footer }: LobbyProps) {
  const heading = useId()
  const [missing, setMissing] = useState<string>()
  return (
    <section className="practice-lobby" aria-labelledby={heading} data-lobby={gameId}>
      <div className="pl-art" aria-hidden="true">
        {gameId === 'stack-tower' || missing === gameId ? (
          <GameArtwork gameId={gameId} loading="eager" fetchPriority="high" />
        ) : (
          <img
            alt=""
            src={`/practice/${gameId}.webp`}
            fetchPriority="high"
            onError={() => setMissing(gameId)}
          />
        )}
      </div>
      <div className="pl-copy">
        <header className="pl-title">
          <h1 id={heading}>{title}</h1>
          <p>{description}</p>
        </header>
        <div className="pl-modes" role="group" aria-label="Practice modes">
          {children}
        </div>
        {footer && <div className="pl-extras">{footer}</div>}
      </div>
    </section>
  )
}

type Row = { title: string; shortTitle?: string; hint?: ReactNode; meta?: ReactNode; icon: Glyph }

function ModeLabel({ title, shortTitle, hint, meta, icon }: Row) {
  return (
    <>
      <PracticeIcon name={icon} />
      <span className="pl-label">
        <strong className={shortTitle ? 'pl-full' : undefined}>{title}</strong>
        {shortTitle && <strong className="pl-short">{shortTitle}</strong>}
        {hint != null && <span>{hint}</span>}
        {meta != null && <small>{meta}</small>}
      </span>
    </>
  )
}

export function PracticeChoice({
  primary,
  onClick,
  disabled,
  ...row
}: Row & {
  primary?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={primary ? 'pl-choice pl-primary' : 'pl-choice'}
      onClick={onClick}
      disabled={disabled}
    >
      <ModeLabel {...row} />
      {primary ? <PlayIcon size={18} /> : <ChevronRightIcon size={18} />}
    </button>
  )
}

export function PracticeFold({
  compact,
  children,
  ...row
}: Row & { compact?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  return (
    <div className={compact ? 'pl-fold pl-compact' : 'pl-fold'}>
      <button
        type="button"
        className="pl-choice"
        aria-haspopup="dialog"
        title={row.shortTitle && row.title}
        onClick={() => dialog.current?.showModal()}
      >
        <ModeLabel {...row} />
        {!compact && <ChevronRightIcon size={18} />}
      </button>
      <dialog ref={dialog} className="pl-panel" aria-labelledby={heading} onKeyDown={(event) => event.stopPropagation()}>
        <header>
          <h2 id={heading}>{row.title}</h2>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <CloseIcon size={20} />
          </button>
        </header>
        <div className="pl-body" role="region" aria-labelledby={heading} tabIndex={0}>
          {children}
        </div>
      </dialog>
    </div>
  )
}

export function PracticeInvite({ onClick }: { onClick?: () => void }) {
  if (!onClick) return null
  return (
    <button type="button" className="pl-invite" aria-label="Challenge a friend" data-testid="practice-invite-friend-cta" onClick={onClick}>
      <UsersIcon size={17} /> <span className="pl-full">Challenge a friend</span>
      <span className="pl-short">Challenge</span>
    </button>
  )
}
