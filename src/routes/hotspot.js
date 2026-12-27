import { Router } from 'express';
import crypto from 'node:crypto';
import { readStore, decryptSecret } from '../config/store.js';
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
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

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

function toBytes(limitMb) {
  const n = Number(limitMb);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Math.round(n * 1024 * 1024));
}

function parseOnLogin(onLogin = '') {
  const parts = String(onLogin || '').split(',');
  const modeMap = {
    rem: 'Remove',
    ntf: 'Notice',
    remc: 'Remove & Record',
    ntfc: 'Notice & Record',
  };
  const expMode = parts[1] || '0';
  return {
    expMode,
    expModeLabel: modeMap[expMode] || 'None',
    price: parts[2] && parts[2] !== '0' ? parts[2] : '',
    validity: parts[3] || '',
    sellingPrice: parts[4] && parts[4] !== '0' ? parts[4] : '',
  };
}

// --- Hotspot Servers (dropdown helper) ---
router.get('/servers', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/print');
    return { servers: rows.map((r) => ({ id: r['.id'], name: r.name })) };
  })
);

// --- Users ---
router.get('/users', (req, res) =>
  runRouter(req, res, async (api) => {
    const params = {};
    if (req.query.profile && req.query.profile !== 'all') {
      params['?profile'] = String(req.query.profile);
    }
    if (req.query.comment) {
      params['?comment'] = String(req.query.comment);
    }
    const rows = await api.comm('/ip/hotspot/user/print', params);
    return {
      users: rows.map((u) => ({
        id: u['.id'],
        server: u.server || 'all',
        name: u.name || '',
        password: u.password || '',
        profile: u.profile || 'default',
        uptime: u.uptime || '0s',
        limitUptime: u['limit-uptime'] || '',
        bytesIn: Number(u['bytes-in']) || 0,
        bytesOut: Number(u['bytes-out']) || 0,
        limitBytesTotal: Number(u['limit-bytes-total']) || 0,
        comment: u.comment || '',
        disabled: u.disabled === 'true',
      })),
    };
  })
);

router.post('/users', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Username is required' });
  }
  const params = {
    name,
    password: String(b.password ?? ''),
    profile: String(b.profile || 'default').trim(),
    server: String(b.server || 'all').trim(),
  };
  if (b.limitUptime) params['limit-uptime'] = String(b.limitUptime).trim();
  const limitBytes = toBytes(b.limitBytesMb);
  if (limitBytes) params['limit-bytes-total'] = limitBytes;
  if (b.comment) params.comment = String(b.comment).trim();

  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/add', params);
    return { ok: true, name };
  });
});

router.post('/users/generate', (req, res) => {
  const b = req.body || {};
  const qty = Math.max(1, Math.min(200, Number(b.qty) || 1));
  const length = Math.max(4, Math.min(12, Number(b.length) || 6));
  const userMode = b.userMode === 'up' ? 'up' : 'vc'; // vc: user=pass, up: random pass
  const charSet = String(b.charSet || 'alnum');
  const prefix = String(b.prefix || '').trim();
  const server = String(b.server || 'all').trim();
  const profile = String(b.profile || 'default').trim();
  const limitUptime = String(b.limitUptime || '').trim();
  const limitBytes = toBytes(b.limitBytesMb);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const comment = String(b.comment || `vc-${stamp}`).trim();

  return runRouter(req, res, async (api) => {
    const generated = [];
    const used = new Set();

    for (let i = 0; i < qty; i++) {
      let name = `${prefix}${randomCode(length, charSet)}`;
      while (used.has(name)) {
        name = `${prefix}${randomCode(length, charSet)}`;
      }
      used.add(name);
      const password = userMode === 'vc' ? name : randomCode(length, charSet);

      const params = { server, name, password, profile, comment };
      if (limitUptime) params['limit-uptime'] = limitUptime;
      if (limitBytes) params['limit-bytes-total'] = limitBytes;

      await api.comm('/ip/hotspot/user/add', params);
      generated.push({ name, password, profile, server, limitUptime, comment });
    }

    return { ok: true, count: generated.length, vouchers: generated };
  });
});

