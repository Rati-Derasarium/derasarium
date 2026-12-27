#!/usr/bin/env bash
set -euo pipefail

fail() {
    echo "iOS preflight: $*" >&2
    exit 1
}

if (( $# > 1 )) || [[ -n "${1:-}" && "${1:-}" != "--export" ]]; then
    fail 'Usage: bash ios-preflight.sh [--export]'
fi

[[ "$(uname -s)" == Darwin ]] || fail 'Run on a Mac with Xcode 26 or later.'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

xcode=$(xcodebuild -version)
[[ "$xcode" =~ ^Xcode[[:space:]]+([0-9]+) ]] && (( BASH_REMATCH[1] >= 26 )) || fail 'Xcode 26 or later is required.'
node verify-native.mjs ios
node verify-sync.mjs ios
/usr/bin/plutil -lint ios/App/App/PrivacyInfo.xcprivacy

derived=$(mktemp -d "${TMPDIR:-/tmp}/derasarium-ios.XXXXXX")
trap 'rm -rf -- "$derived"' EXIT
xcodebuild \
    -project ios/App/App.xcodeproj \
    -scheme App \
    -configuration Release \
    -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$derived" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM= \
    build

app="$derived/Build/Products/Release-iphonesimulator/App.app"
expect_plist() {
    local actual
    actual=$(/usr/libexec/PlistBuddy -c "Print :$1" "$app/Info.plist")
    [[ "$actual" == "$2" ]] || fail "$1 is '$actual' (expected '$2')."
}
expect_plist CFBundleIdentifier com.derasarium.app.staging
expect_plist CFBundleShortVersionString 0.6.0
expect_plist CFBundleVersion 6
expect_plist MinimumOSVersion 15.4
expect_plist CFBundleSupportedPlatforms:0 iPhoneSimulator
[[ ! -e "$app/_CodeSignature" && ! -e "$app/embedded.mobileprovision" ]] || fail 'Unexpected app signature or provisioning profile.'
if signature=$(/usr/bin/codesign -d -vvv "$app" 2>&1); then
    # Apple silicon linkers can add an ad hoc signature without a signing identity.
    [[ "$signature" == *'(adhoc,linker-signed)'* ]] || fail 'Unexpected app signature.'
fi
/usr/bin/plutil -lint "$app/PrivacyInfo.xcprivacy"
/usr/bin/plutil -type NSPrivacyAccessedAPITypes -expect array "$app/PrivacyInfo.xcprivacy"
cmp -s dist/index.html "$app/public/index.html" || fail 'Bundled offline entry is missing or stale.'
if [[ "${1:-}" == "--export" ]]; then
    mkdir -p out
    archive="out/Derasarium-0.6.0-staging-simulator.zip"
    /usr/bin/ditto -c -k --keepParent "$app" "$derived/preview.zip"
    /usr/bin/unzip -tq "$derived/preview.zip"
    mv "$derived/preview.zip" "$archive"
    /usr/bin/shasum -a 256 "$archive"
fi

echo 'iOS preflight passed for the Release simulator app with app signing disabled.'
