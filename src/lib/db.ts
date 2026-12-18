import { Pool, type PoolClient } from "pg";
import { migrate, PLATFORM_TABLES, SCHEMA } from "./schema";

// One small pool per server instance. DATABASE_URL points at this app's own Supabase Postgres.
// Beauty Mafia lives in its own Postgres schema (bty_saas) of a database it shares with Barber Mafia
// (bm_saas, public.bm_*), which it never touches.
// Supabase's pooler may run in transaction mode, where a session `SET search_path` does not stick to the
// next statement. So every statement names its schema itself: q() qualifies the platform's table names
// (bm_shops → bty_saas.bm_shops), and tx() sets the path with SET LOCAL inside its own transaction.
const globalPool = globalThis as unknown as { btyPool?: Pool; btyReady?: Promise<void> };

function sslFor(url: string) {
  if (/sslmode=disable/.test(url) || /@(127\.0\.0\.1|localhost)[:/]/.test(url)) return false;
  return { rejectUnauthorized: false };
}

/**
 * Supabase's pooler in SESSION mode (port 5432) gives each client its own server connection and queues
 * new clients when its small pool is full: with many serverless instances that means multi-second waits.
 * Its TRANSACTION mode (port 6543, same host and credentials) shares connections per transaction, which is
 * what serverless needs and what this code is written for (see above). DB_POOL_MODE=session keeps 5432.
 */
export function connectionUrl(raw: string) {
  let url = raw.replace(/[?&]sslmode=disable/, "");
  if (process.env.DB_POOL_MODE !== "session") url = url.replace(/(@[^/]*\.pooler\.supabase\.com):5432\//, "$1:6543/");
  return url;
}
export function poolMode(raw = process.env.DATABASE_URL ?? "") {
  const url = connectionUrl(raw);
  if (/pooler\.supabase\.com:6543\//.test(url)) return "supabase-transaction";
  if (/pooler\.supabase\.com:5432\//.test(url)) return "supabase-session";
  if (/@(127\.0\.0\.1|localhost)[:/]/.test(url)) return "local";
  return "direct";
}

export function pool() {
  if (!globalPool.btyPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Falta DATABASE_URL");
    globalPool.btyPool = new Pool({ connectionString: connectionUrl(url), ssl: sslFor(url), max: 3, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 15_000, allowExitOnIdle: true });
  }
  return globalPool.btyPool;
}

const TABLE_RE = new RegExp(`(?<![\\w."])(${PLATFORM_TABLES.join("|")})(?![\\w"])`, "g");
/** "select * from bm_shops" → "select * from bty_saas.bm_shops" (only the platform's own table names). */
export const qualify = (sql: string) => sql.replace(TABLE_RE, `${SCHEMA}.$1`);

/** Creates/updates the platform tables once per server instance (idempotent, one transaction). */
export function ready() {
  if (!globalPool.btyReady) {
    globalPool.btyReady = (async () => {
      const client = await pool().connect();
      try {
        await migrate(client);
      } finally {
        client.release();
      }
    })().catch((error) => { globalPool.btyReady = undefined; throw error; });
  }
  return globalPool.btyReady;
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  await ready();
  return (await pool().query(qualify(sql), params)).rows as T[];
}

export async function tx<T>(work: (client: PoolClient) => Promise<T>) {
  await ready();
  const client = await pool().connect();
  try {
    await client.query("begin");
    await client.query(`set local search_path to ${SCHEMA}, public, extensions`);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** A client for one transaction-scoped job that manages begin/commit itself (super-admin resync). */
export async function withClient<T>(work: (client: PoolClient) => Promise<T>) {
  await ready();
  const client = await pool().connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}
