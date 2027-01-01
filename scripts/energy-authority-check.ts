import assert from "node:assert/strict";
import {
  createEnergy, ENERGY_BURST_TICKS, ENERGY_CHARGE, ENERGY_DURATION_MS, ENERGY_GAME_ID, ENERGY_HZ, ENERGY_SHOTS, neutralEnergy, stepEnergy,
  type EnergyEndedPayload, type EnergyInput, type EnergyState, type EnergyStatePayload, type MatchResolvedPayload,
} from "@derasarium/shared";
import { EnergyPvpRuntime, type EnergyMatchCompletion } from "../packages/server/src/matchmaking/energyPvp";
import { initialFighterCheckpoint, parseFighterCheckpoint } from "../packages/server/src/matchmaking/fighterCheckpoint";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

function socket(userId: string) {
  const states: EnergyStatePayload[] = [];
  const ended: EnergyEndedPayload[] = [];
  const results: MatchResolvedPayload[] = [];
  const transport = {
    connected: true,
    data: { userId },
    emit(event: string, payload: unknown) {
      if (event === "energy:state") states.push(payload as EnergyStatePayload);
      if (event === "energy:ended") ended.push(payload as EnergyEndedPayload);
      if (event === "matchResolved") results.push(payload as MatchResolvedPayload);
    },
    get volatile() { return transport; },
  };
  return { transport, socket: transport as unknown as MatchmakingSocket, states, ended, results };
}

const matchId = "energy-check";
const match = { matchId };
const frame = 1000 / ENERGY_HZ;
let passes = 0, failures = 0;

function test(name: string, checks: (fixture: ReturnType<typeof setup>) => void) {
  const fixture = setup();
  try {
    checks(fixture);
    console.log("PASS", name);
    passes++;
  } catch (error) {
    console.error("FAIL", name, error);
    failures++;
  } finally {
    fixture.runtime.close();
  }
}

function setup() {
  let clock = 0;
  const first = socket("a"), second = socket("b");
  const received: EnergyMatchCompletion[] = [];
  const runtime = new EnergyPvpRuntime(() => clock);
  runtime.startSession({ matchId, seed: 41, p1: { userId: "a", socket: first.socket },
    p2: { userId: "b", socket: second.socket },
    onComplete: result => { received.push(result); },
  });
  return {
    first, second, received, runtime,
    sync(target = first) { return runtime.handleSync(target.socket, match); },
    input(target: typeof first, seq: number, keys: Partial<EnergyInput> = {}) {
      return runtime.handleInput(target.socket, { ...match, seq, input: { ...neutralEnergy(), ...keys } });
    },
    wait(ms: number) { clock += ms; },
  };
}

test("both seats receive private seat assignments and early sync starts only after both are ready", ({ first, second, sync, wait }) => {
  assert.deepEqual([first.states[0].seat, second.states[0].seat], [0, 1]);
  sync();
  wait(1000);
  sync();
  assert.equal(first.states.at(-1)?.state.tick, 0);
  sync(second);
  wait(5 * frame);
  sync();
  assert.equal(first.states.at(-1)?.state.tick, 5);
  assert.equal(first.states[0].state.tick, 0);
});

test("countdown falls back to the bounded start time", ({ sync, first, wait }) => {
  wait(2500);
  sync();
  assert.equal(first.states.at(-1)?.state.tick, 6);
});

test("shape validation and transport fencing reject spectators, malformed controls and replayed sequences", ({ first, second, sync, input, runtime }) => {
  const stranger = socket("other");
  const duplicate = socket("a");
  assert.equal(sync(stranger), false);
  assert.equal(input(duplicate, 1, { x: 1 }), false);
  assert.equal(input(first, 0, { x: NaN }), false);
  assert.equal(input(first, 0, { x: 2 }), false);
  assert.equal(input(first, -1), false);
  assert.equal(input(first, 0.5), false);
  assert.equal(input(first, 1, { x: 1 }), true);
  assert.equal(input(first, 1), false);
  assert.equal(input(first, 0), false);
  assert.equal(runtime.rebindSocket(matchId, "a", duplicate.socket), true);
  assert.equal(input(first, 2), false);
  assert.equal(input(duplicate, 0, { y: 1 }), true);
  sync(duplicate);
  sync(second);
  assert.equal(duplicate.states.at(-1)?.seq, 0);
});

