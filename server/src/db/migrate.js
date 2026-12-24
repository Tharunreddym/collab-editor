import { pathToFileURL } from 'node:url';
import { connectDB, getDB } from './client.js';

const SQL = `
-- Two servers may start at the same moment. The second one waits here.
SELECT pg_advisory_xact_lock(727274);

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username    TEXT UNIQUE NOT NULL,
  email       TEXT UNIQUE NOT NULL,
  password    TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  owner_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  language    TEXT NOT NULL DEFAULT 'javascript',
  is_public   BOOLEAN DEFAULT FALSE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS room_members (
  room_id     UUID REFERENCES rooms(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'editor',  -- 'owner' | 'editor' | 'viewer'
  joined_at   TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

-- Full copies of a document. Opening a room reads the newest one and replays the operations after it.
CREATE TABLE IF NOT EXISTS sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     UUID REFERENCES rooms(id) ON DELETE CASCADE,
  snapshot    TEXT NOT NULL DEFAULT '',
  revision    INTEGER NOT NULL DEFAULT 0,
  saved_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sessions_room_id_idx ON sessions(room_id);
CREATE INDEX IF NOT EXISTS sessions_room_revision_idx ON sessions(room_id, revision DESC);

-- Every accepted edit, in order. The primary key decides which edit gets a revision when two servers
-- race for it. The second key makes a resent edit harmless.
CREATE TABLE IF NOT EXISTS operations (
  room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  revision    INTEGER NOT NULL,
  op          JSONB NOT NULL,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  client_id   TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, revision),
  UNIQUE (room_id, client_id, seq)
);
`;

export const migrate = () => getDB().query(SQL);

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await connectDB();
  await migrate();
  await getDB().end();
  console.log('Migrations applied');
}
