import bcrypt from 'bcryptjs';
import { connectDB, getDB } from './client.js';

await connectDB();
const db = getDB();
const hash = await bcrypt.hash('password123', 10);

const { rows: [user] } = await db.query(
  `INSERT INTO users (username, email, password) VALUES ('demo', 'demo@example.com', $1)
   ON CONFLICT (email) DO UPDATE SET username = EXCLUDED.username RETURNING id`,
  [hash],
);

const { rows: [existing] } = await db.query(
  `SELECT id FROM rooms WHERE owner_id = $1 AND name = 'Demo Room'`,
  [user.id],
);
if (!existing) {
  const { rows: [room] } = await db.query(
    `INSERT INTO rooms (name, owner_id, language, is_public) VALUES ('Demo Room', $1, 'javascript', TRUE) RETURNING id`,
    [user.id],
  );
  await db.query(`INSERT INTO room_members (room_id, user_id, role) VALUES ($1, $2, 'owner')`, [room.id, user.id]);
  await db.query(`INSERT INTO sessions (room_id, snapshot, revision) VALUES ($1, $2, 0)`, [
    room.id,
    '// Welcome to the demo room!\nconsole.log("Hello, world!");\n',
  ]);
}
await db.end();
console.log('Seed complete: demo@example.com / password123');
