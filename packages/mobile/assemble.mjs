import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const windows = process.platform === 'win32'
const options = { cwd: 'android', stdio: 'inherit' }
const run = windows
  ? spawnSync('gradlew.bat assembleDebug', { ...options, shell: true })
  : spawnSync('sh', ['./gradlew', 'assembleDebug'], options)
if (run.error) throw run.error
if (run.status !== 0) process.exit(run.status ?? 1)
const output = 'out/Derasarium-staging-debug.apk'
mkdirSync('out', { recursive: true })
copyFileSync('android/app/build/outputs/apk/debug/app-debug.apk', output)
console.log(output, createHash('sha256').update(readFileSync(output)).digest('hex'))
