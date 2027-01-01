# Energy Fight

Open `/games/energy-fight/competitions` for solo play, matchmaking, a friend invitation or public and private Coin tournaments. Solo play also runs in the offline mobile library.

## Sky circuit

Beat Flint over Sunspire, Rook above Jade Falls and Sol at Moon Gate. Each rival has a different movement and dodge pattern. Wins unlock the next arena. Progress stays on this device, scoped to the player profile on the web. Replaying a stage does not remove later unlocks.

## Controls

Fly with WASD or the left pad. Aim independently with the mouse or arrow keys. On touch, drag Blast in the direction you want to shoot, then release. A tap uses the last direction. Aim starts horizontally toward the middle and never tracks the rival.

- Click, press Space or J, or tap Blast for a shot. Hold for a third of a second to charge. At full charge the shot fires automatically. Holding repeats the attack.
- A blast bursts into a firework on impact, a close pass or the edge of the arena. Each burst deals damage once, with less damage near the rim. A full meter upgrades the next charged shot to Nova.
- Press Shift or K, or tap Blink, to teleport to the newest of your shots still in flight. The marked shot disappears and you land inside the flight area. Without a shot you blink along your movement or, if stationary, your aim. Blink briefly dodges damage and takes 1.65 seconds to recharge.
- Use F or Punch for a quick strike and G or Kick for longer reach and stronger knockback. Both attacks follow your aim.

The world measures 1920 × 1080 units and fits the same 16∶9 display. The canvas scales to the screen independently. Online, the client draws motion from the last committed velocities for up to three ticks between updates. Hits, health and the match clock always come from the server. Practice runs entirely on the device.

## Outcomes and recovery

Both fighters start with 100 health. A knockout ends play. Remaining health decides the result at 90 seconds. Simultaneous knockouts and equal health draw. If both players never act, the server cancels the duel. Tournament ties use the existing bracket replay rules.

Queued players who advertise readiness support must acknowledge their seats before the server starts combat. If a seat never joins, the match is cancelled and both stakes are refunded.

The [combat simulation](../packages/shared/src/games/energyFight.ts) runs at 60 ticks per second. The [server](../packages/server/src/matchmaking/energyPvp.ts) accepts sequenced controls from the current seat only. It owns hits, remaining health, forfeits and results. Stored tournament results and Coin settlements use the existing bracket system. No client score submission is accepted.

Reconnect to the running server within the normal grace period to reclaim your fighter. The clock continues online. A dropped connection clears held controls.

After a server restart, the fight pauses at the latest saved frame. Both players have 60 seconds to reconnect once the match is available. The same seats, health, movement, attacks and remaining time return. Controls from the old connection expire. Version 2 Energy checkpoints include aim, strikes, shots and bursts. The loader validates older frames and scales their coordinates into the larger arena. If only one player returns to a started fight, the other loses by disconnect. If neither returns, or the fight never started, the usual cancellation or tournament retry rules apply. The server can finish a recorded result after a restart without charging another entry fee or awarding a second prize.

Run `scripts/energy-fight-check.ts` and `scripts/energy-authority-check.ts` for simulation and control checks. The guarded database suite covers real sockets, result recovery and tournament settlement.
