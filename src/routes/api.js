import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import {
  readStore,
  writeStore,
  verifyPasswordAsync,
  hashPasswordAsync,
  encryptSecret,
  decryptSecret,
  sanitizeSession,
  createSessionId,
} from '../config/store.js';
import {
  IDLE_TIMEOUT_MS,
  createAuthSession,
  destroyAuthSession,
  updateSessionUsername,
  revokeOtherSessions,
  getAuthSession,
  requireAuth,
  createRateLimiter,
} from '../middleware/auth.js';
import { withRouterOS } from '../lib/routeros.js';
import { currentRosKeys, normalizeScriptDateMeta } from '../lib/ros-date.js';
import hotspotRouter from './hotspot.js';
import pppRouter from './ppp.js';
import systemRouter from './system.js';
import reportsRouter from './reports.js';
import quickPrintRouter from './quickprint.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_DIR = path.resolve(__dirname, '../../data/logos');
const ALLOWED_LOGO_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function findLogoFile(sessionId) {
  const safeId = path.basename(String(sessionId || '')).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId || !fs.existsSync(LOGO_DIR)) return null;
  for (const ext of ['png', 'jpg', 'webp']) {
    const p = path.join(LOGO_DIR, `${safeId}.${ext}`);
    if (fs.existsSync(p)) return { path: p, ext, safeId };
  }
  return null;
}

const router = Router();
router.use('/sessions/:id/hotspot', hotspotRouter);
router.use('/sessions/:id/ppp', pppRouter);
router.use('/sessions/:id/system', systemRouter);
router.use('/sessions/:id/reports', reportsRouter);
router.use('/sessions/:id/quick-print', quickPrintRouter);

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatWibTimestamp(date) {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const mmm = MONTHS_SHORT[wib.getUTCMonth()];
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  const ss = String(wib.getUTCSeconds()).padStart(2, '0');
  return `${dd} ${mmm} ${yyyy} ${hh}:${mm}:${ss} WIB`;
}

function getUpdatedAtWib() {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%ct'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    const sec = Number(out);
    if (Number.isFinite(sec) && sec > 0) {
      return formatWibTimestamp(new Date(sec * 1000));
    }
  } catch {
    // Fallback when git history or binary is unavailable
  }
  return formatWibTimestamp(new Date());
}

const UPDATED_AT_WIB = getUpdatedAtWib();

// --- Public Health ---
router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'mikhmon-node',
    version: '1.0.0',
    updatedAtWib: UPDATED_AT_WIB,
    timestamp: new Date().toISOString(),
  });
});

function hasValidImageMagicBytes(buf, mime) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many login attempts. Please try again later.',
});

const passwordChangeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many password change attempts. Please try again later.',
});

// --- Auth ---
router.post('/auth/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const store = readStore();
  const validUser = username === store.admin.username;
  const validPass = await verifyPasswordAsync(password, store.admin.passwordHash);
  if (!validUser || !validPass) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  createAuthSession(res, store.admin.username, req);
  return res.json({ user: { username: store.admin.username } });
});

router.post('/auth/logout', (req, res) => {
  destroyAuthSession(req, res);
  return res.json({ ok: true });
});

router.get('/auth/me', (req, res) => {
  const session = getAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  return res.json({
    user: { username: session.username },
    idleTimeoutSec: Math.round(IDLE_TIMEOUT_MS / 1000),
  });
});

