import { Router } from 'express';
import crypto from 'node:crypto';
import { readStore, writeStore, decryptSecret, createSessionId } from '../config/store.js';
import { requireAuth } from '../middleware/auth.js';
import { withRouterOS } from '../lib/routeros.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

const CHARSETS = {
  num: '0123456789',
  lower: 'abcdefghjkmnpqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  alnum: 'abcdefghjkmnpqrstuvwxyz23456789',
};

function randomCode(length, charsetKey = 'alnum') {
  const chars = CHARSETS[charsetKey] || CHARSETS.alnum;
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function toBytes(limitMb) {
  const n = Number(limitMb);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Math.round(n * 1024 * 1024));
}

function getSessionIdx(store, id) {
  return store.sessions.findIndex((s) => s.id === id);
}

// --- List Quick Print Presets ---
router.get('/', (req, res) => {
  const store = readStore();
  const idx = getSessionIdx(store, req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Session not found' });
  const presets = Array.isArray(store.sessions[idx].quickPrintPresets)
    ? store.sessions[idx].quickPrintPresets
    : [];
  res.json({ presets });
});

// --- Create Quick Print Preset ---
router.post('/', (req, res) => {
  const store = readStore();
  const idx = getSessionIdx(store, req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Session not found' });

  const b = req.body || {};
  const packageName = String(b.packageName || '').trim();
  const profile = String(b.profile || 'default').trim();
  if (!packageName) {
    return res.status(400).json({ error: 'Package name is required' });
  }

  const preset = {
    id: createSessionId(),
    packageName,
    server: String(b.server || 'all').trim(),
    userMode: b.userMode === 'up' ? 'up' : 'vc',
    length: Math.max(4, Math.min(12, Number(b.length) || 6)),
    prefix: String(b.prefix || '').trim(),
    charSet: CHARSETS[b.charSet] ? b.charSet : 'alnum',
    profile,
    limitUptime: String(b.limitUptime || '').trim(),
    limitBytesMb: Number(b.limitBytesMb) > 0 ? Number(b.limitBytesMb) : 0,
    validity: String(b.validity || '').trim(),
    price: Number(b.price) || 0,
    sellingPrice: Number(b.sellingPrice) || 0,
    comment: String(b.comment || '').trim(),
    qty: Math.max(1, Math.min(50, Number(b.qty) || 1)),
  };

  if (!Array.isArray(store.sessions[idx].quickPrintPresets)) {
    store.sessions[idx].quickPrintPresets = [];
  }
  store.sessions[idx].quickPrintPresets.push(preset);
  writeStore(store);
  res.status(201).json({ preset });
});

// --- Delete Quick Print Preset ---
router.delete('/:pid', (req, res) => {
  const store = readStore();
  const idx = getSessionIdx(store, req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Session not found' });
  const current = store.sessions[idx].quickPrintPresets || [];
  const next = current.filter((p) => p.id !== req.params.pid);
  if (next.length === current.length) {
    return res.status(404).json({ error: 'Preset not found' });
  }
  store.sessions[idx].quickPrintPresets = next;
  writeStore(store);
  res.json({ ok: true });
});

// --- 1-Click Run Quick Print Preset (Generate + Return Vouchers) ---
router.post('/:pid/run', async (req, res) => {
  const store = readStore();
  const idx = getSessionIdx(store, req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Session not found' });
  const session = store.sessions[idx];
  const preset = (session.quickPrintPresets || []).find((p) => p.id === req.params.pid);
  if (!preset) return res.status(404).json({ error: 'Preset not found' });

  const qty = Math.max(1, Math.min(50, Number(req.body?.qty || preset.qty) || 1));
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const comment = preset.comment || `qp-${stamp}`;
  const limitBytes = toBytes(preset.limitBytesMb);

  try {
    const pwd = decryptSecret(session.passwordEnc);
    const vouchers = await withRouterOS(session, pwd, async (api) => {
      const out = [];
      const used = new Set();
      for (let i = 0; i < qty; i++) {
        let name = `${preset.prefix}${randomCode(preset.length, preset.charSet)}`;
        while (used.has(name)) {
          name = `${preset.prefix}${randomCode(preset.length, preset.charSet)}`;
        }
        used.add(name);
        const password = preset.userMode === 'vc' ? name : randomCode(preset.length, preset.charSet);
        const params = {
          server: preset.server || 'all',
          name,
          password,
          profile: preset.profile || 'default',
          comment,
        };
        if (preset.limitUptime) params['limit-uptime'] = preset.limitUptime;
        if (limitBytes) params['limit-bytes-total'] = limitBytes;

        await api.comm('/ip/hotspot/user/add', params);
        out.push({
          name,
          password,
          profile: preset.profile,
          limitUptime: preset.limitUptime,
          validity: preset.validity,
          price: preset.price,
          sellingPrice: preset.sellingPrice,
          comment,
        });
      }
      return out;
    });

    res.json({
      ok: true,
      hotspotName: session.hotspotName || session.name,
      dnsName: session.dnsName || '',
      currency: session.currency || 'Rp',
      preset,
      vouchers,
    });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Quick Print failed' });
  }
});

export default router;
