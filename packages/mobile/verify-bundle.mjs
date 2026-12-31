import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

const files = readdirSync('dist', { recursive: true }).filter(name => statSync(join('dist', name)).isFile())
const read = path => readFileSync(path, 'utf8')
const markup = read('dist/index.html')
const assets = files.filter(f => /\.(js|css|html)$/.test(f)).map(f => read(join('dist', f))).join('\n')
let passed = 0
function check(label, result) {
  assert.ok(result, label)
  passed++
}

check('offline origin policy', markup.includes("default-src 'self'") && markup.includes("connect-src 'self'"))
check('private entry', markup.includes('noindex'))
check('local scripts', /src="\/assets\/index-[^"]+\.js"/.test(markup) && !/<script[^>]+https?:/.test(markup))
check('no remote services', !/\/api\/|api-staging\.derasarium|challenges\.cloudflare|cloudflareinsights|socket\.io-client/.test(assets))
check('no staff, commercial or account views', !/Command Center|AdminConsolePage|TEST GEL|sandboxGelMinor|staging-mock-commercial|AuthModal/.test(assets))
check('no unrelated web assets', !files.some(f => /stockfish|sitemap|deployment\.json|\.map$|\.env/.test(f)))
check('font notices', files.includes('font-licenses.txt'))
check('bundled 3D scene', files.some(f => /scene-.+\.js$/.test(f)))
const covers = files.filter(file => file.replaceAll('\\', '/').startsWith('covers/'))
check('14 covers', covers.length === 14)
check('Snake temple', files.some(file => file.endsWith('temple.webp')))
check('Heist cases', files.filter(file => file.endsWith('.jpg')).length === 12)
check('no competitive dictionaries', !/tournamentTargets|dailyTargets|solutionPool/.test(assets))
for (const cover of covers) {
  const game = cover.replaceAll('\\', '/').split('/')[1].replace('.webp', '')
  check(game + ' cover', statSync('dist/covers/' + game + '.webp').size > 1000)
  check(game + ' code', assets.includes(game))
}

const id = 'com.derasarium.app.staging'
for (const file of ['capacitor.config.ts', 'android/app/build.gradle', 'ios/App/App.xcodeproj/project.pbxproj']) {
  check(file + ' app id', read(file).includes(id))
}
check('no remote launch', !/\b(server|url|allowNavigation)\s*:/.test(read('capacitor.config.ts')))
check('no cleartext traffic', read('android/app/src/main/AndroidManifest.xml').includes('android:usesCleartextTraffic="false"'))
const icon = PNG.sync.read(readFileSync('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'))
check('opaque 1024px icon', icon.width === 1024 && icon.height === 1024 && icon.colorType === 2)
console.log('Offline bundle:', passed, 'passed, 0 failed')
