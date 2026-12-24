import { getDB } from '../db/client.js';

/** All reads and writes of document history. */

/**
 * Stores an edit if its revision is still free. The shared lock costs nothing in the normal case. It only
 * waits while another server holds the room through `withRoomLock`.
 */
export async function insertOperation({ roomId, revision, op, userId, clientId, seq }, db = getDB()) {
  const { rowCount } = await db.query(
    `INSERT INTO operations (room_id, revision, op, user_id, client_id, seq)
     SELECT $1::uuid, $2::int, $3::jsonb, $4::uuid, $5::text, $6::int
     FROM pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))
     ON CONFLICT DO NOTHING`,
    [roomId, revision, JSON.stringify(op), userId, clientId, seq],
  );
  return rowCount === 1;
}

/** Runs a job while no other server can add edits to this room. */
export async function withRoomLock(roomId, job) {
  const db = await getDB().connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [roomId]);
    const result = await job(db);
    await db.query('COMMIT');
    return result;
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}

export async function operationsAfter(roomId, revision, db = getDB()) {
  const { rows } = await db.query(
    `SELECT o.revision, o.op, o.client_id AS "clientId", o.seq, o.created_at AS "at", u.username
     FROM operations o LEFT JOIN users u ON u.id = o.user_id
     WHERE o.room_id = $1 AND o.revision > $2 ORDER BY o.revision`,
    [roomId, revision],
  );
  return rows;
}

export async function latestSnapshot(roomId, upTo = 2_147_483_647) {
  const { rows: [row] } = await getDB().query(
    `SELECT snapshot AS doc, revision FROM sessions WHERE room_id = $1 AND revision <= $2
     ORDER BY revision DESC, saved_at DESC LIMIT 1`,
    [roomId, upTo],
  );
  return row ?? { doc: '', revision: 0 };
}

export async function saveSnapshot(roomId, doc, revision) {
  await getDB().query(
    `INSERT INTO sessions (room_id, snapshot, revision)
     SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE room_id = $1 AND revision = $3)`,
    [roomId, doc, revision],
  );
}

/** A starting text plus every edit since, for the history player. */
export async function loadHistory(roomId, limit = 1000) {
  const { rows: [range] } = await getDB().query(
    'SELECT MIN(revision) AS first, MAX(revision) AS last FROM operations WHERE room_id = $1',
    [roomId],
  );
  if (range.first === null) return { base: await latestSnapshot(roomId), operations: [] };
  const base = await latestSnapshot(roomId, Math.max(range.first - 1, range.last - limit));
  return { base, operations: await operationsAfter(roomId, base.revision) };
}
