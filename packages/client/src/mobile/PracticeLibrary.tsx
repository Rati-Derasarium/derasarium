import { useRef } from 'react'
import { PlayIcon } from '../components/icons'
import { categories, games, type Category, type Game } from './practiceCatalog'
import type { PracticePreferences } from './preferences'

export type PracticeFilter = Category | 'Favorites'
export type OfflineState = 'preparing' | 'ready' | 'failed' | 'unsupported'

const statusText = {
  preparing: 'Preparing…',
  ready: 'Offline ready',
  failed: 'Setup failed',
  unsupported: 'Online only',
}

function Star({ selected = false }: { selected?: boolean }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill={selected ? 'currentColor' : 'none'}
    stroke="currentColor" strokeLinejoin="round" strokeWidth="1.8" aria-hidden="true">
    <path d="m12 2.8 2.92 5.88 6.5.95-4.72 4.6 1.12 6.47L12 17.65 6.18 20.7l1.12-6.47-4.72-4.6 6.5-.95Z" />
  </svg>
}

export function LibraryTools({ state, openSettings }: { state: OfflineState; openSettings: (trigger: HTMLButtonElement) => void }) {
  return <div className="mobile-library-tools">
    <span className="mobile-offline" data-offline-state={state} role="status"><span aria-hidden="true" />{statusText[state]}</span>
    <button type="button" className="practice-settings" aria-label="Practice settings" aria-haspopup="dialog"
      onClick={event => openSettings(event.currentTarget)}>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M3 7h3m5 0h10M3 17h10m5 0h3" />
        <circle cx="8.5" cy="7" r="2.5" /><circle cx="15.5" cy="17" r="2.5" />
      </svg>
    </button>
  </div>
}

type LibraryProps = {
  filter: PracticeFilter
  select: (filter: PracticeFilter) => void
  settings: PracticePreferences
  play: (game: Game) => void
}

export function PracticeGames({ filter, select, settings, play }: LibraryProps) {
  const favorites = filter === 'Favorites'
  const favoritesButton = useRef<HTMLButtonElement>(null)
  const visible = games.filter(game => favorites ? settings.favorites.includes(game.id)
    : filter === 'All' || filter === game.category)
  return <>
    <div className="practice-heading">
      <h1>Practice <span>{visible.length}</span></h1>
      <button className="practice-favorites" type="button" aria-pressed={favorites}
        ref={favoritesButton} onClick={() => select(favorites ? 'All' : 'Favorites')}>
        <Star selected={favorites} /> Favorites
      </button>
    </div>
    <div role="group" aria-label="Filter games" className="mobile-filters">
      {categories.map(name => (
        <button key={name} type="button" aria-pressed={filter === name} onClick={() => select(name)}>
          {name}
        </button>
      ))}
    </div>
    {favorites && !visible.length && <section className="practice-empty">
      <Star />
      <h2>No favorites yet</h2>
      <p>Tap the star on a game to keep it here.</p>
      <button type="button" className="mobile-btn mobile-btn--primary" onClick={() => {
        select('All')
        favoritesButton.current?.focus()
      }}>Browse games</button>
    </section>}
    <div className="mobile-library__cards">
      {visible.map(item => {
        const saved = settings.favorites.includes(item.id)
        return <div className="practice-tile" key={item.id}>
          <button type="button" className="mobile-card" data-game-id={item.id}
            aria-label={`Play ${item.title}`} onClick={() => play(item)}>
            <img className="mobile-card__cover" src={`/covers/${item.id}.webp`} alt="" />
            <span className="mobile-card__body">
              <strong>{item.title}</strong>
              <span className="mobile-card__play"><PlayIcon size={14} /></span>
            </span>
          </button>
          <button className="practice-star" data-favorite={item.id} type="button" aria-pressed={saved}
            aria-label={`Favorite ${item.title}`} onClick={() => {
              if (favorites) favoritesButton.current?.focus()
              settings.toggleFavorite(item.id)
            }}>
            <Star selected={saved} />
          </button>
        </div>
      })}
    </div>
  </>
}
