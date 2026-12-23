import crypto from 'crypto';
import { sql } from './db.js';

const TOKEN_BYTES = 32;
const TOKEN_LIFETIME_MINUTES = 30;
const REQUEST_COOLDOWN_SECONDS = 60;

let tableReady = null;

export function ensureResetTable() {
  if (!tableReady) {
    tableReady = sql`
      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash  TEXT PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at  TIMESTAMPTZ NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `.catch((err) => { tableReady = null; throw err; });
  }
  return tableReady;
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function hasRecentRequest(userId) {
  await ensureResetTable();
  const rows = await sql`
    SELECT 1 FROM password_resets
    WHERE user_id = ${userId}
      AND created_at > NOW() - make_interval(secs => ${REQUEST_COOLDOWN_SECONDS})
  `;
  return rows.length > 0;
}

export async function createResetToken(userId) {
  await ensureResetTable();
  const rawToken = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  await sql`DELETE FROM password_resets WHERE user_id = ${userId}`;
  await sql`
    INSERT INTO password_resets (token_hash, user_id, expires_at)
    VALUES (${hashToken(rawToken)}, ${userId}, NOW() + make_interval(mins => ${TOKEN_LIFETIME_MINUTES}))
  `;
  return rawToken;
}

// Satu kali pakai: token dihapus saat dipakai dan hanya berlaku sebelum kedaluwarsa.
export async function consumeResetToken(rawToken) {
  await ensureResetTable();
  const rows = await sql`
    DELETE FROM password_resets
    WHERE token_hash = ${hashToken(rawToken)} AND expires_at > NOW()
    RETURNING user_id
  `;
  return rows.length ? rows[0].user_id : null;
}

export async function clearResetTokens(userId) {
  await ensureResetTable();
  await sql`DELETE FROM password_resets WHERE user_id = ${userId}`;
}

export const RESET_LIFETIME_MINUTES = TOKEN_LIFETIME_MINUTES;
