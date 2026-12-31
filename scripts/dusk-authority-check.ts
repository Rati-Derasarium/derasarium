import assert from "node:assert/strict";
import {
  createDusk, DUSK_DURATION_MS, DUSK_HZ, neutralDusk, resetDuskControls, stepDusk,
  type DuskEndedPayload, type DuskInput, type DuskStatePayload, type MatchResolvedPayload,
} from "@derasarium/shared";
import { DuskPvpRuntime, type DuskMatchCompletion } from "../packages/server/src/matchmaking/duskPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

function socket(userId: string) {
  const states: DuskStatePayload[] = [];
  const ended: DuskEndedPayload[] = [];
  const results: MatchResolvedPayload[] = [];
  const transport = {
    connected: true,
    data: { userId },
    emit(event: string, payload: unknown) {
      if (event === "dusk:state") states.push(payload as DuskStatePayload);
      if (event === "dusk:ended") ended.push(payload as DuskEndedPayload);
      if (event === "matchResolved") results.push(payload as MatchResolvedPayload);
    },
    get volatile() { return transport; },
  };
  return { transport, socket: transport as unknown as MatchmakingSocket, states, ended, results };
}

const matchId = "dusk-check";
const match = { matchId };
const frame = 1000 / DUSK_HZ;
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
  const received: DuskMatchCompletion[] = [];
  let noShows = 0;
  const runtime = new DuskPvpRuntime(() => clock);
  runtime.startSession({ matchId, seed: 41, p1: { userId: "a", socket: first.socket },
    p2: { userId: "b", socket: second.socket },
    onNoShow: () => { noShows++; },
    onComplete: result => { received.push(result); },
  });
  return {
    first, second, received, runtime,
    noShows: () => noShows,
    sync(target = first) { return runtime.handleSync(target.socket, match); },
    input(target: typeof first, seq: number, keys: Partial<DuskInput> = {}) {
      return runtime.handleInput(target.socket, { ...match, seq, input: { ...neutralDusk(), ...keys } });
    },
    wait(ms: number) { clock += ms; },
  };
}

test("combat rejects inputs and forfeits until both controllers sync", ({ first, second, runtime, sync, wait, input, received }) => {
  assert.deepEqual([first.states[0].seat, second.states[0].seat], [0, 1]);
  sync();
  wait(3000);
  sync();
  assert.equal(first.states.at(-1)?.state.tick, 0);
  assert.equal(input(first, 0, { x: 1 }), false);
  runtime.handleForfeit(first.socket, match);
  assert.equal(received.length, 0);
  sync(second);
  assert.equal(input(first, 0, { x: 1 }), true);
  wait(5 * frame);
  sync();
  assert.equal(first.states.at(-1)?.state.tick, 5);
});

test("a readiness no-show calls the refund path once, with no combat result", ({ first, second, runtime, sync, wait, received, noShows }) => {
  sync();
  wait(20_001);
  assert.equal(sync(second), false);
  runtime.handleForfeit(first.socket, match);
  assert.equal(noShows(), 1);
  assert.equal(received.length, 0);
  assert.equal(first.ended.length, 0);
});

test("replacing a transport before combat requires the new transport to sync", ({ first, second, runtime, sync, wait, input }) => {
  sync();
  const replacement = socket("a");
  assert.equal(runtime.rebindSocket(matchId, "a", replacement.socket), true);
  sync(second);
  assert.equal(sync(first), false);
  wait(4000);
  sync(second);
  assert.equal(second.states.at(-1)?.state.tick, 0);
  assert.equal(input(replacement, 0, { x: 1 }), false);
  sync(replacement);
  wait(3 * frame);
  sync(second);
  assert.equal(second.states.at(-1)?.state.tick, 3);
});

test("only the current seat may send finite controls and strictly increasing safe sequences", ({ first, second, runtime, sync, input }) => {
  sync();
  sync(second);
  const observer = socket("other");
  assert.equal(sync(observer), false);
  assert.equal(input(observer, 0, { x: 1 }), false);
  assert.equal(input(first, 0, { x: NaN }), false);
  assert.equal(input(first, 0, { x: 2 }), false);
  assert.equal(input(first, -1), false);
  assert.equal(input(first, 0.5), false);
  assert.equal(input(first, 1, { x: 1 }), true);
  assert.equal(input(first, 1), false);
  assert.equal(input(first, 0), false);
  const replacement = socket("a");
  assert.equal(runtime.rebindSocket(matchId, "a", replacement.socket), true);
  assert.equal(input(first, 2), false);
  assert.equal(input(replacement, 0, { x: -1 }), true);
  sync(replacement);
  assert.equal(replacement.states.at(-1)?.seq, 0);
});

