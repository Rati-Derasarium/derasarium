import "./require-disposable-test-database.ts";
import { GAME_MANIFESTS, type GameManifest } from "@derasarium/shared";

// The live catalog has no client-scored games. These isolated protocol tests
// still exercise old score packets, watchdog refunds and settlement races.
// Load before queue.ts copies the casual ids. Never register a certified game,
// a playable module, or an entry in the server's rating/competition map.
export const TEST_ARCADE = "test-legacy-arcade";
const fixture: GameManifest = {
  id: TEST_ARCADE, title: "Protocol fixture", tagline: "", genre: "reflex-timing",
  modes: ["casual"], certified: false, certificationScope: "OUT_OF_SCOPE",
  i18nKeyPrefix: "", thumbnail: "", modulePath: "",
  matchConfig: { defaultDurationSec: 120, tieBreaker: "draw", minPlayers: 2, maxPlayers: 2 },
};
function register(manifests: readonly GameManifest[]) {
  if (!manifests.some(game => game.id === TEST_ARCADE)) (manifests as GameManifest[]).push(fixture);
}
register(GAME_MANIFESTS);

// Under tsx a dynamic import can load a separate ESM copy of the registry.
export async function registerDynamicArcadeFixture() {
  register((await import("@derasarium/shared")).GAME_MANIFESTS);
}
