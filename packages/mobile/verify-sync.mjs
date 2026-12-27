import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const assets = readdirSync('dist', { recursive: true }).filter(path => statSync(join('dist', path)).isFile())
const targets = { android: 'android/app/src/main/assets', ios: 'ios/App/App' }
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const platforms = process.argv[2] ? [process.argv[2]] : Object.keys(targets)
for (const platform of platforms) {
  const root = targets[platform]
  const config = json(join(root, 'capacitor.config.json'))
  assert.equal(config.appId, 'com.derasarium.app.staging')
  assert.equal(config.server, undefined)
  const plugins = platform === 'android'
    ? json(join(root, 'capacitor.plugins.json')).map(plugin => plugin.pkg)
    : config.packageClassList
  assert.deepEqual(plugins, [platform === 'android' ? '@capacitor/app' : 'AppPlugin'])
  for (const path of assets) {
    const actual = readFileSync(join(root, 'public', path))
    assert.ok(actual.equals(readFileSync(join('dist', path))), platform + ' has stale asset ' + path)
  }
  console.log(platform, 'sync:', assets.length + 3, 'passed, 0 failed')
}
