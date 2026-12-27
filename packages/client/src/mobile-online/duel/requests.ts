import {
  validateFriendMatchRules,
  type FriendMatchRules,
  type MatchLookupResponse,
} from '@derasarium/shared'
import { getClientGamePlugin } from '../../games/registry'
import { ApiError, apiFetch } from '../../lib/api'
import { games, type Game } from '../../mobile/catalog'

export class DuelUnavailable extends Error {}

export function casualGame(id: string) {
  const game = games.find(item => item.id === id)
  if (game && getClientGamePlugin(id)?.manifest.modes.includes('casual')) return game
}

function duelKey(userId: string) {
  return 'derasarium_mobile_duel:' + userId
}

export function readDuel(userId: string): string | null {
  try {
    const id = window.localStorage.getItem(duelKey(userId))
    return id && /^[\w-]{1,128}$/.test(id) ? id : null
  } catch {
    return null
  }
}

export function storeDuel(userId: string, matchId: string) {
  try {
    window.localStorage.setItem(duelKey(userId), matchId)
  } catch {
    // Matchmaking can continue when storage is unavailable.
  }
}

export function clearDuel(userId: string) {
  try {
    window.localStorage.removeItem(duelKey(userId))
  } catch {
    // Storage may be unavailable in the browser.
  }
}

export function parseFriendCode(value: string): string | null {
  const input = value.trim()
  if (/^(?:[a-f0-9]{12}|[a-f0-9]{32})$/i.test(input)) return input.toLowerCase()
  try {
    const url = new URL(input)
    if (url.origin !== window.location.origin) return null
    const result = /^\/invite\/([a-f0-9]{12}|[a-f0-9]{32})\/?$/i.exec(url.pathname)
    return result?.[1].toLowerCase() ?? null
  } catch {
    return null
  }
}

export type FriendInvite = {
  code: string
  game: Game
  host: string
  hostOnline: boolean
  rules: FriendMatchRules
}

export async function lookupInvite(code: string, signal: AbortSignal): Promise<FriendInvite> {
  const invite = await apiFetch<{
    valid?: boolean
    gameId?: string
    currency?: string
    stake?: number
    hostUsername?: string
    hostOnline?: boolean
    rules?: unknown
  }>('/api/matches/guest-link/' + encodeURIComponent(code), { signal, cache: 'no-store' })
  const game = invite.valid && invite.gameId ? casualGame(invite.gameId) : undefined
  if (!game) throw new DuelUnavailable('This friend invite is unavailable.')
  if (invite.currency !== 'COINS' || invite.stake !== 0) {
    throw new DuelUnavailable('Only free friend invites can be joined here.')
  }
  const config = validateFriendMatchRules(game.id, invite.rules)
  if (!config.ok) throw new DuelUnavailable('This invite uses unavailable rules.')
  return {
    code,
    game,
    host: invite.hostUsername || 'Your friend',
    hostOnline: invite.hostOnline === true,
    rules: config.rules,
  }
}

export async function lookupMatch(matchId: string, signal: AbortSignal) {
  const { match } = await apiFetch<{ match?: MatchLookupResponse }>(
    '/api/matches/' + encodeURIComponent(matchId), { signal, cache: 'no-store' },
  )
  if (!match || match.matchId !== matchId) throw new DuelUnavailable('This match is unavailable.')
  if (match.status !== 'ACTIVE' && match.status !== 'CREATED') {
    throw new DuelUnavailable('This match has ended.')
  }
  const game = casualGame(match.gameId)
  if (!game || match.currency !== 'COINS' || match.stake !== 0) {
    throw new DuelUnavailable('Only free live duels can be resumed here.')
  }
  return { game, match }
}

export function canRetryDuel(error: unknown) {
  return !(error instanceof DuelUnavailable ||
    (error instanceof ApiError && [400, 401, 403, 404, 410].includes(error.status)))
}
