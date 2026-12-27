import { Router } from 'express';
import { readStore, decryptSecret } from '../config/store.js';
import { requireAuth } from '../middleware/auth.js';
import { withRouterOS } from '../lib/routeros.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

function getSession(req, res) {
  const store = readStore();
  const session = store.sessions.find((s) => s.id === req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return null;
  }
  return session;
}

async function runRouter(req, res, fn) {
  const session = getSession(req, res);
  if (!session) return;
  try {
    const password = decryptSecret(session.passwordEnc);
    const result = await withRouterOS(session, password, fn);
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'RouterOS API request failed' });
  }
}

// --- Secrets ---
router.get('/secrets', (req, res) =>
  runRouter(req, res, async (api) => {
    const params = {};
    if (req.query.profile && req.query.profile !== 'all') {
      params['?profile'] = String(req.query.profile);
    }
    const rows = await api.comm('/ppp/secret/print', params);
    return {
      secrets: rows.map((s) => ({
        id: s['.id'],
        name: s.name || '',
        password: s.password || '',
        service: s.service || 'any',
        callerId: s['caller-id'] || '',
        profile: s.profile || 'default',
        localAddress: s['local-address'] || '',
        remoteAddress: s['remote-address'] || '',
        lastLoggedOut: s['last-logged-out'] || '',
        comment: s.comment || '',
        disabled: s.disabled === 'true',
      })),
    };
  })
);

router.post('/secrets', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Secret name is required' });
  }
  const params = {
    name,
    password: String(b.password ?? ''),
    service: String(b.service || 'pppoe').trim(),
    profile: String(b.profile || 'default').trim(),
  };
  if (b.callerId) params['caller-id'] = String(b.callerId).trim();
  if (b.localAddress) params['local-address'] = String(b.localAddress).trim();
  if (b.remoteAddress) params['remote-address'] = String(b.remoteAddress).trim();
  if (b.comment) params.comment = String(b.comment).trim();

  return runRouter(req, res, async (api) => {
    await api.comm('/ppp/secret/add', params);
    return { ok: true, name };
  });
});

router.post('/secrets/:sid/toggle', (req, res) => {
  const disabled = req.body?.disabled ? 'yes' : 'no';
  return runRouter(req, res, async (api) => {
    await api.comm('/ppp/secret/set', { '.id': req.params.sid, disabled });
    return { ok: true, disabled: disabled === 'yes' };
  });
});

router.delete('/secrets/:sid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ppp/secret/remove', { '.id': req.params.sid });
    return { ok: true };
  })
);

// --- Profiles ---
router.get('/profiles', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ppp/profile/print');
    return {
      profiles: rows.map((p) => ({
        id: p['.id'],
        name: p.name || '',
        localAddress: p['local-address'] || '',
        remoteAddress: p['remote-address'] || '',
        rateLimit: p['rate-limit'] || '',
        dnsServer: p['dns-server'] || '',
        onlyOne: p['only-one'] || 'default',
      })),
    };
  })
);

router.post('/profiles', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Profile name is required' });
  }
  const params = { name };
  if (b.localAddress) params['local-address'] = String(b.localAddress).trim();
  if (b.remoteAddress) params['remote-address'] = String(b.remoteAddress).trim();
  if (b.rateLimit) params['rate-limit'] = String(b.rateLimit).trim();
  if (b.dnsServer) params['dns-server'] = String(b.dnsServer).trim();
  if (b.onlyOne) params['only-one'] = String(b.onlyOne).trim();

  return runRouter(req, res, async (api) => {
    await api.comm('/ppp/profile/add', params);
    return { ok: true, name };
  });
});

router.delete('/profiles/:pid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ppp/profile/remove', { '.id': req.params.pid });
    return { ok: true };
  })
);

// --- Active Connections ---
router.get('/active', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ppp/active/print');
    return {
      active: rows.map((a) => ({
        id: a['.id'],
        name: a.name || '',
        service: a.service || '',
        callerId: a['caller-id'] || '',
        address: a.address || '',
        uptime: a.uptime || '0s',
        encoding: a.encoding || '',
      })),
    };
  })
);

router.delete('/active/:aid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ppp/active/remove', { '.id': req.params.aid });
    return { ok: true };
  })
);

export default router;
