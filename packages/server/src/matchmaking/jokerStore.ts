import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { tournamentTx } from '../competitions/tournamentPersistence'
import type { JokerCheckpoint, JokerPersistence } from './jokerCheckpoint'

type CheckpointParams = [id: string, revision: number, data: string]

async function matchesCheckpoint(client: PoolClient, params: CheckpointParams) {
  const result = await client.query(`SELECT 1 FROM joker_checkpoints
    WHERE id=$1 AND revision=$2 AND data=$3::jsonb`, params)
  return result.rowCount === 1
}

export class JokerStore implements JokerPersistence {
  private readonly token = randomUUID()

  claim(): Promise<JokerCheckpoint[]> {
    return tournamentTx(async client => {
      // The upsert waits for earlier writes before this transaction reads the recovery set.
      await client.query(`INSERT INTO joker_checkpoint_owner (singleton, token) VALUES (true, $1)
        ON CONFLICT (singleton) DO UPDATE SET token=EXCLUDED.token`, [this.token])
      const { rows } = await client.query<{ data: JokerCheckpoint }>('SELECT data FROM joker_checkpoints ORDER BY id')
      return rows.map(({ data }) => data)
    })
  }

  insert(row: JokerCheckpoint, client?: PoolClient): Promise<void> {
    const params: CheckpointParams = [row.id, row.revision, JSON.stringify(row)]
    return this.write(async connection => {
      const result = await connection.query(`INSERT INTO joker_checkpoints (id, revision, data) VALUES ($1,$2,$3)
        ON CONFLICT (id) DO NOTHING`, params)
      if (result.rowCount !== 1 && !await matchesCheckpoint(connection, params)) throw Error('JOKER_CHECKPOINT_CONFLICT')
    }, client)
  }

  save(row: JokerCheckpoint): Promise<void> {
    const params: CheckpointParams = [row.id, row.revision, JSON.stringify(row)]
    return this.write(async client => {
      const result = await client.query(`UPDATE joker_checkpoints SET revision=$2, data=$3
        WHERE id=$1 AND revision<$2`, params)
      if (result.rowCount !== 1 && !await matchesCheckpoint(client, params)) throw Error('JOKER_CHECKPOINT_CONFLICT')
    })
  }

  remove(id: string): Promise<void> {
    return this.write(async client => {
      await client.query('DELETE FROM joker_checkpoints WHERE id=$1', [id])
    })
  }

  private write(fn: (client: PoolClient) => Promise<void>, admissionTx?: PoolClient) {
    const run = async (client: PoolClient) => {
      // The shared row lock holds through commit, including a paid admission's commit.
      const result = await client.query(`SELECT 1 FROM joker_checkpoint_owner
        WHERE singleton AND token=$1 FOR SHARE`, [this.token])
      if (result.rowCount !== 1) throw Error('JOKER_STORE_OWNERSHIP_LOST')
      await fn(client)
    }
    return admissionTx ? run(admissionTx) : tournamentTx(run)
  }
}
