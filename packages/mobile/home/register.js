if ('serviceWorker' in navigator && ['staging.derasarium.com', 'localhost', '127.0.0.1'].includes(location.hostname)) {
  navigator.serviceWorker.register('/mobile/sw.js', { scope: '/mobile/', updateViaCache: 'none' })
    .catch(() => console.warn('Offline installation unavailable. Reopen while online to retry.'))
}
