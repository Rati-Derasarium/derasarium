import { tournamentTestDatabase } from './tournament-test-database';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { io as connect, type Socket } from 'socket.io-client';
import {
  DUSK_GAME_ID, ENERGY_GAME_ID, ENERGY_AUTHORITY_VERSION, neutralDusk, neutralEnergy, type DuskStatePayload, type EnergyStatePayload,
} from '@derasarium/shared';
import { pool } from '../packages/server/src/db/client';
import { attachMatchmaking, waitForMatchmakingStartup, type MatchmakingServer } from '../packages/server/src/matchmaking';
import { AuthorityStore } from '../packages/server/src/competitions/authorityStore';
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence';
import type { FighterCheckpoint } from '../packages/server/src/matchmaking/fighterCheckpoint';
import { fixtureSession } from './security-test-session';

type Round = {
  id: string; match_id: string; stage: number; p1: string; p2: string; owner_id: ReturnType<typeof randomUUID>;
  fence: number; attempt: number; failures: number; start_at: Date; deadline: Date; ready_deadline: Date;
};
type Frame = EnergyStatePayload | DuskStatePayload;
type Player = { socket: Socket; frames: Map<string, Frame[]> };
const players = new Map<string, Player>();
let io: MatchmakingServer | undefined;
let url: string;
let passes = 0;

function pass(gameId: string, message: string) {
  passes++;
  console.log(`PASS ${gameId} ${message}`);
}

async function waitUntil<T>(label: string, read: () => T | undefined | Promise<T | undefined>, timeoutMs = 12000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const result = await read();
    if (result !== undefined) return result;
    if (Date.now() >= deadline) throw Error(`Timed out waiting for ${label}`);
    await sleep(25);
  }
}

async function boot() {
  const server = createServer();
  io = attachMatchmaking(server, { authorityOptions: { reconnectMs: 250 } });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  url = `http://127.0.0.1:${address.port}`;
  await waitForMatchmakingStartup();
}

async function shutdown() {
  if (io) await new Promise<void>(resolve => io!.close(() => resolve()));
  io = undefined;
  for (const { socket } of players.values()) socket.disconnect();
  players.clear();
  await waitForMatchmakingStartup();
}

async function player(userId: string, channel: string, instanceId?: string, legacy = false) {
  const socket = connect(url, { transports: ['websocket'], auth: { token: await fixtureSession(userId), energyVersion: legacy ? undefined : ENERGY_AUTHORITY_VERSION }, reconnection: false, autoConnect: false });
  const frames = new Map<string, Frame[]>();
  players.set(userId, { socket, frames });
  socket.on(`${channel}:state`, (frame: Frame) => {
    const previous = frames.get(frame.matchId) ?? [];
    if (previous.length >= 100) previous.shift();
    previous.push(frame);
    frames.set(frame.matchId, previous);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    socket.connect();
  });
  if (instanceId) socket.emit('authority:resume', { instanceId });
  return socket;
}

async function join(socket: Socket, templateId: string) {
  const joined = new Promise<{ instanceId: string }>((resolve, reject) => {
    socket.once('competition:joined', resolve);
    socket.once('competition:error', error => reject(Error(error.code)));
  });
  socket.emit('competition:join', { templateId });
  return (await joined).instanceId;
}

async function rounds(instanceId: string) {
  return (await pool.query<Round>(`SELECT r.id,r.match_id,r.owner_id,r.fence,r.start_at,r.deadline,b.ready_deadline,
    b.round AS stage,b.attempt,b.failures,h.player1_id AS p1,h.player2_id AS p2
    FROM competition_authority_runs r JOIN competition_bracket_matches b ON b.id=r.bracket_match_id
    JOIN matches_history h ON h.id=r.match_id WHERE r.instance_id=$1 ORDER BY b.round,b.position`, [instanceId])).rows;
}

async function checkpoint(runId: string) {
  const { rows } = await pool.query<{ data: FighterCheckpoint }>('SELECT data FROM fighter_checkpoints WHERE run_id=$1', [runId]);
  return rows[0]?.data;
}

async function waitForExpiry(runId: string) {
  await waitUntil('expired authority lease', async () => (await pool.query(`SELECT 1 FROM competition_authority_runs
    WHERE id=$1 AND lease_until<=clock_timestamp()`, [runId])).rowCount === 1 ? true : undefined);
}

