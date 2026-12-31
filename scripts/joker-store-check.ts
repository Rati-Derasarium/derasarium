import { tournamentTestDatabase } from './tournament-test-database';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { advance, bot, newGame } from '@derasarium/games/georgian-joker/rules';
import { DEFAULT_COIN_ENTRY } from '@derasarium/shared';
import { finishNines, recoverNines, startNines } from '../packages/server/src/competitions/ninesTournament';
import { pool } from '../packages/server/src/db/client';
import type { JokerCheckpoint } from '../packages/server/src/matchmaking/jokerCheckpoint';
import { JokerStore } from '../packages/server/src/matchmaking/jokerStore';

let passes = 0;
let failures = 0;

function check(label: string, ok: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (ok) passes++;
  else failures++;
}

async function rejects(label: string, message: string, run: () => Promise<unknown>) {
  try {
    await run();
    check(label, false);
  } catch (error) {
    check(label, error instanceof Error && error.message === message);
  }
}

const users = Array.from({ length: 4 }, (_, index) => `joker_store_test_${index}`);

function checkpoint(format: 'quick' | 'tournament' = 'quick'): JokerCheckpoint {
  return {
    id: randomUUID(), version: 1, revision: 1, format, code: null, remainingMs: 19_217,
    game: newGame(947, format === 'quick' ? 'quick' : 'nines', false),
    seats: users.map((userId, index) => ({ userId, name: `Joker player ${index}`, forfeited: false, timeouts: 0 })),
    ...(format === 'tournament' ? { coins: { fee: DEFAULT_COIN_ENTRY, state: 'active' } } : {}),
  };
}

async function stored(id: string) {
  const { rows } = await pool.query<{ data: JokerCheckpoint }>('SELECT data FROM joker_checkpoints WHERE id=$1', [id]);
  return rows[0]?.data;
}

async function coinState(id: string) {
  const { rows: [row] } = await pool.query<{ state: string | null; entry: number; captured: number; refunded: number }>(`SELECT
    (SELECT state FROM competition_tournaments WHERE instance_id=$1) AS state,
    (SELECT count(*)::int FROM ledger_entries WHERE reason='coin_tournament_entry:'||$1) AS entry,
    (SELECT count(*)::int FROM coin_tournament_reservations WHERE competition_instance_id=$1 AND status='CAPTURED') AS captured,
    (SELECT count(*)::int FROM ledger_entries WHERE reason='coin_tournament_refund:'||$1) AS refunded`, [id]);
  return row;
}

async function storeChecks() {
  const first = new JokerStore();
  const game = checkpoint();
  await rejects('unclaimed store rejects writes', 'JOKER_STORE_OWNERSHIP_LOST', () => first.insert(game));
  check('first owner claims an empty store', (await first.claim()).length === 0);
  await first.insert(game);
  await first.insert(game);
  check('exact insert replay preserves private deal and clock', isDeepStrictEqual(await stored(game.id), game));
  await rejects('duplicate id rejects a different insert', 'JOKER_CHECKPOINT_CONFLICT',
    () => first.insert({ ...game, revision: 2 }));
  await rejects('save cannot create a new id', 'JOKER_CHECKPOINT_CONFLICT', () => first.save(checkpoint()));

  const changed = { ...game, game: bot(game.game), revision: 2, remainingMs: 14_839 };
  await first.save(changed);
  await first.save(changed);
  check('exact save replay preserves the new deal state and revision', isDeepStrictEqual(await stored(game.id), changed));
  await rejects('save rejects an older revision', 'JOKER_CHECKPOINT_CONFLICT', () => first.save(game));
  await rejects('save rejects a different payload at the current revision', 'JOKER_CHECKPOINT_CONFLICT',
    () => first.save({ ...changed, remainingMs: 1 }));

  const last = checkpoint();
  while (last.game.phase !== 'over') {
    last.game = last.game.phase === 'trick' || last.game.phase === 'score' ? advance(last.game) : bot(last.game);
  }
  const next = new JokerStore();
  const inFlight = await pool.connect();
  try {
    await inFlight.query('BEGIN');
    await first.insert(last, inFlight);
    const takeover = next.claim();
    const [, rows] = await Promise.all([inFlight.query('COMMIT'), takeover]);
    check('takeover includes active state and a terminal checkpoint committed by its predecessor',
      rows.length === 2 && rows.some(row => isDeepStrictEqual(row, changed)) && rows.some(row => isDeepStrictEqual(row, last)));
  } catch (error) {
    await inFlight.query('ROLLBACK');
    throw error;
  } finally {
    inFlight.release();
  }

  await rejects('previous owner cannot insert a fresh id', 'JOKER_STORE_OWNERSHIP_LOST', () => first.insert(checkpoint()));
  await rejects('previous owner cannot save a higher revision', 'JOKER_STORE_OWNERSHIP_LOST',
    () => first.save({ ...changed, revision: 3 }));
  await rejects('previous owner cannot remove a checkpoint', 'JOKER_STORE_OWNERSHIP_LOST', () => first.remove(game.id));
  await next.remove(last.id);
  await next.remove(last.id);
  check('current owner can sweep a terminal checkpoint idempotently', !await stored(last.id));
  return { first, next, changed };
}

