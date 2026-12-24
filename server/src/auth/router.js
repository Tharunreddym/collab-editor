import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { getDB } from '../db/client.js';
import { config } from '../lib/config.js';
import { HttpError, rateLimit, wrap } from '../lib/http.js';
import { requireAuth, signToken } from './middleware.js';

const router = Router();
const limit = rateLimit(config.authAttemptsPerMinute);
const text = (value) => (typeof value === 'string' ? value.trim() : '');
// Compared against when the email is unknown, so both answers take equally long.
const NO_USER_HASH = bcrypt.hashSync('no such user', 10);

router.post('/register', limit, wrap(async (req, res) => {
  const username = text(req.body.username);
  const email = text(req.body.email).toLowerCase();
  const { password } = req.body;
  if (!/^[\w.-]{2,30}$/.test(username))
    throw new HttpError(400, 'Username needs 2 to 30 letters, numbers, dots, dashes or underscores');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a valid email address');
  if (typeof password !== 'string' || password.length < 8)
    throw new HttpError(400, 'Password needs at least 8 characters');

  const hash = await bcrypt.hash(password, 10);
  const { rows: [user] } = await getDB().query(
    `INSERT INTO users (username, email, password) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING RETURNING id, username, email`,
    [username, email, hash],
  );
  if (!user) throw new HttpError(409, 'Username or email already taken');
  res.status(201).json({ token: signToken(user), user });
}));

router.post('/login', limit, wrap(async (req, res) => {
  const email = text(req.body.email);
  const password = String(req.body.password ?? '');
  const { rows: [found] } = await getDB().query(
    'SELECT id, username, email, password FROM users WHERE email = $1 OR email = $2 LIMIT 1',
    [email, email.toLowerCase()],
  );
  const ok = await bcrypt.compare(password, found?.password ?? NO_USER_HASH);
  if (!found || !ok) throw new HttpError(401, 'Invalid credentials');
  const user = { id: found.id, username: found.username, email: found.email };
  res.json({ token: signToken(user), user });
}));

router.get('/me', requireAuth, wrap(async (req, res) => {
  const { rows: [user] } = await getDB().query(
    'SELECT id, username, email, created_at FROM users WHERE id = $1',
    [req.user.id],
  );
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user });
}));

export default router;
