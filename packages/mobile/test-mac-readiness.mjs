import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const checker = 'Check-Derasarium-Mac.command'
const launcher = 'Build-Derasarium-iOS.command'
const bash = process.env.BASH_PATH ?? (process.platform === 'win32'
  ? 'C:/Program Files/Git/bin/bash.exe'
  : '/bin/bash')

function shellPath(path) {
  return path.replaceAll('\\', '/').replace(/^([A-Za-z]):\//, (_, drive) => `/${drive.toLowerCase()}/`)
}

const stub = `#!/bin/bash
case "\${0##*/}" in
    uname)
        case "$1" in
            -s) printf '%s\\n' "$STUB_SYSTEM" ;;
            -m) printf '%s\\n' "$STUB_CPU" ;;
        esac ;;
    sysctl)
        case "$2" in
            hw.model) printf '%s\\n' "$STUB_MODEL" ;;
            hw.optional.arm64) printf '%s\\n' "$STUB_ARM64" ;;
        esac ;;
    sw_vers) printf '15.7.1\\n' ;;
    xcode-select) printf '%s\\n' "$STUB_XCODE_DIR" ;;
    xcodebuild)
        printf 'private path: /Users/DoNotShare/Downloads\\n' >&2
        if [[ -z "$STUB_XCODE" ]]; then
            printf 'UNEXPECTED: Xcode shim invoked\\n'
            exit 1
        fi
        case "$*" in
            -version) printf 'Xcode %s\\nBuild version 17A1\\n' "$STUB_XCODE" ;;
            '-version -sdk iphonesimulator SDKVersion')
                [[ -n "$STUB_SDK" ]] || exit 1
                printf '%s\\n' "$STUB_SDK" ;;
            *) exit 2 ;;
        esac ;;
    xcrun)
        [[ "$*" == 'simctl list runtimes available' ]] || exit 2
        printf '%s\\n' "$STUB_RUNTIMES" ;;
    node)
        if [[ -z "$STUB_NODE" ]]; then
            printf 'private path: /Users/DoNotShare/.nvm\\n' >&2
            exit 1
        fi
        printf '%s\\n' "$STUB_NODE" ;;
    npm)
        case "$*" in
            --version) printf '%s\\n' "$STUB_NPM" ;;
            'run mobile:ios:preview')
                [[ -f package-lock.json && -f packages/mobile/ios-preflight.sh ]] || exit 3
                printf 'Preview script called from source root\\n'
                exit "$STUB_BUILD_EXIT" ;;
            *) printf 'Unexpected npm operation: %s\\n' "$*"; exit 2 ;;
        esac ;;
    df)
        printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
        printf '/dev/disk1 100000000 1000000 %s 1%% /DoNotShare\\n' "$STUB_DISK" ;;
esac
`

function fixture(t, { xcode = true, dependencies = true } = {}) {
  const temporary = mkdtempSync(join(tmpdir(), 'derasarium-mac-'))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const source = join(temporary, 'source with spaces')
  const mobile = join(source, 'packages', 'mobile')
  const bin = join(temporary, 'stub tools')
  const developer = join(temporary, 'Xcode Test.app', 'Contents', 'Developer')
  mkdirSync(mobile, { recursive: true })
  mkdirSync(bin)
  for (const file of [checker, launcher]) {
    copyFileSync(new URL(file, import.meta.url), join(mobile, file))
  }
  for (const file of ['package.json', 'package-lock.json', 'packages/mobile/ios-preflight.sh']) {
    writeFileSync(join(source, file), '')
  }
  for (const tool of ['uname', 'sysctl', 'sw_vers', 'xcode-select', 'xcodebuild', 'xcrun', 'node', 'npm', 'df']) {
    writeFileSync(join(bin, tool), stub, { mode: 0o755 })
  }
  if (xcode) {
    const xcodeBin = join(developer, 'usr', 'bin')
    mkdirSync(xcodeBin, { recursive: true })
    writeFileSync(join(xcodeBin, 'xcodebuild'), '#!/bin/bash\nexit 2\n', { mode: 0o755 })
  }
  if (dependencies) {
    const modules = join(source, 'node_modules', '.bin')
    mkdirSync(modules, { recursive: true })
    for (const tool of ['tsc', 'vite', 'cap']) {
      writeFileSync(join(modules, tool), '#!/bin/bash\nexit 2\n', { mode: 0o755 })
    }
  }

  const env = {
    ...process.env,
    BASH_ENV: '',
    DEVELOPER_DIR: '',
    STUB_BIN: shellPath(bin),
    STUB_SYSTEM: 'Darwin',
    STUB_CPU: 'x86_64',
    STUB_MODEL: 'MacBookPro16,1',
    STUB_ARM64: '0',
    STUB_XCODE_DIR: shellPath(xcode ? developer : join(temporary, 'CommandLineTools')),
    STUB_XCODE: xcode ? '26.3' : '',
    STUB_SDK: '26.2',
    STUB_RUNTIMES: 'iOS 26.2 (26.2 - 23C1) - com.apple.CoreSimulator.SimRuntime.iOS-26-2',
    STUB_NODE: 'v22.12.0',
    STUB_NPM: '11.21.1',
    STUB_DISK: '31457280',
    STUB_BUILD_EXIT: '0',
  }

  return function run(script = checker, overrides = {}, input = '') {
    const args = script === checker ? ['--no-pause'] : []
    const result = spawnSync(bash, [
      '-c', 'export PATH="$STUB_BIN:/usr/bin:/bin"; exec /bin/bash "$@"',
      'mac-readiness-test', shellPath(join(mobile, script)), ...args,
    ], { cwd: temporary, env: { ...env, ...overrides }, encoding: 'utf8', input, timeout: 15000 })
    assert.ifError(result.error)
    return { status: result.status, output: result.stdout + result.stderr }
  }
}

test('standalone Intel report meets minimum versions and omits paths and raw diagnostics', (t) => {
  const run = fixture(t, { dependencies: false })
  const { status, output } = run()
  assert.equal(status, 0, output)
  assert.match(output, /Mac model: MacBookPro16,1/)
  assert.match(output, /macOS: 15\.7\.1/)
  assert.match(output, /CPU: Intel/)
  assert.match(output, /Xcode \(26\+\): 26\.3/)
  assert.match(output, /iOS Simulator SDK: 26\.2/)
  assert.match(output, /runtimes \(15\.4\+\): 26\.2/)
  assert.match(output, /30 GiB available/)
  assert.match(output, /Build readiness: Toolchain detected/)
  assert.doesNotMatch(output, /DoNotShare|23C1|Build version|source with spaces/)
})

test('Apple silicon under an Intel shell with SDK but no compatible runtime can build', (t) => {
  const run = fixture(t)
  const { status, output } = run(checker, {
    STUB_ARM64: '1',
    STUB_RUNTIMES: 'iOS 15.3 (15.3 - build) - runtime\niOS 26.2 (26.2 - build) - runtime (unavailable, missing)',
    STUB_DISK: '1024000',
  })
  assert.equal(status, 0, output)
  assert.match(output, /CPU: Apple silicon \(arm64\)/)
  assert.match(output, /No available iOS 15\.4 or newer runtime/)
  assert.match(output, /allow about 20 GiB/)
})

test('Command Line Tools, absent Node, and an out-of-range npm fail readiness', (t) => {
  const run = fixture(t, { xcode: false })
  const { status, output } = run(checker, { STUB_NODE: '', STUB_NPM: '12.0.0' })
  assert.equal(status, 1, output)
  assert.match(output, /Select a full Xcode installation/)
  assert.match(output, /Node\.js \(22\.12\.0\+\): Unavailable/)
  assert.match(output, /Build readiness: Needs setup/)
  assert.doesNotMatch(output, /DoNotShare|UNEXPECTED/)
})

test('obsolete Xcode, missing SDK, and either obsolete Node or npm each block a build', (t) => {
  const run = fixture(t)
  for (const overrides of [
    { STUB_XCODE: '16.4' }, { STUB_SDK: '' }, { STUB_NODE: 'v22.11.9' },
    { STUB_NPM: '11.21.0' }, { STUB_NPM: '12.0.0' },
  ]) {
    const { status, output } = run(checker, overrides)
    assert.equal(status, 1, output)
    assert.match(output, /Build readiness: Needs setup/)
  }
})

test('non-Mac hosts get directions without a hardware report', (t) => {
  const { status, output } = fixture(t)(checker, { STUB_SYSTEM: 'Linux' })
  assert.equal(status, 1, output)
  assert.match(output, /Open this checker on the Mac/)
  assert.doesNotMatch(output, /Mac model/)
})

test('launcher asks for deliberate consent and forwards the established command and status', (t) => {
  const run = fixture(t)
  const cancelled = run(launcher)
  assert.equal(cancelled.status, 0, cancelled.output)
  assert.match(cancelled.output, /Build cancelled/)
  assert.doesNotMatch(cancelled.output, /Preview script called/)

  const built = run(launcher, {}, 'y\n')
  assert.equal(built.status, 0, built.output)
  assert.match(built.output, /Preview script called from source root/)
  assert.match(built.output, /verified Simulator ZIP in packages\/mobile\/out/)

  const failed = run(launcher, { STUB_BUILD_EXIT: '7' }, 'y\n')
  assert.equal(failed.status, 7, failed.output)
  assert.doesNotMatch(failed.output, /verified Simulator ZIP/)
})

test('launcher stops for missing project dependencies or an unready toolchain', (t) => {
  const run = fixture(t, { dependencies: false })
  const missing = run(launcher, {}, 'y\n')
  assert.equal(missing.status, 1, missing.output)
  assert.match(missing.output, /Project dependencies are missing/)
  assert.doesNotMatch(missing.output, /Preview script called/)

  const unready = run(launcher, { STUB_SDK: '' }, 'y\n')
  assert.equal(unready.status, 1, unready.output)
  assert.match(unready.output, /Build readiness: Needs setup/)
  assert.doesNotMatch(unready.output, /Preview script called/)
})
