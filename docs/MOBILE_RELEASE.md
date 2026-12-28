# Build and install Derasarium

## Home screen on staging

Open [the staging player](https://staging.derasarium.com/mobile/play) while online. On [iPhone](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27), use Safari, Share, Add to Home Screen, enable Open as Web App when offered and tap Add. On [Android](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en), open the Chrome menu and choose Add to Home screen and Install. Launch once online from the new icon and wait for **Offline ready** before disconnecting. If setup fails, reconnect and choose **Retry**. If the browser cannot save the games, keep it online. To update an existing preview, open once online, close all player windows and reopen. Clearing site data or OS storage eviction requires another online launch.

Choose **Play online**, **Tournaments** or **Account** from the library. Sign in with a staging account or create one using an email code. **Practice** returns to offline games. The app requires an internet connection for live play. A home-screen installation and a native installation may require separate sign-ins.

## Build from a clean checkout

Use Node 24 and the root's pinned npm 11.21.1. Run commands at the repository root. Install dependencies with `npm ci`. Building the native package requires no backend or API keys. The online view uses the deployed staging client and API. Use [Capacitor 8 setup](https://capacitorjs.com/docs/v8/getting-started/environment-setup) for platform prerequisites.

| Command | Result |
| --- | --- |
| `npm run mobile:build` | Type-check the player, produce the native web bundle and verify the offline boundary. |
| `npm run mobile:sync` | Build once, update both native projects and byte-compare their files against the bundle. |
| `npm run mobile:android` | Build, sync and check Android, then run the Gradle wrapper and print the debug APK checksum. |
| `npm run mobile:ios` | Build, sync and check the iOS project for Xcode. |
| `npm --workspace=@derasarium/mobile run icons` | Regenerate icons and splash artwork from the client brand mark. |

### Store previews

See the [Phase 6 release rehearsal](PHASE6_READINESS.md). The assets command also exports an offline review file at `packages/mobile/out/field-guide.html`.

| Command | Result |
| --- | --- |
| `npm run mobile:store:check` | Check the staging identity, versions, platform configuration, listing, private routes and open submission items. |
| `npm run mobile:store:android` | Build and sync both native projects, run the Android release tasks and inspect the exported unsigned staging bundle. |
| `npm run mobile:store:assets` | Use the existing mobile build and Chrome to render five screens each for Play phone, iPhone and iPad, the Play icon and a feature graphic with a SHA-256 inventory. |

Use the Android prerequisites below for the bundle command. Run it in place of a separate sync. For assets alone, run `npm run mobile:build` first. Generated files live under `packages/mobile/out` in `Derasarium-staging-unsigned.aab` and `store-preview/`. The APK is the Android test installation. The AAB is for packaging inspection only. The [private release checklist](../packages/mobile/store/REVIEW.md) tracks what remains before submission.

### Android

Set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to an authorized local SDK. Install stable SDK Platform 36, Build Tools 35.0.0 and 36.0.0, and Platform Tools using [Google's SDK tools](https://developer.android.com/tools/sdkmanager). Add Platform Tools to PATH. The Gradle wrapper fetches checked build tooling on first use. No global Gradle installation is needed.

After `npm run mobile:android`, verify `packages/mobile/out/Derasarium-staging-debug.apk` with Build Tools `apksigner verify --verbose`. Confirm the application ID with `aapt dump badging`. For one authorized development handset with debugging enabled, run the following.

```sh
adb devices
adb install -r packages/mobile/out/Derasarium-staging-debug.apk
```

Use `adb -s SERIAL` for a specific handset when several are connected. A debug certificate is local to its build machine. If Android reports a signing mismatch, stop and identify the installed build before removing anything. Keep signing keys, SDK paths, APKs and credentials outside version control.

### iOS

Check Apple menu → About This Mac against [Apple’s supported models](https://support.apple.com/en-us/120282) and [Xcode requirements](https://developer.apple.com/xcode/system-requirements). Some Intel Macs running macOS Sequoia 15.6 can use Xcode 26 through 26.3. For an older machine, use an authorized hosted macOS runner with Xcode 26 or later for an unsigned simulator build. Distribution signing and TestFlight require a separate Apple Developer team setup. No remote builds or paid services are enabled by these commands.

On a Mac, run `npm run mobile:ios`, then run `bash packages/mobile/ios-preflight.sh` for an unsigned Release simulator build, identity checks and privacy manifest validation. Open `packages/mobile/ios/App/App.xcodeproj`. Resolve Swift packages and run the App scheme in an iPhone simulator. For an authorized physical device, select the development team locally, confirm the staging identifier and use Xcode Run. Syncing files on Windows does not compile Swift or sign an iPhone app.

### iOS simulator handoff

Start with the [Mac checker and Finder launcher](MAC_QUICKSTART.md).

Run `npm ci` and `npm run mobile:ios:preview` from the repository root on a compatible Mac with the [Xcode and simulator SDKs](https://developer.apple.com/xcode/system-requirements/) above. The command builds the offline player, syncs the native project, checks the simulator build and its identity, then exports `packages/mobile/out/Derasarium-0.7.0-staging-simulator.zip` and prints its SHA-256. Only collect the artifact after a successful command. Unzip it and drag App.app into a compatible running Simulator. Use the same processor architecture as the build host.

The same command can run on an authorized private macOS runner using a clean staging checkout. No CI runner or paid service is enabled by this repository. Confirm any hosting cost before starting one. This ZIP is for Simulator only. On an older Mac without a supported Xcode, use the iPhone home-screen preview until a compatible Mac is available.

## Delivery and recovery

Run [the checks and device matrix](MOBILE_TESTING.md). Use the project's reviewed staging process for the web preview. Retain the accepted revision and verified debug APK checksum for internal testing. For a bad preview, deploy a reviewed revert on staging and restart the installed web app online. For native rollback, rebuild known-good code with the same identity and signing key and a higher build number. No database rollback is involved. This workflow does not publish to either store or interact with production.
