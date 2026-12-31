const state = {
  user: null,
  sessions: [],
  activeSession: null,
  logs: [],
  refreshTimer: null,
  dashTrafficTimer: null,
  dashRx: [],
  dashTx: [],
  dashTimes: [],
  toastTimer: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  return `${(num / 1024 ** idx).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function toast(message, kind = 'ok') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.className = 'toast';
  }, 3200);
}

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function stopDashboardTimer() {
  if (state.refreshTimer) {
    clearInterval(state.refreshTimer);
    state.refreshTimer = null;
  }
  if (state.dashTrafficTimer) {
    clearInterval(state.dashTrafficTimer);
    state.dashTrafficTimer = null;
  }
}

function switchView(viewName) {
  const isVouchersShortcut = viewName === 'vouchers';
  const actualView = isVouchersShortcut ? 'reports' : viewName;

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  $('sessionsView').classList.toggle('hidden', actualView !== 'sessions');
  $('dashboardView').classList.toggle('hidden', actualView !== 'dashboard');
  $('hotspotView').classList.toggle('hidden', actualView !== 'hotspot');
  $('pppView').classList.toggle('hidden', actualView !== 'ppp');
  $('systemView').classList.toggle('hidden', actualView !== 'system');
  $('reportsView').classList.toggle('hidden', actualView !== 'reports');

  if (actualView !== 'dashboard') {
    stopDashboardTimer();
  }
  if (actualView !== 'system' && typeof window.stopTrafficTimer === 'function') {
    window.stopTrafficTimer();
  }
  if (actualView === 'hotspot' && typeof window.loadHotspotView === 'function') {
    window.loadHotspotView();
  }
  if (actualView === 'ppp' && typeof window.loadPppView === 'function') {
    window.loadPppView();
  }
  if (actualView === 'system' && typeof window.loadSystemView === 'function') {
    window.loadSystemView();
  }
  if (isVouchersShortcut) {
    const voucherTab = document.querySelector('.rep-tab[data-rep-tab="vouchers"]');
    if (voucherTab) voucherTab.click();
  } else if (actualView === 'reports' && typeof window.loadReportsView === 'function') {
    window.loadReportsView();
  }
}

const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
let idleTimer = null;
let lastIdleResetAt = 0;

function stopIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function resetIdleTimer(force = false) {
  if (!state.user) return;
  const now = Date.now();
  if (!force && now - lastIdleResetAt < 5000) return;
  lastIdleResetAt = now;
  stopIdleTimer();
  idleTimer = setTimeout(async () => {
    if (!state.user) return;
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    showLogin();
    toast(i18n.t('toast_idle_timeout'), 'err');
  }, IDLE_TIMEOUT_MS);
}

['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach((evt) => {
  window.addEventListener(evt, () => resetIdleTimer(false), { passive: true });
});

function showLogin() {
  stopDashboardTimer();
  stopIdleTimer();
  state.user = null;
  $('appShell').classList.add('hidden');
  $('loginView').classList.remove('hidden');
}

function showApp(user) {
  state.user = user;
  $('currentUserLabel').textContent = user.username;
  $('loginView').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  resetIdleTimer(true);
  switchView('sessions');
  loadSessions();
}

// --- Sessions ---
async function loadSessions() {
  try {
    const data = await api('/sessions');
    state.sessions = data.sessions || [];
    renderSessions();
  } catch (err) {
    if (err.status === 401) return showLogin();
    toast(err.message, 'err');
  }
}

function renderSessions() {
  const grid = $('sessionsGrid');
  const empty = $('sessionsEmpty');

  if (state.sessions.length === 0) {
    grid.replaceChildren();
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  grid.innerHTML = state.sessions
    .map(
      (s) => `
      <article class="card session-card" data-id="${escapeHtml(s.id)}">
        <div class="session-card-head">
          <div>
            <h3>${escapeHtml(s.name)}</h3>
            <p class="subtitle">${escapeHtml(s.hotspotName || s.name)}</p>
          </div>
          <span class="badge badge-neutral">${s.ssl ? 'API-SSL' : 'API'}</span>
        </div>
        <dl class="session-meta">
          <dt>Host</dt>
          <dd>${escapeHtml(s.host)}:${escapeHtml(s.port)}</dd>
          <dt>User</dt>
          <dd>${escapeHtml(s.username)}</dd>
          <dt>Refresh</dt>
          <dd>${escapeHtml(s.autoReloadSec)}s</dd>
        </dl>
        <div class="test-result hidden" id="test-${escapeHtml(s.id)}"></div>
        <div class="session-actions">
          <button class="btn btn-primary btn-sm" data-action="open" data-id="${escapeHtml(s.id)}">Open Dashboard</button>
          <button class="btn btn-secondary btn-sm" data-action="test" data-id="${escapeHtml(s.id)}">Test</button>
          <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${escapeHtml(s.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHtml(s.id)}">Delete</button>
        </div>
      </article>
    `
    )
    .join('');
}

async function testSession(id) {
  const box = $(`test-${id}`);
  box.className = 'test-result';
  box.textContent = 'Testing connection...';
  try {
    const res = await api(`/sessions/${id}/test`, { method: 'POST' });
    box.className = 'test-result ok';
    box.textContent = `Connected: ${res.identity} (RouterOS ${res.version}, ${res.boardName})`;
    toast(i18n.t('toast_connected', { name: res.identity }));
  } catch (err) {
    box.className = 'test-result fail';
    box.textContent = err.message;
    toast(err.message, 'err');
  }
}

async function deleteSession(id) {
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  if (!confirm(i18n.t('confirm_del_session', { name: session.name }))) return;
  try {
    await api(`/sessions/${id}`, { method: 'DELETE' });
    if (state.activeSession?.id === id) {
      state.activeSession = null;
      $('navDashboard').disabled = true;
      $('navHotspot').disabled = true;
      $('navVouchers').disabled = true;
      $('navPpp').disabled = true;
      $('navSystem').disabled = true;
      $('navReports').disabled = true;
    }
    toast(i18n.t('toast_session_deleted', { name: session.name }));
    await loadSessions();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function openSessionModal(session = null) {
  $('sessionFormError').classList.add('hidden');
  $('sessId').value = session?.id || '';
  $('sessionModalTitle').textContent = session ? 'Edit Router Session' : 'Add Router Session';
  $('sessName').value = session?.name || '';
  $('sessHotspotName').value = session?.hotspotName || '';
  $('sessHost').value = session?.host || '';
  $('sessPort').value = session?.port || 8728;
  $('sessUsername').value = session?.username || '';
  $('sessPassword').value = '';
  $('sessPassHint').textContent = session?.hasPassword ? '(leave blank to keep)' : '';
  $('sessDnsName').value = session?.dnsName || '';
  $('sessCurrency').value = session?.currency || 'Rp';
  $('sessIface').value = session?.iface || 'ether1';
  $('sessAutoReload').value = session?.autoReloadSec || 15;
  $('sessSsl').checked = Boolean(session?.ssl);
  $('sessionModal').showModal();
}

// --- Dashboard ---
function openDashboard(id) {
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return;
  state.activeSession = session;
  $('navDashboard').disabled = false;
  $('navHotspot').disabled = false;
  $('navVouchers').disabled = false;
  $('navPpp').disabled = false;
  $('navSystem').disabled = false;
  $('navReports').disabled = false;
  $('dashTitle').textContent = session.name;
  $('dashSubtitle').textContent = `${session.host}:${session.port} • ${session.hotspotName || session.name}`;
  switchView('dashboard');
  refreshDashboard();
  setupDashboardTimer();
}

function setupDashboardTimer() {
  stopDashboardTimer();
  if (!$('autoRefreshToggle').checked || !state.activeSession) return;
  const intervalMs = Math.max(5, Number(state.activeSession.autoReloadSec) || 15) * 1000;
  state.refreshTimer = setInterval(refreshDashboard, intervalMs);
  state.dashTrafficTimer = setInterval(pollDashTraffic, 3000);
}

function formatBpsDash(bps) {
  const n = Number(bps) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} Gbps`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)} Mbps`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)} Kbps`;
  return `${n} bps`;
}

