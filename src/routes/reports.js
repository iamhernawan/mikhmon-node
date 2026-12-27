import { Router } from 'express';
import { readStore, decryptSecret } from '../config/store.js';
import { requireAuth } from '../middleware/auth.js';
import { withRouterOS } from '../lib/routeros.js';
import {
  MONTHS,
  MONTH_ORDER,
  parseRosDate,
  normalizeScriptDateMeta,
} from '../lib/ros-date.js';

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

function matchesQueryFilter(row, entry, query) {
  const meta = normalizeScriptDateMeta(row, entry.date);
  if (query.day) {
    const q = parseRosDate(query.day);
    const qRaw = String(query.day).trim().toLowerCase();
    return (
      (q.dayKey && meta.dayKey === q.dayKey) ||
      (q.isoDate && meta.isoDate === q.isoDate) ||
      String(row.source || '').toLowerCase() === qRaw
    );
  }
  if (query.month) {
    const q = parseRosDate(query.month);
    const qRaw = String(query.month).trim().toLowerCase();
    return (
      (q.monthKey && meta.monthKey === q.monthKey) ||
      String(row.owner || '').toLowerCase() === qRaw
    );
  }
  return true;
}

async function fetchMikhmonScripts(api) {
  const rows = await api.comm('/system/script/print', { '?comment': 'mikhmon' }).catch(() => []);
  return rows;
}

function parseScriptEntry(row) {
  const parts = String(row.name || '').split('-|-');
  return {
    id: row['.id'],
    date: parts[0] || '',
    time: parts[1] || '',
    username: parts[2] || '',
    price: Number(parts[3]) || 0,
    address: parts[4] || '',
    macAddress: parts[5] || '',
    validity: parts[6] || '',
    profile: parts[7] || '',
    comment: parts[8] || '',
    source: row.source || '',
    owner: row.owner || '',
  };
}

// --- Selling Report ---
router.get('/selling', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  return runRouter(req, res, async (api) => {
    const rows = await fetchMikhmonScripts(api);
    const entries = rows
      .map((row) => ({ row, entry: parseScriptEntry(row) }))
      .filter(({ row, entry }) => matchesQueryFilter(row, entry, req.query))
      .map(({ entry }) => entry);
    const totalSales = entries.reduce((sum, e) => sum + (Number(e.price) || 0), 0);
    return {
      currency: session.currency || 'Rp',
      count: entries.length,
      totalSales,
      entries,
    };
  });
});

router.delete('/selling/:rid', (req, res) =>
  runRouter(req, res, async (api) => {
    await api.comm('/system/script/remove', { '.id': req.params.rid });
    return { ok: true };
  })
);

// --- Bulk Delete Sales Records (by day, month, or explicit all=1) from MikroTik ---
router.delete('/selling-bulk', (req, res) => {
  const day = String(req.query.day || '').trim();
  const month = String(req.query.month || '').trim().toLowerCase();
  const all = req.query.all === '1';

  if (!all && !day && !month) {
    return res.status(400).json({
      error: 'Specify day, month, or explicit all=1 to delete sales records',
    });
  }

  return runRouter(req, res, async (api) => {
    const rows = await fetchMikhmonScripts(api);
    const targets = all
      ? rows
      : rows.filter((row) => matchesQueryFilter(row, parseScriptEntry(row), { day, month }));
    for (const row of targets) {
      await api.comm('/system/script/remove', { '.id': row['.id'] });
    }
    return { ok: true, scope: day || month || 'all', removed: targets.length };
  });
});

// --- Monthly Grouping Summary ---
router.get('/months', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  return runRouter(req, res, async (api) => {
    const rows = await fetchMikhmonScripts(api);
    const map = new Map();

    for (const row of rows) {
      const e = parseScriptEntry(row);
      const { monthKey } = normalizeScriptDateMeta(row, e.date);
      if (!monthKey) continue;
      const cur = map.get(monthKey) || { month: monthKey, count: 0, totalSales: 0 };
      cur.count += 1;
      cur.totalSales += Number(e.price) || 0;
      map.set(monthKey, cur);
    }

    const months = [...map.values()].sort((a, b) => {
      const ya = Number(a.month.slice(3));
      const yb = Number(b.month.slice(3));
      if (ya !== yb) return yb - ya;
      return (MONTH_ORDER[b.month.slice(0, 3)] || 0) - (MONTH_ORDER[a.month.slice(0, 3)] || 0);
    });

    return {
      currency: session.currency || 'Rp',
      months,
    };
  });
});

// --- Delete All Sales Records for One Month from MikroTik ---
router.delete('/selling-by-month/:month', (req, res) => {
  const month = String(req.params.month || '').toLowerCase().trim();
  if (!/^[a-z]{3}\d{4}$/.test(month)) {
    return res.status(400).json({ error: 'Invalid month format (expected e.g. dec2026)' });
  }
  return runRouter(req, res, async (api) => {
    const rows = await fetchMikhmonScripts(api);
    const targets = rows.filter((row) => matchesQueryFilter(row, parseScriptEntry(row), { month }));
    for (const row of targets) {
      await api.comm('/system/script/remove', { '.id': row['.id'] });
    }
    return { ok: true, month, removed: targets.length };
  });
});

