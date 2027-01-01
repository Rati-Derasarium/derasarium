# Skybreak browser playtest

## 2.5D flight and ranged combat

- A 36 × 20 arena replaces the previous 26 × 12 flight limits. The inset map tracks the pilot, rivals, current view and latest ball or blast. The new pilot, scout and captain each have six painted poses.
- Player and rival attacks are ranged. Hold for 1.6 seconds, release and steer the 1.2-second beam. A blue marker tracks the last fireball through impact for 1.15 seconds.
- The revised combat suite initially passed 7 tests and failed 8 against the previous mechanics. A further landing test caught drift beyond the teleport target. All 17 simulation cases passed after the changes.
- Windows Chrome playthroughs on desktop (1280 × 720), emulated touch portrait (360 × 640) and landscape (844 × 390) passed 25 checks with 0 failures. Each run ended in victory with manual browser input directed by the visible rival health bars. The first desktop test sampled the marker after waiting for a screenshot and missed its expiry window. Sampling during its lifetime verified the marker and teleport cooldown.
- Another 20 browser checks passed with 0 failures across eight screen sizes. These cover two simultaneous touches, movement during charging, focus loss, rotation, pause, audio, defeat, a simulated lost graphics context and the Classic fallback.
- Physical phone feel, human aim and difficulty remain open for feedback.

## Initial prototype

The initial build follows [the plan](../PLAN.md). The web practice entry opens a single local encounter. Classic still opens the previous campaign and invitations still use the existing online game.

- Chrome on Windows, 1280 × 720 desktop and 360 × 640 emulated touch. In the first stationary combat test each averaged about 59 animation callbacks per second. Firing repeatedly in a fixed direction lost to the second wave.
- Taps on the arena now point at the selected location. Dragging Blast provides relative aiming. The opening waits for the first control input. The camera frames all living fighters and prioritizes the pilot on teleport.
- Browser tests used the visible rival health bars to aim via normal mouse clicks and touch events. Desktop, 360 × 640 portrait and 844 × 390 landscape each reached victory, replayed and returned via Classic. The run passed 18 checks with zero failures.
- A second pass covered eight viewport sizes, two-thumb charge while flying, blink, pause and resume, lost focus, mute, rotation, defeat and WebGL context loss. It passed 20 checks with zero failures.
- The standalone simulation checks are in [skybreak-playtest.ts](../scripts/skybreak-playtest.ts). The browser tests used emulation. A physical Android handset and the feel of manual flight still need player feedback.