async function coinChecks({ first, next, changed }: Awaited<ReturnType<typeof storeChecks>>) {
  for (const user of users) {
    await pool.query(`INSERT INTO users(id,username,password_hash,is_email_verified) VALUES ($1,$1::text,'test-only',true)`, [user]);
    await pool.query(`INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES ($1,$2,'COINS',100,'joker_store_fixture')`,
      [randomUUID(), user]);
  }

  const rolledBack = checkpoint('tournament');
  await rejects('paid admission propagates a post-checkpoint failure', 'injected admission failure',
    () => startNines(rolledBack.id, users, DEFAULT_COIN_ENTRY, false, async client => {
      await next.insert(rolledBack, client);
      throw Error('injected admission failure');
    }));
  const rolledBackCoins = await coinState(rolledBack.id);
  check('admission failure rolls back checkpoint, capture, and debits together',
    !await stored(rolledBack.id) && rolledBackCoins.state === null && !rolledBackCoins.entry && !rolledBackCoins.captured);
  await rejects('paid admission requires its own checkpoint', 'NINES_CHECKPOINT_MISSING',
    () => startNines(rolledBack.id, users, DEFAULT_COIN_ENTRY, false, client => next.insert(checkpoint(), client)));

  const fenced = checkpoint('tournament');
  await rejects('paid admission from a fenced owner rejects capture', 'JOKER_STORE_OWNERSHIP_LOST',
    () => startNines(fenced.id, users, DEFAULT_COIN_ENTRY, false, client => first.insert(fenced, client)));
  const fencedCoins = await coinState(fenced.id);
  check('fenced admission leaves no debit or checkpoint', !await stored(fenced.id) && fencedCoins.state === null && !fencedCoins.entry);

  const paid = checkpoint('tournament');
  const admit = () => startNines(paid.id, users, DEFAULT_COIN_ENTRY, false, client => next.insert(paid, client));
  await Promise.all([admit(), admit()]);
  const paidCoins = await coinState(paid.id);
  check('paid capture and exact deal commit together once across admission retries', isDeepStrictEqual(await stored(paid.id), paid) &&
    paidCoins.state === 'PLAYING' && paidCoins.entry === 4 && paidCoins.captured === 4);
  const resumed = new JokerStore();
  const rows = await resumed.claim();
  check('restart recovers both the casual revision and the exact paid deal',
    rows.length === 2 && rows.some(row => isDeepStrictEqual(row, changed)) && rows.some(row => isDeepStrictEqual(row, paid)));
  const staleTime = Date.now() + 3 * 60 * 60_000;
  await recoverNines(staleTime);
  const resumedCoins = await coinState(paid.id);
  check('stale refund recovery preserves checkpointed paid tables', resumedCoins.state === 'PLAYING' && resumedCoins.refunded === 0);

  await pool.query(`CREATE FUNCTION fail_joker_check_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Injected Joker check accounting outage'; END; $$;
    CREATE TRIGGER fail_joker_check_accounting BEFORE INSERT ON coin_tournament_settlements
    FOR EACH ROW EXECUTE FUNCTION fail_joker_check_accounting();`);
  try {
    const results = users.map((userId, index) => ({ userId, score: 100 - index, forfeited: false }));
    await rejects('settlement outage leaves a durable decision for recovery', 'ACCOUNTING_PENDING', () => finishNines(paid.id, results));
    check('recovery fixture retains both the decision and checkpoint', (await coinState(paid.id)).state === 'FINALIZING' && await stored(paid.id));
  } finally {
    await pool.query('DROP TRIGGER fail_joker_check_accounting ON coin_tournament_settlements; DROP FUNCTION fail_joker_check_accounting()');
  }
  await recoverNines(staleTime);
  const settlement = await pool.query<{ outcome: string; winner_user_id: string }>(`SELECT outcome,winner_user_id
    FROM coin_tournament_settlements WHERE competition_instance_id=$1`, [paid.id]);
  check('recovery pays a pending decision even with a checkpoint present',
    settlement.rows[0]?.outcome === 'SETTLED' && settlement.rows[0]?.winner_user_id === users[0]);
  await resumed.remove(paid.id);

  const orphanId = randomUUID();
  await startNines(orphanId, users, DEFAULT_COIN_ENTRY, false);
  await rejects('a legacy paid table cannot acquire a fresh deal through admission replay', 'NINES_START_CONFLICT',
    () => startNines(orphanId, users, DEFAULT_COIN_ENTRY, false, client => resumed.insert({ ...paid, id: orphanId }, client)));
  await Promise.all([recoverNines(staleTime), recoverNines(staleTime)]);
  const orphan = await coinState(orphanId);
  check('stale paid tables without checkpoints still refund exactly once', orphan.state === 'VOIDED' && orphan.refunded === 4);
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  try {
    await coinChecks(await storeChecks());
  } finally {
    await cleanup();
  }
}

main().catch(error => {
  console.error(error);
  failures++;
}).finally(() => {
  console.log(`\nJoker store check: ${passes} passed, ${failures} failed`);
  process.exitCode = failures ? 1 : 0;
});
