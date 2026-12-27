import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { config } from './config.js'

// Our own ssl setting must win, so drop sslmode from the URL (pg would otherwise
// let it override the `ssl` option and insist on a verifiable certificate chain).
function connectionString(): string {
  const url = new URL(config.databaseUrl)
  url.searchParams.delete('sslmode')
  return url.toString()
}

export const pool = new pg.Pool({
  connectionString: connectionString(),
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
  connectionTimeoutMillis: 5_000,
})

// An idle connection dropping (e.g. database restart) must not crash the process.
pool.on('error', (error) => console.error('Idle database connection failed:', error.message))

/** Runs `work` in one transaction: commits if it resolves, rolls back if it throws. */
export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/** The database may still be starting when we boot, so keep trying for about 30 seconds. */
export async function waitForDatabase(attempts = 30): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1')
      return
    } catch (error) {
      if (attempt >= attempts) throw error
      await sleep(1_000)
    }
  }
}

const MIGRATION_LOCK = 7_203_001 // arbitrary, just has to be the same for every instance

/**
 * Creates the schema and demo data on an empty database, so a fresh hosted Postgres
 * needs no manual step. The advisory lock makes this safe if two instances boot together:
 * the second one waits, then sees the tables and does nothing.
 */
export async function migrate(): Promise<boolean> {
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK])
    const { rows } = await client.query(`SELECT to_regclass('public.societies') IS NOT NULL AS installed`)
    if (rows[0].installed) return false

    for (const file of ['schema.sql', 'seed.sql']) {
      await client.query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'))
    }
    return true
  })
}