test("a fire tap and blink tap survive press and release in the same tick", ({ first, second, sync, input, wait }) => {
  sync();
  sync(second);
  input(first, 0, { fire: true });
  input(first, 1);
  input(second, 0, { blink: true });
  input(second, 1);
  wait(2 * frame);
  sync();
  const state = first.states.at(-1)?.state;
  assert.ok(state);
  assert.equal(state.bolts.length, 1);
  assert.equal(state.fighters[1].blinkCd, 98);
});

test("controller loss clears stale movement and charge without launching a shot", ({ first, second, runtime, sync, input, wait }) => {
  sync();
  sync(second);
  input(first, 0, { fire: true, x: 1 });
  wait(10 * frame);
  sync(second);
  assert.ok((second.states.at(-1)?.state.fighters[0].charge ?? 0) > 0);
  first.transport.connected = false;
  runtime.disconnectSocket(first.socket);
  const newSocket = socket("a");
  assert.equal(runtime.rebindSocket(matchId, "a", newSocket.socket), true);
  wait(10 * frame);
  sync(newSocket);
  const state = newSocket.states.at(-1)?.state;
  assert.ok(state);
  assert.equal(state.fighters[0].charge, 0);
  assert.equal(state.bolts.length, 0);
  assert.equal(state.fighters[0].x > 450 && state.fighters[0].x < 610, true);
  assert.equal(newSocket.states.at(-1)?.seq, -1);
});

test("missing input heartbeats cancel a held charge", ({ first, second, sync, input, wait }) => {
  sync();
  sync(second);
  input(first, 0, { fire: true });
  wait(650);
  sync();
  const state = first.states.at(-1)?.state;
  assert.ok(state);
  assert.equal(state.fighters[0].charge, 0);
  assert.equal(state.bolts.length, 0);
});

test("normal timeout compares verified health and settles exactly once", ({ first, second, sync, input, wait, received, runtime }) => {
  sync();
  sync(second);
  input(first, 0, { fire: true });
  wait(frame);
  input(first, 1);
  wait(ENERGY_DURATION_MS);
  sync();
  assert.equal(first.ended[0]?.outcome, "win");
  assert.equal(second.ended[0]?.outcome, "loss");
  assert.equal(first.ended[0]?.state.tick, Math.round(ENERGY_DURATION_MS / frame));
  assert.equal(received[0]?.reason, "completed");
  assert.ok((received[0]?.scoreP2 ?? 100) < 100);
  runtime.handleForfeit(second.socket, match);
  assert.equal(received.length, 1);
});

test("reports preserve health for an early forfeit and stay participant-only", ({ first, second, runtime, received }) => {
  const observer = socket("observer");
  runtime.handleForfeit(second.socket, match);
  assert.deepEqual(received, [{ winnerSeat: "p1", scoreP1: 100, scoreP2: 100, reason: "forfeit" }]);
  assert.equal(first.ended[0]?.winnerId, "a");
  assert.equal(second.ended[0]?.outcome, "loss");
  assert.equal(runtime.restoreResolvedMatch(observer.socket, matchId), false);
  assert.equal(runtime.restoreResolvedMatch(socket("a").socket, matchId), true);
});

test("disconnect decisions respect a new controller, then forfeit only when grace expires", ({ first, second, runtime, received }) => {
  first.transport.connected = false;
  runtime.disconnectSocket(first.socket);
  const resumed = socket("a");
  runtime.rebindSocket(matchId, "a", resumed.socket);
  assert.equal(runtime.forfeitByDisconnect(matchId, "a"), false);
  resumed.transport.connected = false;
  assert.equal(runtime.forfeitByDisconnect(matchId, "a"), true);
  assert.equal(second.ended[0]?.outcome, "win");
  assert.equal(received[0]?.reason, "disconnect");
});

