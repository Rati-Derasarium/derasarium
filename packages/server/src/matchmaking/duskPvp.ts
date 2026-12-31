import {
  createDusk, DUSK_DURATION_MS, DUSK_GAME_ID, DUSK_HZ, isDuskInput,
  neutralDusk, resetDuskControls, stepDusk, type DuskInput, type DuskState,
} from "@derasarium/shared";
import { RealtimeDuelRuntime } from "./realtimeDuel";
export type { RealtimeMatchCompletion as DuskMatchCompletion } from "./realtimeDuel";

export class DuskPvpRuntime extends RealtimeDuelRuntime<DuskInput, DuskState> {
  constructor(clock?: () => number) {
    super({
      gameId: DUSK_GAME_ID,
      title: "Dusk Clash",
      hz: DUSK_HZ,
      durationMs: DUSK_DURATION_MS,
      readyTimeoutMs: 20_000,
      buttons: ["jump", "punch", "kick", "guard", "dodge", "special"],
      neutral: neutralDusk,
      isInput: isDuskInput,
      create: createDusk,
      step: stepDusk,
      resetControls: resetDuskControls,
      emitState: (socket, payload) => socket.emit("dusk:state", payload),
      emitEnded: (socket, payload) => socket.emit("dusk:ended", payload),
      emitError: (socket, payload) => socket.emit("dusk:error", payload),
    }, clock);
  }
}

export const duskPvpRuntime = new DuskPvpRuntime();