function renderDashTrafficChart() {
  const svg = $('dashTrafficChart');
  if (!svg) return;
  const w = 640;
  const h = 200;
  const padL = 62;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxPts = 18;
  const maxVal = Math.max(1024, ...state.dashRx, ...state.dashTx);

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((p) => {
      const y = padT + plotH - p * plotH;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#475569" font-size="10">${formatBpsDash(maxVal * p)}</text>
      `;
    })
    .join('');

  const buildPath = (arr) => {
    if (arr.length === 0) return { line: '', area: '', dots: '' };
    const step = plotW / Math.max(1, maxPts - 1);
    const pts = arr.map((v, i) => ({
      x: padL + (maxPts - arr.length + i) * step,
      y: padT + plotH - (v / maxVal) * plotH,
    }));
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const baseY = padT + plotH;
    const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`;
    const dots = pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" />`).join('');
    return { line, area, dots };
  };

  const rx = buildPath(state.dashRx);
  const tx = buildPath(state.dashTx);

  const xLabels = state.dashTimes
    .map((t, i) => {
      if (state.dashTimes.length > 6 && i % 3 !== 0 && i !== state.dashTimes.length - 1) return '';
      const step = plotW / Math.max(1, maxPts - 1);
      const x = padL + (maxPts - state.dashTimes.length + i) * step;
      return `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#475569" font-size="10">${escapeHtml(t)}</text>`;
    })
    .join('');

  svg.innerHTML = `
    ${grid}
    ${rx.area ? `<path d="${rx.area}" fill="rgba(248,108,107,0.22)" />` : ''}
    ${tx.area ? `<path d="${tx.area}" fill="rgba(41,182,246,0.16)" />` : ''}
    ${rx.line ? `<path d="${rx.line}" fill="none" stroke="#f86c6b" stroke-width="2" />` : ''}
    ${tx.line ? `<path d="${tx.line}" fill="none" stroke="#29b6f6" stroke-width="2" />` : ''}
    <g fill="#f86c6b">${rx.dots}</g>
    <g fill="#29b6f6">${tx.dots}</g>
    ${xLabels}
  `;
}

async function pollDashTraffic() {
  if (!state.activeSession || $('dashboardView').classList.contains('hidden')) return;
  const iface = $('dashTrafficIface')?.value || state.activeSession.iface || 'ether1';
  $('dashTrafficIfaceName').textContent = iface;
  try {
    const res = await api(`/sessions/${state.activeSession.id}/system/traffic?iface=${encodeURIComponent(iface)}`);
    $('dashTxVal').textContent = formatBpsDash(res.txBps);
    $('dashRxVal').textContent = formatBpsDash(res.rxBps);
    const label = new Date().toLocaleTimeString('en-GB', { hour12: false });
    state.dashRx.push(res.rxBps);
    state.dashTx.push(res.txBps);
    state.dashTimes.push(label);
    if (state.dashRx.length > 18) {
      state.dashRx.shift();
      state.dashTx.shift();
      state.dashTimes.shift();
    }
    renderDashTrafficChart();
  } catch {
    // Keep last chart state on transient poll error
  }
}

function parseHotspotLog(message = '') {
  const m = String(message).match(/->\s*([^\s(]+)\s*(\([^)]+\))?\s*:\s*(.*)$/);
  if (m) {
    return { userIp: `${m[1]}${m[2] ? ` ${m[2]}` : ''}`, msg: m[3] || message };
  }
  const m2 = String(message).match(/^([^\s:]+):\s*(.*)$/);
  if (m2) {
    return { userIp: m2[1], msg: m2[2] };
  }
  return { userIp: '-', msg: message };
}

async function refreshDashboard() {
  if (!state.activeSession) return;
  const badge = $('dashStatusBadge');
  const errBanner = $('dashError');
  badge.className = 'badge badge-neutral';
  badge.textContent = 'Syncing...';

  try {
    const data = await api(`/sessions/${state.activeSession.id}/dashboard`);
    errBanner.classList.add('hidden');
    badge.className = 'badge badge-ok';
    badge.textContent = 'Connected';
    $('dashTitle').textContent = data.identity;
    $('dashSubtitle').textContent = `${data.hotspotName || state.activeSession.name} • ${state.activeSession.host}:${state.activeSession.port}`;

    // Top 3 summary cards
    $('dashClock').textContent =
      data.clock?.date || data.clock?.time
        ? `${data.clock.date} ${data.clock.time}`.trim()
        : new Date().toLocaleString('en-GB', { hour12: false });
    $('kpiUptime').textContent = data.resource.uptime;
    $('dashBoard').textContent = data.resource.boardName;
    $('dashModel').textContent = data.resource.model || data.resource.boardName;
    $('kpiVersion').textContent = data.resource.version;
    $('kpiCpu').textContent = `${data.resource.cpuLoad}%`;
    $('kpiMemFree').textContent = formatBytes(data.resource.freeMemory);
    $('kpiHddFree').textContent = formatBytes(data.resource.freeHdd);

    // Hotspot tiles
    $('kpiActive').textContent = data.hotspot.activeCount;
    $('kpiActiveUnit').textContent = data.hotspot.activeCount < 2 ? 'item' : 'items';
    $('kpiUsers').textContent = data.hotspot.usersCount;
    $('kpiUsersUnit').textContent = data.hotspot.usersCount < 2 ? 'item' : 'items';

    // PPP tiles
    const pppActive = data.ppp?.activeCount ?? 0;
    const pppProfiles = data.ppp?.profilesCount ?? 0;
    const pppSecrets = data.ppp?.secretsCount ?? 0;
    $('kpiPppActive').textContent = pppActive;
    $('kpiPppActiveUnit').textContent = pppActive < 2 ? 'item' : 'items';
    $('kpiPppProfiles').textContent = pppProfiles;
    $('kpiPppProfilesUnit').textContent = pppProfiles < 2 ? 'item' : 'items';
    $('kpiPppSecrets').textContent = pppSecrets;
    $('kpiPppSecretsUnit').textContent = pppSecrets < 2 ? 'item' : 'items';

    // Live Income (matches mikhmon asli report/livereport.php)
    const cur = data.currency || 'Rp';
    const inc = data.income || { today: 0, todayCount: 0, month: 0, monthCount: 0 };
    $('dashIncomeToday').textContent = `${cur} ${Number(inc.today || 0).toLocaleString('id-ID')}`;
    $('dashIncomeTodayCount').textContent = inc.todayCount || 0;
    $('dashIncomeMonth').textContent = `${cur} ${Number(inc.month || 0).toLocaleString('id-ID')}`;
    $('dashIncomeMonthCount').textContent = inc.monthCount || 0;

    // Interface dropdown for live traffic chart
    const select = $('dashTrafficIface');
    const ifaces = data.interfaces || [];
    const current = select.value || data.iface || ifaces[0]?.name || 'ether1';
    if (ifaces.length > 0 && select.options.length !== ifaces.length) {
      select.innerHTML = ifaces
        .map(
          (i) =>
            `<option value="${escapeHtml(i.name)}" ${i.name === current ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
        )
        .join('');
    }
    $('dashTrafficIfaceName').textContent = select.value || current;
    pollDashTraffic();

    state.logs = data.logs || [];
    renderLogs();
  } catch (err) {
    if (err.status === 401) return showLogin();
    badge.className = 'badge badge-err';
    badge.textContent = 'Offline';
    errBanner.textContent = err.message;
    errBanner.classList.remove('hidden');
  }
}

function renderLogs() {
  const filter = $('logFilterInput').value.trim().toLowerCase();
  const rows = state.logs.filter(
    (l) =>
      !filter ||
      l.message.toLowerCase().includes(filter) ||
      l.topics.toLowerCase().includes(filter) ||
      l.time.toLowerCase().includes(filter)
  );
  const tbody = $('logsTableBody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="3" class="muted">No matching hotspot logs.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map((l) => {
      const parsed = parseHotspotLog(l.message);
      return `
        <tr>
          <td style="white-space:nowrap">${escapeHtml(l.time)}</td>
          <td>${escapeHtml(parsed.userIp)}</td>
          <td>${escapeHtml(parsed.msg)}</td>
        </tr>
      `;
    })
    .join('');
}

// --- Events ---
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').classList.add('hidden');
  try {
    const res = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('loginUser').value.trim(),
        password: $('loginPass').value,
      }),
    });
    $('loginPass').value = '';
    showApp(res.user);
  } catch (err) {
    $('loginError').textContent = err.message;
    $('loginError').classList.remove('hidden');
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    switchView(btn.dataset.view);
    if (btn.dataset.view === 'dashboard') {
      setupDashboardTimer();
    }
  });
});

$('addSessionBtn').addEventListener('click', () => openSessionModal());
$('emptyAddBtn').addEventListener('click', () => openSessionModal());
$('closeSessionModal').addEventListener('click', () => $('sessionModal').close());
$('cancelSessionModal').addEventListener('click', () => $('sessionModal').close());

$('sessSsl').addEventListener('change', (e) => {
  if (!$('sessId').value) {
    $('sessPort').value = e.target.checked ? 8729 : 8728;
  }
});

$('sessionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('sessionFormError').classList.add('hidden');
  const id = $('sessId').value;
  const payload = {
    name: $('sessName').value.trim(),
    hotspotName: $('sessHotspotName').value.trim(),
    host: $('sessHost').value.trim(),
    port: Number($('sessPort').value) || 8728,
    username: $('sessUsername').value.trim(),
    password: $('sessPassword').value,
    dnsName: $('sessDnsName').value.trim(),
    currency: $('sessCurrency').value.trim() || 'Rp',
    iface: $('sessIface').value.trim() || 'ether1',
    autoReloadSec: Number($('sessAutoReload').value) || 15,
    ssl: $('sessSsl').checked,
  };

  try {
    if (id) {
      await api(`/sessions/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      toast(i18n.t('toast_session_updated'));
    } else {
      await api('/sessions', { method: 'POST', body: JSON.stringify(payload) });
      toast(i18n.t('toast_session_added'));
    }
    $('sessionModal').close();
    await loadSessions();
  } catch (err) {
    $('sessionFormError').textContent = err.message;
    $('sessionFormError').classList.remove('hidden');
  }
});

$('sessionsGrid').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  if (action === 'open') return openDashboard(id);
  if (action === 'test') return testSession(id);
  if (action === 'edit') return openSessionModal(state.sessions.find((s) => s.id === id));
  if (action === 'delete') return deleteSession(id);
});