router.post('/auth/password', requireAuth, passwordChangeLimiter, async (req, res) => {
  const { currentPassword, newUsername, newPassword } = req.body || {};
  if (!currentPassword) {
    return res.status(400).json({ error: 'Current password is required' });
  }

  const trimmedUser = newUsername !== undefined ? String(newUsername).trim() : '';
  const hasNewPassword = newPassword !== undefined && String(newPassword) !== '';

  if (trimmedUser && !/^[a-zA-Z0-9._-]{3,32}$/.test(trimmedUser)) {
    return res.status(400).json({
      error: 'New username must be 3-32 chars (letters, numbers, dot, dash, underscore)',
    });
  }
  if (hasNewPassword && String(newPassword).length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }

  const store = readStore();
  const validCurrent = await verifyPasswordAsync(String(currentPassword), store.admin.passwordHash);
  if (!validCurrent) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }

  const usernameChanged = Boolean(trimmedUser && trimmedUser !== store.admin.username);
  if (!usernameChanged && !hasNewPassword) {
    return res.status(400).json({ error: 'Provide a new username or a new password' });
  }

  if (usernameChanged) {
    store.admin.username = trimmedUser;
  }
  if (hasNewPassword) {
    store.admin.passwordHash = await hashPasswordAsync(String(newPassword));
  }
  writeStore(store);
  updateSessionUsername(req, store.admin.username);
  revokeOtherSessions(req);
  return res.json({ ok: true, user: { username: store.admin.username } });
});

// --- Router Sessions CRUD ---
router.get('/sessions', requireAuth, (_req, res) => {
  const store = readStore();
  res.json({ sessions: store.sessions.map(sanitizeSession) });
});

router.post('/sessions', requireAuth, (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const host = String(body.host || '').trim();
  const username = String(body.username || '').trim();
  const password = String(body.password ?? '');

  if (!name || !host || !username) {
    return res.status(400).json({ error: 'Session name, host, and username are required' });
  }

  const ssl = Boolean(body.ssl);
  const insecureTls = Boolean(body.insecureTls);
  const port = Number(body.port) || (ssl ? 8729 : 8728);
  const autoReloadSec = Math.max(5, Math.min(300, Number(body.autoReloadSec) || 15));

  const store = readStore();
  const newSession = {
    id: createSessionId(),
    name,
    host,
    port,
    ssl,
    insecureTls,
    username,
    passwordEnc: password ? encryptSecret(password) : '',
    hotspotName: String(body.hotspotName || name).trim(),
    dnsName: String(body.dnsName || '').trim(),
    currency: String(body.currency || 'Rp').trim(),
    iface: String(body.iface || 'ether1').trim(),
    autoReloadSec,
    createdAt: new Date().toISOString(),
  };

  store.sessions.push(newSession);
  writeStore(store);
  return res.status(201).json({ session: sanitizeSession(newSession) });
});

router.put('/sessions/:id', requireAuth, (req, res) => {
  const store = readStore();
  const idx = store.sessions.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const current = store.sessions[idx];
  const body = req.body || {};
  const ssl = body.ssl !== undefined ? Boolean(body.ssl) : current.ssl;

  const updated = {
    ...current,
    name: body.name !== undefined ? String(body.name).trim() : current.name,
    host: body.host !== undefined ? String(body.host).trim() : current.host,
    port: body.port !== undefined ? Number(body.port) || (ssl ? 8729 : 8728) : current.port,
    ssl,
    insecureTls: body.insecureTls !== undefined ? Boolean(body.insecureTls) : Boolean(current.insecureTls),
    username: body.username !== undefined ? String(body.username).trim() : current.username,
    hotspotName:
      body.hotspotName !== undefined ? String(body.hotspotName).trim() : current.hotspotName,
    dnsName: body.dnsName !== undefined ? String(body.dnsName).trim() : current.dnsName,
    currency: body.currency !== undefined ? String(body.currency).trim() : current.currency,
    iface: body.iface !== undefined ? String(body.iface).trim() : current.iface,
    autoReloadSec:
      body.autoReloadSec !== undefined
        ? Math.max(5, Math.min(300, Number(body.autoReloadSec) || 15))
        : current.autoReloadSec,
    passwordEnc:
      body.password !== undefined && body.password !== ''
        ? encryptSecret(String(body.password))
        : current.passwordEnc,
  };

  if (!updated.name || !updated.host || !updated.username) {
    return res.status(400).json({ error: 'Session name, host, and username are required' });
  }

  store.sessions[idx] = updated;
  writeStore(store);
  return res.json({ session: sanitizeSession(updated) });
});