// --- User Log ---
router.get('/user-log', (req, res) =>
  runRouter(req, res, async (api) => {
    const rows = await fetchMikhmonScripts(api);
    const entries = rows
      .map((row) => ({ row, entry: parseScriptEntry(row) }))
      .filter(({ row, entry }) => matchesQueryFilter(row, entry, req.query))
      .map(({ entry }) => entry);
    return {
      count: entries.length,
      entries,
    };
  })
);

function isUnusedVoucher(u) {
  if (!u || !u.name || u.name === 'default-trial') return false;
  if (u.disabled === 'true') return false;
  const uptime = String(u.uptime || '').trim().toLowerCase();
  const unused = uptime === '' || uptime === '0s' || uptime === '00:00:00';
  if (!unused) return false;
  const lim = String(u['limit-uptime'] || '').trim().toLowerCase();
  if (lim === '1s' || lim === '00:00:01') return false;
  return true;
}

// --- Vouchers for Printing (only unused, active, non-expired vouchers) ---
router.get('/vouchers', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  return runRouter(req, res, async (api) => {
    const params = {};
    if (req.query.profile && req.query.profile !== 'all') {
      params['?profile'] = String(req.query.profile);
    }
    if (req.query.comment) {
      params['?comment'] = String(req.query.comment);
    }
    const users = await api.comm('/ip/hotspot/user/print', params);
    const allUsers = Object.keys(params).length > 0
      ? await api.comm('/ip/hotspot/user/print').catch(() => users)
      : users;
    const profiles = await api.comm('/ip/hotspot/user/profile/print').catch(() => []);
    const unusedUsers = users.filter(isUnusedVoucher);
    const comments = [...new Set(
      allUsers
        .filter((u) => isUnusedVoucher(u) && u.comment)
        .map((u) => String(u.comment).trim())
        .filter(Boolean)
    )].sort();

    return {
      hotspotName: session.hotspotName || session.name,
      dnsName: session.dnsName || '',
      currency: session.currency || 'Rp',
      profiles: profiles.map((p) => p.name).filter(Boolean),
      comments,
      vouchers: unusedUsers.map((u) => ({
          id: u['.id'],
          name: u.name || '',
          password: u.password || u.name || '',
          profile: u.profile || 'default',
          limitUptime: u['limit-uptime'] || '',
          limitBytesTotal: Number(u['limit-bytes-total']) || 0,
          comment: u.comment || '',
        })),
    };
  });
});

// --- Sales Resume Report (daily aggregation for bar chart) ---
router.get('/resume', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  const now = new Date();
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const monthKey = String(req.query.month || `${months[now.getMonth()]}${now.getFullYear()}`).toLowerCase();

  return runRouter(req, res, async (api) => {
    const allRows = await fetchMikhmonScripts(api);
    const byDay = new Map();
    let totalCount = 0;
    let totalSales = 0;

    for (const row of allRows) {
      const e = parseScriptEntry(row);
      const meta = normalizeScriptDateMeta(row, e.date);
      if (meta.monthKey !== monthKey) continue;
      const day = meta.dayNum || '00';
      const cur = byDay.get(day) || { day, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(e.price) || 0;
      byDay.set(day, cur);
      totalCount += 1;
      totalSales += Number(e.price) || 0;
    }

    const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
    return {
      month: monthKey,
      currency: session.currency || 'Rp',
      totalCount,
      totalSales,
      days,
    };
  });
});

// --- Vouchers Summary by Profile (matches mikhmon asli userbyprofile.php) ---
router.get('/vouchers-by-profile', (req, res) => {
  const session = getSession(req, res);
  if (!session) return;
  return runRouter(req, res, async (api) => {
    const users = await api.comm('/ip/hotspot/user/print');
    const profiles = await api.comm('/ip/hotspot/user/profile/print').catch(() => []);
    const map = new Map();

    for (const p of profiles) {
      const onLogin = String(p['on-login'] || '').split(',');
      map.set(p.name, {
        name: p.name,
        total: 0,
        unused: 0,
        price: onLogin[2] && onLogin[2] !== '0' ? onLogin[2] : '',
        validity: onLogin[3] || p['session-timeout'] || '',
      });
    }

    for (const u of users) {
      if (!u.name || u.name === 'default-trial') continue;
      const pname = u.profile || 'default';
      if (!map.has(pname)) {
        map.set(pname, { name: pname, total: 0, unused: 0, price: '', validity: '' });
      }
      const item = map.get(pname);
      item.total += 1;
      if (isUnusedVoucher(u)) {
        item.unused += 1;
      }
    }

    return {
      currency: session.currency || 'Rp',
      profiles: [...map.values()],
    };
  });
});

export default router;