$('backToSessionsBtn').addEventListener('click', () => switchView('sessions'));
$('refreshDashBtn').addEventListener('click', refreshDashboard);
$('autoRefreshToggle').addEventListener('change', setupDashboardTimer);
$('logFilterInput').addEventListener('input', renderLogs);
$('dashTrafficIface').addEventListener('change', () => {
  state.dashRx = [];
  state.dashTx = [];
  state.dashTimes = [];
  renderDashTrafficChart();
  pollDashTraffic();
});

// Quick-jump handlers for colorful dashboard tiles
document.querySelectorAll('.dash-tile[data-jump]').forEach((tile) => {
  tile.addEventListener('click', () => {
    const [section, action] = tile.dataset.jump.split(':');
    if (section === 'hotspot') {
      switchView('hotspot');
      const targetTab = action === 'active' ? 'active' : 'users';
      const tabBtn = document.querySelector(`.tab[data-tab="${targetTab}"]`);
      if (tabBtn) tabBtn.click();
      if (action === 'add-user') {
        setTimeout(() => $('btnOpenAddUser')?.click(), 250);
      } else if (action === 'generate') {
        setTimeout(() => $('btnOpenGen')?.click(), 250);
      }
    } else if (section === 'ppp') {
      switchView('ppp');
      const tabBtn = document.querySelector(`.ppp-tab[data-ppp-tab="${action}"]`);
      if (tabBtn) tabBtn.click();
    }
  });
});

