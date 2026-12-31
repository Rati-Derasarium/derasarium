import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createJokerTables, registerTransport } from '../packages/server/src/matchmaking/jokerRuntime'
import { getOnlineSocket, unregisterPresence } from '../packages/server/src/matchmaking/presence'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'

const userId = 'same-account'
const { tables, close } = createJokerTables()
const registered: MatchmakingSocket[] = []
const authority = {
  register(socket: MatchmakingSocket) {
    registered.push(socket)
  },
}
function connect(auth: Record<string, unknown>) {
  const events = Object.assign(new EventEmitter(), {
    connected: true,
    handshake: { auth },
    data: { userId, username: 'Alice', isGuest: false },
  })
  const socket = events as unknown as MatchmakingSocket
  const role = registerTransport(socket, tables, () => false, authority)
  if (role === 'main') events.on('disconnect', () => unregisterPresence(socket))
  return { events, socket, role }
}
const main = connect({ observeOnly: true })
let invitations = 0
main.events.on('inviteReceived', () => invitations++)
function checkDelivery(expected: number) {
  const target = getOnlineSocket(userId)
  assert.equal(target, main.socket)
  assert.deepEqual(registered, [main.socket])
  target!.emit('inviteReceived', {
    inviteId: String(expected),
    fromUserId: 'friend',
    fromUsername: 'Bob',
    gameId: '2048-blitz',
  })
  assert.equal(invitations, expected)
}
try {
  assert.equal(main.role, 'main')
  assert.equal(main.events.listenerCount('joker:enter'), 0)
  checkDelivery(1)
  console.log('PASS main presence and competition registration')
  const joker = connect({ purpose: 'joker' })
  assert.equal(joker.role, 'joker')
  assert.equal(joker.events.listenerCount('joker:enter'), 1)
  checkDelivery(2)
  console.log('PASS opening Joker preserves invitation and competition routing')
  joker.events.connected = false
  joker.events.emit('disconnect')
  checkDelivery(3)
  console.log('PASS closing Joker preserves invitation and competition routing')
  main.events.emit('disconnect')
  assert.equal(getOnlineSocket(userId), undefined)
  console.log('PASS closing main clears presence')
  console.log('4 passed, 0 failed')
} finally {
  unregisterPresence(main.socket)
  close()
}
