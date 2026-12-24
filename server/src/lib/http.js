/** Express 4 ignores rejected promises, and Node then stops the whole process. Every async route goes through this. */
export const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorHandler(err, req, res, _next) {
  const status = err.status || 500;
  if (status >= 500) console.error(`${req.method} ${req.path}`, err);
  res.status(status).json({ error: status >= 500 ? 'Server error' : err.message });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value) => typeof value === 'string' && UUID.test(value);

/** Counts requests per address in one-minute windows. Good enough to slow down password guessing. */
export function rateLimit(perMinute) {
  let hits = new Map();
  setInterval(() => (hits = new Map()), 60_000).unref();
  return (req, res, next) => {
    const count = (hits.get(req.ip) || 0) + 1;
    hits.set(req.ip, count);
    if (count > perMinute) return next(new HttpError(429, 'Too many attempts. Wait a minute.'));
    next();
  };
}
