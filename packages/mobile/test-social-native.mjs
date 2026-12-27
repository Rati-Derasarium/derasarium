import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const java = 'android/app/src/main/java/com/derasarium/app/staging/'
const android = read(java + 'OnlinePlayerActivity.java')
const androidReturn = read(java + 'SocialReturnActivity.java')
const ios = read('ios/App/App/SceneDelegate.swift')
const manifest = read('android/app/src/main/AndroidManifest.xml')
const origin = 'https://staging.derasarium.com'
const path = '/mobile/online'
const token = 'AbCdEF-_0987654321'.repeat(3).slice(0, 43)
const start = 'https://api-staging.derasarium.com/api/auth/social/google/start?target=native&challenge=' + token
const callback = 'derasarium-staging://signin/return?ticket='

function fullMatch(pattern) {
  return new RegExp('^(?:' + pattern + ')(?![\\s\\S])')
}

function capture(source, pattern) {
  const value = source.match(pattern)?.[1]
  assert.ok(value, 'Missing native declaration: ' + pattern)
  return value
}

const androidStartPattern = fullMatch(capture(android, /SOCIAL_START_URL = Pattern\.compile\(\s*"([^"]+)"/))
const androidReturnPattern = fullMatch(capture(androidReturn, /RETURN_URL = Pattern\.compile\(\s*"([^"]+)"/))
const iosStartPattern = fullMatch(capture(ios, /socialStartPattern\s*=\s*#"\\A(.*)\\z"#/))
const iosTicketPattern = fullMatch(capture(ios, /socialTicketPattern\s*=\s*#"\\A(.*)\\z"#/))
const iosScheme = capture(ios, /socialReturnScheme = "([^"]+)"/)
const iosReturnPrefix = capture(ios, /socialReturnPrefix = "\\\(socialReturnScheme\)([^"]+)"/)
const iosAcceptsReturn = url => {
  const prefix = iosScheme + iosReturnPrefix
  return url.startsWith(prefix) && iosTicketPattern.test(url.slice(prefix.length))
}

const startCases = [
  ['Google', start, true],
  ['Apple', start.replace('/google/', '/apple/'), true],
  ['unknown provider', start.replace('/google/', '/github/'), false],
  ['HTTP', start.replace('https:', 'http:'), false],
  ['different host', start.replace('api-staging', 'staging'), false],
  ['host with suffix', start.replace('.com/', '.com.example/'), false],
  ['port', start.replace('.com/', '.com:443/'), false],
  ['credentials', start.replace('://', '://foo@'), false],
  ['encoded path', start.replace('/start?', '/%73tart?'), false],
  ['path case variant', start.replace('/start?', '/START?'), false],
  ['trailing slash', start.replace('/start?', '/start/?'), false],
  ['encoded challenge', start.replace(token, '%41' + token.slice(1)), false],
  ['wrong target', start.replace('native', 'web'), false],
  ['swapped query order', start.replace('target=native&challenge=' + token, 'challenge=' + token + '&target=native'), false],
  ['duplicate parameter', start + '&target=native', false],
  ['fragment', start + '#fragment', false],
  ['short challenge', start.slice(0, -1), false],
  ['long challenge', start + 'x', false],
  ['padded challenge', start + '=', false],
  ['control character', start + '\n', false],
]

const returnCases = [
  ['ticket', callback + token, true],
  ['cancelled', callback + 'cancelled', true],
  ['failed', callback + 'failed', true],
  ['wrong scheme', callback.replace('derasarium-staging', 'https') + token, false],
  ['wrong host', callback.replace('signin', 'signin.example') + token, false],
  ['credentials', callback.replace('://', '://foo@') + token, false],
  ['port', callback.replace('signin', 'signin:443') + token, false],
  ['wrong path', callback.replace('/return', '/finish') + token, false],
  ['encoded path', callback.replace('/return', '/%72eturn') + token, false],
  ['encoded ticket', callback + '%41' + token.slice(1), false],
  ['short ticket', callback + token.slice(1), false],
  ['long ticket', callback + token + 'x', false],
  ['empty ticket', callback, false],
  ['padded ticket', callback + token + '=', false],
  ['duplicate ticket', callback + token + '&ticket=failed', false],
  ['credential parameter', callback + token + '&session=unexpected', false],
  ['fragment', callback + token + '#fragment', false],
  ['event injection', callback + "');alert(1);//", false],
  ['control character', callback + token + '\n', false],
]

for (const [label, url, accepted] of startCases) {
  test('Authorization start · ' + label, () => {
    assert.equal(androidStartPattern.test(url), accepted, 'Android')
    assert.equal(iosStartPattern.test(url), accepted, 'iOS')
  })
}
for (const [label, url, accepted] of returnCases) {
  test('Authorization return · ' + label, () => {
    assert.equal(androidReturnPattern.test(url), accepted, 'Android')
    assert.equal(iosAcceptsReturn(url), accepted, 'iOS')
  })
}

test('Only the Android online WebView and iOS online configuration advertise the player version', () => {
  assert.match(android, /settings\.setUserAgentString\(settings\.getUserAgentString\(\) \+ " DerasariumPlayer\/6"\)/)
  const iosPlayer = ios.indexOf('private final class OnlinePlayerViewController')
  assert.doesNotMatch(ios.slice(0, iosPlayer), /DerasariumPlayer\/6/)
  assert.match(ios.slice(iosPlayer), /config\.applicationNameForUserAgent = "DerasariumPlayer\/6"/)
  assert.doesNotMatch(read(java + 'MainActivity.java'), /DerasariumPlayer\/6/)
})

test('The Android manifest exposes only the narrowly scoped authorization callback alongside the launcher', () => {
  const activities = [...manifest.matchAll(/<activity\b[^>]*?(?:\/>|>[\s\S]*?<\/activity>)/g)].map(match => match[0])
  const player = activities.find(activity => activity.includes('android:name=".OnlinePlayerActivity"'))
  const receiver = activities.find(activity => activity.includes('android:name=".SocialReturnActivity"'))
  assert.match(player, /android:exported="false"/)
  assert.doesNotMatch(player, /intent-filter/)
  assert.match(receiver, /android:exported="true"/)
  assert.match(receiver, /android:noHistory="true"/)
  assert.match(receiver, /android.intent.action.VIEW/)
  assert.match(receiver, /android.intent.category.BROWSABLE/)
  assert.deepEqual([...receiver.matchAll(/<data\b[^>]*\/>/g)].map(match => match[0]), [
    '<data android:scheme="derasarium-staging" android:host="signin" android:path="/return" />',
  ])
  assert.equal(activities.filter(activity => activity.includes('android:exported="true"')).length, 2)
})

test('Android requires a main-frame GET and user gesture and blocks redirects and embedded starts', () => {
  assert.match(android, /if \(isSocialStart\(url\)\) \{\s*if \(request\.isForMainFrame\(\) && "GET"\.equals\(request\.getMethod\(\)\) && request\.hasGesture\(\)\s*&& !request\.isRedirect\(\) && SOCIAL_START_URL\.matcher\(url\.toString\(\)\)\.matches\(\)\) \{\s*startSocialSignIn\(view, url\);\s*}\s*return true;/)
  assert.match(android, /isSocialStart\(request\.getUrl\(\)\)\) return forbiddenNavigation\(\)/)
  assert.match(android, /new Intent\(Intent\.ACTION_VIEW, url\)/)
  assert.match(android, /addCategory\(Intent\.CATEGORY_APP_BROWSER\)/)
  assert.match(android, /if \(!"true"\.equals\(confirmed\)\) \{\s*clearSocialAttempt\(\);\s*return;/)
  assert.doesNotMatch(android, /addJavascriptInterface\(/)
})

test('iOS requires a main-frame source and target, a linked GET and an external authentication session', () => {
  assert.match(ios, /if let url, Self\.isSocialStart\(url\) \{\s*decisionHandler\(\.cancel\)\s*if target\.isMainFrame, action\.navigationType == \.linkActivated, action\.sourceFrame\.isMainFrame,\s*Self\.trustedPath\(action\.sourceFrame\.request\.url\) == Self\.onlinePath,\s*action\.request\.httpMethod == "GET",\s*url\.absoluteString\.range/)
  assert.match(ios, /forMainFrameOnly: true/)
  assert.match(ios, /ASWebAuthenticationSession\(url: url, callbackURLScheme: Self\.socialReturnScheme\)/)
  assert.doesNotMatch(ios, /addScriptMessageHandler|add\(.*name:/)
})

test('Android callbacks require the pending trusted player and consume the attempt without forwarding extras', () => {
  assert.match(androidReturn, /Intent\.ACTION_VIEW\.equals\(callback\.getAction\(\)\) && url != null/)
  assert.match(androidReturn, /match\.matches\(\) && OnlinePlayerActivity\.receiveSocialReturn\(match\.group\(1\)\)/)
  assert.doesNotMatch(androidReturn, /getExtras?|putExtra|setData/)
  assert.match(android, /activity = awaitingSocialReturn\.get\(\);\s*return activity != null && activity\.completeSocialSignIn\(ticket\)/)
  assert.match(android, /String attempt = socialAttempt;\s*clearSocialAttempt\(\);\s*WebView view = player;\s*if \(attempt == null \|\| !hasTrustedDocument\(view\)\) return false/)
  assert.match(android, /JSONObject\.quote\(attempt\) \+ "," \+ JSONObject\.quote\(ticket\)/)
  assert.match(android, /if \(attempt\.equals\(socialAttempt\)\) completeSocialSignIn\("cancelled"\)/)
  assert.match(android, /catch \(RuntimeException error\) \{\s*completeSocialSignIn\("failed"\)/)
})

test('iOS session completion and cancellation consume the attempt and use structured script arguments', () => {
  assert.match(ios, /guard socialAttempt == attempt else \{ return }\s*socialAttempt = nil\s*socialSession = nil\s*guard hasTrustedDocument/)
  assert.match(ios, /window\.derasariumSocialAttempt === attempt/)
  assert.match(ios, /delete window\.derasariumSocialAttempt;\s*window\.dispatchEvent/)
  assert.match(ios, /arguments: \["attempt": attempt\.uuidString, "ticket": ticket\]/)
  assert.match(ios, /code == \.canceledLogin \{\s*ticket = "cancelled"/)
  assert.match(ios, /Self\.socialTicket\(callback\) \?\? "failed"/)
  assert.match(ios, /if !session\.start\(\) \{\s*completeSocialSignIn\("failed"/)
})

function installObserver(script, location = { origin, pathname: path }) {
  const listeners = new Map()
  const events = []
  let now = 0
  class Anchor {
    href = start
  }
  const window = { dispatchEvent: event => events.push(event) }
  const globals = {
    location, window, HTMLAnchorElement: Anchor, performance: { now: () => now },
    document: { addEventListener: (type, listener) => listeners.set(type, listener) },
    CustomEvent: class {
      constructor(type, { detail }) {
        this.type = type
        this.detail = detail
      }
    },
  }
  runInNewContext(script, globals)
  return {
    window, events, listeners,
    run: (source, values) => runInNewContext('(() => {' + source + '})()', { ...globals, ...values }),
    click: ({ anchor = [new Anchor()], ...properties } = {}) => listeners.get('click')({
      isTrusted: true, defaultPrevented: false, composedPath: () => [{}, ...anchor], ...properties,
    }),
    advance: millis => { now += millis },
  }
}

const androidObserver = capture(android, /SOCIAL_OBSERVER = """([\s\S]*?)"""/)
const iosObserver = capture(ios, /socialClickObserver = """([\s\S]*?)"""/)
for (const [platform, script, consume] of [
  ['Android', androidObserver, (window, href) => window.derasariumSocialNavigation.consume(href, 'attempt')],
  ['iOS', iosObserver, (window, href) => window.derasariumSocialClick(href)],
]) {
  test(platform + ' only accepts a recent trusted main-document anchor click, including keyboard clicks', () => {
    const player = installObserver(script)
    assert.equal(consume(player.window, start), false)
    player.click({ isTrusted: false })
    assert.equal(consume(player.window, start), false)
    player.click({ anchor: [] })
    assert.equal(consume(player.window, start), false)
    player.click({ defaultPrevented: true })
    assert.equal(consume(player.window, start), false)
    player.click()
    assert.equal(consume(player.window, start + '#changed'), false)
    player.click()
    player.advance(1501)
    assert.equal(consume(player.window, start), false)
    player.click({ detail: 0 })
    assert.equal(consume(player.window, start), true)
    assert.equal(consume(player.window, start), false)
  })
  test(platform + ' observer ignores the offline and cross-origin documents', () => {
    assert.equal(installObserver(script, { origin, pathname: '/mobile/play' }).listeners.size, 0)
    assert.equal(installObserver(script, { origin: 'https://example.test', pathname: path }).listeners.size, 0)
  })
}

test('Android delivers once to the same online document and preserves the opaque ticket', () => {
  const player = installObserver(androidObserver)
  const newDocument = installObserver(androidObserver)
  const gate = player.window.derasariumSocialNavigation
  player.click()
  assert.equal(gate.consume(start, 'attempt'), true)
  newDocument.window.derasariumSocialNavigation.deliver('attempt', token)
  gate.deliver('stale', token)
  assert.equal(newDocument.events.length + player.events.length, 0)
  gate.deliver('attempt', token)
  gate.deliver('attempt', token)
  assert.equal(player.events.length, 1)
  assert.equal(player.events[0].type, 'derasarium:social')
  assert.equal(player.events[0].detail, token)
})

test('iOS delivers once to the same online document and preserves the opaque ticket', () => {
  const mark = capture(ios, /private func startSocialSignIn[\s\S]*?webView\.callAsyncJavaScript\("""([\s\S]*?)"""/)
  const deliver = capture(ios, /private func completeSocialSignIn[\s\S]*?webView\.callAsyncJavaScript\("""([\s\S]*?)"""/)
  const player = installObserver(iosObserver)
  const newDocument = installObserver(iosObserver)
  const result = { attempt: 'attempt', ticket: token }
  player.click()
  assert.equal(player.run(mark, { href: start, attempt: result.attempt }), true)
  newDocument.run(deliver, result)
  player.run(deliver, { ...result, attempt: 'stale' })
  assert.equal(newDocument.events.length + player.events.length, 0)
  player.run(deliver, result)
  player.run(deliver, result)
  assert.equal(player.events.length, 1)
  assert.equal(player.events[0].type, 'derasarium:social')
  assert.equal(player.events[0].detail, token)
})
