import { randomCode } from '../src/lib/route-helpers.js';

// Exact logic mirrored from src/routes/hotspot.js & src/routes/reports.js
function isUnusedUptime(uptime) {
  const u = String(uptime || '').trim().toLowerCase();
  return u === '' || u === '0s' || u === '00:00:00';
}

function isExpiredUser(user) {
  const lim = String(user['limit-uptime'] || '').trim().toLowerCase();
  return lim === '1s' || lim === '00:00:01';
}

function isPrintableVoucher(u) {
  if (!u || !u.name || u.name === 'default-trial') return false;
  if (u.disabled === 'true') return false;
  if (!isUnusedUptime(u.uptime)) return false;
  if (isExpiredUser(u)) return false;
  return true;
}

function logStep(title) {
  console.log(`\n=== ${title} ===`);
}

function printTable(users) {
  console.table(
    users.map((u, i) => ({
      no: `${i + 1}/${users.length}`,
      id: u['.id'],
      name: u.name,
      profile: u.profile,
      uptime: u.uptime || '0s',
      limitUptime: u['limit-uptime'] || '-',
      comment: u.comment,
      status: isExpiredUser(u)
        ? 'EXPIRED'
        : isUnusedUptime(u.uptime)
        ? 'UNUSED'
        : 'ACTIVE',
    }))
  );
}

// Mock MikroTik Hotspot user store
let mockUsers = [];
let nextId = 1;
const batchComment = `vc-sim-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
const qty = 8;

// 1. SIMULASI GENERATE BATCH VOUCHER
logStep(`1. Generate ${qty} voucher (batch: ${batchComment})`);
const usedNames = new Set(mockUsers.map((u) => u.name));
for (let i = 0; i < qty; i++) {
  let code = randomCode(6, 'alnum');
  while (usedNames.has(code)) {
    code = randomCode(6, 'alnum');
  }
  usedNames.add(code);
  mockUsers.push({
    '.id': `*${nextId++}`,
    server: 'all',
    name: code,
    password: code,
    profile: '1Jam-3000',
    uptime: i % 2 === 0 ? '0s' : '00:00:00', // mix ROS 7 & ROS 6 format
    'limit-uptime': '1h',
    comment: batchComment,
    disabled: 'false',
  });
}
printTable(mockUsers);

// 2. SIMULASI LOGIN & SEBAGIAN EXPIRED
logStep('2. Simulasi login (4 voucher login, 3 di antaranya expired)');
// Voucher #1: aktif (ROS v7)
mockUsers[0].uptime = '12m30s';
// Voucher #2: expired (ROS v7 limit-uptime = 1s)
mockUsers[1].uptime = '1h';
mockUsers[1]['limit-uptime'] = '1s';
// Voucher #3: expired (ROS v6 limit-uptime = 00:00:01)
mockUsers[2].uptime = '01:00:00';
mockUsers[2]['limit-uptime'] = '00:00:01';
// Voucher #4: expired (ROS v7 limit-uptime = 1s)
mockUsers[3].uptime = '59m59s';
mockUsers[3]['limit-uptime'] = '1s';

printTable(mockUsers);

// 3. SIMULASI HAPUS VOUCHER EXPIRED
logStep('3. Hapus voucher expired (DELETE /hotspot/users/expired)');
const expired = mockUsers.filter(isExpiredUser);
mockUsers = mockUsers.filter((u) => !isExpiredUser(u));
console.log(`Terhapus: ${expired.length} voucher expired -> [${expired.map((u) => u.name).join(', ')}]`);
printTable(mockUsers);

// 4. CEK SISA VOUCHER SIAP CETAK (UNUSED)
logStep('4. Voucher yang masih siap cetak (Print Vouchers)');
const printable = mockUsers.filter(isPrintableVoucher);
console.log(`Siap cetak: ${printable.length} voucher (aktif & belum dipakai)`);
printTable(printable);

// 5. SIMULASI HAPUS SISA BATCH (UNUSED SAJA)
logStep(`5. Hapus sisa batch ${batchComment} yang belum dipakai (DELETE /hotspot/users/by-comment)`);
const unusedInBatch = mockUsers.filter(
  (u) => String(u.comment || '').trim() === batchComment && isUnusedUptime(u.uptime)
);
mockUsers = mockUsers.filter(
  (u) => !(String(u.comment || '').trim() === batchComment && isUnusedUptime(u.uptime))
);
console.log(`Terhapus dari batch: ${unusedInBatch.length} voucher belum dipakai`);
console.log(`Voucher tersisa (tetap aman karena sedang dipakai): ${mockUsers.length}`);
printTable(mockUsers);

// Verifikasi akhir
const passed =
  expired.length === 3 &&
  printable.length === 4 &&
  unusedInBatch.length === 4 &&
  mockUsers.length === 1 &&
  mockUsers[0].uptime === '12m30s';

if (!passed) {
  console.error('\n[FAIL] Ada assertion simulasi yang tidak sesuai!');
  process.exit(1);
}
console.log('\n[PASS] Semua skenario generate, login, expired, dan hapus batch berjalan sesuai.');
