# Derasarium mobile player

Derasarium combines 13 offline practice games, including [Georgian Joker](GEORGIAN_JOKER.md), with a separate staging screen for accounts, live duels, four-player Joker and public coin tournaments. The Joker link opens a separate online web table. Its socket transport stays outside the offline player. The native app and installable web preview share a React player. The browser entry has no native imports so it builds with only the web client workspace installed.

## Phase 0 | Build and ownership

| Boundary | Decision |
| --- | --- |
| App identity | Derasarium 0.7.0, build 7. Android and iOS both use `com.derasarium.app.staging`. The eventual production identifier is unregistered by this change. |
| Repository | Develop in a feature branch from staging. Keep both native projects in `packages/mobile`. Commit project files, launcher artwork and the Gradle wrapper. Exclude SDKs, build products, signing material and generated copies of the web bundle. |
| Toolchain | Root npm lockfile, Capacitor 8, React 19 and Vite. Android uses JDK 21, Gradle 8.14.3, API 36 and min SDK 24 with WebView 108+. iOS uses Swift Package Manager, deployment target 15.4 and a Mac with Xcode 26+. |
| Configuration | The mobile build has a dedicated HTML entry, restrictive content policy, no remote server URL and no website environment file loading. Capacitor App handles lifecycle events. The app-local OnlinePlayer plugin accepts a fixed tab name. |

## Phase 1 | Runtime

1. `packages/mobile/src/main.tsx` mounts the player in `packages/client/src/mobile`. Both native projects load their own copy of `dist`. The app loads the 13 covers, arcade artwork, fonts, their license notices and on-demand scenes from its package.
2. Competitive Sudoku reuses the board, result clock and practice engine. Every wrong digit adds five seconds. Pencil marks remain local. Stack Tower reuses its fixed-step rules, Three.js scene, Canvas fallback and sound effects.
3. Document visibility and native foreground state jointly control pause. Returning to an unfinished game requires Resume. Android Back dismisses a dialog, asks before leaving an active game, returns from results or exits from the library. A process kill or reload discards the round. Offline runs have no account identity. The LexiDuel board can remember its feedback preferences.
4. The staging website build also emits a separate installable page at `/mobile/play`. Its service worker is limited to `/mobile/`, caches a versioned list of public player files and shared covers and game artwork, and forwards online navigation without caching it. It fetches its installation data without credentials. No service worker is registered by the native bundle or the main site. Close old app windows to allow a new worker to activate.
5. The staging web build and each native build have independent delivery gates. A website deploy never updates an installed native binary.

## Phase 2 | Offline practice

The library in `packages/client/src/mobile/catalog.ts` matches the shared registry by ID and title. Only the selected game's screen mounts. The browser and native hosts share the same adapters and the player handles interruption, exit confirmation and replay.

| Filter | Games | Local behavior |
| --- | --- | --- |
| Arcade | 2048 Blitz, Memory Heist, Neon Snake, Prism Drop, Stack Tower | The existing game rules run locally with touch controls. Memory Heist and Neon Snake load the same packaged artwork as the website. |
| Board | Blitz Chess, Checkers, Connect 4 | Opponents use local move selection. Clocks pause with the app. No online matchmaking or downloaded engine is required. |
| Puzzle | Competitive Sudoku, LexiDuel, Spot the Difference, Tideglass | Sudoku uses the shared engine. LexiDuel uses a separate 148-word practice bank and 8,671 accepted guesses. Spot the Difference uses six locally drawn settings with randomized details, five rounds per run. Tideglass uses the same hex charts, lenses, 36-chart voyage, daily puzzle and timed sprint as the website. |

The offline guess list is a standalone snapshot of the public-domain ENABLE1 list by Alan Beale and M. Cooper with Derasarium additions. No online daily or tournament answer selection, definitions, server puzzle art or competitive hit maps ship with the app.

## Phase 3 | Accounts and competition

