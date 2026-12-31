# Energy Fight

Open `/games/energy-fight/competitions` for solo play, matchmaking, a friend invitation or public and private Coin tournaments. Solo play also runs in the offline mobile library.

## Sky circuit

Beat Flint over Sunspire, Rook above Jade Falls and Sol at Moon Gate. Each rival has a different movement and dodge pattern. Wins unlock the next arena. Progress stays on this device, scoped to the player profile on the web. Replaying a stage does not remove later unlocks.

## Controls

Fly with the directional pad, arrow keys or WASD. The fighter faces the rival automatically.

- Tap Blast, Space or J for a light shot. In close range the same tap lands a strike.
- Hold the attack for just over half a second to charge. Release to fire or keep holding for automatic shots.
- Deal or receive damage to fill the gold meter. The next charged attack spends a full meter on Nova.
- Tap Blink, Shift or K to teleport along the movement direction. Without a direction you blink toward the rival. Blink briefly dodges damage and takes 1.65 seconds to recharge.

## Outcomes and recovery

Both fighters start with 100 health. A knockout ends play. Remaining health decides the result at 90 seconds. Simultaneous knockouts and equal health draw. If both players never act, the server cancels the duel. Tournament ties use the existing bracket replay rules.

Queued players who advertise readiness support must acknowledge their seats before the server starts combat. If a seat never joins, the match is cancelled and both stakes are refunded.

The [combat simulation](../packages/shared/src/games/energyFight.ts) runs at 60 ticks per second. The [server](../packages/server/src/matchmaking/energyPvp.ts) accepts sequenced controls from the current seat only. It owns hits, remaining health, forfeits and results. Stored tournament results and Coin settlements use the existing bracket system. No client score submission is accepted.

Reconnect to the running server within the normal grace period to reclaim your fighter. The clock continues online. A dropped connection clears held controls.

After a server restart, the fight pauses at the latest saved frame. Both players have 60 seconds to reconnect once the match is available. The same seats, health, movement, attacks and remaining time return. Controls from the old connection expire. If only one player returns to a started fight, the other loses by disconnect. If neither returns, or the fight never started, the usual cancellation or tournament retry rules apply. The server can finish a recorded result after a restart without charging another entry fee or awarding a second prize.

Run `scripts/energy-fight-check.ts` and `scripts/energy-authority-check.ts` for simulation and control checks. The guarded database suite covers real sockets, result recovery and tournament settlement.
