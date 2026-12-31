import { createContext, useContext, useState } from 'react'
import { games, type Game } from './practiceCatalog'

type Preferences = { favorites: Game['id'][]; sound: boolean }
const key = 'derasarium.practice.preferences.v1'
const defaults: Preferences = { favorites: [], sound: true }

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    const favorites = games.map(game => game.id).filter(id =>
      Array.isArray(saved?.favorites) && saved.favorites.includes(id))
    return { favorites, sound: saved?.sound !== false, temporary: false }
  } catch {
    return { ...defaults, temporary: true }
  }
}

export function usePracticePreferences() {
  const [state, setState] = useState(readPreferences)

  function update(next: Preferences, clear = false) {
    const { favorites, sound } = next
    try {
      if (clear) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify({ favorites, sound }))
      setState({ favorites, sound, temporary: false })
    } catch {
      setState({ favorites, sound, temporary: true })
    }
  }

  return {
    ...state,
    clear: () => update(defaults, true),
    toggleSound: () => update({ ...state, sound: !state.sound }),
    toggleFavorite: (id: Game['id']) => update({
      ...state,
      favorites: state.favorites.includes(id)
        ? state.favorites.filter(game => game !== id)
        : [...state.favorites, id],
    }),
  }
}

export type PracticePreferences = ReturnType<typeof usePracticePreferences>
export const PracticeSound = createContext<Pick<PracticePreferences, 'sound' | 'toggleSound'> | null>(null)

export function usePracticeSound() {
  const controls = useContext(PracticeSound)
  if (!controls) throw new Error('Missing practice sound controls')
  return controls
}
