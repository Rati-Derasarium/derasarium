#!/bin/bash
set -u
export LC_ALL=C

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --no-pause ) ]]; then
    printf 'Usage: bash Check-Derasarium-Mac.command [--no-pause]\n' >&2
    exit 2
fi

if [[ "$(uname -s 2>/dev/null)" != Darwin ]]; then
    printf 'Open this checker on the Mac you want to use for Derasarium.\n'
    exit 1
fi

version_at_least() {
    local version=$1 major=$2 minor=$3 patch=$4
    [[ $version =~ ^([0-9]{1,3})\.([0-9]{1,3})(\.([0-9]{1,3}))?$ ]] || return 1
    local actual_major=${BASH_REMATCH[1]} actual_minor=${BASH_REMATCH[2]} actual_patch=${BASH_REMATCH[4]:-0}
    (( 10#$actual_major > major || (10#$actual_major == major &&
        (10#$actual_minor > minor || (10#$actual_minor == minor && 10#$actual_patch >= patch))) ))
}

build_ready=1
runtime_versions=

model=$(sysctl -n hw.model 2>/dev/null) || model=
[[ $model =~ ^[A-Za-z]+[0-9]+,[0-9]+$ ]] || model='Unknown'
macos=$(sw_vers -productVersion 2>/dev/null) || macos=
version_at_least "$macos" 0 0 0 || macos='Unknown'
cpu='Unknown'
architecture=$(uname -m 2>/dev/null)
case "$architecture" in
    arm64) cpu='Apple silicon (arm64)' ;;
    x86_64|i386) cpu="Intel ($architecture)" ;;
esac
if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" == 1 ]]; then
    cpu='Apple silicon (arm64)'
fi

node_version=$(node --version 2>/dev/null) || node_version=
node_version=${node_version#v}
if ! version_at_least "$node_version" 0 0 0; then
    node_version='Unavailable from this Terminal'
fi
if ! version_at_least "$node_version" 22 12 0; then
    build_ready=0
fi

npm_version=$(npm_config_update_notifier=false npm --version 2>/dev/null) || npm_version=
if ! version_at_least "$npm_version" 0 0 0; then
    npm_version='Unavailable from this Terminal'
fi
if ! version_at_least "$npm_version" 11 21 1 || version_at_least "$npm_version" 12 0 0; then
    build_ready=0
fi

xcode_version='Select a full Xcode installation'
sdk_version='Unavailable'
runtime_status='Could not check'
developer_dir=${DEVELOPER_DIR:-$(xcode-select -p 2>/dev/null)}
developer_dir=${developer_dir%/}
if [[ $developer_dir == *.app ]]; then
    developer_dir+=/Contents/Developer
fi

# The command-line tools alone do not provide a simulator SDK. Avoid invoking
# Apple tool shims until a full Xcode is present, so they cannot offer an install.
if [[ -n $developer_dir && -x "${developer_dir}/usr/bin/xcodebuild" ]]; then
    xcode_version='Could not query selected Xcode'
    xcode_info=$(xcodebuild -version 2>/dev/null) || xcode_info=
    if [[ $xcode_info =~ ^Xcode[[:blank:]]+([0-9]{1,3}(\.[0-9]{1,3}){0,2})([[:space:]]|$) ]]; then
        xcode_version=${BASH_REMATCH[1]}
        sdk=$(xcodebuild -version -sdk iphonesimulator SDKVersion 2>/dev/null) || sdk=
        if version_at_least "$sdk" 0 0 0; then
            sdk_version=$sdk
        fi
        if runtimes=$(xcrun simctl list runtimes available 2>/dev/null); then
            runtime_status='No available iOS 15.4 or newer runtime'
            while IFS= read -r runtime; do
                [[ $runtime != *'(unavailable'* ]] || continue
                [[ $runtime =~ ^iOS[[:blank:]]+([0-9]{1,3}\.[0-9]{1,3}(\.[0-9]{1,3})?)[[:blank:]] ]] || continue
                version=${BASH_REMATCH[1]}
                if version_at_least "$version" 15 4 0; then
                    runtime_versions+="${runtime_versions:+, }${version}"
                fi
            done <<< "$runtimes"
            [[ -z $runtime_versions ]] || runtime_status=$runtime_versions
        fi
    fi
fi

xcode_major=${xcode_version%%.*}
if [[ ! $xcode_major =~ ^[0-9]{1,3}$ ]] || (( 10#$xcode_major < 26 )) ||
    ! version_at_least "$sdk_version" 15 4 0; then
    build_ready=0
fi

free_space='Could not check'
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P)
if [[ -n $script_dir ]]; then
    free_kib=$(df -Pk "$script_dir" 2>/dev/null | awk 'NR == 2 { print $4 }')
    if [[ $free_kib =~ ^[0-9]{1,15}$ ]]; then
        free_gib=$(( 10#$free_kib / 1048576 ))
        free_space="$free_gib GiB available"
        (( free_gib >= 20 )) || free_space+=' (allow about 20 GiB for build files and simulator setup)'
    fi
fi

build_status='Needs setup'
(( ! build_ready )) || build_status='Toolchain detected (project dependencies checked separately)'

printf '%s\n' '--- Derasarium Mac readiness ---' \
    "Mac model: $model" \
    "macOS: $macos" \
    "CPU: $cpu" \
    "Xcode (26+): $xcode_version" \
    "iOS Simulator SDK: $sdk_version" \
    "iOS Simulator runtimes (15.4+): $runtime_status" \
    "Free space on this drive: $free_space" \
    "Node.js (22.12.0+): $node_version" \
    "npm (11.21.1 through 11.x): $npm_version" \
    "Build readiness: $build_status" \
    '--- End of report ---'
printf '\nCopy the report above to share your results.\n'
if (( ! build_ready )); then
    printf 'See docs/MAC_QUICKSTART.md for setup or the iPhone web preview.\n'
fi
if [[ -z $runtime_versions ]]; then
    printf 'To run the app, check iOS Simulator runtimes in Xcode Settings.\n'
fi
if [[ $# -eq 0 && -t 0 ]]; then
    read -r -p 'Press Return to close. ' unused
fi
(( build_ready ))
