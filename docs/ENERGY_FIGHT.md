# Energy Fight

Open `/games/energy-fight/competitions` for solo play, matchmaking, a friend invitation or public and private Coin tournaments. Web practice opens Skybreak. Choose Classic to return to the sky circuit. The offline mobile library keeps the classic game.

## Skybreak

This 2.5D solo browser prototype puts illustrated fighters in a 3D WebGL 2 arena. Start the fight and make your first move to start a 30-second clock. Knock out one scout and then two rivals. Losing all health or running out of time ends the attempt. Fight again starts a new encounter. Classic remains available if 3D is unavailable.

- Fly with WASD or the stick across the full 36 × 20 arena. The map shows your position in green, your rivals in orange and the teleport target in blue. Point with the mouse, use the arrow keys, touch the target, or drag the Blast button to choose a direction.
- Tap, click or use Space or J to fire a traveling ball. It bursts on impact and hurts nearby rivals.
- Hold for 1.6 seconds until the Blast button turns gold. Release to fire a continuous piercing beam for 1.2 seconds. Aim during that time to sweep it across rivals.
- Press Teleport, Shift or K to jump to the newest ball in flight and burst it on arrival. Its blue marker remains available for 1.15 seconds after a natural impact. A teleport consumes that target. Without a target, Teleport moves you along a live beam or dashes in your flight or aim direction.
- Pause with Escape or the pause button. Losing focus pauses the encounter and cancels held inputs.

Skybreak runs locally and does not affect progression, matchmaking, results or balances. Online matches and invitations still use the classic rules. Run `node --import tsx scripts/skybreak-playtest.ts` for the standalone simulation tests.

## Classic sky circuit

Beat Flint over Sunspire, Rook above Jade Falls and Sol at Moon Gate. Each rival has a different movement and dodge pattern. Wins unlock the next arena. Progress stays on this device, scoped to the player profile on the web. Replaying a stage does not remove later unlocks.

## Classic controls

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