router.delete('/sessions/:id', requireAuth, (req, res) => {
  const store = readStore();
  const next = store.sessions.filter((s) => s.id !== req.params.id);
  if (next.length === store.sessions.length) {
    return res.status(404).json({ error: 'Session not found' });
  }
  store.sessions = next;
  writeStore(store);
  const logo = findLogoFile(req.params.id);
  if (logo && fs.existsSync(logo.path)) {
    try {
      fs.unlinkSync(logo.path);
    } catch {
      // Ignore cleanup error if logo was already removed
    }
  }
  return res.json({ ok: true });
});

// --- Voucher Logo Upload (safe per-session PNG/JPG/WebP <= 400KB) ---
router.get('/sessions/:id/logo', requireAuth, (req, res) => {
  const found = findLogoFile(req.params.id);
  if (!found) return res.json({ hasLogo: false, dataUrl: '' });
  const mime = found.ext === 'jpg' ? 'image/jpeg' : `image/${found.ext}`;
  const b64 = fs.readFileSync(found.path).toString('base64');
  res.json({ hasLogo: true, dataUrl: `data:${mime};base64,${b64}` });
});

router.post('/sessions/:id/logo', requireAuth, (req, res) => {
  const store = readStore();
  if (!store.sessions.some((s) => s.id === req.params.id)) {
    return res.status(404).json({ error: 'Session not found' });
  }
  const dataUrl = String(req.body?.dataUrl || '');
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) {
    return res.status(400).json({ error: 'Only PNG, JPEG, or WebP images are allowed' });
  }
  const mime = m[1];
  const ext = ALLOWED_LOGO_TYPES[mime];
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 400 * 1024) {
    return res.status(400).json({ error: 'Logo size must be 400 KB or smaller' });
  }
  if (!hasValidImageMagicBytes(buf, mime)) {
    return res.status(400).json({ error: 'Invalid image file signature' });
  }
  fs.mkdirSync(LOGO_DIR, { recursive: true });
  const prev = findLogoFile(req.params.id);
  if (prev) fs.unlinkSync(prev.path);
  const safeId = path.basename(req.params.id).replace(/[^a-zA-Z0-9_-]/g, '');
  fs.writeFileSync(path.join(LOGO_DIR, `${safeId}.${ext}`), buf, { mode: 0o600 });
  const normalizedDataUrl = `data:${mime};base64,${buf.toString('base64')}`;
  res.json({ ok: true, hasLogo: true, dataUrl: normalizedDataUrl });
});

router.delete('/sessions/:id/logo', requireAuth, (req, res) => {
  const found = findLogoFile(req.params.id);
  if (found) fs.unlinkSync(found.path);
  res.json({ ok: true, hasLogo: false });
});

