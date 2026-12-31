import crypto from 'node:crypto';
import { readStore, decryptSecret } from '../config/store.js';
import { withRouterOS } from './routeros.js';

export const CHARSETS = {
  num: '0123456789',
  lower: 'abcdefghjkmnpqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  alnum: 'abcdefghjkmnpqrstuvwxyz23456789',
};

export function randomCode(length, charsetKey = 'alnum') {
  const chars = CHARSETS[charsetKey] || CHARSETS.alnum;
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function toBytes(limitMb) {
  const n = Number(limitMb);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Math.round(n * 1024 * 1024));
}

export function getSession(req, res) {
  const store = readStore();
  const session = store.sessions.find((s) => s.id === req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return null;
  }
  return session;
}

export async function runRouter(req, res, fn) {
  const session = getSession(req, res);
  if (!session) return;
  try {
    const password = decryptSecret(session.passwordEnc);
    const result = await withRouterOS(session, password, fn);
    res.json(result);
  } catch (err) {
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 502;
    res.status(status).json({ error: err.message || 'RouterOS API request failed' });
  }
}