The library asks for one of three tabs, `play`, `account` or `tournaments`. The browser opens `/mobile/online` within the home-screen scope. Android opens a separate non-exported activity and iOS presents a separate full-screen controller. Each creates a WebView without the Capacitor bridge. The top-level document is restricted to the staging player over HTTPS. A request for the staging `/mobile/play` path returns to the packaged library. Terms and privacy open as dialogs. An initial network failure offers recovery without weakening navigation rules.

The [player sign-in guide](SOCIAL_SIGN_IN.md) covers opt-in Google and Apple configuration, account linking and recovery. Build 6 uses the system browser for these providers. The online WebView stays on the trusted player document. A single-use ticket bound to the originating client returns through a narrowly scoped staging callback.

The online page is a private route in the regular web build. Its staging host and API origin must match. Local development works on loopback. The service worker only forwards navigation to the online screen and falls back to practice if the network fails. It never adds that document, account data, API traffic or results to its offline cache. A deployment can update the online interface without replacing the installed practice library.

- **Account** uses the existing registration, email code, sign-in and recovery flows. The server session cookie is checked at startup. The player skips the web profile cache and reports failed sign-out. On iOS 17 and newer the online player has a dedicated persistent WebKit store. Older iOS versions retain the session only while the app process runs.
- **Duels** use the existing socket ticket and match loader. Public matchmaking and friend codes are limited to free games. A user-scoped match ID can request participant-verified recovery. It cannot authorize a join or restore a score.
- **Tournaments** use the public COINS catalog, existing entry confirmation and authority controller. Game filters apply after the joined-room check. The server decides eligibility, entry terms, cancellation, clocks, results and awards. The player keeps the controller mounted if connectivity changes during play. Competitive clocks can continue while the app is backgrounded.
- **Practice** stays local. It never creates an account, submits a score, awards coins or transitions directly into a paid entry.

## Phase 4 | Store preparation

The staging Account panel and [web request](https://staging.derasarium.com/delete-account) share a deletion form. Both require a current server session, the account ID shown by the client, the current password and explicit confirmation. The web path also works without the installed app. The private routes bypass offline storage and carry noindex and no-store headers.

The server reads and creates pending receipts at `/api/account/deletion-request`. It serializes new requests for a player and checks the account and credentials again in the transaction. A retry returns the active receipt. Only the server assigns the reserved `account-deletion-` ID prefix. These ACCOUNT records appear in Command Center with the verified label. They are separate from ordinary support chat, its activity limit and its real-time events. The intake process never erases accounts, changes balances or settles games. Resolving the record only changes its status.

See the [private review worksheet](../packages/mobile/store/REVIEW.md) for operational deletion, disclosures, signing and remaining release requirements.

Private tournament hosting, commercial services, production app identifiers, store signing and distribution are outside this staging build.

## Phase 5 | Practice and offline availability

- The native practice library contains 13 games. The 12 games in the online catalog remain the only duel options. In the web player, the registered worker checks the current version of its public files before the library reports **Offline ready**. A failed installation drops its incomplete cache. A requested repair can refill missing files. The player remains open during checks and updates.
- The star on each cover toggles a favorite. The Favorites view shows saved games. Pause shows the controls and objective of the current practice game. Replays and leaving a game preserve the practice preferences.
- The sole practice preference record is `derasarium.practice.preferences.v1`. It holds known game IDs and the sound toggle, shared by practice games that have sound controls. The library works in memory if storage is unavailable. Settings can remove this one record. This control never affects sign-in, online data, unrelated storage, the service worker or its offline cache.
- The simulator export is an explicit command for a Mac. It does not run a cloud job, pay for compute, provision an iPhone or submit a store build.

## Phase 6 | Local release rehearsal

The offline practice library restores keyboard focus around dialogs and results. The hosted online player rechecks restored deletion receipts. A separate, test-only account removal rehearsal runs inside disposable database schemas. No mobile bridge or support endpoint can invoke it. The [release rehearsal](PHASE6_READINESS.md) describes retained records and operational holds.

See [build and release](MOBILE_RELEASE.md) and [testing](MOBILE_TESTING.md).
