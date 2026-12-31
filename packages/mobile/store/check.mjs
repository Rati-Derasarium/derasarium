import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { games } from '../../client/src/mobile/practiceCatalog.ts'
import config from '../capacitor.config.ts'
import pkg from '../package.json' with { type: 'json' }
import listing from './listing.en-US.json' with { type: 'json' }
import vercel from '../../client/vercel.json' with { type: 'json' }

let passed = 0
function check(label, condition) {
  assert.ok(condition, label)
  passed++
}

check('Staging workspace only', pkg.private && config.appId === 'com.derasarium.app.staging' && !config.server)
check('Release version', pkg.version === '0.7.0')
check('English store name', listing.locale === 'en-US' && listing.name === config.appName)
for (const [field, max] of Object.entries({ name: 30, appleSubtitle: 30, playShortDescription: 80, description: 4000 })) {
  const value = listing[field]
  check(field, typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max)
}
check('Keyword byte limit', listing.appleKeywords.trim() && Buffer.byteLength(listing.appleKeywords) <= 100)
check('Catalog size', games.length === 14 && new Set(games.map(game => game.id)).size === 14)
for (const game of games) check(game.title, listing.description.includes(game.title))
check('No draft contacts or live addresses in listing', !/@|https?:|derasarium\.com/i.test(JSON.stringify(listing)))
for (const [key, path] of Object.entries({
  privacy: '/privacy', support: '/contact', deletion: '/delete-account', rules: '/rules',
})) {
  check(key, listing.previewPaths[key] === path)
}
for (const path of [listing.previewPaths.deletion, '/mobile/online']) {
  const rule = vercel.headers.find(({ source }) => source === path)
  for (const [name, directive] of [['cache-control', 'no-store'], ['x-robots-tag', 'noindex']]) {
    check(path + ' ' + name, rule?.headers.some(({ key, value }) =>
      key.toLowerCase() === name && value.split(/,\s*/).includes(directive)))
  }
}
const review = readFileSync(new URL('./REVIEW.md', import.meta.url), 'utf8')
const holds = review.match(/^- \[ \] .+/gm) ?? []
check('Review must record outstanding launch requirements for the staging build', holds.length > 0)
console.log('Store preview checks:', passed, 'passed, 0 failed')
console.log('Submission on hold.', holds.length, 'open items in store/REVIEW.md')