test("double disconnect, inactivity and played draws give no winning seat", ({ first, second, runtime, wait, sync, received }) => {
  first.transport.connected = false;
  second.transport.connected = false;
  runtime.forfeitByDisconnect(matchId, "a");
  assert.equal(received[0]?.winnerSeat, null);
  assert.equal(received[0]?.reason, "disconnect");

  first.transport.connected = true;
  second.transport.connected = true;
  runtime.startSession({ matchId, seed: 15, p1: { userId: "a", socket: first.socket },
    p2: { userId: "b", socket: second.socket }, onComplete: result => { received.push(result); } });
  sync();
  sync(second);
  wait(ENERGY_DURATION_MS);
  sync();
  assert.equal(received[1]?.winnerSeat, null);
  assert.equal(received[1]?.reason, "inactivity");

  runtime.startSession({ matchId, seed: 15, p1: { userId: "a", socket: first.socket },
    p2: { userId: "b", socket: second.socket }, onComplete: result => { received.push(result); } });
  sync();
  sync(second);
  runtime.handleInput(first.socket, { matchId, seq: 0, input: { ...neutralEnergy(), x: 1 } });
  wait(ENERGY_DURATION_MS);
  sync();
  assert.equal(received[2]?.winnerSeat, null);
  assert.equal(received[2]?.reason, "completed");
});

test("runtime matches direct engine steps with the same seed and input", ({ first, second, sync, input, wait }) => {
  sync();
  sync(second);
  input(first, 0, { x: 1, blink: true });
  input(second, 0, { y: -1, fire: true });
  const expected = createEnergy(41);
  for (let i = 0; i < 20; i++) {
    stepEnergy(expected, { ...neutralEnergy(), x: 1, blink: true }, { ...neutralEnergy(), y: -1, fire: true });
  }
  wait(20 * frame);
  sync();
  assert.deepEqual(first.states.at(-1)?.state, expected);
});

test("closing removes gameplay timers and replay receipts", ({ runtime, first, sync, wait, received }) => {
  runtime.close();
  wait(ENERGY_DURATION_MS + 2400);
  assert.equal(sync(), false);
  assert.equal(runtime.restoreResolvedMatch(first.socket, matchId), false);
  assert.equal(received.length, 0);
});

test("manual aim survives a tap and only attacks or movement mark a player active", ({ first, second, sync, input, wait, received }) => {
  sync();
  sync(second);
  assert.equal(input(first, 0, { aimX: 1 }), false);
  assert.equal(input(first, 0, { aimX: 0, aimY: -1 }), true);
  wait(frame);
  sync();
  assert.deepEqual([first.states.at(-1)?.state.fighters[0].aimX, first.states.at(-1)?.state.fighters[0].aimY], [0, -1]);
  wait(ENERGY_DURATION_MS);
  sync();
  assert.equal(received[0]?.reason, "inactivity");
});

test("punch and kick edges survive press and release between server ticks", ({ first, second, sync, input, wait }) => {
  sync();
  sync(second);
  input(first, 0, { punch: true, aimX: 0, aimY: -1 });
  input(first, 1, { aimX: 0, aimY: -1 });
  input(second, 0, { kick: true });
  input(second, 1);
  wait(2 * frame);
  sync();
  const state = first.states.at(-1)?.state;
  assert.ok(state);
  assert.deepEqual(state.fighters.map(({ strike, kicking }) => [strike, kicking]), [[9, false], [14, true]]);
  assert.deepEqual(state.fighters.map(({ aimX, aimY }) => [aimX, aimY]), [[0, -1], [-1, 0]]);
  assert.deepEqual(state.bolts, []);
});

const checkpoint = () => initialFighterCheckpoint(ENERGY_GAME_ID, matchId, 41, "a", "b");
const readCheckpoint = (row: unknown) => parseFighterCheckpoint(row, ENERGY_GAME_ID, matchId, 41, "a", "b");

