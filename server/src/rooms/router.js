import { Router } from 'express';
import { requireAuth } from '../auth/middleware.js';
import { getDB } from '../db/client.js';
import { HttpError, wrap } from '../lib/http.js';
import { getAccess } from './access.js';
import { latestSnapshot, loadHistory } from './store.js';

const router = Router();
const LANGUAGES = ['javascript', 'typescript', 'python', 'rust', 'html', 'css'];
router.use(requireAuth);

async function openRoom(req) {
  const room = await getAccess(req.params.id, req.user.id);
  if (!room) throw new HttpError(404, 'Room not found');
  if (!room.role) throw new HttpError(403, 'Access denied');
  return room;
}

router.get('/', wrap(async (req, res) => {
  const { rows } = await getDB().query(
    `SELECT r.id, r.name, r.language, r.is_public, r.created_at, u.username AS owner, m.role
     FROM rooms r
     JOIN users u ON u.id = r.owner_id
     LEFT JOIN room_members m ON m.room_id = r.id AND m.user_id = $1
     WHERE r.is_public OR m.user_id = $1
     ORDER BY r.created_at DESC LIMIT 200`,
    [req.user.id],
  );
  res.json({ rooms: rows });
}));

router.post('/', wrap(async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const { language = 'javascript', is_public: isPublic = false } = req.body;
  if (!name || name.length > 100) throw new HttpError(400, 'Name needs 1 to 100 characters');
  if (!LANGUAGES.includes(language)) throw new HttpError(400, `Language must be one of ${LANGUAGES.join(', ')}`);
  // One statement, so a failure never leaves a room without an owner.
  const { rows: [room] } = await getDB().query(
    `WITH room AS (INSERT INTO rooms (name, owner_id, language, is_public) VALUES ($1, $2, $3, $4) RETURNING *),
          member AS (INSERT INTO room_members (room_id, user_id, role) SELECT id, $2, 'owner' FROM room)
     SELECT * FROM room`,
    [name, req.user.id, language, isPublic === true],
  );
  res.status(201).json({ room });
}));

router.get('/:id', wrap(async (req, res) => {
  const room = await openRoom(req);
  const { doc, revision } = await latestSnapshot(room.id);
  res.json({ room, session: { snapshot: doc, revision } });
}));

router.get('/:id/history', wrap(async (req, res) => {
  const room = await openRoom(req);
  const { base, operations } = await loadHistory(room.id);
  res.json({ base, operations: operations.map(({ revision, op, username, at }) => ({ revision, op, username, at })) });
}));

router.post('/:id/invite', wrap(async (req, res) => {
  const room = await openRoom(req);
  const { username, role = 'editor' } = req.body;
  if (room.role !== 'owner') throw new HttpError(403, 'Only the owner can invite');
  if (!['editor', 'viewer'].includes(role)) throw new HttpError(400, 'Role must be editor or viewer');
  const { rows: [invitee] } = await getDB().query('SELECT id FROM users WHERE username = $1', [String(username ?? '')]);
  if (!invitee) throw new HttpError(404, 'User not found');
  if (invitee.id === room.owner_id) throw new HttpError(400, 'The owner already has access');
  await getDB().query(
    `INSERT INTO room_members (room_id, user_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (room_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [room.id, invitee.id, role],
  );
  res.json({ ok: true });
}));

export default router;
