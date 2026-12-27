import net from 'node:net';
import { Router } from 'express';
import { readStore, decryptSecret } from '../config/store.js';
import { requireAuth } from '../middleware/auth.js';
import { withRouterOS, RouterOSClient } from '../lib/routeros.js';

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

// --- DHCP Leases ---
router.get('/dhcp-leases', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/ip/dhcp-server/lease/print');
    return {
      leases: rows.map((l) => ({
        id: l['.id'],
        address: l.address || '',
        macAddress: l['mac-address'] || '',
        hostName: l['host-name'] || '',
        server: l.server || '',
        status: l.status || '',
        expiresAfter: l['expires-after'] || '',
        dynamic: l.dynamic === 'true',
        comment: l.comment || '',
      })),
    };
  })
);

// --- Interfaces & Traffic Monitor ---
router.get('/interfaces', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/interface/print');
    return {
      interfaces: rows.map((i) => ({
        name: i.name || '',
        type: i.type || '',
        running: i.running === 'true',
      })),
    };
  })
);

router.get('/traffic', (req, res) => {
  const iface = String(req.query.iface || '').trim();
  if (!iface) {
    return res.status(400).json({ error: 'Interface query parameter (iface) is required' });
  }
  return runRouter(req, res, async (api) => {
    const rows = await api.comm('/interface/monitor-traffic', {
      interface: iface,
      once: '',
    });
    const m = rows[0] || {};
    return {
      interface: iface,
      rxBps: Number(m['rx-bits-per-second']) || 0,
      txBps: Number(m['tx-bits-per-second']) || 0,
      rxPackets: Number(m['rx-packets-per-second']) || 0,
      txPackets: Number(m['tx-packets-per-second']) || 0,
      timestamp: new Date().toISOString(),
    };
  });
});

// --- Schedulers ---
router.get('/schedulers', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/system/scheduler/print');
    return {
      schedulers: rows.map((s) => ({
        id: s['.id'],
        name: s.name || '',
        startDate: s['start-date'] || '',
        startTime: s['start-time'] || '',
        interval: s.interval || '',
        nextRun: s['next-run'] || '',
        runCount: Number(s['run-count']) || 0,
        comment: s.comment || '',
        disabled: s.disabled === 'true',
      })),
    };
  })
);

router.post('/schedulers/:sid/toggle', (req, res) => {
  const disabled = req.body?.disabled ? 'yes' : 'no';
  return runRouter(req, res, async (api) => {
    await api.comm('/system/scheduler/set', { '.id': req.params.sid, disabled });
    return { ok: true, disabled: disabled === 'yes' };
  });
});

router.delete('/schedulers/:sid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/system/scheduler/remove', { '.id': req.params.sid });
    return { ok: true };
  })
);

// --- Config Backup & Export (.backup / .rsc on MikroTik) ---
const MONTHS_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function formatDDMMMYYYY(date = new Date()) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = MONTHS_UPPER[date.getMonth()];
  const yyyy = date.getFullYear();
  return `${dd}${mmm}${yyyy}`;
}

function sanitizeBackupName(raw, fallbackPrefix = 'backup') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\.(backup|rsc)$/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-');
  if (cleaned) return cleaned;
  return `${fallbackPrefix}-${formatDDMMMYYYY()}`;
}

router.get('/backups', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await api.comm('/file/print');
    const files = rows
      .filter((f) => {
        const name = String(f.name || '').toLowerCase();
        const type = String(f.type || '').toLowerCase();
        return (
          type === 'backup' ||
          type === 'script' ||
          name.endsWith('.backup') ||
          name.endsWith('.rsc')
        );
      })
      .map((f) => ({
        id: f['.id'],
        name: f.name || '',
        type: f.type || '',
        size: Number(f.size) || 0,
        creationTime: f['creation-time'] || '',
      }));
    return { files };
  })
);

router.post('/backups', (req, res) =>
  runRouter(req, res, async (api) => {
    const name = sanitizeBackupName(req.body?.name, 'backup');
    const password = String(req.body?.password || '');
    const params = { name };
    if (password) {
      params.password = password;
    } else {
      params['dont-encrypt'] = 'yes';
    }
    await api.comm('/system/backup/save', params);
    return { ok: true, name: `${name}.backup` };
  })
);

router.post('/export-config', async (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  const name = sanitizeBackupName(req.body?.name, 'export');
  const allowInsecureEnv =
    process.env.ROUTEROS_ALLOW_INSECURE_TLS === '1' ||
    process.env.ROUTEROS_ALLOW_INSECURE_TLS === 'true';
  const client = new RouterOSClient({
    host: session.host,
    port: session.port,
    ssl: session.ssl,
    timeout: 15000,
    rejectUnauthorized: !allowInsecureEnv && !session.insecureTls,
  });
  try {
    await client.connect(session.username, decryptSecret(session.passwordEnc));
    await client.comm('/export', { file: name });
    res.json({ ok: true, name: `${name}.rsc` });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Export config failed' });
  } finally {
    client.close();
  }
});

router.delete('/backups/:fid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/file/remove', { '.id': req.params.fid });
    return { ok: true };
  })
);

// --- Ping Test (locked to configured session host/port to prevent SSRF/port probing) ---
router.post('/ping-test', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  const host = String(session.host || '').trim();
  const port = Number(session.port) || 8728;
  const start = Date.now();
  const socket = net.connect({ host, port });
  let done = false;

  const finish = (ok, payload) => {
    if (done) return;
    done = true;
    socket.destroy();
    res.status(ok ? 200 : 502).json({ host, port, ...payload });
  };

  socket.setTimeout(5000);
  socket.once('connect', () => finish(true, { ok: true, latencyMs: Date.now() - start }));
  socket.once('timeout', () => finish(false, { ok: false, error: 'Ping Timeout' }));
  socket.once('error', (err) => finish(false, { ok: false, error: err.message }));
});

// --- Power Actions ---
router.post('/reboot', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/system/reboot');
    return { ok: true, action: 'reboot' };
  })
);

router.post('/shutdown', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/system/shutdown');
    return { ok: true, action: 'shutdown' };
  })
);

export default router;