// --- RouterOS Actions ---
router.post('/sessions/:id/test', requireAuth, async (req, res) => {
  const store = readStore();
  const session = store.sessions.find((s) => s.id === req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  try {
    const password = decryptSecret(session.passwordEnc);
    const info = await withRouterOS(session, password, async (api) => {
      const [identity] = await api.comm('/system/identity/print');
      const [resource] = await api.comm('/system/resource/print');
      return {
        identity: identity?.name || session.name,
        version: resource?.version || 'unknown',
        boardName: resource?.['board-name'] || 'unknown',
      };
    });
    return res.json({ connected: true, ...info });
  } catch (err) {
    return res.status(502).json({
      connected: false,
      error: err.message || 'Failed to connect to RouterOS API',
    });
  }
});

router.get('/sessions/:id/dashboard', requireAuth, async (req, res) => {
  const store = readStore();
  const session = store.sessions.find((s) => s.id === req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  try {
    const password = decryptSecret(session.passwordEnc);
    const data = await withRouterOS(session, password, async (api) => {
      const identityRows = await api.comm('/system/identity/print');
      const resourceRows = await api.comm('/system/resource/print');
      const clockRows = await api.comm('/system/clock/print').catch(() => []);
      const routerboardRows = await api.comm('/system/routerboard/print').catch(() => []);
      const activeRows = await api.comm('/ip/hotspot/active/print');
      const userRows = await api.comm('/ip/hotspot/user/print');
      const pppActiveRows = await api.comm('/ppp/active/print').catch(() => []);
      const pppProfileRows = await api.comm('/ppp/profile/print').catch(() => []);
      const pppSecretRows = await api.comm('/ppp/secret/print').catch(() => []);
      const logRows = await api.comm('/log/print', { '?topics': 'hotspot,info,debug' }).catch(() => []);
      const ifaceRows = await api.comm('/interface/print').catch(() => []);

      // Live income summary (compatible with both RouterOS v6 & v7 date formats)
      const clock = clockRows[0] || {};
      const todayMeta = currentRosKeys(clock.date || '');
      const allMikhmonScripts = await api.comm('/system/script/print', { '?comment': 'mikhmon' }).catch(() => []);
      let incomeToday = 0;
      let incomeTodayCount = 0;
      let incomeMonth = 0;
      let incomeMonthCount = 0;
      for (const s of allMikhmonScripts) {
        const parts = String(s.name || '').split('-|-');
        const price = Number(parts[3]) || 0;
        const meta = normalizeScriptDateMeta(s, parts[0] || '');
        if (meta.monthKey === todayMeta.monthKey) {
          incomeMonth += price;
          incomeMonthCount++;
        }
        if (meta.dayKey === todayMeta.dayKey || (todayMeta.isoDate && meta.isoDate === todayMeta.isoDate)) {
          incomeToday += price;
          incomeTodayCount++;
        }
      }

      const resource = resourceRows[0] || {};
      const routerboard = routerboardRows[0] || {};
      const totalMem = Number(resource['total-memory']) || 0;
      const freeMem = Number(resource['free-memory']) || 0;
      const totalHdd = Number(resource['total-hdd-space']) || 0;
      const freeHdd = Number(resource['free-hdd-space']) || 0;

      return {
        identity: identityRows[0]?.name || session.name,
        hotspotName: session.hotspotName,
        currency: session.currency,
        iface: session.iface || 'ether1',
        autoReloadSec: session.autoReloadSec,
        clock: {
          date: clock.date || '',
          time: clock.time || '',
        },
        resource: {
          version: resource.version || '-',
          boardName: resource['board-name'] || '-',
          model: routerboard.model || resource['board-name'] || '-',
          architecture: resource['architecture-name'] || '-',
          uptime: resource.uptime || '-',
          cpuLoad: Number(resource['cpu-load']) || 0,
          cpuCount: Number(resource['cpu-count']) || 1,
          freeMemory: freeMem,
          totalMemory: totalMem,
          memoryUsedPct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
          freeHdd,
          totalHdd,
          hddUsedPct: totalHdd > 0 ? Math.round(((totalHdd - freeHdd) / totalHdd) * 100) : 0,
        },
        hotspot: {
          activeCount: activeRows.length,
          usersCount: userRows.length,
        },
        ppp: {
          activeCount: pppActiveRows.length,
          profilesCount: pppProfileRows.length,
          secretsCount: pppSecretRows.length,
        },
        income: {
          today: incomeToday,
          todayCount: incomeTodayCount,
          month: incomeMonth,
          monthCount: incomeMonthCount,
        },
        interfaces: ifaceRows.map((i) => ({
          name: i.name,
          type: i.type,
          running: i.running === 'true',
          disabled: i.disabled === 'true',
        })),
        logs: logRows
          .slice(-30)
          .reverse()
          .map((l) => ({
            time: l.time || '',
            topics: l.topics || '',
            message: l.message || '',
          })),
      };
    });

    return res.json(data);
  } catch (err) {
    return res.status(502).json({
      error: err.message || 'Unable to fetch dashboard data from RouterOS',
    });
  }
});

export default router;
