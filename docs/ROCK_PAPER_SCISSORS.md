# Rock Paper Scissors

Open `/games/rock-paper-scissors/competitions` for practice, free matchmaking, a friend invitation or a Coins knockout bracket. The offline practice library also runs the local game.

## Rules

Choose a sign by tapping its button or pressing 1, 2 or 3 for rock, paper or scissors. Rock beats scissors, scissors cut paper and paper covers rock. Matching signs score nothing. Win three rounds to take the match.

- Practice draws the computer's sign before enabling the next input. There is no deadline or round cap. Pausing on mobile preserves the remaining reveal time.
- An online round lasts up to 15 seconds. Each seat locks one choice in secret. Only the player who chose scores if the opponent times out. If both miss a deadline the match is cancelled.
- Online play stops at 12 rounds even if neither player reaches three wins. The higher score wins. Equal scores draw and use the existing bracket replay rules.
- Tournament entry and prizes use the existing public or private Coins bracket terms. The join screen displays the cost and prize before entry. Coins have no cash value.

## Authority and recovery

[Shared rules](../packages/shared/src/games/rockPaperScissors.ts) define the signs, outcome matrix, limits and socket payloads. The [server session](../packages/server/src/matchmaking/rpsPvp.ts) accepts submissions only from the socket currently controlling a seat. Each submission names the match and current round. The server keeps each player's pending choice private, sends the opponent a lock indicator and publishes both signs once the round resolves.

From migration 0026, new friend, matchmaking and tournament sessions save each lock, resolved round and final outcome before publication. A reconnect to a running server retains its deadline. After a restart the server restores the same seats, score, previous round, locked choice and remaining time. Only acknowledged moves are guaranteed. The server samples running clocks about once per second and flushes on graceful shutdown, so a hard crash can give back roughly one sample interval.

The round stays paused for up to 60 seconds once the server is listening and has reclaimed the match. Both players returning resumes the clock immediately. One returning player wins by disconnect at expiry if the match had both players ready. A queued match still missing a required acknowledgement is cancelled and refunded as a no-show. If neither returns, the server follows the existing double-disconnect cancellation rules. Sessions started before the upgrade have no saved throws and retain the old interruption rules.

A new casual owner or tournament lease fences off stale writes. Restoring a tournament keeps its run, bracket attempt and entry captures. Settlement can replay a saved finish after a crash and reuse existing receipts. The settlement transaction removes the checkpoint with the durable result.

## Verification

- `scripts/rps-authority-check.ts` covers the resolver, deadlines, locked choices, socket ownership and final receipts.
- `scripts/rps-casual-restart-check.ts` and `scripts/rps-tournament-restart-check.ts` verify recovery, ownership, privacy and interrupted payouts in an isolated database.
- `scripts/pvp-match-lookup-db-check.ts` plays a tied round and a 3–0 match over sockets, verifies privacy and checks both persisted results.
- `scripts/tournament-forfeit-check.ts` exercises both seats and recovery from recorded forfeits. `scripts/tournament-matrix-check.ts` verifies the certified bracket catalog.
- `packages/mobile/play-library.mjs` checks pause, touch, input lock and progression offline. Use the guarded local regression runner for database tests.
