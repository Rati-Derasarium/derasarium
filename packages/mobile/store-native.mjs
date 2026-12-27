import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = fileURLToPath(new URL('.', import.meta.url))
const output = 'out/Derasarium-staging-unsigned.aab'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: mobile, stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

rmSync(join(mobile, output), { force: true })
run(process.execPath, ['verify-native.mjs', 'android'])
run(process.execPath, ['verify-sync.mjs', 'android'])

const android = join(mobile, 'android')
const tasks = [':app:bundleRelease', ':app:exportUnsignedStoreBundle']
if (process.platform === 'win32') {
  run(`gradlew.bat ${tasks.join(' ')}`, [], { cwd: android, shell: true })
} else {
  run('sh', ['./gradlew', ...tasks], { cwd: android })
}

const bundle = readFileSync(join(mobile, output))
console.log(`${output} ${createHash('sha256').update(bundle).digest('hex')}`)
