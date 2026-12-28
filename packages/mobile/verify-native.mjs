import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const capacitor = createRequire(require.resolve('@capacitor/cli/package.json'))
const { parseStringPromise } = capacitor('xml2js')
const { parse: plist } = capacitor('plist')
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const appId = 'com.derasarium.app.staging'
const checks = { android: [], ios: [] }

function android(label, check) { checks.android.push({ label, check }) }
function ios(label, check) { checks.ios.push({ label, check }) }

const androidGradle = () => read('android/app/build.gradle')
const variables = () => read('android/variables.gradle')
const xcodeProject = () => read('ios/App/App.xcodeproj/project.pbxproj')
const appManifest = async () => (await parseStringPromise(read('android/app/src/main/AndroidManifest.xml'))).manifest

android('Staging application ID and namespace', () => {
  assert.match(androidGradle(), /^\s*applicationId "com\.derasarium\.app\.staging"$/m)
  assert.match(androidGradle(), /^\s*namespace = "com\.derasarium\.app\.staging"$/m)
})
android('Release version and build number', () => {
  assert.match(androidGradle(), /^\s*versionName "0\.7\.0"$/m)
  assert.match(androidGradle(), /^\s*versionCode 7$/m)
})
android('Android SDK versions', () => {
  assert.match(variables(), /^\s*minSdkVersion = 24$/m)
  assert.match(variables(), /^\s*compileSdkVersion = 36$/m)
  assert.match(variables(), /^\s*targetSdkVersion = 36$/m)
})
android('Unsigned, non-debuggable release', () => {
  const release = androidGradle().match(/^\s*release \{([^}]+)}/m)?.[1] ?? ''
  assert.match(release, /^\s*debuggable false$/m)
  assert.match(release, /^\s*signingConfig null$/m)
  assert.doesNotMatch(androidGradle(), /\b(?:storeFile|storePassword|keyAlias|keyPassword)\b/)
})
android('Manifest blocks cleartext and backup', async () => {
  const [app] = (await appManifest()).application
  assert.equal(app.$['android:usesCleartextTraffic'], 'false')
  assert.equal(app.$['android:allowBackup'], 'false')
  assert.equal(app.$['android:fullBackupContent'], 'false')
})
android('Cloud backup and device transfers exclude every storage domain', async () => {
  const [app] = (await appManifest()).application
  assert.equal(app.$['android:dataExtractionRules'], '@xml/data_extraction_rules')
  const xml = await parseStringPromise(read('android/app/src/main/res/xml/data_extraction_rules.xml'))
  const rules = xml['data-extraction-rules']
  const domains = ['root', 'file', 'database', 'sharedpref', 'external',
    'device_root', 'device_file', 'device_database', 'device_sharedpref']
  assert.deepEqual(Object.keys(rules).sort(), ['cloud-backup', 'device-transfer'])
  for (const section of ['cloud-backup', 'device-transfer']) {
    assert.equal(rules[section].length, 1)
    const [scope] = rules[section]
    assert.equal(scope.include, undefined)
    assert.deepEqual(scope.exclude.map(({ $ }) => $.domain).sort(), [...domains].sort())
    assert.ok(scope.exclude.every(({ $ }) => $.path === '.'))
  }
})
android('Adaptive icons include a themed foreground', async () => {
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    const xml = await parseStringPromise(read('android/app/src/main/res/mipmap-anydpi-v26/' + name + '.xml'))
    assert.equal(xml['adaptive-icon'].monochrome?.[0].$['android:drawable'], '@mipmap/ic_launcher_foreground')
  }
})
android('Online activity is internal', async () => {
  const [app] = (await appManifest()).application
  const online = app.activity.find(({ $ }) => $['android:name'] === '.OnlinePlayerActivity')
  assert.equal(online?.$['android:exported'], 'false')
})

function xcodeSetting(key, expected, occurrences) {
  const actual = [...xcodeProject().matchAll(new RegExp(`^\\s*${key} = ([^;]+);$`, 'gm'))].map(match => match[1])
  assert.deepEqual(actual, Array(occurrences).fill(expected), key)
}

