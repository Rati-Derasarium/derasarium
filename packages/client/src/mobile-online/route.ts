import { lazy } from 'react'

export const DeleteAccountPage = lazy(() => import('./DeleteAccountPage'))
export const OnlinePlayer = lazy(() => import('./index'))

export function supportsOnlinePlayer(location: Location, api: string) {
  if (location.origin === 'https://staging.derasarium.com') return api === 'https://api-staging.derasarium.com'
  const local = ['localhost', '127.0.0.1']
  return local.includes(location.hostname) && local.includes(new URL(api, location.origin).hostname)
}
