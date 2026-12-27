export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export const MONTH_ORDER = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Normalizes RouterOS v6 (mmm/dd/yyyy), RouterOS v7 ISO (yyyy-mm-dd),
 * and MIKHMON month owner keys (mmmYYYY or yyyy-mm) into canonical keys:
 *   { monthKey: 'dec2026', dayKey: 'dec/27/2026', dayNum: '27', isoDate: '2026-12-27' }
 */
export function parseRosDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return { monthKey: '', dayKey: '', dayNum: '', isoDate: '' };

  // RouterOS v6: dec/27/2026 (case-insensitive)
  const m1 = s.match(/^([a-zA-Z]{3})\/(\d{1,2})\/(\d{4})$/);
  if (m1) {
    const mon = m1[1].toLowerCase();
    const monNum = MONTH_ORDER[mon];
    if (monNum) {
      const dd = m1[2].padStart(2, '0');
      const mm = String(monNum).padStart(2, '0');
      return {
        monthKey: `${mon}${m1[3]}`,
        dayKey: `${mon}/${dd}/${m1[3]}`,
        dayNum: dd,
        isoDate: `${m1[3]}-${mm}-${dd}`,
      };
    }
  }

  // RouterOS v7 ISO: 2026-12-27
  const m2 = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m2) {
    const monIdx = Number(m2[2]) - 1;
    if (monIdx >= 0 && monIdx < 12) {
      const mon = MONTHS[monIdx];
      const mm = String(monIdx + 1).padStart(2, '0');
      const dd = m2[3].padStart(2, '0');
      return {
        monthKey: `${mon}${m2[1]}`,
        dayKey: `${mon}/${dd}/${m2[1]}`,
        dayNum: dd,
        isoDate: `${m2[1]}-${mm}-${dd}`,
      };
    }
  }

  // Month key: dec2026 (case-insensitive)
  const m3 = s.match(/^([a-zA-Z]{3})(\d{4})$/);
  if (m3 && MONTH_ORDER[m3[1].toLowerCase()]) {
    return { monthKey: `${m3[1].toLowerCase()}${m3[2]}`, dayKey: '', dayNum: '', isoDate: '' };
  }

  // ISO month key: 2026-12
  const m4 = s.match(/^(\d{4})-(\d{1,2})$/);
  if (m4) {
    const monIdx = Number(m4[2]) - 1;
    if (monIdx >= 0 && monIdx < 12) {
      return { monthKey: `${MONTHS[monIdx]}${m4[1]}`, dayKey: '', dayNum: '', isoDate: '' };
    }
  }

  return { monthKey: '', dayKey: '', dayNum: '', isoDate: '' };
}

export function normalizeScriptDateMeta(row, entryDate = '') {
  const candidates = [entryDate, row?.source, row?.owner];
  for (const c of candidates) {
    const parsed = parseRosDate(c);
    if (parsed.monthKey || parsed.dayKey) {
      if (!parsed.dayKey && row?.source) {
        const sp = parseRosDate(row.source);
        if (sp.dayKey) return sp;
      }
      return parsed;
    }
  }
  return { monthKey: '', dayKey: '', dayNum: '', isoDate: '' };
}

export function currentRosKeys(clockDate = '') {
  const parsedClock = parseRosDate(clockDate);
  if (parsedClock.dayKey && parsedClock.monthKey) {
    return parsedClock;
  }
  const now = new Date();
  const mon = MONTHS[now.getMonth()];
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const yr = now.getFullYear();
  return {
    monthKey: `${mon}${yr}`,
    dayKey: `${mon}/${dd}/${yr}`,
    dayNum: dd,
    isoDate: `${yr}-${mm}-${dd}`,
  };
}