test("same-tick presses and releases yield one simulation tick per button edge", ({ first, second, sync, wait, input }) => {
  sync();
  sync(second);
  const forward = { ...neutralDusk(), x: 1, jump: true };
  const back = { ...neutralDusk(), x: -1, dodge: true };
  input(first, 0, forward);
  input(first, 1, { x: 1 });
  input(second, 0, back);
  input(second, 1, { x: -1 });
  wait(2 * frame);
  sync();
  const expected = createDusk(41);
  stepDusk(expected, forward, back);
  stepDusk(expected, { ...neutralDusk(), x: 1 }, { ...neutralDusk(), x: -1 });
  assert.deepEqual(first.states.at(-1)?.state, expected);
});

test("disconnect and heartbeat expiry clear buffered presses and stale held controls", ({ first, second, runtime, sync, wait, input }) => {
  sync();
  sync(second);
  input(first, 0, { x: 1, jump: true });
  input(second, 0, { x: -1, guard: true });
  first.transport.connected = false;
  runtime.disconnectSocket(first.socket);
  const replacement = socket("a");
  assert.equal(runtime.rebindSocket(matchId, "a", replacement.socket), true);
  wait(40 * frame);
  sync(replacement);
  const expected = createDusk(41);
  for (let tick = 1; tick <= 40; tick++) {
    if (tick === 31) resetDuskControls(expected, 1);
    stepDusk(expected, neutralDusk(), tick <= 30 ? { ...neutralDusk(), x: -1, guard: true } : neutralDusk());
  }
  assert.deepEqual(replacement.states.at(-1)?.state, expected);
  assert.equal(replacement.states.at(-1)?.seq, -1);
});

test("a current disconnect can award a forfeit and its replay stays participant-only", ({ first, second, runtime, sync, received }) => {
  sync();
  sync(second);
  const resumed = socket("a");
  runtime.rebindSocket(matchId, "a", resumed.socket);
  assert.equal(runtime.forfeitByDisconnect(matchId, "a"), false);
  resumed.transport.connected = false;
  assert.equal(runtime.forfeitByDisconnect(matchId, "a"), true);
  runtime.handleForfeit(second.socket, match);
  assert.deepEqual(received, [{ winnerSeat: "p2", scoreP1: 100, scoreP2: 100, reason: "disconnect" }]);
  assert.equal(second.ended[0]?.outcome, "win");
  assert.equal(first.ended.length, 0);
  assert.equal(runtime.restoreResolvedMatch(socket("spectator").socket, matchId), false);
  const replay = socket("a");
  assert.equal(runtime.restoreResolvedMatch(replay.socket, matchId), true);
  assert.equal(replay.ended[0]?.outcome, "loss");
});

test("a verified hit gives the higher-health fighter the timeout win", ({ first, second, sync, input, wait, received }) => {
  sync();
  sync(second);
  input(first, 0, { x: 1 });
  wait(25 * frame);
  input(first, 1, { x: 1 });
  wait(25 * frame);
  input(first, 2, { punch: true });
  input(first, 3);
  wait(10 * frame);
  sync();
  assert.equal(first.states.at(-1)?.state.fighters[1].hp, 92);
  wait(DUSK_DURATION_MS);
  sync();
  assert.deepEqual(received, [{ winnerSeat: "p1", scoreP1: 100, scoreP2: 92, reason: "completed" }]);
});

test("played equal health yields a draw and no controls yield inactivity", ({ first, second, sync, input, wait, runtime, received }) => {
  sync();
  sync(second);
  input(first, 0, { x: 1 });
  wait(DUSK_DURATION_MS);
  sync();
  assert.deepEqual(received[0], { winnerSeat: null, scoreP1: 100, scoreP2: 100, reason: "completed" });
  assert.equal(first.ended[0]?.state.tick, DUSK_DURATION_MS / frame);
  runtime.startSession({ matchId, seed: 15, p1: { userId: "a", socket: first.socket },
    p2: { userId: "b", socket: second.socket }, onComplete: result => { received.push(result); } });
  sync();
  sync(second);
  wait(DUSK_DURATION_MS);
  sync();
  assert.deepEqual(received[1], { winnerSeat: null, scoreP1: 100, scoreP2: 100, reason: "inactivity" });
});

console.log(`Dusk Clash authority: ${passes} PASS, ${failures} FAIL`);
process.exitCode = failures ? 1 : 0;
