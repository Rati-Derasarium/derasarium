# Mobile verification

Run the repository typecheck, client lint and read-only regression suite before review. Native assets are generated, so use the order below. Browser tests use a separate temporary Chrome profile. Set `CHROME_PATH` if Chrome is outside its usual location. Set `MOBILE_SCREENSHOT_DIR` to an absolute directory to retain visual samples.

```sh
npm run mobile:sync
npm run mobile:smoke
npm run mobile:test:home
```

The bundle checks cover the offline policy, private entry, asset inventory, IDs and native configuration. Sync checks compare every original game asset in each native package and verify the App plugin. Browser checks use only built files, exercise touch input and simulated Android events, solve a grid with one penalty, exercise the 3D scene with and without WebGL, and test leaving a round. They also match all 12 IDs and titles to the registry, check offline puzzle rules, drive the board opponents and interact with all five additional arcade games. The home-screen suite inspects Chromium installability and reopens the app offline with a new page, then opens every game offline. Run `node packages/mobile/test-home.mjs --staging` from the root after staging deployment to repeat that test against the staging URL.

## Handset matrix

These are manual acceptance cases. Record device, OS, WebView or Safari version, revision, package checksum where applicable and each result separately. Browser emulation and native builds do not count as handset passes.

| Target | Required checks |
| --- | --- |
| Small Android phone, current Android phone with gesture navigation | Install the debug APK. Cold-launch in airplane mode. Verify the splash, Back handling, system bars and both game controls. Repeat from the home-screen web install. |
| Compact iPhone, current iPhone with a cutout | Verify Safari home-screen install and cold offline launch. Repeat on a signed Xcode build. Check safe areas and home indicator in both orientations. |
| iPad and Android tablet | Rotate during a run. Check layout, touch accuracy and recovery after resizing. |
| Lower-performance Android handset | Verify Canvas fallback when WebGL is unavailable, responsive drops, sound off and background silence. |

For each native build, complete Sudoku with notes and an intentional error. Check the adjusted result. Start a fresh grid, lock the screen, resume and verify that paused time was excluded. Drop blocks, mute sound, interrupt the app and return. Leave and replay ten times. Check memory, scrolling, text scaling, focus and controls with VoiceOver or TalkBack. Force-close and verify a clean library on restart. Check that all three board opponents respond to a legal move. Switch apps mid-turn and confirm the clock resumes correctly. Play a full LexiDuel and five Spot rounds. Check Prism hold and drop, a 2048 merge, Snake directions, a penalty shot and a save, and a Memory Heist answer. Verify portrait and landscape, then keep results local.

With an authorized connected Android device, run `gradlew.bat connectedDebugAndroidTest` on Windows or `sh gradlew connectedDebugAndroidTest` on macOS from `packages/mobile/android` after sync. The instrumentation test reads the installed app identity, HTML and both covers.
