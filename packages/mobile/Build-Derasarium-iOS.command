#!/bin/bash
set -u

if [[ -t 0 ]]; then
    trap 'read -r -p "Press Return to close. " unused || true' EXIT
fi

mobile_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P) || exit 1
cd -- "$mobile_dir/../.." || exit 1

if [[ ! -f package.json || ! -f package-lock.json || ! -f packages/mobile/ios-preflight.sh ]]; then
    printf 'Open this launcher from packages/mobile inside the extracted Derasarium source folder.\n' >&2
    exit 1
fi

/bin/bash packages/mobile/Check-Derasarium-Mac.command --no-pause || exit 1

for tool in tsc vite cap; do
    if [[ ! -x "node_modules/.bin/$tool" && ! -x "packages/mobile/node_modules/.bin/$tool" ]]; then
        printf '\nProject dependencies are missing. Follow the npm ci step in docs/MAC_QUICKSTART.md.\n' >&2
        exit 1
    fi
done

printf '\nBuild the unsigned Derasarium iOS Simulator preview?\n'
printf 'This writes local build files and may download Swift package dependencies.\n'
printf 'Type y and press Return to build, or press Return to cancel: '
IFS= read -r answer || answer=
case "$answer" in
    y|Y) ;;
    *) printf 'Build cancelled.\n'; exit 0 ;;
esac

npm run mobile:ios:preview || exit $?
printf '\nFind the verified Simulator ZIP in packages/mobile/out. Use the ZIP named in the build output.\n'