$('openPasswordModalBtn').addEventListener('click', () => {
  $('passwordFormError').classList.add('hidden');
  $('passwordForm').reset();
  $('newUsername').value = state.user?.username || '';
  $('passwordModal').showModal();
});
$('closePasswordModal').addEventListener('click', () => $('passwordModal').close());
$('cancelPasswordModal').addEventListener('click', () => $('passwordModal').close());

$('passwordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('passwordFormError').classList.add('hidden');
  const newUsername = $('newUsername').value.trim();
  const currentPassword = $('curPass').value;
  const newPassword = $('newPass').value;
  try {
    const res = await api('/auth/password', {
      method: 'POST',
      body: JSON.stringify({
        newUsername,
        currentPassword,
        newPassword,
      }),
    });
    if (res.user?.username) {
      state.user = res.user;
      $('currentUserLabel').textContent = res.user.username;
    }
    $('passwordModal').close();
    toast(i18n.t('toast_password_updated'));
  } catch (err) {
    $('passwordFormError').textContent = err.message;
    $('passwordFormError').classList.remove('hidden');
  }
});

// Boot
(async () => {
  if (typeof window.lucide?.createIcons === 'function') {
    window.lucide.createIcons();
  }
  fetch('/api/health')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const el = $('loginUpdatedAt');
      if (el && data?.updatedAtWib) {
        el.textContent = `Updated ${data.updatedAtWib}`;
        el.classList.remove('hidden');
      }
    })
    .catch(() => {});
  try {
    const res = await api('/auth/me');
    showApp(res.user);
  } catch {
    showLogin();
  }
})();
