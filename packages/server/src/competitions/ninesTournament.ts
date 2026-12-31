import { randomUUID } from 'node:crypto';
import { DEFAULT_COIN_ENTRY, PRIVATE_TOURNAMENT_MAX_ENTRY_COINS } from '@derasarium/shared';
import type { PoolClient } from 'pg';
import { lockCoinTournamentWallets } from '../accounting/coinTournamentAdapter';
import { pool } from '../db/client';
import { coinTournamentsEnabled, tournamentTx } from './tournamentPersistence';
import { COIN_TOURNAMENT_CONFIG_REVISION, freezeCoinTournamentTerms } from './tournamentRules';
import { TournamentService } from './tournamentService';

const gameId = 'georgian-joker';
const rulesVersion = 'joker-nines-v1';
const capacity = 4;
const staleAfterMs = 2 * 60 * 60_000;
const service = new TournamentService();

type SeatResult = { userId: string; score: number; forfeited: boolean };
type Seat = { user_id: string; score: number | null; status: string };
type Root = { state: string; captured_at: Date };

function failure(code: string, userId?: string) {
  return Object.assign(new Error(code), { code, userId });
}

async function lockTable(client: PoolClient, id: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`nines-table:${id}`]);
}

async function readSeats(client: PoolClient, id: string): Promise<Seat[]> {
  const { rows } = await client.query<Seat>(`SELECT user_id, score, status FROM competition_participants
    WHERE instance_id=$1 ORDER BY seat_index`, [id]);
  return rows;
}

async function readRoot(client: PoolClient, id: string): Promise<Root | undefined> {
  const { rows } = await client.query<Root>(`SELECT t.state,t.captured_at FROM competition_tournaments t
    JOIN competition_instances ci ON ci.id=t.instance_id
    WHERE ci.id=$1 AND ci.game_id=$2 AND ci.rules_version=$3 AND t.provenance='COINS' FOR UPDATE OF t`, [id, gameId, rulesVersion]);
  return rows[0];
}

async function hasCheckpoint(client: PoolClient, id: string): Promise<boolean> {
  const result = await client.query('SELECT 1 FROM joker_checkpoints WHERE id=$1', [id]);
  return result.rowCount === 1;
}

