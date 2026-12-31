# Dusk Clash

Open [Dusk Clash on staging](https://staging.derasarium.com/games/dusk-clash/competitions) for solo practice, a match with another player, a friend invitation or a public or private Coin tournament. The mobile practice library includes the solo campaign offline.

## Path of the sun

Defeat Ash at Ember Pass, Vesper at Rain Court and Kestrel at Frost Peak. Ash leaves longer openings. Vesper counters with Rush. Kestrel dodges visible attacks and can jump in from a distance. Wins unlock the next arena. Progress stays on this device and uses your player profile on the web. You can replay an earlier stage at any time.

## Controls

| Action | Keyboard | How it works |
| --- | --- | --- |
| Move | A and D or left and right | Walk toward or away from the rival. You always face one another. |
| Jump | W or up | Jump over an incoming attack. Strike in the air to close in. |
| Guard | S or down | Hold to block punches. Kicks and finishers deal 2 damage through guard. Rush deals 8. |
| Dodge | Shift | Step back with a brief window of invulnerability. The ring shows when you can dodge again. |
| Punch | J or Space | A fast strike for 8 damage. |
| Kick | K | A longer strike for 14 damage. |
| Rush | L | Spend the full gold meter to dash forward and deal 28 damage. |

On touchscreens, hold a direction with one thumb and use the action buttons with the other. Hold Punch or Kick to repeat. Link two hits and your third strike becomes a 20-damage finisher. A hit from your rival ends your combo.

## Results and recovery

Each fighter starts with 100 health. A knockout ends the fight. At 90 seconds the fighter with more health wins. Equal health at timeout or a simultaneous knockout is a draw. Brackets use the existing draw and replay rules.

The [shared simulation](../packages/shared/src/games/duskClash.ts) runs at 60 ticks per second. Online, [the server](../packages/server/src/matchmaking/duskPvp.ts) accepts sequenced controls from each seat's current socket. It waits for both players to sync before starting. A missed casual readiness deadline cancels play and refunds both stakes. The server computes outcomes and records results through the existing settlement and bracket services.

Solo fights can be paused. The online clock continues through a brief disconnection. Rejoin the running match during the reconnect window to reclaim your fighter. Disconnecting clears held controls and buffered attacks.

After a server restart, the fight pauses at the latest saved frame. Both players have 60 seconds to reconnect once the match is available. The same seats, health, movement, attacks and remaining time return. Controls from the old connection expire. If only one player returns to a started fight, the other loses by disconnect. If neither returns, or the fight never started, the usual cancellation or tournament retry rules apply. The server can finish a recorded result after a restart without charging another entry fee or awarding a second prize.

The regression suite covers combat and authority in `scripts/dusk-clash-check.ts` and `scripts/dusk-authority-check.ts`. The isolated database checks cover socket ownership, no-shows, invites, rematches, settlement and bracket results.
