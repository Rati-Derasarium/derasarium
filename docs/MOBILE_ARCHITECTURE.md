# Derasarium mobile player

The first phone build is a local two-game practice library in the existing monorepo. The native app and staging home-screen preview share the same React player. The preview uses a browser entry without native plugin imports so it builds with only the web client workspace installed. No account, email code, account balance, staff tools, matchmaking, chat, purchase or tournament is available here.

## Phase 0 | Build and ownership

| Boundary | Decision |
| --- | --- |
| App identity | Derasarium 0.1.0, build 1. Android and iOS both use `com.derasarium.app.staging`. The eventual production identifier is unregistered by this change. |
| Repository | Develop in a feature branch from staging. Keep both native projects in `packages/mobile`. Commit project files, launcher artwork and the Gradle wrapper. Exclude SDKs, build products, signing material and generated copies of the web bundle. |
| Toolchain | Root npm lockfile, Capacitor 8, React 19 and Vite. Android uses JDK 21, Gradle 8.14.3, API 36 and min SDK 24 with WebView 108+. iOS uses Swift Package Manager, deployment target 15.4 and a Mac with Xcode 26+. |
| Configuration | The mobile build has a dedicated HTML entry, restrictive content policy, no remote server URL and no website environment file loading. The only native plugin is Capacitor App. |

## Phase 1 | Runtime

1. `packages/mobile/src/main.tsx` mounts the player in `packages/client/src/mobile`. Both native projects load their own copy of `dist`. The app loads the two covers, fonts, their license notices and the lazy 3D scene from its package.
2. Competitive Sudoku reuses the board, result clock and practice engine. Every wrong digit adds five seconds. Pencil marks remain local. Stack Tower reuses its fixed-step rules, Three.js scene, Canvas fallback and sound effects.
3. Document visibility and native foreground state jointly control pause. Returning to an unfinished game requires Resume. Android Back dismisses a dialog, asks before leaving an active game, returns from results or exits from the library. A process kill or reload discards the round. No progress or identity is persisted.
4. The staging website build also emits a separate installable page at `/mobile/play`. Its service worker is limited to `/mobile/`, caches a versioned list of public player files and the two shared covers, and ignores other requests. It fetches its installation data without credentials. No service worker is registered by the native bundle or the main site. Close old app windows to allow a new worker to activate.
5. The staging web build and each native build have independent delivery gates. A website deploy never updates an installed native binary.

## Boundaries for later phases

Adding online play requires separate work on sessions, reconnects, device lifecycle and abuse protection. Keep all competitive timing, scores, outcomes and settlement under server authority. Never promote a local run to a competitive result. Currency isolation and all commercial guards continue to apply. No store registration, signing credentials, production changes or fee commitments are part of the foundation.

See [build and release](MOBILE_RELEASE.md) and [testing](MOBILE_TESTING.md).
