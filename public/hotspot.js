(() => {
  const hs = {
    tab: 'users',
    rows: [],
    servers: [],
    profiles: [],
  };

  function sid() {
    return state.activeSession?.id || '';
  }

  function base() {
    return `/sessions/${sid()}/hotspot`;
  }

  function fillSelect(el, items, includeAll = true, allLabel = 'all') {
    if (!el) return;
    const opts = includeAll ? [`<option value="all">${escapeHtml(allLabel)}</option>`] : [];
    for (const item of items) {
      opts.push(`<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`);
    }
    el.innerHTML = opts.join('');
  }

  async function ensureMeta() {
    if (!sid()) return;
    const [srvRes, profRes] = await Promise.all([
      api(`${base()}/servers`).catch(() => ({ servers: [] })),
      api(`${base()}/profiles`).catch(() => ({ profiles: [] })),
    ]);
    hs.servers = (srvRes.servers || []).map((s) => s.name).filter(Boolean);
    hs.profiles = (profRes.profiles || []).map((p) => p.name).filter(Boolean);

    fillSelect($('hsProfileFilter'), hs.profiles, true, 'All profiles');
    fillSelect($('hsUserServer'), hs.servers, true, 'all');
    fillSelect($('genServer'), hs.servers, true, 'all');
    fillSelect($('bindServer'), hs.servers, true, 'all');

    const profList = hs.profiles.length ? hs.profiles : ['default'];
    fillSelect($('hsUserProfile'), profList, false);
    fillSelect($('genProfile'), profList, false);
  }

  function renderToolbar() {
    const actions = $('hsActions');
    $('hsProfileFilter').classList.toggle('hidden', hs.tab !== 'users');

    if (hs.tab === 'users') {
      actions.innerHTML = `
        <button class="btn btn-ghost btn-sm" id="btnExportUsers" data-i18n="btn_export_csv">${escapeHtml(i18n.t('btn_export_csv'))}</button>
        <button class="btn btn-danger btn-sm" id="btnRemoveExpired" data-i18n="btn_remove_expired">${escapeHtml(i18n.t('btn_remove_expired'))}</button>
        <button class="btn btn-danger btn-sm" id="btnRemoveByComment" data-i18n="btn_remove_batch">${escapeHtml(i18n.t('btn_remove_batch'))}</button>
        <button class="btn btn-secondary btn-sm" id="btnPrintFromUsers" data-i18n="nav_vouchers">${escapeHtml(i18n.t('nav_vouchers'))}</button>
        <button class="btn btn-secondary btn-sm" id="btnOpenGen" data-i18n="btn_generate">${escapeHtml(i18n.t('btn_generate'))}</button>
        <button class="btn btn-primary btn-sm" id="btnOpenAddUser" data-i18n="btn_add_user">${escapeHtml(i18n.t('btn_add_user'))}</button>
      `;
      $('btnPrintFromUsers').onclick = () => switchView('vouchers');
      $('btnExportUsers').onclick = () => {
        if (!hs.rows.length) return toast(i18n.t('toast_no_users_export'), 'err');
        const esc = (v) => {
          const raw = String(v ?? '');
          const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
          return `"${safe.replace(/"/g, '""')}"`;
        };
        const lines = [['name', 'password', 'profile', 'server', 'uptime', 'limitUptime', 'comment'].join(',')];
        for (const u of hs.rows) {
          lines.push([u.name, u.password, u.profile, u.server, u.uptime, u.limitUptime, u.comment].map(esc).join(','));
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }));
        a.download = 'hotspot-users.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast(i18n.t('toast_users_csv'));
      };
      $('btnRemoveExpired').onclick = async () => {
        if (!confirm(i18n.t('confirm_del_expired'))) return;
        try {
          const res = await api(`${base()}/users/expired`, { method: 'DELETE' });
          toast(i18n.t('toast_del_expired', { count: res.removed }));
          await loadTab();
        } catch (err) {
          toast(err.message, 'err');
        }
      };
      $('btnRemoveByComment').onclick = async () => {
        const comment = prompt(i18n.t('prompt_del_batch'));
        if (!comment) return;
        try {
          const res = await api(`${base()}/users/by-comment?comment=${encodeURIComponent(comment.trim())}`, {
            method: 'DELETE',
          });
          toast(i18n.t('toast_del_batch', { count: res.removed, comment: comment.trim() }));
          await loadTab();
        } catch (err) {
          toast(err.message, 'err');
        }
      };
      $('btnOpenAddUser').onclick = () => {
        $('hsUserError').classList.add('hidden');
        $('hsUserForm').reset();
        $('hsUserModal').showModal();
      };
      $('btnOpenGen').onclick = () => {
        $('hsGenError').classList.add('hidden');
        $('genResultBox').classList.add('hidden');
        $('hsGenForm').reset();
        $('genQty').value = 10;
        $('genLength').value = 6;
        $('hsGenModal').showModal();
      };
    } else if (hs.tab === 'profiles') {
      actions.innerHTML = `<button class="btn btn-primary btn-sm" id="btnOpenAddProf" data-i18n="btn_add_profile">${escapeHtml(i18n.t('btn_add_profile'))}</button>`;
      $('btnOpenAddProf').onclick = () => {
        $('hsProfileError').classList.add('hidden');
        $('hsProfileForm').reset();
        $('profShared').value = 1;
        $('hsProfileModal').showModal();
      };
    } else if (hs.tab === 'ip-bindings') {
      actions.innerHTML = `<button class="btn btn-primary btn-sm" id="btnOpenAddBind" data-i18n="btn_add_binding">${escapeHtml(i18n.t('btn_add_binding'))}</button>`;
      $('btnOpenAddBind').onclick = () => {
        $('hsBindError').classList.add('hidden');
        $('hsBindForm').reset();
        $('hsBindModal').showModal();
      };
    } else {
      actions.replaceChildren();
    }
  }

  async function loadTab() {
    if (!sid()) return;
    $('hsError').classList.add('hidden');
    $('hsSubtitle').textContent = `Session: ${state.activeSession.name} (${state.activeSession.host})`;
    renderToolbar();

    const tbody = $('hsTableBody');
    tbody.innerHTML = '<tr><td colspan="8" class="muted">Loading from RouterOS...</td></tr>';

    try {
      if (hs.tab === 'users') {
        const profile = $('hsProfileFilter').value || 'all';
        const data = await api(`${base()}/users?profile=${encodeURIComponent(profile)}`);
        hs.rows = data.users || [];
      } else if (hs.tab === 'profiles') {
        const data = await api(`${base()}/profiles`);
        hs.rows = data.profiles || [];
        hs.profiles = hs.rows.map((p) => p.name).filter(Boolean);
        fillSelect($('hsProfileFilter'), hs.profiles, true, 'All profiles');
      } else if (hs.tab === 'active') {
        const data = await api(`${base()}/active`);
        hs.rows = data.active || [];
      } else if (hs.tab === 'hosts') {
        const data = await api(`${base()}/hosts`);
        hs.rows = data.hosts || [];
      } else if (hs.tab === 'cookies') {
        const data = await api(`${base()}/cookies`);
        hs.rows = data.cookies || [];
      } else if (hs.tab === 'ip-bindings') {
        const data = await api(`${base()}/ip-bindings`);
        hs.rows = data.bindings || [];
      }
      renderTable();
    } catch (err) {
      if (err.status === 401) return showLogin();
      $('hsError').textContent = err.message;
      $('hsError').classList.remove('hidden');
      tbody.innerHTML = '<tr><td colspan="8" class="muted">Failed to load data.</td></tr>';
    }
  }

  function renderTable() {
    const q = $('hsSearchInput').value.trim().toLowerCase();
    const head = $('hsTableHead');
    const body = $('hsTableBody');
    const filtered = hs.rows.filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q));

    if (hs.tab === 'users') {
      head.innerHTML = `<tr>
        <th>Username</th><th>Profile</th><th>Uptime / Limit</th><th>Traffic</th><th>Comment</th><th>Status</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (u) => `<tr>
                <td><strong>${escapeHtml(u.name)}</strong><br><small class="muted">${escapeHtml(u.server)}</small></td>
                <td>${escapeHtml(u.profile)}</td>
                <td>${escapeHtml(u.uptime)}${u.limitUptime ? ` / ${escapeHtml(u.limitUptime)}` : ''}</td>
                <td>↓ ${formatBytes(u.bytesIn)}<br>↑ ${formatBytes(u.bytesOut)}</td>
                <td>${escapeHtml(u.comment || '-')}</td>
                <td><span class="badge ${u.disabled ? 'badge-err' : 'badge-ok'}">${u.disabled ? 'Disabled' : 'Enabled'}</span></td>
                <td class="row-actions">
                  <button class="btn btn-secondary btn-sm" data-hs-act="toggle-user" data-id="${escapeHtml(u.id)}" data-disabled="${u.disabled ? '0' : '1'}">${u.disabled ? 'Enable' : 'Disable'}</button>
                  <button class="btn btn-ghost btn-sm" data-hs-act="reset-user" data-id="${escapeHtml(u.id)}">Reset</button>
                  <button class="btn btn-danger btn-sm" data-hs-act="del-user" data-id="${escapeHtml(u.id)}" data-label="${escapeHtml(u.name)}">Del</button>
                </td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No hotspot users found.</td></tr>';
    } else if (hs.tab === 'profiles') {
      head.innerHTML = `<tr>
        <th>Name</th><th>Shared</th><th>Rate Limit</th><th>Exp Mode</th><th>Price / Sell</th><th>Validity</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (p) => `<tr>
                <td><strong>${escapeHtml(p.name)}</strong><br><small class="muted">${escapeHtml(p.addressPool)}</small></td>
                <td>${escapeHtml(p.sharedUsers)}</td>
                <td>${escapeHtml(p.rateLimit || '-')}</td>
                <td><span class="badge badge-neutral">${escapeHtml(p.expModeLabel || 'None')}</span></td>
                <td>${escapeHtml(p.price || '-')}${p.sellingPrice ? ` / ${escapeHtml(p.sellingPrice)}` : ''}</td>
                <td>${escapeHtml(p.validity || p.sessionTimeout || '-')}</td>
                <td><button class="btn btn-danger btn-sm" data-hs-act="del-profile" data-id="${escapeHtml(p.id)}" data-label="${escapeHtml(p.name)}">Delete</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No profiles found.</td></tr>';
    } else if (hs.tab === 'active') {
      head.innerHTML = `<tr>
        <th>User</th><th>IP / MAC</th><th>Server</th><th>Uptime / Left</th><th>Traffic</th><th>Login By</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (a) => `<tr>
                <td><strong>${escapeHtml(a.user)}</strong></td>
                <td>${escapeHtml(a.address)}<br><small class="muted">${escapeHtml(a.macAddress)}</small></td>
                <td>${escapeHtml(a.server)}</td>
                <td>${escapeHtml(a.uptime)}${a.sessionTimeLeft ? ` / ${escapeHtml(a.sessionTimeLeft)}` : ''}</td>
                <td>↓ ${formatBytes(a.bytesIn)}<br>↑ ${formatBytes(a.bytesOut)}</td>
                <td><code>${escapeHtml(a.loginBy || '-')}</code></td>
                <td><button class="btn btn-danger btn-sm" data-hs-act="kick" data-id="${escapeHtml(a.id)}" data-label="${escapeHtml(a.user)}">Kick</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No active hotspot users.</td></tr>';
    } else if (hs.tab === 'hosts') {
      head.innerHTML = `<tr>
        <th>MAC Address</th><th>IP / To</th><th>Server</th><th>Uptime / Idle</th><th>Flags</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (h) => `<tr>
                <td><code>${escapeHtml(h.macAddress)}</code></td>
                <td>${escapeHtml(h.address)} → ${escapeHtml(h.toAddress)}</td>
                <td>${escapeHtml(h.server)}</td>
                <td>${escapeHtml(h.uptime)} / ${escapeHtml(h.idleTime)}</td>
                <td>
                  ${h.authorized ? '<span class="badge badge-ok">Authorized</span>' : ''}
                  ${h.bypassed ? '<span class="badge badge-neutral">Bypassed</span>' : ''}
                  ${!h.authorized && !h.bypassed ? '<span class="muted">-</span>' : ''}
                </td>
                <td><button class="btn btn-danger btn-sm" data-hs-act="del-host" data-id="${escapeHtml(h.id)}">Remove</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="muted">No hosts found.</td></tr>';
    } else if (hs.tab === 'cookies') {
      head.innerHTML = `<tr>
        <th>User</th><th>MAC Address</th><th>Domain</th><th>Expires In</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (c) => `<tr>
                <td><strong>${escapeHtml(c.user)}</strong></td>
                <td><code>${escapeHtml(c.macAddress)}</code></td>
                <td>${escapeHtml(c.domain || '-')}</td>
                <td>${escapeHtml(c.expiresIn || '-')}</td>
                <td><button class="btn btn-danger btn-sm" data-hs-act="del-cookie" data-id="${escapeHtml(c.id)}">Remove</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="5" class="muted">No hotspot cookies.</td></tr>';
    } else if (hs.tab === 'ip-bindings') {
      head.innerHTML = `<tr>
        <th>MAC / IP</th><th>To Address</th><th>Server</th><th>Type</th><th>Comment</th><th>Status</th><th>Actions</th>
      </tr>`;
      body.innerHTML = filtered.length
        ? filtered
            .map(
              (b) => `<tr>
                <td><code>${escapeHtml(b.macAddress || '-')}</code><br><small class="muted">${escapeHtml(b.address || '-')}</small></td>
                <td>${escapeHtml(b.toAddress || '-')}</td>
                <td>${escapeHtml(b.server)}</td>
                <td><span class="badge badge-neutral">${escapeHtml(b.type)}</span></td>
                <td>${escapeHtml(b.comment || '-')}</td>
                <td><span class="badge ${b.disabled ? 'badge-err' : 'badge-ok'}">${b.disabled ? 'Disabled' : 'Enabled'}</span></td>
                <td class="row-actions">
                  <button class="btn btn-secondary btn-sm" data-hs-act="toggle-bind" data-id="${escapeHtml(b.id)}" data-disabled="${b.disabled ? '0' : '1'}">${b.disabled ? 'Enable' : 'Disable'}</button>
                  <button class="btn btn-danger btn-sm" data-hs-act="del-bind" data-id="${escapeHtml(b.id)}">Del</button>
                </td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No IP bindings found.</td></tr>';
    }
  }

  // Row action handler
  $('hsTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-hs-act]');
    if (!btn) return;
    const act = btn.dataset.hsAct;
    const id = encodeURIComponent(btn.dataset.id);
    const label = btn.dataset.label || id;

    try {
      if (act === 'toggle-user') {
        await api(`${base()}/users/${id}/toggle`, {
          method: 'POST',
          body: JSON.stringify({ disabled: btn.dataset.disabled === '1' }),
        });
        toast(i18n.t('toast_user_updated'));
      } else if (act === 'reset-user') {
        await api(`${base()}/users/${id}/reset`, { method: 'POST' });
        toast(i18n.t('toast_user_reset'));
      } else if (act === 'del-user') {
        if (!confirm(i18n.t('confirm_del_user', { name: label }))) return;
        await api(`${base()}/users/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_user_deleted', { name: label }));
      } else if (act === 'del-profile') {
        if (!confirm(i18n.t('confirm_del_profile', { name: label }))) return;
        await api(`${base()}/profiles/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_profile_deleted', { name: label }));
      } else if (act === 'kick') {
        if (!confirm(i18n.t('confirm_kick_user', { name: label }))) return;
        await api(`${base()}/active/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_user_kicked', { name: label }));
      } else if (act === 'del-host') {
        await api(`${base()}/hosts/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_host_deleted'));
      } else if (act === 'del-cookie') {
        await api(`${base()}/cookies/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_cookie_deleted'));
      } else if (act === 'toggle-bind') {
        await api(`${base()}/ip-bindings/${id}/toggle`, {
          method: 'POST',
          body: JSON.stringify({ disabled: btn.dataset.disabled === '1' }),
        });
        toast(i18n.t('toast_binding_updated'));
      } else if (act === 'del-bind') {
        if (!confirm(i18n.t('confirm_del_binding'))) return;
        await api(`${base()}/ip-bindings/${id}`, { method: 'DELETE' });
        toast(i18n.t('toast_binding_deleted'));
      }
      await loadTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Tab switching
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab[data-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      hs.tab = btn.dataset.tab;
      $('hsSearchInput').value = '';
      loadTab();
    });
  });

  $('hsSearchInput').addEventListener('input', renderTable);
  $('hsProfileFilter').addEventListener('change', loadTab);
  $('hsRefreshBtn').addEventListener('click', async () => {
    await ensureMeta();
    await loadTab();
  });

  // Generic modal close buttons
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).close());
  });

  // Forms
  $('hsUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('hsUserError').classList.add('hidden');
    try {
      await api(`${base()}/users`, {
        method: 'POST',
        body: JSON.stringify({
          server: $('hsUserServer').value || 'all',
          profile: $('hsUserProfile').value || 'default',
          name: $('hsUserName').value.trim(),
          password: $('hsUserPass').value,
          limitUptime: $('hsUserUptime').value.trim(),
          limitBytesMb: $('hsUserDataMb').value,
          comment: $('hsUserComment').value.trim(),
        }),
      });
      $('hsUserModal').close();
      toast(i18n.t('toast_user_created'));
      await loadTab();
    } catch (err) {
      $('hsUserError').textContent = err.message;
      $('hsUserError').classList.remove('hidden');
    }
  });

  $('hsGenForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('hsGenError').classList.add('hidden');
    $('genSubmitBtn').disabled = true;
    try {
      const res = await api(`${base()}/users/generate`, {
        method: 'POST',
        body: JSON.stringify({
          qty: Number($('genQty').value) || 10,
          server: $('genServer').value || 'all',
          userMode: $('genMode').value,
          charSet: $('genCharset').value,
          length: Number($('genLength').value) || 6,
          prefix: $('genPrefix').value.trim(),
          profile: $('genProfile').value || 'default',
          limitUptime: $('genUptime').value.trim(),
          limitBytesMb: $('genDataMb').value,
          comment: $('genComment').value.trim(),
        }),
      });
      const lines = ['username,password,profile,limitUptime,comment'];
      for (const v of res.vouchers || []) {
        lines.push(`${v.name},${v.password},${v.profile},${v.limitUptime},${v.comment}`);
      }
      $('genResultTitle').textContent = `Generated ${res.count} Voucher(s)`;
      $('genResultCsv').value = lines.join('\n');
      $('genResultBox').classList.remove('hidden');
      toast(i18n.t('toast_vouchers_generated', { count: res.count }));
      await loadTab();
    } catch (err) {
      $('hsGenError').textContent = err.message;
      $('hsGenError').classList.remove('hidden');
    } finally {
      $('genSubmitBtn').disabled = false;
    }
  });

  $('copyVouchersCsvBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('genResultCsv').value);
      toast(i18n.t('toast_csv_copied'));
    } catch {
      $('genResultCsv').select();
      document.execCommand('copy');
      toast(i18n.t('toast_csv_copied'));
    }
  });

  $('hsProfileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('hsProfileError').classList.add('hidden');
    try {
      await api(`${base()}/profiles`, {
        method: 'POST',
        body: JSON.stringify({
          name: $('profName').value.trim(),
          sharedUsers: Number($('profShared').value) || 1,
          rateLimit: $('profRate').value.trim(),
          addressPool: $('profPool').value.trim(),
          sessionTimeout: $('profTimeout').value.trim(),
        }),
      });
      $('hsProfileModal').close();
      toast(i18n.t('toast_profile_created'));
      await ensureMeta();
      await loadTab();
    } catch (err) {
      $('hsProfileError').textContent = err.message;
      $('hsProfileError').classList.remove('hidden');
    }
  });

  $('hsBindForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('hsBindError').classList.add('hidden');
    try {
      await api(`${base()}/ip-bindings`, {
        method: 'POST',
        body: JSON.stringify({
          macAddress: $('bindMac').value.trim(),
          address: $('bindAddr').value.trim(),
          toAddress: $('bindToAddr').value.trim(),
          server: $('bindServer').value || 'all',
          type: $('bindType').value,
          comment: $('bindComment').value.trim(),
        }),
      });
      $('hsBindModal').close();
      toast(i18n.t('toast_binding_created'));
      await loadTab();
    } catch (err) {
      $('hsBindError').textContent = err.message;
      $('hsBindError').classList.remove('hidden');
    }
  });

  // Expose entry hook for app.js switchView('hotspot')
  window.loadHotspotView = async () => {
    await ensureMeta();
    await loadTab();
  };
})();