export async function startNines(
  id: string, users: string[], fee: number, privateTable: boolean, saveDeal?: (client: PoolClient) => Promise<void>,
): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      users.length !== capacity || new Set(users).size !== capacity || users.some(userId => !userId)) {
    throw failure('INVALID_NINES_ENTRANTS');
  }
  if (privateTable ? !Number.isInteger(fee) || fee < 1 || fee > PRIVATE_TOURNAMENT_MAX_ENTRY_COINS : fee !== DEFAULT_COIN_ENTRY) {
    throw failure('INVALID_ENTRY_FEE');
  }
  const templateId = `tmpl_coin_nines_${privateTable ? 'private' : 'public'}_${fee}`;
  const terms = freezeCoinTournamentTerms(capacity, COIN_TOURNAMENT_CONFIG_REVISION, { referenceEntryMinor: fee, capacities: [capacity] });

  await tournamentTx(async client => {
    await lockTable(client, id);
    const { rows: [existing] } = await client.query(`SELECT ci.template_id,ci.entry_fee_minor,ci.rules_version,ci.game_id,t.provenance
      FROM competition_instances ci LEFT JOIN competition_tournaments t ON t.instance_id=ci.id WHERE ci.id=$1`, [id]);
    if (existing) {
      const sameTerms = existing.template_id === templateId && existing.game_id === gameId && existing.rules_version === rulesVersion &&
        existing.provenance === 'COINS' && existing.entry_fee_minor === fee;
      const seats = await readSeats(client, id);
      if (!sameTerms || seats.length !== capacity || seats.some((seat, index) => seat.user_id !== users[index])) {
        throw failure('NINES_START_CONFLICT');
      }
      if (saveDeal) {
        if (!await hasCheckpoint(client, id)) throw failure('NINES_START_CONFLICT');
        await saveDeal(client);
      }
      return;
    }
    if (!coinTournamentsEnabled()) throw failure('TOURNAMENT_DISABLED');

    // Lock all wallets before assessing membership or balances. Other Coin debits and
    // overlapping Nines admissions serialize on these same wallet keys.
    await lockCoinTournamentWallets(client, users);
    const accounts = await client.query<{ id: string }>(`SELECT id FROM users
      WHERE id=ANY($1::text[]) AND status='active' FOR SHARE`, [users]);
    const inactive = users.find(userId => !accounts.rows.some(account => account.id === userId));
    if (inactive) throw failure('ACCOUNT_INACTIVE', inactive);

    const restricted = await client.query<{ user_id: string }>(`SELECT user_id FROM commercial_risk_cases
      WHERE user_id=ANY($1::text[]) AND status='RESTRICTED' AND enforcement_action IN ('BLOCK_ALL','BLOCK_COMPETITIONS') LIMIT 1`, [users]);
    if (restricted.rows[0]) throw failure('RISK_REVIEW_REQUIRED', restricted.rows[0].user_id);

    const busy = await client.query<{ user_id: string }>(`SELECT cp.user_id FROM competition_participants cp
      JOIN competition_instances ci ON ci.id=cp.instance_id JOIN competition_tournaments t ON t.instance_id=ci.id
      WHERE cp.user_id=ANY($1::text[]) AND ci.game_id=$2 AND ci.rules_version=$3 AND t.provenance='COINS'
        AND t.state IN ('PLAYING','FINALIZING','REFUNDING') LIMIT 1`, [users, gameId, rulesVersion]);
    if (busy.rows[0]) throw failure('NINES_PLAYER_BUSY', busy.rows[0].user_id);

    const funded = await client.query<{ user_id: string }>(`SELECT user_id FROM ledger_entries
      WHERE user_id=ANY($1::text[]) AND currency='COINS' GROUP BY user_id HAVING SUM(amount)>=$2`, [users, fee]);
    const short = users.find(userId => !funded.rows.some(row => row.user_id === userId));
    if (short) throw failure('INSUFFICIENT_FUNDS', short);

    // The disabled template supplies history metadata. Generic queues require a product.
    await client.query(`INSERT INTO competition_templates(id,game_id,title,format,participant_capacity,currency,entry_fee_minor,
      rules_version,skill_assessment_version,jurisdiction,enabled)
      VALUES($1,$2,'Nines Tournament','TOURNAMENT_BRACKET',$3,'COINS',$4,$5,$5,'GLOBAL',false) ON CONFLICT(id) DO NOTHING`,
    [templateId, gameId, capacity, fee, rulesVersion]);
    await client.query(`INSERT INTO competition_instances(id,template_id,game_id,format,participant_capacity,currency,entry_fee_minor,
      rules_version,skill_assessment_version,jurisdiction,status,current_participants,locked_at,started_at)
      VALUES($1,$2,$3,'TOURNAMENT_BRACKET',$4,'COINS',$5,$6,$6,'GLOBAL','ACTIVE',$4,now(),now())`,
    [id, templateId, gameId, capacity, fee, rulesVersion]);
    await client.query(`INSERT INTO competition_instance_prizes(id,instance_id,placement,amount_minor,currency) VALUES($1,$2,1,$3,'COINS')`,
      [`ip_${randomUUID()}`, id, terms.prizeMinor]);
    await client.query(`INSERT INTO competition_tournaments(instance_id,terms,provenance,state,captured_at) VALUES($1,$2,'COINS','PLAYING',now())`,
      [id, terms]);
    for (const [seat, userId] of users.entries()) {
      await client.query(`INSERT INTO competition_participants(id,instance_id,user_id,seat_index,entry_fee_minor)
        VALUES($1,$2,$3,$4,$5)`, [`cp_${randomUUID()}`, id, userId, seat, fee]);
      await client.query(`INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,$4)`,
        [randomUUID(), userId, -fee, `coin_tournament_entry:${id}`]);
      await client.query(`INSERT INTO coin_tournament_reservations(id,competition_instance_id,user_id,amount_coins,status,idempotency_key,settlement_key)
        VALUES($1,$2,$3,$4,'CAPTURED',$5,$6)`,
      [`cres_${randomUUID()}`, id, userId, fee, `tournament-reserve:${id}:${userId}`, `tournament-capture:${id}:${userId}`]);
    }
    if (saveDeal) {
      await saveDeal(client);
      if (!await hasCheckpoint(client, id)) throw failure('NINES_CHECKPOINT_MISSING');
    }
  });
}

