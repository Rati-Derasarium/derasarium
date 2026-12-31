import { JokerTables, type NinesPort } from './jokerTables'
import type { JokerPersistence } from './jokerCheckpoint'
import { registerPresence } from './presence'
import type { MatchmakingSocket } from './socketAuth'

// Authentication and session invalidation run before this dispatch. A Joker tab
// must never replace the app's friend-invite or competition fallback socket.
export function registerTransport(
  socket: MatchmakingSocket,
  tables: JokerTables,
  busy: () => boolean,
  authority: { register(socket: MatchmakingSocket): void },
): 'joker' | 'main' {
  if (socket.handshake.auth?.purpose === 'joker') {
    tables.register(socket, busy)
    return 'joker'
  }
  registerPresence(socket)
  authority.register(socket)
  return 'main'
}

// Match creation and invites can originate outside the socket registration callback.
const active = new Set<JokerTables>()

export function isAtJokerTable(id: string): boolean {
  for (const tables of active) if (tables.busy(id)) return true
  return false
}

export function createJokerTables(
  coins?: NinesPort,
  store?: JokerPersistence,
  whenListening?: (start: () => void) => void,
) {
  const tables = new JokerTables({ coins, store })
  active.add(tables)
  return {
    tables,
    ready: tables.restore(whenListening),
    close() {
      if (active.delete(tables)) return tables.close()
    },
  }
}
