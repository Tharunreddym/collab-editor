import { getDB } from '../db/client.js';
import { isUuid } from '../lib/http.js';

/** The room and what this user may do in it, or null when the room does not exist. */
export async function getAccess(roomId, userId) {
  if (!isUuid(roomId)) return null;
  const { rows: [room] } = await getDB().query(
    `SELECT r.id, r.name, r.language, r.is_public, r.owner_id, r.created_at, u.username AS owner, m.role
     FROM rooms r
     JOIN users u ON u.id = r.owner_id
     LEFT JOIN room_members m ON m.room_id = r.id AND m.user_id = $2
     WHERE r.id = $1`,
    [roomId, userId],
  );
  if (!room) return null;
  // Anyone may edit a public room, unless they were invited as a viewer.
  return { ...room, role: room.role ?? (room.is_public ? 'editor' : null) };
}