export async function finishNines(id: string, results: SeatResult[]): Promise<void> {
  // Four nine-card hands can each award 900 points, plus one set bonus of 900.
  if (results.length !== capacity || new Set(results.map(result => result.userId)).size !== capacity ||
      results.some(result => !result.userId || !Number.isInteger(result.score) || result.score < 0 || result.score > 4500 ||
        typeof result.forfeited !== 'boolean')) {
    throw failure('INVALID_NINES_RESULTS');
  }
  const byUser = new Map(results.map(result => [result.userId, result]));
  await tournamentTx(async client => {
    await lockTable(client, id);
    const root = await readRoot(client, id);
    if (!root) throw failure('NINES_NOT_FOUND');
    const seats = await readSeats(client, id);
    if (seats.length !== capacity || seats.some(seat => !byUser.has(seat.user_id))) throw failure('INVALID_NINES_RESULTS');
    if (root.state !== 'PLAYING') {
      if (seats.some(seat => {
        const result = byUser.get(seat.user_id)!;
        return seat.score !== result.score || (seat.status === 'FORFEITED') !== result.forfeited;
      })) throw failure('NINES_RESULT_CONFLICT');
      return;
    }

    const eligible = results.filter(result => !result.forfeited).sort((a, b) => b.score - a.score);
    const [first, second] = eligible;
    const winner = first && first.score !== second?.score ? first.userId : null;
    for (const result of results) {
      const rank = result.forfeited ? null : 1 + eligible.filter(other => other.score > result.score).length;
      await client.query(`UPDATE competition_participants SET score=$3,rank=$4,status=$5 WHERE instance_id=$1 AND user_id=$2`,
        [id, result.userId, result.score, rank, result.forfeited ? 'FORFEITED' : 'SUBMITTED']);
    }
    const reason = winner ? null : first ? 'NINES_TIED_FIRST' : 'NINES_NO_ELIGIBLE_WINNER';
    await client.query(`UPDATE competition_tournaments SET state=$2,winner_user_id=$3,void_reason=$4 WHERE instance_id=$1`,
      [id, winner ? 'FINALIZING' : 'REFUNDING', winner, reason]);
  });

  // A generic recovery pass may already hold the processing lock. Await the
  // outcome so the caller can show paid or refunded only after it is durable.
  await service.process(id, Date.now(), false);
}

async function refundNines(id: string, staleBefore?: Date): Promise<void> {
  const process = await tournamentTx(async client => {
    await lockTable(client, id);
    const root = await readRoot(client, id);
    if (!root) return false;
    if (root.state !== 'PLAYING') return true;
    if (staleBefore && (root.captured_at >= staleBefore || await hasCheckpoint(client, id))) return false;
    await client.query(`UPDATE competition_tournaments SET state='REFUNDING',void_reason=$2 WHERE instance_id=$1`,
      [id, staleBefore ? 'NINES_RECOVERY_TIMEOUT' : 'NINES_ABANDONED']);
    return true;
  });
  if (process) await service.process(id, Date.now(), false);
}

export async function voidNines(id: string): Promise<void> {
  await refundNines(id);
}

export async function recoverNines(now = Date.now()): Promise<void> {
  const staleBefore = new Date(now - staleAfterMs);
  const { rows } = await pool.query<{ instance_id: string }>(`SELECT t.instance_id FROM competition_tournaments t
    JOIN competition_instances ci ON ci.id=t.instance_id
    WHERE ci.game_id=$1 AND ci.rules_version=$2 AND t.provenance='COINS'
      AND (t.state IN ('FINALIZING','REFUNDING') OR (t.state='PLAYING' AND t.captured_at<$3
        AND NOT EXISTS (SELECT 1 FROM joker_checkpoints checkpoint WHERE checkpoint.id=t.instance_id)))
    ORDER BY t.captured_at`, [gameId, rulesVersion, staleBefore]);
  const failures: unknown[] = [];
  for (const { instance_id: id } of rows) {
    try {
      await refundNines(id, staleBefore);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Nines tournament accounting recovery pending');
}
