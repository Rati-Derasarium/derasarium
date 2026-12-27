# Mobile verification

Run the repository typecheck, client lint and read-only regression suite before review. Native assets are generated, so use the order below. Browser tests use a separate temporary Chrome profile. Set `CHROME_PATH` if Chrome is outside its usual location. Set `MOBILE_SCREENSHOT_DIR` to an absolute directory to retain visual samples.

```sh
npm run mobile:sync
npm run mobile:smoke
npm run mobile:test:home
```

The bundle checks cover the offline policy, private entry, asset inventory, IDs and native configuration. Sync checks compare every original game asset in each native package and verify the installed App plugin. The local OnlinePlayer plugin is registered in each native project. Browser checks use only built files, exercise touch input and simulated Android events, solve a grid with one penalty, exercise the 3D scene with and without WebGL, and test leaving a round. They also match all 12 IDs and titles to the registry, check offline puzzle rules, drive the board opponents and interact with all five additional arcade games. The home-screen suite inspects Chromium installability and reopens the app offline with a new page, then opens every game offline. Run `node packages/mobile/test-home.mjs --staging` from the root after staging deployment to repeat that test against the staging URL.

## Online integration

Use a newly migrated disposable loopback database with a name ending in `_test`. Set `DATABASE_URL` and `TEST_DATABASE_URL` to that same local PostgreSQL URL, with the host `127.0.0.1`. Start the API with `APP_ENV=test`, `NODE_ENV=test`, console-only development email, no provider key, authority enabled, coin and knockout tournaments enabled, and all real-money switches off. Use test secrets. Start Vite on `127.0.0.1:5173` and the API on `127.0.0.1:4000`. Confirm the health response reports test. Run the following from the root in the same test environment.

```sh
node --import tsx packages/mobile/test-online.mjs
```

The two separate browser contexts create synthetic accounts and play with disposable coins. Verify in-app policy reading, registration and session restore, failed and successful logout, free queue cancellation, invitation preview, a live Connect 4 duel and recovery, all four tournament sizes per game, lobby recovery and cancellation, identical Sudoku grids and final results. Never target a hosted database or run this fixture on staging. The staging home-screen suite uses a clean guest profile and makes no account or match changes.

## Handset matrix

These are manual acceptance cases. Record device, OS, WebView or Safari version, revision, package checksum where applicable and each result separately. Browser emulation and native builds do not count as handset passes.

| Target | Required checks |
| --- | --- |
| Small Android phone, current Android phone with gesture navigation | Install the debug APK. Cold-launch in airplane mode. Verify the splash, Back handling, system bars and both game controls. Repeat from the home-screen web install. |
| Compact iPhone, current iPhone with a cutout | Verify Safari home-screen install and cold offline launch. Repeat on a signed Xcode build. Check safe areas and home indicator in both orientations. |
| iPad and Android tablet | Rotate during a run. Check layout, touch accuracy and recovery after resizing. |
| Lower-performance Android handset | Verify Canvas fallback when WebGL is unavailable, responsive drops, sound off and background silence. |

For each native build, complete Sudoku with notes and an intentional error. Check the adjusted result. Start a fresh grid, lock the screen, resume and verify that paused time was excluded. Drop blocks, mute sound, interrupt the app and return. Leave and replay ten times. Check memory, scrolling, text scaling, focus and controls with VoiceOver or TalkBack. Force-close and verify a clean library on restart. Check that all three board opponents respond to a legal move. Switch apps mid-turn and confirm the clock resumes correctly. Play a full LexiDuel and five Spot rounds. Check Prism hold and drop, a 2048 merge, Snake directions, a penalty shot and a save, and a Memory Heist answer. Verify portrait and landscape, then keep results local.

On each handset open all three online tabs. Verify sign-in and keyboard dismissal, opening policies during registration, challenge handling, rotation and interrupted network recovery. Check Android Back in a queue and a running match, iOS session persistence across launch, and the return to practice. Live games use server time while backgrounded. Check that airplane mode leaves practice available. Verify that a popup, off-site redirect or non-player path cannot open in the native online screen.

With an authorized connected Android device, run `gradlew.bat connectedDebugAndroidTest` on Windows or `sh gradlew connectedDebugAndroidTest` on macOS from `packages/mobile/android` after sync. The instrumentation test reads the installed app identity, HTML and both covers.
