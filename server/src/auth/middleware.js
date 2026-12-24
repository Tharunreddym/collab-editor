import jwt from 'jsonwebtoken';
import { config } from '../lib/config.js';

export const signToken = (user) =>
  jwt.sign({ id: user.id, username: user.username }, config.jwtSecret, { expiresIn: config.jwtExpires });

/** Returns the user in a token, or null when the token is missing, changed or too old. */
export function readToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
}

export function requireAuth(req, res, next) {
  const [kind, token] = (req.headers.authorization || '').split(' ');
  req.user = kind === 'Bearer' ? readToken(token) : null;
  if (!req.user) return res.status(401).json({ error: 'Invalid or expired token' });
  next();
}
