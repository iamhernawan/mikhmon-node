import crypto from 'node:crypto';

const COOKIE_NAME = 'mikhmon_sid';
export const IDLE_TIMEOUT_MS = 1000 * 60 * 10; // 10 minutes idle timeout
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours absolute max TTL
const CLEANUP_INTERVAL_MS = 1000 * 60 * 5; // 5 minutes
const authSessions = new Map();

// Periodically purge expired or idle sessions to avoid unbounded memory growth
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [token, session] of authSessions.entries()) {
    if (now > session.expiresAt || now - session.lastActivityAt > IDLE_TIMEOUT_MS) {
      authSessions.delete(token);
    }
  }
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref();

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      // Ignore malformed percent-encoding
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function getSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME] || '';
}

function isSecureRequest(req) {
  if (!req) return false;
  return Boolean(req.secure);
}

export function createAuthSession(res, username, req = null) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  authSessions.set(token, {
    username,
    createdAt: now,
    lastActivityAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req) || process.env.COOKIE_SECURE === '1' || process.env.COOKIE_SECURE === 'true',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  return token;
}

export function updateSessionUsername(req, username) {
  const token = getSessionToken(req);
  if (!token) return;
  const session = authSessions.get(token);
  if (session) {
    session.username = username;
  }
}

export function destroyAuthSession(req, res) {
  const token = getSessionToken(req);
  if (token) {
    authSessions.delete(token);
  }
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function revokeOtherSessions(req) {
  const currentToken = getSessionToken(req);
  for (const token of authSessions.keys()) {
    if (token !== currentToken) {
      authSessions.delete(token);
    }
  }
}

export function getAuthSession(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const session = authSessions.get(token);
  if (!session) return null;
  const now = Date.now();
  if (now > session.expiresAt || now - session.lastActivityAt > IDLE_TIMEOUT_MS) {
    authSessions.delete(token);
    return null;
  }
  session.lastActivityAt = now;
  return session;
}

export function requireAuth(req, res, next) {
  const session = getAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Session expired. Please sign in again.', code: 'IDLE_TIMEOUT' });
  }
  req.user = session;
  next();
}

/**
 * Simple in-memory rate limiter for auth endpoints (no extra dependencies).
 */
export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 10, message = 'Too many attempts. Please try again later.' } = {}) {
  const buckets = new Map();

  const pruneTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now > entry.resetAt) {
        buckets.delete(key);
      }
    }
  }, Math.max(60 * 1000, windowMs));
  pruneTimer.unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = buckets.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}
