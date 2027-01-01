# Skybreak browser playtest

The initial build follows [the plan](../PLAN.md). The web practice entry opens a single local encounter. Classic still opens the previous campaign and invitations still use the existing online game.

- Chrome on Windows, 1280 × 720 desktop and 360 × 640 emulated touch. In the first stationary combat test each averaged about 59 animation callbacks per second. Firing repeatedly in a fixed direction lost to the second wave.
- Taps on the arena now point at the selected location. Dragging Blast provides relative aiming. The opening waits for the first control input. The camera frames all living fighters and prioritizes the pilot on teleport.
- Browser tests used the visible rival health bars to aim via normal mouse clicks and touch events. Desktop, 360 × 640 portrait and 844 × 390 landscape each reached victory, replayed and returned via Classic. The run passed 18 checks with zero failures.
- A second pass covered eight viewport sizes, two-thumb charge while flying, blink, pause and resume, lost focus, mute, rotation, defeat and WebGL context loss. It passed 20 checks with zero failures.
- The standalone simulation checks are in [skybreak-playtest.ts](../scripts/skybreak-playtest.ts). The browser tests used emulation. A physical Android handset and the feel of manual flight still need player feedback.