function frame(round: Round, userId: string, predicate: (value: Frame) => boolean) {
  return waitUntil(`frame for ${round.match_id} and ${userId}`, () => players.get(userId)?.frames.get(round.match_id)?.find(predicate));
}

function emit(round: Round, userId: string, channel: string, action: string, data = {}) {
  players.get(userId)!.socket.emit(`${channel}:${action}`, { matchId: round.match_id, ...data });
}

async function receipts(runId: string) {
  return (await pool.query<{ id: string; score: number; reason: string; user_id: string }>(`SELECT v.id,v.score,v.reason,s.user_id
    FROM competition_authority_results v JOIN competition_authority_sessions s ON s.id=v.session_id WHERE s.run_id=$1 ORDER BY s.user_id`, [runId])).rows;
}

async function captures(instanceId: string) {
  return (await pool.query<{ id: string; status: string; settlement_key: string }>(`SELECT id,status,settlement_key FROM coin_tournament_reservations
    WHERE competition_instance_id=$1 ORDER BY user_id`, [instanceId])).rows;
}

async function sessionIds(runId: string) {
  return (await pool.query<{ id: string; user_id: string }>('SELECT id,user_id FROM competition_authority_sessions WHERE run_id=$1 ORDER BY user_id', [runId])).rows;
}

