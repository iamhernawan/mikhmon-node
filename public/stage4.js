(() => {
  const s4 = {
    tab: 'selling',
    rows: [],
    currency: 'Rp',
    vouchers: [],
    voucherMeta: { hotspotName: '', dnsName: '', currency: 'Rp' },
    logoDataUrl: '',
    presets: [],
    filterMode: 'all', // 'all' | 'day' | 'month'
  };

  function sid() {
    return state.activeSession?.id || '';
  }

  function initDateSelects() {
    const dayEl = $('repDay');
    if (dayEl.options.length <= 1) {
      for (let d = 1; d <= 31; d++) {
        const val = String(d).padStart(2, '0');
        dayEl.insertAdjacentHTML('beforeend', `<option value="${val}">${val}</option>`);
      }
    }
    const yearEl = $('repYear');
    if (yearEl.options.length === 0) {
      const curYear = new Date().getFullYear();
      for (let y = curYear; y >= 2018; y--) {
        yearEl.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
      }
    }
  }

  function buildFilterQuery() {
    const d = $('repDay').value;
    const m = $('repMonth').value;
    const y = $('repYear').value;
    if (s4.filterMode === 'all' || !m) return '';
    if (d) return `?day=${encodeURIComponent(`${m}/${d}/${y}`)}`;
    return `?month=${encodeURIComponent(`${m}${y}`)}`;
  }

  function downloadCsv(filename, headers, rows) {
    const esc = (v) => {
      const raw = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [headers.map(esc).join(',')];
    for (const r of rows) {
      lines.push(r.map(esc).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function loadReportsTab() {
    if (!sid()) return;
    initDateSelects();
    $('repError').classList.add('hidden');
    $('repSubtitle').textContent = `Session: ${state.activeSession.name} (${state.activeSession.host})`;

    const isVouchers = s4.tab === 'vouchers';
    $('repDataPanel').classList.toggle('hidden', isVouchers);
    $('repVouchersPanel').classList.toggle('hidden', !isVouchers);
    $('repKpiRow').classList.toggle('hidden', s4.tab !== 'selling');
    $('repResumeCard').classList.toggle('hidden', s4.tab !== 'selling');
    $('repMonthsCard').classList.toggle('hidden', s4.tab !== 'selling');
    $('repDeleteScopeBtn').classList.toggle('hidden', s4.tab !== 'selling');
    updateDeleteScopeLabel();

    const base = `/sessions/${sid()}/reports`;
    try {
      if (s4.tab === 'selling') {
        const res = await api(`${base}/selling${buildFilterQuery()}`);
        s4.rows = res.entries || [];
        s4.currency = res.currency || 'Rp';
        $('repTotalSales').textContent = `${s4.currency} ${Number(res.totalSales || 0).toLocaleString('id-ID')}`;
        $('repTotalCount').textContent = String(res.count || 0);
        renderReportsTable();
        loadResumeChart();
        loadMonthlySummary();
      } else if (s4.tab === 'user-log') {
        const res = await api(`${base}/user-log${buildFilterQuery()}`);
        s4.rows = res.entries || [];
        renderReportsTable();
      } else {
        await Promise.all([loadLogo(), loadQuickPrintPresets(), loadVouchersByProfile(), loadVouchers()]);
      }
    } catch (err) {
      if (err.status === 401) return showLogin();
      $('repError').textContent = err.message;
      $('repError').classList.remove('hidden');
    }
  }

  function renderReportsTable() {
    const q = $('repSearchInput').value.trim().toLowerCase();
    const rows = s4.rows.filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q));
    const head = $('repTableHead');
    const body = $('repTableBody');

    if (s4.tab === 'selling') {
      head.innerHTML = `<tr>
        <th>Date</th><th>Time</th><th>Username</th><th>Profile</th><th>Price</th><th>Comment</th><th>Action</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (r) => `<tr>
                <td>${escapeHtml(r.date)}</td>
                <td>${escapeHtml(r.time)}</td>
                <td><strong>${escapeHtml(r.username)}</strong></td>
                <td>${escapeHtml(r.profile || '-')}</td>
                <td>${escapeHtml(s4.currency)} ${Number(r.price || 0).toLocaleString('id-ID')}</td>
                <td>${escapeHtml(r.comment || '-')}</td>
                <td><button class="btn btn-danger btn-sm" data-rep-del="${escapeHtml(r.id)}">Del</button></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="7" class="muted">No selling records found.</td></tr>';
    } else {
      head.innerHTML = `<tr>
        <th>Date</th><th>Time</th><th>Username</th><th>IP Address</th><th>MAC Address</th><th>Validity</th>
      </tr>`;
      body.innerHTML = rows.length
        ? rows
            .map(
              (r) => `<tr>
                <td>${escapeHtml(r.date)}</td>
                <td>${escapeHtml(r.time)}</td>
                <td><strong>${escapeHtml(r.username)}</strong></td>
                <td>${escapeHtml(r.address || '-')}</td>
                <td><code>${escapeHtml(r.macAddress || '-')}</code></td>
                <td>${escapeHtml(r.validity || '-')}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="muted">No user log entries found.</td></tr>';
    }
  }

  async function loadVouchers() {
    if (!sid()) return;
    const profile = $('vpProfileFilter').value || 'all';
    const comment = $('vpCommentFilter').value.trim();
    const qs = new URLSearchParams();
    if (profile !== 'all') qs.set('profile', profile);
    if (comment) qs.set('comment', comment);

    const res = await api(`/sessions/${sid()}/reports/vouchers${qs.toString() ? `?${qs}` : ''}`);
    s4.vouchers = res.vouchers || [];
    s4.voucherMeta = {
      hotspotName: res.hotspotName || state.activeSession.name,
      dnsName: res.dnsName || '',
      currency: res.currency || 'Rp',
    };

    const profSelect = $('vpProfileFilter');
    const prevProf = profSelect.value || 'all';
    profSelect.innerHTML =
      `<option value="all" data-i18n="all_profiles">${escapeHtml(i18n.t('all_profiles'))}</option>` +
      (res.profiles || [])
        .map((p) => `<option value="${escapeHtml(p)}" ${p === prevProf ? 'selected' : ''}>${escapeHtml(p)}</option>`)
        .join('');

    const commSelect = $('vpCommentFilter');
    const prevComm = commSelect.value || '';
    commSelect.innerHTML =
      `<option value="" data-i18n="all_batches">${escapeHtml(i18n.t('all_batches'))}</option>` +
      (res.comments || [])
        .map((c) => `<option value="${escapeHtml(c)}" ${c === prevComm ? 'selected' : ''}>${escapeHtml(c)}</option>`)
        .join('');

    $('vpCountBadge').textContent = `${s4.vouchers.length} voucher(s)`;
    renderVoucherPreview();
  }

  async function loadMonthlySummary() {
    const body = $('repMonthsBody');
    try {
      const res = await api(`/sessions/${sid()}/reports/months`);
      const items = res.months || [];
      if (!items.length) {
        body.innerHTML = '<tr><td colspan="4" class="muted">-</td></tr>';
        return;
      }
      body.innerHTML = items
        .map(
          (m) => `<tr>
            <td><strong>${escapeHtml(m.month.toUpperCase())}</strong></td>
            <td>${m.count}</td>
            <td>${escapeHtml(res.currency || s4.currency)} ${Number(m.totalSales || 0).toLocaleString('id-ID')}</td>
            <td class="row-actions">
              <button class="btn btn-secondary btn-sm" data-rep-month-open="${escapeHtml(m.month)}">${escapeHtml(i18n.t('btn_open'))}</button>
              <button class="btn btn-danger btn-sm" data-rep-month-del="${escapeHtml(m.month)}" data-rep-month-count="${m.count}">${escapeHtml(i18n.t('btn_delete_month'))}</button>
            </td>
          </tr>`
        )
        .join('');
    } catch {
      body.innerHTML = '<tr><td colspan="4" class="muted">-</td></tr>';
    }
  }

  async function loadResumeChart() {
    try {
      const m = $('repMonth').value;
      const y = $('repYear').value;
      const qs = m ? `?month=${encodeURIComponent(`${m}${y}`)}` : '';
      const res = await api(`/sessions/${sid()}/reports/resume${qs}`);
      $('repResumeLabel').textContent = `${res.month.toUpperCase()} • ${res.totalCount} vcr`;
      const svg = $('repResumeChart');
      const days = res.days || [];
      if (!days.length) {
        svg.innerHTML = '<text x="320" y="68" text-anchor="middle" fill="#64748b" font-size="12">No sales data for this month.</text>';
        return;
      }
      const maxVal = Math.max(1, ...days.map((d) => d.total || d.count));
      const w = 640;
      const h = 130;
      const slot = w / days.length;
      const barW = Math.max(6, Math.min(28, slot - 6));
      svg.innerHTML = days
        .map((d, i) => {
          const val = d.total || d.count;
          const bh = Math.max(4, (val / maxVal) * (h - 32));
          const x = i * slot + (slot - barW) / 2;
          const y = h - 20 - bh;
          return `
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="#ef5b67" opacity="0.9">
              <title>Day ${d.day}: ${d.count} vcr (${res.currency} ${Number(d.total).toLocaleString('id-ID')})</title>
            </rect>
            <text x="${(x + barW / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#475569" font-size="9">${escapeHtml(d.day)}</text>
          `;
        })
        .join('');
    } catch {
      // ignore resume chart error
    }
  }

  async function loadLogo() {
    try {
      const res = await api(`/sessions/${sid()}/logo`);
      s4.logoDataUrl = res.hasLogo ? res.dataUrl : '';
      $('vpRemoveLogoBtn').classList.toggle('hidden', !res.hasLogo);
    } catch {
      s4.logoDataUrl = '';
    }
  }

  async function loadVouchersByProfile() {
    try {
      const res = await api(`/sessions/${sid()}/reports/vouchers-by-profile`);
      const grid = $('vbpGrid');
      const items = res.profiles || [];
      if (!items.length) {
        grid.innerHTML = '<span class="muted">No profiles found.</span>';
        return;
      }
      grid.innerHTML = items
        .map(
          (p) => `<button type="button" class="chip" style="cursor:pointer;" data-vbp-profile="${escapeHtml(p.name)}">
            <strong>${escapeHtml(p.name)}</strong>
            <span class="muted">${p.unused}/${p.total} ${escapeHtml(i18n.t('vbp_unused'))}</span>
          </button>`
        )
        .join('');
    } catch {
      $('vbpGrid').innerHTML = '<span class="muted">-</span>';
    }
  }

  async function loadQuickPrintPresets() {
    try {
      const res = await api(`/sessions/${sid()}/quick-print`);
      s4.presets = res.presets || [];
      const grid = $('qpGrid');
      if (!s4.presets.length) {
        grid.innerHTML = `<p class="muted">${escapeHtml(i18n.t('qp_empty'))}</p>`;
        return;
      }
      const colors = ['tile-blue', 'tile-green', 'tile-amber', 'tile-red'];
      grid.innerHTML = s4.presets
        .map(
          (p, i) => `
          <article class="card session-card" style="padding:14px;">
            <div class="session-card-head">
              <div>
                <h3 style="margin:0;">${escapeHtml(p.packageName)}</h3>
                <p class="subtitle" style="margin:2px 0 0;">Profile: ${escapeHtml(p.profile)} • Qty: ${p.qty}</p>
              </div>
              <span class="badge ${colors[i % colors.length]}" style="color:#fff;">${escapeHtml(p.limitUptime || p.validity || 'Ready')}</span>
            </div>
            <div class="muted" style="font-size:0.8rem;">Price: ${escapeHtml(state.activeSession?.currency || 'Rp')} ${Number(p.sellingPrice || p.price || 0).toLocaleString('id-ID')}</div>
            <div class="session-actions">
              <button class="btn btn-primary btn-sm" data-qp-run="${escapeHtml(p.id)}">${escapeHtml(i18n.t('qp_run_btn'))}</button>
              <button class="btn btn-danger btn-sm" data-qp-del="${escapeHtml(p.id)}">${escapeHtml(i18n.t('btn_delete'))}</button>
            </div>
          </article>
        `
        )
        .join('');
    } catch {
      $('qpGrid').innerHTML = `<p class="muted">${escapeHtml(i18n.t('qp_load_failed'))}</p>`;
    }
  }

  function assignBatchNumbers(vouchers) {
    const totals = new Map();
    const seen = new Map();
    for (const v of vouchers) {
      const key = String(v.comment || '').trim() || `__profile__:${v.profile || 'default'}`;
      totals.set(key, (totals.get(key) || 0) + 1);
    }
    return vouchers.map((v) => {
      const key = String(v.comment || '').trim() || `__profile__:${v.profile || 'default'}`;
      const num = (seen.get(key) || 0) + 1;
      seen.set(key, num);
      return { v, num, total: totals.get(key) || 1 };
    });
  }

  function renderVoucherCardHtml(v, num = 0, total = 0) {
    const samePass = v.name === v.password;
    const limit = v.limitUptime ? `Limit: ${escapeHtml(v.limitUptime)}` : '';
    const dnsHost = s4.voucherMeta.dnsName || '';
    const numLabel = num > 0 && total > 0 ? `<span class="vc-num">${num}/${total}</span>` : '';
    const showQr = Boolean($('vpQrToggle')?.checked);
    const qrUrl = dnsHost
      ? `http://${dnsHost}/login?username=${encodeURIComponent(v.name)}&password=${encodeURIComponent(v.password)}`
      : v.name;
    let qrImg = '';
    if (showQr && typeof window.QRious === 'function') {
      const qr = new window.QRious({ value: qrUrl, size: 80, level: 'M' });
      qrImg = `<img src="${qr.toDataURL()}" alt="QR" style="width:60px;height:60px;margin:4px auto 0;display:block;" />`;
    }
    const logoImg = s4.logoDataUrl
      ? `<img src="${s4.logoDataUrl}" alt="Logo" style="max-height:22px;max-width:96px;object-fit:contain;margin:0 auto 2px;display:block;" />`
      : '';
    return `
      <div class="voucher-card">
        ${logoImg}
        <div class="vc-brand"><span class="vc-brand-name">${escapeHtml(s4.voucherMeta.hotspotName)}</span>${numLabel}</div>
        ${
          samePass
            ? `<div class="vc-code">${escapeHtml(v.name)}</div>`
            : `<div class="vc-meta">User: <strong>${escapeHtml(v.name)}</strong> • Pass: <strong>${escapeHtml(v.password)}</strong></div>`
        }
        ${qrImg}
        <div class="vc-meta">${escapeHtml(v.profile)}${limit ? ` • ${limit}` : ''}</div>
      </div>
    `;
  }

  function renderVoucherPreview() {
    const tpl = $('vpTemplateSelect').value || 'default';
    const grid = $('voucherPreviewGrid');
    grid.className = `voucher-grid ${tpl}`;
    if (s4.vouchers.length === 0) {
      grid.innerHTML = '<p class="muted">No vouchers matched the current filter.</p>';
      return;
    }
    const numbered = assignBatchNumbers(s4.vouchers);
    grid.innerHTML = numbered.map(({ v, num, total }) => renderVoucherCardHtml(v, num, total)).join('');
  }

  function printVouchers() {
    if (s4.vouchers.length === 0) {
      toast(i18n.t('toast_no_vouchers_print'), 'err');
      return;
    }
    const tpl = $('vpTemplateSelect').value || 'default';
    const colStyle =
      tpl === 'small'
        ? 'grid-template-columns: repeat(5, 1fr);'
        : tpl === 'thermal'
        ? 'grid-template-columns: 58mm;'
        : 'grid-template-columns: repeat(4, 1fr);';

    const numbered = assignBatchNumbers(s4.vouchers);
    const win = window.open('', '_blank', 'width=900,height=700');
    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Print Vouchers - ${escapeHtml(s4.voucherMeta.hotspotName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 6px; color: #0f172a; }
    .grid { display: grid; gap: 5px; ${colStyle} }
    .voucher-card { border: 1px dashed #334155; border-radius: 5px; padding: ${tpl === 'small' ? '4px 5px' : '6px 8px'}; text-align: center; break-inside: avoid; page-break-inside: avoid; line-height: 1.25; }
    .vc-brand { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-weight: 800; font-size: ${tpl === 'small' ? '10px' : '11px'}; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; margin-bottom: 3px; text-align: left; }
    .vc-brand-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vc-num { font-family: ui-monospace, monospace; font-size: ${tpl === 'small' ? '8px' : '9px'}; font-weight: 700; color: #475569; white-space: nowrap; flex-shrink: 0; }
    .vc-code { font-family: ui-monospace, monospace; font-size: ${tpl === 'small' ? '12px' : '14px'}; font-weight: 700; background: #f1f5f9; padding: 2px 4px; border-radius: 3px; margin: 2px 0; }
    .vc-meta { font-size: ${tpl === 'small' ? '9px' : '10px'}; color: #475569; margin-top: 2px; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  <div class="grid">${numbered.map(({ v, num, total }) => renderVoucherCardHtml(v, num, total)).join('')}</div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  // Events
  document.querySelectorAll('.rep-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.rep-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      s4.tab = btn.dataset.repTab;
      $('repSearchInput').value = '';
      loadReportsTab();
    });
  });

  $('repRefreshBtn').addEventListener('click', loadReportsTab);
  $('repSearchInput').addEventListener('input', renderReportsTable);

  $('repApplyFilter').addEventListener('click', () => {
    s4.filterMode = $('repMonth').value ? 'filtered' : 'all';
    loadReportsTab();
  });

  ['repDay', 'repMonth', 'repYear'].forEach((id) => {
    $(id).addEventListener('change', () => {
      s4.filterMode = $('repMonth').value ? 'filtered' : 'all';
      updateDeleteScopeLabel();
      loadReportsTab();
    });
  });

  $('repShowAll').addEventListener('click', () => {
    s4.filterMode = 'all';
    $('repDay').value = '';
    $('repMonth').value = '';
    loadReportsTab();
  });

  $('repExportCsvBtn').addEventListener('click', () => {
    if (s4.rows.length === 0) {
      toast(i18n.t('toast_no_data_export'), 'err');
      return;
    }
    if (s4.tab === 'selling') {
      downloadCsv(
        'mikhmon-selling-report.csv',
        ['Date', 'Time', 'Username', 'Profile', 'Price', 'Comment'],
        s4.rows.map((r) => [r.date, r.time, r.username, r.profile, r.price, r.comment])
      );
    } else {
      downloadCsv(
        'mikhmon-user-log.csv',
        ['Date', 'Time', 'Username', 'IP Address', 'MAC Address', 'Validity'],
        s4.rows.map((r) => [r.date, r.time, r.username, r.address, r.macAddress, r.validity])
      );
    }
    toast(i18n.t('toast_csv_downloaded'));
  });

  $('repTableBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-rep-del]');
    if (!btn) return;
    if (!confirm(i18n.t('confirm_del_report'))) return;
    try {
      await api(`/sessions/${sid()}/reports/selling/${encodeURIComponent(btn.dataset.repDel)}`, {
        method: 'DELETE',
      });
      toast(i18n.t('toast_report_deleted'));
      await loadReportsTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('repMonthsBody').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('[data-rep-month-open]');
    const delBtn = e.target.closest('[data-rep-month-del]');
    if (openBtn) {
      const key = openBtn.dataset.repMonthOpen;
      $('repDay').value = '';
      $('repMonth').value = key.slice(0, 3);
      $('repYear').value = key.slice(3);
      s4.filterMode = 'filtered';
      await loadReportsTab();
    } else if (delBtn) {
      const month = delBtn.dataset.repMonthDel;
      const count = delBtn.dataset.repMonthCount;
      if (!confirm(i18n.t('confirm_del_month', { month: month.toUpperCase(), count }))) return;
      try {
        const res = await api(`/sessions/${sid()}/reports/selling-by-month/${encodeURIComponent(month)}`, {
          method: 'DELETE',
        });
        toast(i18n.t('toast_del_month', { month: month.toUpperCase(), count: res.removed }));
        await loadReportsTab();
      } catch (err) {
        toast(err.message, 'err');
      }
    }
  });

  function updateDeleteScopeLabel() {
    const btn = $('repDeleteScopeBtn');
    if (!btn) return;
    const d = $('repDay').value;
    const m = $('repMonth').value;
    const y = $('repYear').value;
    if (s4.filterMode !== 'all' && m && d) {
      btn.textContent = i18n.t('btn_delete_filtered', { scope: `${m.toUpperCase()} ${d}/${y}` });
    } else if (s4.filterMode !== 'all' && m) {
      btn.textContent = i18n.t('btn_delete_filtered', { scope: `${m.toUpperCase()} ${y}` });
    } else {
      btn.textContent = i18n.t('btn_delete_all_sales');
    }
  }

  $('repDeleteScopeBtn').addEventListener('click', async () => {
    const d = $('repDay').value;
    const m = $('repMonth').value;
    const y = $('repYear').value;
    let qs = '?all=1';
    let scopeLabel = i18n.t('scope_all');
    if (s4.filterMode !== 'all' && m && d) {
      qs = `?day=${encodeURIComponent(`${m}/${d}/${y}`)}`;
      scopeLabel = `${m.toUpperCase()} ${d}/${y}`;
    } else if (s4.filterMode !== 'all' && m) {
      qs = `?month=${encodeURIComponent(`${m}${y}`)}`;
      scopeLabel = `${m.toUpperCase()} ${y}`;
    }
    const count = s4.rows.length;
    if (!confirm(i18n.t('confirm_del_scope', { scope: scopeLabel, count }))) return;
    try {
      const res = await api(`/sessions/${sid()}/reports/selling-bulk${qs}`, { method: 'DELETE' });
      toast(i18n.t('toast_del_scope', { count: res.removed, scope: scopeLabel }));
      await loadReportsTab();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('vpLoadBtn').addEventListener('click', () => loadVouchers().catch((err) => toast(err.message, 'err')));
  $('vpProfileFilter').addEventListener('change', () => loadVouchers().catch((err) => toast(err.message, 'err')));
  $('vpCommentFilter').addEventListener('change', () => loadVouchers().catch((err) => toast(err.message, 'err')));
  $('vpTemplateSelect').addEventListener('change', renderVoucherPreview);
  $('vpQrToggle').addEventListener('change', renderVoucherPreview);
  $('vpPrintBtn').addEventListener('click', printVouchers);

  // Vouchers by Profile 1-click filter
  $('vbpGrid').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-vbp-profile]');
    if (!chip) return;
    $('vpProfileFilter').value = chip.dataset.vbpProfile;
    loadVouchers().catch((err) => toast(err.message, 'err'));
  });

  // Logo upload & remove
  $('vpUploadLogoBtn').addEventListener('click', () => $('vpLogoInput').click());
  $('vpLogoInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api(`/sessions/${sid()}/logo`, {
          method: 'POST',
          body: JSON.stringify({ dataUrl: reader.result }),
        });
        s4.logoDataUrl = res.dataUrl;
        $('vpRemoveLogoBtn').classList.remove('hidden');
        renderVoucherPreview();
        toast(i18n.t('toast_logo_uploaded'));
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsDataURL(file);
  });
  $('vpRemoveLogoBtn').addEventListener('click', async () => {
    try {
      await api(`/sessions/${sid()}/logo`, { method: 'DELETE' });
      s4.logoDataUrl = '';
      $('vpRemoveLogoBtn').classList.add('hidden');
      renderVoucherPreview();
      toast(i18n.t('toast_logo_deleted'));
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Quick Print Presets modal & actions
  $('btnAddQpPreset').addEventListener('click', () => {
    $('qpError').classList.add('hidden');
    $('qpForm').reset();
    $('qpQty').value = 1;
    $('qpModal').showModal();
  });
  $('qpForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('qpError').classList.add('hidden');
    try {
      await api(`/sessions/${sid()}/quick-print`, {
        method: 'POST',
        body: JSON.stringify({
          packageName: $('qpPkgName').value.trim(),
          profile: $('qpProfile').value.trim(),
          qty: Number($('qpQty').value) || 1,
          userMode: $('qpMode').value,
          limitUptime: $('qpUptime').value.trim(),
          validity: $('qpValidity').value.trim(),
          price: Number($('qpPrice').value) || 0,
          sellingPrice: Number($('qpSellPrice').value) || 0,
          prefix: $('qpPrefix').value.trim(),
          comment: $('qpComment').value.trim(),
        }),
      });
      $('qpModal').close();
      toast(i18n.t('toast_qp_saved'));
      await loadQuickPrintPresets();
    } catch (err) {
      $('qpError').textContent = err.message;
      $('qpError').classList.remove('hidden');
    }
  });
  $('qpGrid').addEventListener('click', async (e) => {
    const runBtn = e.target.closest('[data-qp-run]');
    const delBtn = e.target.closest('[data-qp-del]');
    if (runBtn) {
      runBtn.disabled = true;
      try {
        const res = await api(`/sessions/${sid()}/quick-print/${runBtn.dataset.qpRun}/run`, {
          method: 'POST',
        });
        s4.vouchers = res.vouchers || [];
        s4.voucherMeta = {
          hotspotName: res.hotspotName || state.activeSession.name,
          dnsName: res.dnsName || '',
          currency: res.currency || 'Rp',
        };
        $('vpCountBadge').textContent = `${s4.vouchers.length} voucher(s)`;
        renderVoucherPreview();
        printVouchers();
        toast(i18n.t('toast_qp_generated', { count: s4.vouchers.length }));
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        runBtn.disabled = false;
      }
    } else if (delBtn) {
      try {
        await api(`/sessions/${sid()}/quick-print/${delBtn.dataset.qpDel}`, { method: 'DELETE' });
        toast(i18n.t('toast_qp_deleted'));
        await loadQuickPrintPresets();
      } catch (err) {
        toast(err.message, 'err');
      }
    }
  });

  window.loadReportsView = loadReportsTab;
})();
