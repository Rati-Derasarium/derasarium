# Energy Fight • Skybreak

Build a playable 30-second solo encounter in the browser. Preserve the original 1v1 game, account progress, offline library and server-controlled multiplayer. Keep Classic practice accessible during the playtest. The prototype has no entry fee, prizes or online outcomes.

## Reference and direction

Use the linked flight sequence around 1:28 and the directional charge around 4:23 as movement references. Build original characters, silhouettes, setting, sound and effects. The fighter can move vertically through an open world. The camera follows the pilot across the entire arena, and the inset map shows the other fighters, the teleport target and the visible area. Keep the player, aim direction and closest threats visible on phones.

A bright floating island above a sea of clouds. A short, athletic pilot with dark windswept hair, jade and ivory flight gear and a trailing saffron scarf faces ember-armored outriders. Silhouettes, pose, scale, trails and knockback should sell the impact even with sound off.

## First playable

1. Start in a single arena against a scout, then fight a pair together. Defeat all three within 30 seconds. A knockout or time running out ends the run. Offer an immediate retry.
2. Aim independently by dragging on open space or pointing with the mouse. Hold to show an arrow and gather light. Release early for a traveling firework blast, or charge for a continuous piercing beam. All aim is manual. A full charge takes 1.6 seconds and the beam can be steered for 1.2 seconds.
3. Fly with the left thumb or WASD. Teleport to the newest ball or to its blue marker within 1.15 seconds of impact. Without a ball, travel along an active beam or dash. Use ranged attacks throughout. Use clearly telegraphed enemy attacks.
4. Show health, time and enemies left. Support mouse, keyboard and simultaneous touch, sound toggle, pause, tab loss, reduced motion, portrait, landscape, restart and exit.
5. Play through in Chrome on desktop and phone viewports. Compare motion, picture and input to the reference. Check for unfair spawns, offscreen hazards, illegible effects, dropped inputs, hidden controls, frame stalls and leaking resources. Iterate before review.

## Delivery

The simulation runs locally at fixed steps. Render six illustrated poses per fighter on the combat plane inside a 3D arena through Three.js inside the existing web client. Dynamically load the game. Keep generated art prompts in .prompts and a concise test record in .logs. Run focused tests and repository gates. Independently review the exact release before staging. Keep competitive play on its current rules until the prototype has player feedback.
