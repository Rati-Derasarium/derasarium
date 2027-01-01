import {
  createEnergy, ENERGY_AUTHORITY_VERSION, ENERGY_DURATION_MS, ENERGY_GAME_ID, ENERGY_HZ, isEnergyInput,
  neutralEnergy, resetEnergyControls, stepEnergy, type EnergyInput, type EnergyState,
} from "@derasarium/shared";
import type { MatchmakingSocket } from "./socketAuth";
import { RealtimeDuelRuntime } from "./realtimeDuel";
export type { RealtimeMatchCompletion as EnergyMatchCompletion } from "./realtimeDuel";

export function supportsEnergy(socket: MatchmakingSocket): boolean {
  return socket.handshake?.auth?.energyVersion === ENERGY_AUTHORITY_VERSION;
}

export class EnergyPvpRuntime extends RealtimeDuelRuntime<EnergyInput, EnergyState> {
  constructor(clock?: () => number) {
    super({
      gameId: ENERGY_GAME_ID,
      title: "Energy Fight",
      hz: ENERGY_HZ,
      durationMs: ENERGY_DURATION_MS,
      buttons: ["fire", "blink", "punch", "kick"],
      acted: (input) => Boolean(input.x || input.y || input.fire || input.blink || input.punch || input.kick),
      neutral: neutralEnergy,
      isInput: isEnergyInput,
      create: createEnergy,
      step: stepEnergy,
      resetControls: resetEnergyControls,
      emitState: (socket, payload) => socket.emit("energy:state", payload),
      emitEnded: (socket, payload) => socket.emit("energy:ended", payload),
      emitError: (socket, payload) => socket.emit("energy:error", payload),
    }, clock);
  }
}

export const energyPvpRuntime = new EnergyPvpRuntime();