ios('Staging bundle ID in both configurations', () => xcodeSetting('PRODUCT_BUNDLE_IDENTIFIER', appId, 2))
ios('Marketing version and build number', () => {
  xcodeSetting('MARKETING_VERSION', '0.7.0', 2)
  xcodeSetting('CURRENT_PROJECT_VERSION', '7', 2)
})
ios('iOS 15.4 deployment target', () => xcodeSetting('IPHONEOS_DEPLOYMENT_TARGET', '15.4', 4))
ios('No specific team, certificate or provisioning profile', () => {
  const project = xcodeProject().replaceAll(/^\s*CODE_SIGN_IDENTITY = "iPhone Developer";$/gm, '')
  const signing = /\b(?:DEVELOPMENT_TEAM|CODE_SIGN_IDENTITY|PROVISIONING_PROFILE(?:_SPECIFIER)?)(?:\[[^\]]+\])?"?\s*=/
  assert.ok(!signing.test(project), 'unexpected team, certificate or provisioning setting')
})
ios('Bundle metadata resolves from Xcode settings', () => {
  const info = plist(read('ios/App/App/Info.plist'))
  assert.equal(info.CFBundleIdentifier, '$(PRODUCT_BUNDLE_IDENTIFIER)')
  assert.equal(info.CFBundleShortVersionString, '$(MARKETING_VERSION)')
  assert.equal(info.CFBundleVersion, '$(CURRENT_PROJECT_VERSION)')
  assert.equal(info.NSAppTransportSecurity?.NSAllowsArbitraryLoads, undefined)
  assert.equal(info.NSAppTransportSecurity?.NSAllowsArbitraryLoadsInWebContent, undefined)
})
ios('Privacy manifest is an App target resource', () => {
  const project = xcodeProject()
  const resources = project.match(/\/\* Begin PBXResourcesBuildPhase section \*\/([\s\S]*?)\/\* End PBXResourcesBuildPhase section \*\//)?.[1]
  const resourceId = resources?.match(/([A-F0-9]{24}) \/\* PrivacyInfo\.xcprivacy in Resources \*\//)?.[1]
  assert.ok(resourceId, 'missing resource entry')
  const fileId = project.match(new RegExp(`^\\s*${resourceId} .*isa = PBXBuildFile; fileRef = ([A-F0-9]{24})`, 'm'))?.[1]
  assert.ok(fileId, 'missing build file reference')
  assert.match(project, new RegExp(`^\\s*${fileId} .*isa = PBXFileReference; .*path = PrivacyInfo\\.xcprivacy;`, 'm'))
  const manifest = plist(read('ios/App/App/PrivacyInfo.xcprivacy'))
  assert.ok(Array.isArray(manifest.NSPrivacyAccessedAPITypes), 'missing required-reason API array')
})
ios('Capacitor and Cordova use the pinned local SPM configuration', () => {
  const swift = read('ios/App/CapApp-SPM/Package.swift')
  const version = JSON.parse(read('package.json')).dependencies['@capacitor/ios']
  assert.ok(swift.includes(`.package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "${version}")`))
  assert.ok(swift.includes('.product(name: "Capacitor", package: "capacitor-swift-pm")'))
  assert.ok(swift.includes('.product(name: "Cordova", package: "capacitor-swift-pm")'))
  assert.ok(swift.includes('.product(name: "CapacitorApp", package: "CapacitorApp")'))
})

const platforms = process.argv.slice(2)
if (platforms.length === 0) platforms.push('android', 'ios')
if (platforms.length > 2 || new Set(platforms).size !== platforms.length || !platforms.every(platform => Object.hasOwn(checks, platform))) {
  console.error('Usage: node verify-native.mjs [android] [ios]')
  process.exit(1)
}

let passed = 0
let failed = 0
for (const platform of platforms) {
  for (const { label, check } of checks[platform]) {
    try {
      await check()
      passed++
    } catch (error) {
      console.error(`${platform} ${label}: ${error.message}`)
      failed++
    }
  }
}
console.log(`Native store contract (${platforms.join(', ')}): ${passed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