function isUnusedUptime(uptime) {
  const u = String(uptime || '').trim().toLowerCase();
  return u === '' || u === '0s' || u === '00:00:00';
}

function isExpiredUser(user) {
  const lim = String(user['limit-uptime'] || '').trim().toLowerCase();
  if (lim === '1s' || lim === '00:00:01') return true;
  return false;
}

router.delete('/users/expired', (req, res) =>
  runRouter(req, res, async (api) => {
    const allUsers = await api.comm('/ip/hotspot/user/print');
    const expired = allUsers.filter(isExpiredUser);
    for (const u of expired) {
      await api.comm('/ip/hotspot/user/remove', { '.id': u['.id'] });
    }
    return { ok: true, removed: expired.length };
  })
);

router.delete('/users/by-comment', (req, res) => {
  const comment = String(req.query.comment || req.body?.comment || '').trim();
  if (!comment) {
    return res.status(400).json({ error: 'Comment is required' });
  }
  return runRouter(req, res, async (api) => {
    const allUsers = await api.comm('/ip/hotspot/user/print');
    const matches = allUsers.filter(
      (u) => String(u.comment || '').trim() === comment && isUnusedUptime(u.uptime)
    );
    for (const u of matches) {
      await api.comm('/ip/hotspot/user/remove', { '.id': u['.id'] });
    }
    return { ok: true, removed: matches.length, comment };
  });
});

router.put('/users/:uid', (req, res) => {
  const b = req.body || {};
  const params = { '.id': req.params.uid };
  if (b.password !== undefined) params.password = String(b.password);
  if (b.profile !== undefined) params.profile = String(b.profile).trim();
  if (b.limitUptime !== undefined) params['limit-uptime'] = String(b.limitUptime).trim();
  if (b.limitBytesMb !== undefined) {
    const bytes = toBytes(b.limitBytesMb);
    params['limit-bytes-total'] = bytes || '0';
  }
  if (b.comment !== undefined) params.comment = String(b.comment).trim();
  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/set', params);
    return { ok: true };
  });
});

router.post('/users/:uid/toggle', (req, res) => {
  const disabled = req.body?.disabled ? 'yes' : 'no';
  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/set', { '.id': req.params.uid, disabled });
    return { ok: true, disabled: disabled === 'yes' };
  });
});

router.post('/users/:uid/reset', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/reset-counters', { '.id': req.params.uid });
    return { ok: true };
  })
);

router.delete('/users/:uid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/remove', { '.id': req.params.uid });
    return { ok: true };
  })
);

// --- User Profiles ---
router.get('/profiles', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/user/profile/print');
    return {
      profiles: rows.map((p) => {
        const meta = parseOnLogin(p['on-login']);
        return {
          id: p['.id'],
          name: p.name || '',
          sharedUsers: p['shared-users'] || '1',
          rateLimit: p['rate-limit'] || '',
          addressPool: p['address-pool'] || 'none',
          sessionTimeout: p['session-timeout'] || '',
          idleTimeout: p['idle-timeout'] || '',
          ...meta,
        };
      }),
    };
  })
);

router.put('/profiles/:pid', (req, res) => {
  const b = req.body || {};
  const params = { '.id': req.params.pid };
  if (b.sharedUsers !== undefined) params['shared-users'] = String(Math.max(1, Number(b.sharedUsers) || 1));
  if (b.rateLimit !== undefined) params['rate-limit'] = String(b.rateLimit).trim();
  if (b.addressPool !== undefined) params['address-pool'] = String(b.addressPool).trim();
  if (b.sessionTimeout !== undefined) params['session-timeout'] = String(b.sessionTimeout).trim();
  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/profile/set', params);
    return { ok: true };
  });
});

