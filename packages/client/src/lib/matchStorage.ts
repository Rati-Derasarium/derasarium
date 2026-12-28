import type { StorageLike } from '../matchmaking/matchRouteState'

// Match and room IDs are navigation hints. The server still checks participants.
// Browsers may deny the storage getter or only reject writes (for example at quota).
export function createMatchStorage(storage: () => StorageLike): StorageLike {
  const pending = new Map<string, string | null>()
  return {
    getItem(key) {
      if (pending.has(key)) return pending.get(key) ?? null
      try { return storage().getItem(key) } catch { return null }
    },
    setItem(key, value) {
      try {
        storage().setItem(key, value)
        pending.delete(key)
      } catch {
        pending.set(key, value)
      }
    },
    removeItem(key) {
      try {
        storage().removeItem(key)
        pending.delete(key)
      } catch {
        // Do not restore an old room if removing the persisted ID failed.
        pending.set(key, null)
      }
    },
  }
}

export const matchStorage = createMatchStorage(() => window.sessionStorage)