async function checkTournament(gameId: typeof ENERGY_GAME_ID | typeof DUSK_GAME_ID, recoveryStore: AuthorityStore) {
  const channel = gameId === ENERGY_GAME_ID ? 'energy' : 'dusk';
  const users = Array.from({ length: 4 }, (_, i) => `${channel}_restart_player_${i}`);
  const { rows: [product] } = await pool.query(`SELECT template_id,terms FROM competition_products
    WHERE game_id=$1 AND provenance='COINS' AND product='STANDARD' AND (terms->>'capacity')::int=4`, [gameId]);
  assert.ok(product);
  for (const id of users) {
    await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)", [id]);
    await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'fighter_restart_fixture')", [randomUUID(), id, product.terms.entryMinor]);
  }
  await boot();
  if (gameId === ENERGY_GAME_ID) {
    const stale = await player(users[0], channel, undefined, true);
    await assert.rejects(join(stale, product.template_id), /ENERGY_UPDATE_REQUIRED/);
    assert.equal((await pool.query('SELECT 1 FROM coin_tournament_reservations WHERE user_id=$1', [users[0]])).rowCount, 0);
    stale.disconnect();
    pass(gameId, 'stale tournament client rejected before reserving Coins');
  }
  let instanceId = '';
  for (const userId of users) {
    const socket = await player(userId, channel);
    const received = await join(socket, product.template_id);
    assert.equal(received, instanceId || received);
    instanceId = received;
  }
  const semifinal = await waitUntil('both semifinals', async () => {
    const playing = await rounds(instanceId);
    return playing.length === 2 && playing.every(round => round.start_at) ? playing : undefined;
  });
  for (const round of semifinal) {
    await Promise.all([round.p1, round.p2].map(userId => frame(round, userId, () => true)));
    emit(round, round.p1, channel, 'sync');
    emit(round, round.p2, channel, 'sync');
    await frame(round, round.p2, value => value.state.tick >= 3);
    emit(round, round.p2, channel, 'forfeit');
  }
  const final = await waitUntil('active final', async () => (await rounds(instanceId)).find(round => round.stage === 2 && round.start_at));
  const sessions = await sessionIds(final.id);
  const fees = await captures(instanceId);
  assert.equal(fees.length, users.length);
  assert.ok(fees.every(fee => fee.status === 'CAPTURED' && fee.settlement_key.startsWith(`tournament-capture:${instanceId}:`)));

  if (gameId === DUSK_GAME_ID) {
    await frame(final, final.p1, value => value.state.tick === 0);
    emit(final, final.p1, channel, 'sync');
    await shutdown();
    const waiting = await checkpoint(final.id);
    assert.equal(waiting?.started, false);
    assert.equal(waiting?.state.tick, 0);
    // Listen before the prior lease expires so the periodic recovery sweep can claim it.
    await boot();
    const first = await player(final.p1, channel, instanceId);
    assert.equal(await join(first, product.template_id), instanceId);
    const waitingFrame = await frame(final, final.p1, value => value.recovering === true);
    assert.deepEqual(waitingFrame.state, waiting?.state);
    const originalAttempt = (await rounds(instanceId)).find(round => round.stage === 2)!;
    assert.equal(originalAttempt.id, final.id);
    assert.equal(originalAttempt.attempt, 1);
    assert.deepEqual(originalAttempt.ready_deadline, final.ready_deadline);
    assert.deepEqual(await captures(instanceId), fees);
    await player(final.p2, channel, instanceId);
    await frame(final, final.p2, value => value.recovering === true);
    pass(gameId, 'periodic recovery keeps the pre-ready final and rejoining allocates no extra seat');
  }
  const initial = await frame(final, final.p1, () => true);
  emit(final, final.p1, channel, 'sync');
  emit(final, final.p2, channel, 'sync');
  await frame(final, final.p1, state => state.state.tick > 2);
  const input = channel === 'energy' ? { ...neutralEnergy(), x: 1 } : { ...neutralDusk(), x: 1 };
  emit(final, final.p1, channel, 'input', { seq: 1, input });
  await frame(final, final.p1, value => value.state.fighters[0].x !== initial.state.fighters[0].x);
  await shutdown();
  const saved = await checkpoint(final.id);
  assert.ok(saved?.started);
  assert.deepEqual(saved.players, [final.p1, final.p2]);
  assert.notEqual(saved.state.fighters[0].x, initial.state.fighters[0].x);
  await waitForExpiry(final.id);
  await recoveryStore.recover();
  assert.equal((await pool.query('SELECT 1 FROM competition_authority_decisions WHERE run_id=$1', [final.id])).rowCount, 0);
  pass(gameId, 'generic recovery preserves the expired final and its live board');

  await boot();
  const first = await player(final.p1, channel, instanceId);
  assert.equal(await join(first, product.template_id), instanceId);
  const paused = await frame(final, final.p1, value => value.recovering === true);
  emit(final, final.p1, channel, 'sync');
  await sleep(650);
  assert.equal(paused.seat, 0);
  assert.deepEqual(paused.state, saved.state);
  assert.equal((await receipts(final.id)).length, 0);
  assert.equal((await checkpoint(final.id))?.state.tick, saved.state.tick);
  assert.ok(players.get(final.p1)!.frames.get(final.match_id)!.every(value => value.state.tick === saved.state.tick));

  await player(final.p2, channel, instanceId);
  assert.equal((await frame(final, final.p2, value => value.recovering === true)).seat, 1);
  emit(final, final.p2, channel, 'sync');
  const live = await frame(final, final.p2, value => !value.recovering);
  assert.ok(live.state.tick >= saved.state.tick && live.state.tick <= saved.state.tick + 3);
  await frame(final, final.p2, value => value.state.tick > saved.state.tick);
  pass(gameId, 'the board pauses for both authenticated seats and resumes from its saved tick');

  const resumed = (await rounds(instanceId)).find(round => round.stage === 2)!;
  assert.equal(resumed.id, final.id);
  assert.equal(resumed.match_id, final.match_id);
  assert.equal(resumed.attempt, 1);
  assert.equal(resumed.failures, 0);
  assert.deepEqual(resumed.start_at, final.start_at);
  assert.deepEqual(resumed.deadline, final.deadline);
  assert.deepEqual(resumed.ready_deadline, final.ready_deadline);
  assert.deepEqual(await sessionIds(final.id), sessions);
  assert.ok(resumed.fence > final.fence);
  assert.deepEqual(await captures(instanceId), fees);
  const sameOwner = new AuthorityStore(resumed.owner_id);
  try { await assert.rejects(sameOwner.saveFighterRun(final.id, final.fence, saved), /AUTHORITY_FENCED/); }
  finally { await sameOwner.close(); }
  pass(gameId, 'claim preserves identity, deadlines and captures and rejects a stale fence');

  const loser = sessions.find(session => session.user_id === final.p1)!;
  const result = AuthorityStore.prototype.result;
  let partial: Awaited<ReturnType<typeof receipts>>;
  let terminal: FighterCheckpoint;
  AuthorityStore.prototype.result = async function (...args) {
    if (args[0] === final.id && args[1] === loser.id) throw Error('FIXTURE_INTERRUPT_RECEIPT');
    await result.apply(this, args);
  };
  try {
    emit(final, final.p1, channel, 'forfeit');
    ({ partial, terminal } = await waitUntil('terminal checkpoint and one receipt', async () => {
      const rows = await receipts(final.id);
      const savedResult = await checkpoint(final.id);
      return rows.length === 1 && savedResult?.completion ? { partial: rows, terminal: savedResult } : undefined;
    }));
    assert.equal(partial[0].user_id, final.p2);
    assert.equal(partial[0].score, terminal.completion!.scoreP2);
    assert.equal((await pool.query('SELECT 1 FROM competition_authority_decisions WHERE run_id=$1', [final.id])).rowCount, 0);
    await shutdown();
  } finally {
    AuthorityStore.prototype.result = result;
  }

  const apply = AuthorityStore.prototype.apply;
  AuthorityStore.prototype.apply = async function (id) {
    if (id === final.id) throw Error('FIXTURE_INTERRUPT_APPLICATION');
    return apply.call(this, id);
  };
  try {
    await waitForExpiry(final.id);
    await boot();
    await waitUntil('unapplied terminal decision', async () => (await pool.query(`SELECT 1 FROM competition_authority_decisions
      WHERE run_id=$1 AND kind='FORFEIT' AND winner_user_id=$2 AND applied_at IS NULL`, [final.id, final.p2])).rowCount === 1 ? true : undefined);
    const verified = await receipts(final.id);
    assert.equal(verified.length, 2);
    assert.deepEqual(verified.find(row => row.user_id === final.p2), partial[0]);
    assert.equal(verified.find(row => row.user_id === final.p1)?.score, terminal.completion!.scoreP1);
    assert.equal(verified.find(row => row.user_id === final.p1)?.reason, 'FORFEIT');
    assert.equal(await checkpoint(final.id), undefined);
    assert.equal((await pool.query('SELECT 1 FROM ledger_entries WHERE reason=$1', [`coin_tournament_prize:${instanceId}`])).rowCount, 0);
    pass(gameId, 'terminal replay fills the missing receipt and removes the checkpoint with the decision');
    await shutdown();
  } finally {
    AuthorityStore.prototype.apply = apply;
  }

  await boot();
  await waitUntil('recovered Coins settlement', async () => (await pool.query(`SELECT 1 FROM competition_tournaments
    WHERE instance_id=$1 AND state='SETTLED'`, [instanceId])).rowCount === 1 ? true : undefined);
  await recoveryStore.apply(final.id);
  const { rows: [root] } = await pool.query('SELECT state,winner_user_id,final_run_id FROM competition_tournaments WHERE instance_id=$1', [instanceId]);
  assert.deepEqual(root, { state: 'SETTLED', winner_user_id: final.p2, final_run_id: final.id });
  assert.deepEqual(await captures(instanceId), fees);
  assert.equal((await rounds(instanceId)).length, 3);
  const { rows: [history] } = await pool.query('SELECT status,winner_id,score_p1,score_p2 FROM matches_history WHERE id=$1', [final.match_id]);
  assert.deepEqual(history, { status: 'COMPLETED', winner_id: final.p2, score_p1: terminal.completion!.scoreP1, score_p2: terminal.completion!.scoreP2 });
  const { rows: [settled] } = await pool.query(`SELECT outcome,winner_user_id,total_awarded_coins FROM coin_tournament_settlements
    WHERE competition_instance_id=$1`, [instanceId]);
  assert.deepEqual(settled, { outcome: 'SETTLED', winner_user_id: final.p2, total_awarded_coins: product.terms.prizeMinor });
  const payouts = (await pool.query('SELECT user_id,amount FROM ledger_entries WHERE reason=$1', [`coin_tournament_prize:${instanceId}`])).rows;
  assert.deepEqual(payouts.map(row => ({ userId: row.user_id, amount: Number(row.amount) })), [{ userId: final.p2, amount: product.terms.prizeMinor }]);
  pass(gameId, 'settlement retries award one prize and leave every capture unchanged');
  await shutdown();
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const recoveryStore = new AuthorityStore();
  try {
    process.env.ENABLE_COIN_TOURNAMENTS = 'true';
    await ensureCoinTournamentCatalog();
    for (const gameId of [ENERGY_GAME_ID, DUSK_GAME_ID] as const) {
      await checkTournament(gameId, recoveryStore);
    }
  } finally {
    await shutdown();
    await recoveryStore.close();
    await cleanup();
  }
}

main().then(() => console.log(`Fighter tournament restart: ${passes} PASS, 0 FAIL`)).catch(error => {
  console.error(error);
  console.log(`Fighter tournament restart: ${passes} PASS, 1 FAIL`);
  process.exitCode = 1;
});