router.post('/profiles', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Profile name is required' });
  }
  const params = {
    name,
    'shared-users': String(Math.max(1, Number(b.sharedUsers) || 1)),
  };
  if (b.rateLimit) params['rate-limit'] = String(b.rateLimit).trim();
  if (b.addressPool) params['address-pool'] = String(b.addressPool).trim();
  if (b.sessionTimeout) params['session-timeout'] = String(b.sessionTimeout).trim();

  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/profile/add', params);
    return { ok: true, name };
  });
});

router.delete('/profiles/:pid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/user/profile/remove', { '.id': req.params.pid });
    return { ok: true };
  })
);

// --- Active ---
router.get('/active', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/active/print');
    return {
      active: rows.map((a) => ({
        id: a['.id'],
        server: a.server || '',
        user: a.user || '',
        address: a.address || '',
        macAddress: a['mac-address'] || '',
        uptime: a.uptime || '0s',
        sessionTimeLeft: a['session-time-left'] || '',
        bytesIn: Number(a['bytes-in']) || 0,
        bytesOut: Number(a['bytes-out']) || 0,
        loginBy: a['login-by'] || '',
        comment: a.comment || '',
      })),
    };
  })
);

router.delete('/active/:aid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/active/remove', { '.id': req.params.aid });
    return { ok: true };
  })
);

// --- Hosts ---
router.get('/hosts', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/host/print');
    return {
      hosts: rows.map((h) => ({
        id: h['.id'],
        server: h.server || '',
        macAddress: h['mac-address'] || '',
        address: h.address || '',
        toAddress: h['to-address'] || '',
        uptime: h.uptime || '0s',
        idleTime: h['idle-time'] || '0s',
        authorized: h.authorized === 'true',
        bypassed: h.bypassed === 'true',
        comment: h.comment || '',
      })),
    };
  })
);

router.delete('/hosts/:hid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/host/remove', { '.id': req.params.hid });
    return { ok: true };
  })
);

// --- Cookies ---
router.get('/cookies', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/cookie/print');
    return {
      cookies: rows.map((c) => ({
        id: c['.id'],
        user: c.user || '',
        macAddress: c['mac-address'] || '',
        domain: c.domain || '',
        expiresIn: c['expires-in'] || '',
      })),
    };
  })
);

router.delete('/cookies/:cid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/cookie/remove', { '.id': req.params.cid });
    return { ok: true };
  })
);

// --- IP Bindings ---
router.get('/ip-bindings', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/hotspot/ip-binding/print');
    return {
      bindings: rows.map((b) => ({
        id: b['.id'],
        macAddress: b['mac-address'] || '',
        address: b.address || '',
        toAddress: b['to-address'] || '',
        server: b.server || 'all',
        type: b.type || 'regular',
        comment: b.comment || '',
        disabled: b.disabled === 'true',
      })),
    };
  })
);

router.post('/ip-bindings', (req, res) => {
  const b = req.body || {};
  const macAddress = String(b.macAddress || '').trim();
  const address = String(b.address || '').trim();
  if (!macAddress && !address) {
    return res.status(400).json({ error: 'MAC address or IP address is required' });
  }
  const type = ['regular', 'bypassed', 'blocked'].includes(b.type) ? b.type : 'bypassed';
  const params = {
    server: String(b.server || 'all').trim(),
    type,
  };
  if (macAddress) params['mac-address'] = macAddress;
  if (address) params.address = address;
  if (b.toAddress) params['to-address'] = String(b.toAddress).trim();
  if (b.comment) params.comment = String(b.comment).trim();

  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/ip-binding/add', params);
    return { ok: true };
  });
});

router.post('/ip-bindings/:bid/toggle', (req, res) => {
  const disabled = req.body?.disabled ? 'yes' : 'no';
  return runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/ip-binding/set', { '.id': req.params.bid, disabled });
    return { ok: true, disabled: disabled === 'yes' };
  });
});

router.delete('/ip-bindings/:bid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/ip/hotspot/ip-binding/remove', { '.id': req.params.bid });
    return { ok: true };
  })
);

export default router;
