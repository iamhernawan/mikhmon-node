(() => {
  const s3 = {
    pppTab: 'secrets',
    pppRows: [],
    pppProfiles: [],
    sysTab: 'traffic',
    sysRows: [],
    trafficTimer: null,
    rxHistory: [],
    txHistory: [],
  };

  const MAX_POINTS = 30;

  function sid() {
    return state.activeSession?.id || '';
  }

  function formatBps(bps) {
    const n = Number(bps) || 0;
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)} Gbps`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)} Mbps`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)} Kbps`;
    return `${n} bps`;
  }

  // ================= PPPoE =================
  function renderPppToolbar() {
    const actions = $('pppActions');
    if (s3.pppTab === 'secrets') {
      actions.innerHTML = `<button class="btn btn-primary btn-sm" id="btnOpenAddSec">+ Add Secret</button>`;
      $('btnOpenAddSec').onclick = () => {
        $('pppSecretError').classList.add('hidden');
        $('pppSecretForm').reset();
        const opts = (s3.pppProfiles.length ? s3.pppProfiles : ['default'])
          .map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)
          .join('');
        $('secProfile').innerHTML = opts;
        $('pppSecretModal').showModal();
      };
    } else if (s3.pppTab === 'profiles') {
      actions.innerHTML = `<button class="btn btn-primary btn-sm" id="btnOpenAddPppProf">+ Add Profile</button>`;
      $('btnOpenAddPppProf').onclick = () => {
        $('pppProfileError').classList.add('hidden');
        $('pppProfileForm').reset();
        $('pppProfileModal').showModal();
      };
    } else {
      actions.replaceChildren();
    }
  }

  async function loadPppTab() {
    if (!sid()) return;
    $('pppError').classList.add('hidden');
    $('pppSubtitle').textContent = `Session: ${state.activeSession.name} (${state.activeSession.host})`;
    renderPppToolbar();

    const body = $('pppTableBody');
    body.innerHTML = '<tr><td colspan="7" class="muted">Loading from RouterOS...</td></tr>';

    try {
      const base = `/sessions/${sid()}/ppp`;
      if (s3.pppTab === 'secrets') {
        const [secRes, profRes] = await Promise.all([
          api(`${base}/secrets`),
          api(`${base}/profiles`).catch(() => ({ profiles: [] })),
        ]);
        s3.pppRows = secRes.secrets || [];
        s3.pppProfiles = (profRes.profiles || []).map((p) => p.name).filter(Boolean);
      } else if (s3.pppTab === 'profiles') {
        const res = await api(`${base}/profiles`);
        s3.pppRows = res.profiles || [];
        s3.pppProfiles = s3.pppRows.map((p) => p.name).filter(Boolean);
      } else {
        const res = await api(`${base}/active`);
        s3.pppRows = res.active || [];
      }
      renderPppTable();
    } catch (err) {
      if (err.status === 401) return showLogin();
      $('pppError').textContent = err.message;
      $('pppError').classList.remove('hidden');
      body.innerHTML = '<tr><td colspan="7" class="muted">Failed to load PPPoE data.</td></tr>';
    }
  }

  function renderPppTable() {
    const q = $('pppSearchInput').value.trim().toLowerCase();
    const rows = s3.pppRows.filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q));
    const head = $('pppTableHead');
    const body = $('pppTableBody');

    if (s3.pppTab === 'secrets') {
      head.innerHTML = `<tr>
        <th>Name</th><th>Service</th><th>Profile</th><th>Local / Remote</th><th>Last Logout</th><th>Status</th><th>Actions</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (s) => `<tr>
                <td><strong>${escapeHtml(s.name)}</strong><br><small class="muted">${escapeHtml(s.callerId || '')}</small></td>
                <td><code>${escapeHtml(s.service)}</code></td>
                <td>${escapeHtml(s.profile)}</td>
                <td>${escapeHtml(s.localAddress || '-')} / ${escapeHtml(s.remoteAddress || '-')}</td>
                <td>${escapeHtml(s.lastLoggedOut || '-')}</td>
                <td><span class="badge ${s.disabled ? 'badge-err' : 'badge-ok'}">${s.disabled ? 'Disabled' : 'Enabled'}</span></td>
                <td class="row-actions">
                  <button class="btn btn-secondary btn-sm" data-ppp-act="toggle-sec" data-id="${escapeHtml(s.id)}" data-disabled="${s.disabled ? '0' : '1'}">${s.disabled ? 'Enable' : 'Disable'}</button>
                  <button class="btn btn-danger btn-sm" data-ppp-act="del-sec" data-id="${escapeHtml(s.id)}" data-label="${escapeHtml(s.name)}">Del</button>
                </td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No PPP secrets found.</td></tr>';
    } else if (s3.pppTab === 'profiles') {
      head.innerHTML = `<tr>
        <th>Name</th><th>Local Addr</th><th>Remote Addr</th><th>Rate Limit</th><th>DNS</th><th>Only One</th><th>Actions</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (p) => `<tr>
                <td><strong>${escapeHtml(p.name)}</strong></td>
                <td>${escapeHtml(p.localAddress || '-')}</td>
                <td>${escapeHtml(p.remoteAddress || '-')}</td>
                <td>${escapeHtml(p.rateLimit || '-')}</td>
                <td>${escapeHtml(p.dnsServer || '-')}</td>
                <td>${escapeHtml(p.onlyOne)}</td>
                <td><button class="btn btn-danger btn-sm" data-ppp-act="del-prof" data-id="${escapeHtml(p.id)}" data-label="${escapeHtml(p.name)}">Delete</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No PPP profiles found.</td></tr>';
    } else {
      head.innerHTML = `<tr>
        <th>Name</th><th>Service</th><th>Caller ID</th><th>Address</th><th>Uptime</th><th>Encoding</th><th>Actions</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (a) => `<tr>
                <td><strong>${escapeHtml(a.name)}</strong></td>
                <td><code>${escapeHtml(a.service)}</code></td>
                <td><code>${escapeHtml(a.callerId || '-')}</code></td>
                <td>${escapeHtml(a.address || '-')}</td>
                <td>${escapeHtml(a.uptime)}</td>
                <td>${escapeHtml(a.encoding || '-')}</td>
                <td><button class="btn btn-danger btn-sm" data-ppp-act="kick-ppp" data-id="${escapeHtml(a.id)}" data-label="${escapeHtml(a.name)}">Kick</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No active PPPoE connections.</td></tr>';
    }
  }

  $('pppTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-ppp-act]');
    if (!btn) return;
    const act = btn.dataset.pppAct;
    const id = encodeURIComponent(btn.dataset.id);
    const label = btn.dataset.label || id;
    const base = `/sessions/${sid()}/ppp`;

    try {
      if (act === 'toggle-sec') {
        await api(`${base}/secrets/${id}/toggle`, {
          method: 'POST',
          body: JSON.stringify({ disabled: btn.dataset.disabled === '1' }),
        });
        toast(i18n.t('toast_secret_updated'));
      } else if (act === 'del-sec') {
        if (!confirm(i18n.t('confirm_del_secret', { name: label }))) return;
        await api(`${base}/secrets/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_secret_deleted', { name: label }));
      } else if (act === 'del-prof') {
        if (!confirm(i18n.t('confirm_del_ppp_profile', { name: label }))) return;
        await api(`${base}/profiles/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_ppp_profile_deleted', { name: label }));
      } else if (act === 'kick-ppp') {
        if (!confirm(i18n.t('confirm_kick_ppp', { name: label }))) return;
        await api(`${base}/active/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_ppp_kicked', { name: label }));
      }
      await loadPppTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  document.querySelectorAll('.ppp-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.ppp-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      s3.pppTab = btn.dataset.pppTab;
      $('pppSearchInput').value = '';
      loadPppTab();
    });
  });

  $('pppSearchInput').addEventListener('input', renderPppTable);
  $('pppRefreshBtn').addEventListener('click', loadPppTab);

  $('pppSecretForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('pppSecretError').classList.add('hidden');
    try {
      await api(`/sessions/${sid()}/ppp/secrets`, {
        method: 'POST',
        body: JSON.stringify({
          name: $('secName').value.trim(),
          password: $('secPass').value,
          service: $('secService').value,
          profile: $('secProfile').value || 'default',
          callerId: $('secCaller').value.trim(),
          localAddress: $('secLocal').value.trim(),
          remoteAddress: $('secRemote').value.trim(),
          comment: $('secComment').value.trim(),
        }),
      });
      $('pppSecretModal').close();
      toast(i18n.t('toast_secret_created'));
      await loadPppTab();
    } catch (err) {
      $('pppSecretError').textContent = err.message;
      $('pppSecretError').classList.remove('hidden');
    }
  });

  $('pppProfileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('pppProfileError').classList.add('hidden');
    try {
      await api(`/sessions/${sid()}/ppp/profiles`, {
        method: 'POST',
        body: JSON.stringify({
          name: $('pppProfName').value.trim(),
          localAddress: $('pppProfLocal').value.trim(),
          remoteAddress: $('pppProfRemote').value.trim(),
          rateLimit: $('pppProfRate').value.trim(),
          dnsServer: $('pppProfDns').value.trim(),
          onlyOne: $('pppProfOnlyOne').value,
        }),
      });
      $('pppProfileModal').close();
      toast(i18n.t('toast_ppp_profile_created'));
      await loadPppTab();
    } catch (err) {
      $('pppProfileError').textContent = err.message;
      $('pppProfileError').classList.remove('hidden');
    }
  });

  // ================= SYSTEM =================
  function stopTrafficTimer() {
    if (s3.trafficTimer) {
      clearInterval(s3.trafficTimer);
      s3.trafficTimer = null;
    }
  }

  function renderTrafficChart() {
    const svg = $('trafficChart');
    const w = 600;
    const h = 180;
    const maxVal = Math.max(1024, ...s3.rxHistory, ...s3.txHistory);

    const toPoints = (arr) => {
      if (arr.length === 0) return '';
      const step = w / Math.max(1, MAX_POINTS - 1);
      return arr
        .map((val, i) => {
          const x = (MAX_POINTS - arr.length + i) * step;
          const y = h - 10 - (val / maxVal) * (h - 24);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    };

    const gridLines = [0.25, 0.5, 0.75]
      .map(
        (p) =>
          `<line x1="0" y1="${(h - 10 - p * (h - 24)).toFixed(1)}" x2="${w}" y2="${(
            h - 10 - p * (h - 24)
          ).toFixed(1)}" stroke="rgba(148,163,184,0.12)" stroke-width="1" />`
      )
      .join('');

    svg.innerHTML = `
      ${gridLines}
      <polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="${toPoints(s3.rxHistory)}" />
      <polyline fill="none" stroke="#818cf8" stroke-width="2.5" points="${toPoints(s3.txHistory)}" />
    `;
  }

  async function pollTraffic() {
    const iface = $('trafficIfaceSelect').value;
    if (!sid() || !iface || s3.sysTab !== 'traffic') return;
    try {
      const res = await api(`/sessions/${sid()}/system/traffic?iface=${encodeURIComponent(iface)}`);
      $('sysError').classList.add('hidden');
      $('trafficRxLabel').textContent = `Rx: ${formatBps(res.rxBps)}`;
      $('trafficTxLabel').textContent = `Tx: ${formatBps(res.txBps)}`;
      s3.rxHistory.push(res.rxBps);
      s3.txHistory.push(res.txBps);
      if (s3.rxHistory.length > MAX_POINTS) s3.rxHistory.shift();
      if (s3.txHistory.length > MAX_POINTS) s3.txHistory.shift();
      renderTrafficChart();
    } catch (err) {
      if (err.status === 401) return showLogin();
      $('sysError').textContent = err.message;
      $('sysError').classList.remove('hidden');
      stopTrafficTimer();
    }
  }

  function setupTrafficTimer() {
    stopTrafficTimer();
    if (s3.sysTab === 'traffic' && $('trafficPollToggle').checked && sid()) {
      pollTraffic();
      s3.trafficTimer = setInterval(pollTraffic, 2000);
    }
  }

  async function loadSystemTab() {
    if (!sid()) return;
    $('sysError').classList.add('hidden');
    $('sysSubtitle').textContent = `Session: ${state.activeSession.name} (${state.activeSession.host})`;

    $('sysTrafficPanel').classList.toggle('hidden', s3.sysTab !== 'traffic');
    $('sysTablePanel').classList.toggle('hidden', s3.sysTab !== 'dhcp' && s3.sysTab !== 'scheduler');
    $('sysBackupPanel').classList.toggle('hidden', s3.sysTab !== 'backup');
    $('sysPowerPanel').classList.toggle('hidden', s3.sysTab !== 'power');

    stopTrafficTimer();
    const base = `/sessions/${sid()}/system`;

    try {
      if (s3.sysTab === 'traffic') {
        const res = await api(`${base}/interfaces`);
        const select = $('trafficIfaceSelect');
        const prev = select.value || state.activeSession.iface;
        const ifaces = res.interfaces || [];
        select.innerHTML = ifaces
          .map(
            (i) =>
              `<option value="${escapeHtml(i.name)}" ${i.name === prev ? 'selected' : ''}>${escapeHtml(i.name)} (${escapeHtml(i.type)})</option>`
          )
          .join('');
        s3.rxHistory = [];
        s3.txHistory = [];
        renderTrafficChart();
        setupTrafficTimer();
      } else if (s3.sysTab === 'dhcp') {
        const res = await api(`${base}/dhcp-leases`);
        s3.sysRows = res.leases || [];
        renderSystemTable();
      } else if (s3.sysTab === 'scheduler') {
        const res = await api(`${base}/schedulers`);
        s3.sysRows = res.schedulers || [];
        renderSystemTable();
      } else if (s3.sysTab === 'backup') {
        const res = await api(`${base}/backups`);
        renderBackupTable(res.files || []);
        const nameInput = $('backupNameInput');
        if (nameInput && !nameInput.value.trim()) {
          nameInput.value = `backup-${formatDDMMMYYYY()}`;
        }
      }
    } catch (err) {
      if (err.status === 401) return showLogin();
      $('sysError').textContent = err.message;
      $('sysError').classList.remove('hidden');
    }
  }

  function renderSystemTable() {
    const q = $('sysSearchInput').value.trim().toLowerCase();
    const rows = s3.sysRows.filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q));
    const head = $('sysTableHead');
    const body = $('sysTableBody');

    if (s3.sysTab === 'dhcp') {
      head.innerHTML = `<tr>
        <th>IP Address</th><th>MAC Address</th><th>Host Name</th><th>Server</th><th>Status</th><th>Expires</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (l) => `<tr>
                <td><strong>${escapeHtml(l.address)}</strong></td>
                <td><code>${escapeHtml(l.macAddress)}</code></td>
                <td>${escapeHtml(l.hostName || '-')}</td>
                <td>${escapeHtml(l.server || '-')}</td>
                <td><span class="badge ${l.status === 'bound' ? 'badge-ok' : 'badge-neutral'}">${escapeHtml(l.status || '-')}</span></td>
                <td>${escapeHtml(l.expiresAfter || '-')}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="muted">No DHCP leases found.</td></tr>';
    } else if (s3.sysTab === 'scheduler') {
      head.innerHTML = `<tr>
        <th>Name</th><th>Start</th><th>Interval</th><th>Next Run</th><th>Runs</th><th>Status</th><th>Actions</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (s) => `<tr>
                <td><strong>${escapeHtml(s.name)}</strong><br><small class="muted">${escapeHtml(s.comment || '')}</small></td>
                <td>${escapeHtml(s.startDate)} ${escapeHtml(s.startTime)}</td>
                <td>${escapeHtml(s.interval || '-')}</td>
                <td>${escapeHtml(s.nextRun || '-')}</td>
                <td>${escapeHtml(s.runCount)}</td>
                <td><span class="badge ${s.disabled ? 'badge-err' : 'badge-ok'}">${s.disabled ? 'Disabled' : 'Enabled'}</span></td>
                <td class="row-actions">
                  <button class="btn btn-secondary btn-sm" data-sys-act="toggle-sch" data-id="${escapeHtml(s.id)}" data-disabled="${s.disabled ? '0' : '1'}">${s.disabled ? 'Enable' : 'Disable'}</button>
                  <button class="btn btn-danger btn-sm" data-sys-act="del-sch" data-id="${escapeHtml(s.id)}" data-label="${escapeHtml(s.name)}">Del</button>
                </td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No schedulers found.</td></tr>';
    }
  }

  $('sysTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-sys-act]');
    if (!btn) return;
    const act = btn.dataset.sysAct;
    const id = encodeURIComponent(btn.dataset.id);
    const label = btn.dataset.label || id;
    const base = `/sessions/${sid()}/system`;

    try {
      if (act === 'toggle-sch') {
        await api(`${base}/schedulers/${id}/toggle`, {
          method: 'POST',
          body: JSON.stringify({ disabled: btn.dataset.disabled === '1' }),
        });
        toast(i18n.t('toast_scheduler_updated'));
      } else if (act === 'del-sch') {
        if (!confirm(i18n.t('confirm_del_scheduler', { name: label }))) return;
        await api(`${base}/schedulers/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_scheduler_deleted', { name: label }));
      }
      await loadSystemTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  document.querySelectorAll('.sys-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sys-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      s3.sysTab = btn.dataset.sysTab;
      $('sysSearchInput').value = '';
      loadSystemTab();
    });
  });

  $('sysSearchInput').addEventListener('input', renderSystemTable);
  $('sysRefreshBtn').addEventListener('click', loadSystemTab);
  $('trafficIfaceSelect').addEventListener('change', () => {
    s3.rxHistory = [];
    s3.txHistory = [];
    renderTrafficChart();
    pollTraffic();
  });
  $('trafficPollToggle').addEventListener('change', setupTrafficTimer);

  function formatDDMMMYYYY(d = new Date()) {
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    return `${String(d.getDate()).padStart(2, '0')}${months[d.getMonth()]}${d.getFullYear()}`;
  }

  function renderBackupTable(files) {
    const body = $('backupTableBody');
    if (!files.length) {
      body.innerHTML = '<tr><td colspan="5" class="muted">No backup or export files found.</td></tr>';
      return;
    }
    body.innerHTML = files
      .map(
        (f) => `<tr>
          <td><strong>${escapeHtml(f.name)}</strong></td>
          <td><code>${escapeHtml(f.type || '-')}</code></td>
          <td>${formatBytes(f.size)}</td>
          <td>${escapeHtml(f.creationTime || '-')}</td>
          <td><button class="btn btn-danger btn-sm" data-bak-del="${escapeHtml(f.id)}" data-bak-name="${escapeHtml(f.name)}">${escapeHtml(i18n.t('btn_delete'))}</button></td>
        </tr>`
      )
      .join('');
  }

  $('btnCreateBackup').addEventListener('click', async () => {
    const btn = $('btnCreateBackup');
    btn.disabled = true;
    try {
      const res = await api(`/sessions/${sid()}/system/backups`, {
        method: 'POST',
        body: JSON.stringify({
          name: $('backupNameInput').value.trim(),
          password: $('backupPassInput').value,
        }),
      });
      toast(i18n.t('toast_backup_created', { name: res.name }));
      $('backupNameInput').value = `backup-${formatDDMMMYYYY()}`;
      $('backupPassInput').value = '';
      await loadSystemTab();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnExportRsc').addEventListener('click', async () => {
    const btn = $('btnExportRsc');
    btn.disabled = true;
    try {
      const todayStamp = formatDDMMMYYYY();
      const rawName = $('backupNameInput').value.trim();
      const sendName = !rawName || rawName === `backup-${todayStamp}` ? `export-${todayStamp}` : rawName;
      const res = await api(`/sessions/${sid()}/system/export-config`, {
        method: 'POST',
        body: JSON.stringify({ name: sendName }),
      });
      toast(i18n.t('toast_export_created', { name: res.name }));
      $('backupNameInput').value = `backup-${todayStamp}`;
      await loadSystemTab();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('backupTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-bak-del]');
    if (!btn) return;
    const name = btn.dataset.bakName || '';
    if (!confirm(i18n.t('confirm_del_backup', { name }))) return;
    try {
      await api(`/sessions/${sid()}/system/backups/${encodeURIComponent(btn.dataset.bakDel)}`, {
        method: 'DELETE',
      });
      toast(i18n.t('toast_backup_deleted', { name }));
      await loadSystemTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnPingTest').addEventListener('click', async () => {
    const box = $('pingResultBox');
    box.className = 'test-result';
    box.textContent = 'Pinging router...';
    try {
      const res = await api(`/sessions/${sid()}/system/ping-test`, { method: 'POST' });
      box.className = 'test-result ok';
      box.textContent = `Ping OK: ${res.host}:${res.port} (${res.latencyMs} ms)`;
      toast(i18n.t('toast_ping_ok', { ms: res.latencyMs }));
    } catch (err) {
      box.className = 'test-result fail';
      box.textContent = `Ping Failed: ${err.message}`;
      toast(err.message, 'err');
    }
  });

  $('btnRebootRouter').addEventListener('click', async () => {
    if (!confirm(i18n.t('confirm_reboot', { name: state.activeSession?.name || '' }))) return;
    try {
      await api(`/sessions/${sid()}/system/reboot`, { method: 'POST' });
      toast(i18n.t('toast_reboot_sent'));
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnShutdownRouter').addEventListener('click', async () => {
    if (!confirm(i18n.t('confirm_shutdown', { name: state.activeSession?.name || '' }))) return;
    try {
      await api(`/sessions/${sid()}/system/shutdown`, { method: 'POST' });
      toast(i18n.t('toast_shutdown_sent'));
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Entry hooks for app.js
  window.loadPppView = loadPppTab;
  window.loadSystemView = loadSystemTab;
  window.stopTrafficTimer = stopTrafficTimer;
})();
