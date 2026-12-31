import { tournamentTestDatabase } from './tournament-test-database';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { io as connect, type Socket } from 'socket.io-client';
import { RPS_GAME_ID, RPS_TARGET_WINS, type RpsStatePayload, type RpsSign } from '@derasarium/shared';
import { pool } from '../packages/server/src/db/client';
import { attachMatchmaking, waitForMatchmakingStartup, type MatchmakingServer } from '../packages/server/src/matchmaking';
import { AuthorityStore } from '../packages/server/src/competitions/authorityStore';
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence';
import type { RpsCheckpoint } from '../packages/server/src/matchmaking/rpsCheckpoint';
import { fixtureSession } from './security-test-session';

type Round = { id: string; match_id: string; stage: number; p1: string; p2: string; owner_id: ReturnType<typeof randomUUID>; fence: number; attempt: number; failures: number; start_at: Date };
type Player = { socket: Socket; states: Map<string, RpsStatePayload> };
const users = Array.from({ length: 4 }, (_, i) => `rps_restart_player_${i}`);
const players = new Map<string, Player>();
let io: MatchmakingServer | undefined;
let url: string;
let passes = 0;

function pass(message: string) {
  passes++;
  console.log(`PASS ${message}`);
}

async function waitUntil<T>(label: string, read: () => T | undefined | Promise<T | undefined>, timeoutMs = 12000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const value = await read();
    if (value !== undefined) return value;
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

async function player(userId: string, instanceId?: string) {
  const socket = connect(url, { transports: ['websocket'], auth: { token: await fixtureSession(userId) }, reconnection: false, autoConnect: false });
  const states = new Map<string, RpsStatePayload>();
  players.set(userId, { socket, states });
  socket.on('rps:state', (state: RpsStatePayload) => states.set(state.matchId, state));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    socket.connect();
  });
  if (instanceId) socket.emit('authority:resume', { instanceId });
  return socket;
}

async function rounds(instanceId: string) {
  const { rows } = await pool.query<Round>(`SELECT r.id,r.match_id,r.owner_id,r.fence,r.start_at,
    b.round AS stage,b.attempt,b.failures,h.player1_id AS p1,h.player2_id AS p2
    FROM competition_authority_runs r JOIN competition_bracket_matches b ON b.id=r.bracket_match_id
    JOIN matches_history h ON h.id=r.match_id WHERE r.instance_id=$1 ORDER BY b.round,b.position`, [instanceId]);
  return rows;
}

async function checkpoint(runId: string): Promise<RpsCheckpoint | undefined> {
  const { rows } = await pool.query<{ data: RpsCheckpoint }>('SELECT data FROM rps_checkpoints WHERE run_id=$1', [runId]);
  return rows[0]?.data;
}

async function waitForExpiry(runId: string) {
  await waitUntil('expired authority lease', async () => (await pool.query(`SELECT 1 FROM competition_authority_runs
    WHERE id=$1 AND lease_until<=clock_timestamp()`, [runId])).rowCount === 1 ? true : undefined);
}

function state(round: Round, userId: string, matches: (state: RpsStatePayload) => boolean) {
  return waitUntil(`state from ${userId}`, () => {
    const board = players.get(userId)?.states.get(round.match_id);
    return board && matches(board) ? board : undefined;
  });
}

function submit(round: Round, userId: string, number: number, sign: RpsSign) {
  players.get(userId)!.socket.emit('rps:submit', { matchId: round.match_id, round: number, sign });
}

async function play(round: Round, number: number, p1: RpsSign, p2: RpsSign) {
  await Promise.all([round.p1, round.p2].map(userId => state(round, userId, board => board.round === number && board.resumeBy === undefined)));
  submit(round, round.p1, number, p1);
  submit(round, round.p2, number, p2);
}

async function receipts(runId: string) {
  const { rows } = await pool.query<{ id: string; score: number; reason: string; user_id: string }>(`SELECT v.id,v.score,v.reason,s.user_id
    FROM competition_authority_results v JOIN competition_authority_sessions s ON s.id=v.session_id WHERE s.run_id=$1 ORDER BY s.user_id`, [runId]);
  return rows;
}

async function captures(instanceId: string) {
  return (await pool.query<{ id: string; status: string; settlement_key: string }>(`SELECT id,status,settlement_key FROM coin_tournament_reservations
    WHERE competition_instance_id=$1 ORDER BY user_id`, [instanceId])).rows;
}