test("v2 checkpoint round trips active blast and burst data", () => {
  const row = checkpoint();
  const state = row.state as EnergyState;
  row.started = true;
  state.tick = 80;
  state.bolts.push({ x: 1100, y: 654, vx: ENERGY_SHOTS[1].speed, vy: 0, owner: 0, power: 1, id: 144 });
  state.bursts.push({ x: 0, y: 740, owner: 1, power: 2, radius: ENERGY_SHOTS[2].radius, age: 13, id: 121 });
  assert.deepEqual(readCheckpoint(structuredClone(row)), row);
});

test("v2 rejects invalid directions, forged speeds, stale or duplicate bursts and legacy shapes", () => {
  const row = checkpoint();
  row.started = true;
  const s = row.state as EnergyState;
  s.tick = 80;
  s.bolts.push({ x: 1100, y: 654, vx: ENERGY_SHOTS[1].speed, vy: 0, owner: 0, power: 1, id: 144 });
  s.bursts.push({ x: 0, y: 740, owner: 1, power: 2, radius: ENERGY_SHOTS[2].radius, age: 13, id: 121 });
  const changes: Array<(state: EnergyState) => void> = [
    (state) => { state.fighters[0].aimX = 0.5; },
    (state) => { state.fighters[0].kicking = true; },
    (state) => { Reflect.set(state.fighters[0], "aimX", "1"); },
    (state) => { state.bolts[0].vx = 14; },
    (state) => { state.bursts[0].age = ENERGY_BURST_TICKS; },
    (state) => { state.bursts[0].age = 17; state.bursts[0].id = 161; },
    (state) => { state.bursts[0] = { ...state.bursts[0], id: 144, owner: 0 }; },
    (state) => { state.bursts[0].radius++; },
    (state) => { Reflect.deleteProperty(state, "bursts"); },
  ];
  for (const change of changes) {
    const modified = structuredClone(row);
    change(modified.state as EnergyState);
    assert.throws(() => readCheckpoint(modified), /INVALID_FIGHTER_CHECKPOINT/);
  }
});

test("v1 checkpoints upgrade fighter positions, charge and in-flight bolt direction without mutating the saved frame", () => {
  const old = checkpoint();
  const { bolts, fighters, tick, done, arena } = old.state as EnergyState;
  const legacy = {
    ...old, version: 1, started: true, revision: 47,
    state: {
      tick: tick + 78, done, arena,
      fighters: fighters.map(({ aimX, aimY, kicking, ...f }, seat) => ({
        ...f, x: seat ? 980 : 300, y: 360, origin: { x: seat ? 980 : 300, y: 360 }, charge: seat ? 0 : 32,
      })),
      bolts: [...bolts, { x: 800, y: 500, vx: 17 * 0.6, vy: 17 * 0.8, owner: 0, power: 2, id: 144 }],
    },
  };
  const unchanged = structuredClone(legacy);
  const restored = readCheckpoint(legacy);
  assert.deepEqual(legacy, unchanged);
  assert.equal(restored.version, 2);
  assert.equal(restored.revision, 47);
  const state = restored.state as EnergyState;
  assert.deepEqual(state.fighters.map(({ x, y, aimX, charge }) => [x, y, aimX, charge]), [[450, 540, 1, ENERGY_CHARGE], [1470, 540, -1, 0]]);
  assert.deepEqual([state.bolts[0].x, state.bolts[0].y], [1200, 750]);
  assert.ok(Math.abs(state.bolts[0].vx - ENERGY_SHOTS[2].speed * 0.6) < 1e-6);
  assert.ok(Math.abs(state.bolts[0].vy - ENERGY_SHOTS[2].speed * 0.8) < 1e-6);
  assert.deepEqual(readCheckpoint(restored), restored);
  legacy.state.bolts[0].vx = ENERGY_SHOTS[2].speed;
  assert.throws(() => readCheckpoint(legacy), /INVALID_FIGHTER_CHECKPOINT/);
});


console.log(`Energy Fight authority: ${passes} PASS, ${failures} FAIL`);
process.exitCode = failures ? 1 : 0;