async function sessionIds(runId: string) {
  return (await pool.query<{ id: string; user_id: string }>('SELECT id,user_id FROM competition_authority_sessions WHERE run_id=$1 ORDER BY user_id', [runId])).rows;
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const recoveryStore = new AuthorityStore();
  try {
    process.env.ENABLE_COIN_TOURNAMENTS = 'true';
    await ensureCoinTournamentCatalog();
    const { rows: [product] } = await pool.query(`SELECT template_id,terms FROM competition_products
      WHERE game_id=$1 AND provenance='COINS' AND product='STANDARD' AND (terms->>'capacity')::int=4`, [RPS_GAME_ID]);
    assert.ok(product);
    for (const id of users) {
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)", [id]);
      await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'rps_restart_fixture')", [randomUUID(), id, product.terms.entryMinor]);
    }
    await boot();
    let instanceId = '';
    for (const userId of users) {
      const socket = await player(userId);
      const joined = new Promise<{ instanceId: string }>((resolve, reject) => {
        socket.once('competition:joined', resolve);
        socket.once('competition:error', error => reject(Error(error.code)));
      });
      socket.emit('competition:join', { templateId: product.template_id });
      const received = (await joined).instanceId;
      assert.equal(received, instanceId || received);
      instanceId = received;
    }
    const semifinals = await waitUntil('both semifinals', async () => {
      const playing = await rounds(instanceId);
      return playing.length === 2 && playing.every(round => round.start_at) ? playing : undefined;
    });
    await Promise.all(semifinals.map(async round => {
      for (let number = 1; number <= RPS_TARGET_WINS; number++) await play(round, number, 'rock', 'scissors');
    }));
    const final = await waitUntil('active final', async () => (await rounds(instanceId)).find(round => round.stage === 2 && round.start_at));
    const sessions = await sessionIds(final.id);
    const fees = await captures(instanceId);
    assert.equal(fees.length, users.length);
    assert.ok(fees.every(fee => fee.status === 'CAPTURED' && fee.settlement_key.startsWith(`tournament-capture:${instanceId}:`)));
    await play(final, 1, 'paper', 'scissors');
    await state(final, final.p1, board => board.round === 2);
    submit(final, final.p1, 2, 'rock');
    const before = await state(final, final.p1, board => board.yourSign === 'rock');
    await shutdown();
    const saved = await checkpoint(final.id);
    assert.ok(saved);
    assert.equal(saved.p1.userId, final.p1);
    assert.equal(saved.p2.userId, final.p2);
    assert.equal(saved.p1.sign, 'rock');
    assert.equal(saved.p2.score, 1);
    assert.deepEqual(saved.lastRound?.p1, before.lastRound);
    await waitForExpiry(final.id);
    await recoveryStore.recover();
    assert.equal((await pool.query('SELECT 1 FROM competition_authority_decisions WHERE run_id=$1', [final.id])).rowCount, 0);
    pass('lease expiry preserves the locked sign and previous round without an owner-loss decision');

    await boot();
    await player(final.p1, instanceId);
    const paused = await state(final, final.p1, board => board.resumeBy !== undefined);
    await sleep(550); // Longer than ordinary disconnect grace, with the opposing seat still absent.
    assert.equal(paused.yourSign, 'rock');
    assert.equal(paused.opponentScore, 1);
    assert.deepEqual(paused.lastRound, before.lastRound);
    assert.equal((await receipts(final.id)).length, 0);
    await player(final.p2, instanceId);
    const active = await state(final, final.p2, board => board.resumeBy === undefined);
    assert.equal(active.round, 2);
    assert.equal(active.yourScore, 1);
    assert.equal(active.opponentLocked, true);
    assert.equal(active.yourSign, null);
    assert.ok(Math.abs(active.deadlineAt - active.serverTime - saved.remainingMs) < 100);
    pass('reconnect waits for both tournament seats and resumes the same private views and clock');

    const resumed = (await rounds(instanceId)).find(round => round.stage === 2)!;
    assert.equal(resumed.id, final.id);
    assert.equal(resumed.match_id, final.match_id);
    assert.equal(resumed.attempt, 1);
    assert.equal(resumed.failures, 0);
    assert.deepEqual(resumed.start_at, final.start_at);
    assert.deepEqual(await sessionIds(final.id), sessions);
    assert.ok(resumed.fence > final.fence);
    assert.deepEqual(await captures(instanceId), fees);
    const sameOwner = new AuthorityStore(resumed.owner_id);
    try { await assert.rejects(sameOwner.saveRpsRun(final.id, final.fence, saved), /AUTHORITY_FENCED/); }
    finally { await sameOwner.close(); }
    pass('claim keeps the match, attempt, start and captures and rejects a stale same-owner fence');

    submit(final, final.p2, 2, 'paper');
    await state(final, final.p2, board => board.round === 3 && board.yourScore === 2);
    const { rows: [loser] } = await pool.query<{ id: string }>(`SELECT id FROM competition_authority_sessions WHERE run_id=$1 AND user_id=$2`, [final.id, final.p1]);
    const result = AuthorityStore.prototype.result;
    let partial: Awaited<ReturnType<typeof receipts>>;
    // Fail just the losing receipt to reproduce a crash after a terminal checkpoint and one durable receipt.
    AuthorityStore.prototype.result = async function (...args) {
      if (args[0] === final.id && args[1] === loser.id) throw Error('FIXTURE_INTERRUPT_RECEIPT');
      await result.apply(this, args);
    };
    try {
      await play(final, 3, 'rock', 'paper');
      partial = await waitUntil('partially persisted result', async () => {
        const rows = await receipts(final.id);
        return rows.length === 1 && (await checkpoint(final.id))?.completion ? rows : undefined;
      });
      assert.equal(partial[0].score, 3);
      assert.equal(partial[0].user_id, final.p2);
      assert.equal((await pool.query('SELECT 1 FROM competition_authority_decisions WHERE run_id=$1', [final.id])).rowCount, 0);
      await shutdown();
    } finally {
      AuthorityStore.prototype.result = result;
    }
    await waitForExpiry(final.id);
    await boot(); // Terminal checkpoints replay without either player socket.
    await waitUntil('terminal decision applied', async () => (await pool.query(`SELECT 1 FROM competition_authority_decisions
      WHERE run_id=$1 AND kind='WIN' AND winner_user_id=$2 AND applied_at IS NOT NULL`, [final.id, final.p2])).rowCount === 1 ? true : undefined);
    const verified = await receipts(final.id);
    assert.equal(verified.length, 2);
    assert.deepEqual(verified.find(row => row.user_id === final.p2), partial[0]);
    assert.equal(verified.find(row => row.user_id === final.p1)?.score, 0);
    assert.ok(verified.every(row => row.reason === 'COMPLETED'));
    assert.equal(await checkpoint(final.id), undefined);
    pass('terminal replay retains the existing receipt, writes the missing score and removes the checkpoint');

    await recoveryStore.apply(final.id);
    const { rows: [root] } = await pool.query('SELECT state,winner_user_id,final_run_id FROM competition_tournaments WHERE instance_id=$1', [instanceId]);
    assert.deepEqual(root, { state: 'SETTLED', winner_user_id: final.p2, final_run_id: final.id });
    assert.deepEqual(await captures(instanceId), fees);
    assert.equal((await rounds(instanceId)).length, 3);
    const { rows: [history] } = await pool.query('SELECT status,winner_id,score_p1,score_p2 FROM matches_history WHERE id=$1', [final.match_id]);
    assert.deepEqual(history, { status: 'COMPLETED', winner_id: final.p2, score_p1: 0, score_p2: 3 });
    const { rows: [settled] } = await pool.query(`SELECT outcome,winner_user_id,total_awarded_coins FROM coin_tournament_settlements
      WHERE competition_instance_id=$1`, [instanceId]);
    assert.deepEqual(settled, { outcome: 'SETTLED', winner_user_id: final.p2, total_awarded_coins: product.terms.prizeMinor });
    const payouts = (await pool.query('SELECT user_id,amount FROM ledger_entries WHERE reason=$1', [`coin_tournament_prize:${instanceId}`])).rows;
    assert.deepEqual(payouts.map(row => ({ userId: row.user_id, amount: Number(row.amount) })), [{ userId: final.p2, amount: product.terms.prizeMinor }]);
    pass('the original final publishes its exact scores, awards one prize and leaves all captures unchanged');
  } finally {
    await shutdown();
    await recoveryStore.close();
    await cleanup();
  }
}

main().then(() => console.log(`RPS tournament restart: ${passes} PASS, 0 FAIL`)).catch(error => {
  console.error(error);
  console.log(`RPS tournament restart: ${passes} PASS, 1 FAIL`);
  process.exitCode = 1;
});
