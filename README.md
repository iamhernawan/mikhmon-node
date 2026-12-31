# MIKHMON Node

Implementasi ulang **MIKHMON (MikroTik Hotspot Monitor)** berbasis **Node.js + Express 5 + REST API** dengan antarmuka web modern yang ringan, responsif, dan **100% offline** (tanpa CDN eksternal).

Berdasarkan [MIKHMON](https://laksa19.github.io/) karya **Laksamadi Guko** (lisensi GPLv2).

> **Catatan Pengembangan:** Implementasi ulang ini dibangun dengan bantuan **AI Coding Agent**. Disarankan untuk meninjau konfigurasi keamanan dan melakukan pengujian pada lingkungan Anda sebelum digunakan di jaringan produksi.

---

## Fitur Utama

### Utama
- **Sesi Router (CRUD):** Simpan banyak router MikroTik (API TCP `8728` / API-SSL `8729`) dengan tombol uji koneksi langsung.
- **Dasbor:**
  - 3 kartu ringkasan atas: tanggal & waktu sistem + uptime, Board Name / Model / versi RouterOS, CPU Load / Free Memory / Free HDD (`KiB`/`MiB`/`GiB`).
  - Tile cepat **Hotspot** (`Active`, `Users`, `+ Add`, `+ Generate`) & **PPP** (`Active`, `Profiles`, `Secrets`).
  - **Traffic Monitor** SVG live (polling 3 detik, pilihan interface, Rx/Tx).
  - **Pendapatan (Live Report)** hari ini & bulan ini + **Log Hotspot** dengan filter.

### Layanan
- **Hotspot:**
  - `Users` (filter profil, tambah satuan, generate batch 1–200 voucher mode `vc`/`up` + salin CSV, enable/disable, reset counter, hapus satuan, **Hapus Kedaluwarsa**, **Hapus per Batch**, **Ekspor CSV**).
  - `Profiles` (parsing otomatis metadata `on-login`: *Expired Mode*, *Price*, *Selling Price*, *Validity*).
  - `Active` (putuskan pengguna aktif), `Hosts`, `Cookies`, dan `IP Bindings` (tambah, enable/disable, hapus).
- **Cetak Voucher (`Print Vouchers`):**
  - **Preset Cetak Cepat (`Quick Print`)** dengan aksi **1-klik Buat dan Cetak**.
  - Ringkasan **Voucher per Profil** (`belum dipakai / total`).
  - Dropdown filter **Profile** dan **Comment / Batch**.
  - 3 template cetak: **Kartu Standar**, **Kartu Kecil**, dan **Struk Thermal (58 mm)**.
  - Dukungan **QR Code** offline (`qrious.min.js`) dan **Logo Voucher** kustom (PNG/JPEG/WebP maks 400 KB).
- **Server PPPoE:** Kelola `Secrets`, `Profiles`, dan koneksi `Active`.

### Sistem & Laporan
- **Laporan (`Reports`):**
  - `Laporan Penjualan` dengan **Ringkasan Penjualan Harian** (grafik batang SVG), **Ringkasan per Bulan** (`Buka` / `Hapus Bulan`), tombol dinamis **Hapus Semua / Hapus sesuai Filter** langsung ke MikroTik, dan **Ekspor CSV**.
  - `Log Pengguna` dengan filter tanggal/bulan/tahun dan **Ekspor CSV**.
- **Sistem (`System`):**
  - `Monitor Trafik` live (2 detik).
  - `DHCP Leases` dan `Schedulers` (enable/disable, hapus).
  - `Backup`: buat **`.backup`** (opsional password) & ekspor teks **`.rsc`** dengan penamaan otomatis **`backup-DDMMMYYYY.backup`** / **`export-DDMMMYYYY.rsc`**, serta kelola daftar file di router.
  - `Daya`: **Uji Ping** (TCP latency ms), **Mulai Ulang Router**, dan **Matikan Router** dengan dialog konfirmasi peringatan.

### UI, Bahasa & Kompatibilitas
- **Bahasa:** Toggle **ID | EN** instan (tersimpan di `localStorage`) mengikuti prinsip copywriting ringkas **ASD-STE100**.
- **Ikon:** [Lucide Icons](https://lucide.dev/) dibundel lokal di `public/js/lucide.min.js`.
- **Kompatibel RouterOS v6 & v7:**
  - Normalisasi tanggal otomatis (`src/lib/ros-date.js`) untuk format ROS 6 (`dec/27/2026`), ROS 7 ISO (`2026-12-27`), dan key bulan `owner` (`dec2026`, `Dec2026`, `2026-12`).
  - Penghapusan pengguna kedaluwarsa mendukung `limit-uptime` `1s` (ROS 6) dan `00:00:01` (ROS 7).
  - Penghapusan per batch mendukung `uptime` `00:00:00` (ROS 6) dan `0s` / kosong (ROS 7).
  - Antrean serial pada client RouterOS API (`src/lib/routeros.js`) agar respon pada satu koneksi TCP tidak saling bertukar.

---

## Hosting: Komputer Lokal & VPS

### 1. Komputer Lokal (Windows / Linux / macOS)
**Prasyarat:** Node.js 18+ (disarankan Node.js 20/22/24).

- **Windows (cara cepat):** double-click **`start-mikhmon.bat`** (lihat panduan lengkap di [HOWTO.md](HOWTO.md)).
- **Manual:**
  ```powershell
  cd c:\Users\Iwan\Documents\mikhmon\mikhmon-node
  npm install
  npm start
  ```

Buka di browser: **http://127.0.0.1:3000**

- Agar bisa diakses dari perangkat lain di **LAN yang sama** (HP/laptop lain), jalankan dengan `HOST=0.0.0.0`:
  ```powershell
  $env:HOST="0.0.0.0"; $env:PORT="3000"; npm start
  ```
  Lalu akses dari perangkat lain melalui `http://<IP-Komputer-Lokal>:3000`.
- **Health check:** `http://127.0.0.1:3000/server.html` atau `GET /api/health`
- **Login default:** `admin` / `admin123` *(segera ganti melalui tombol **Ganti Sandi** di sidebar)*

### 2. Hosting di VPS (Ubuntu / Debian)
1. **Install Node.js 20+ & PM2:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt-get install -y nodejs
   sudo npm install -g pm2
   ```
2. **Upload folder `mikhmon-node` ke VPS & install dependency:**
   ```bash
   cd /opt/mikhmon-node
   npm install --omit=dev
   ```
3. **Jalankan dengan PM2 (auto-restart & auto-start saat reboot, gunakan mode fork 1 instance):**
   ```bash
   HOST=127.0.0.1 PORT=3000 TRUST_PROXY=1 COOKIE_SECURE=1 ADMIN_USER=admin ADMIN_PASS='GantiPasswordKuat!' pm2 start src/server.js --name mikhmon-node
   pm2 save
   pm2 startup
   ```
   > **Catatan:** Jangan gunakan PM2 cluster mode karena sesi login dan rate limiter tersimpan di memori. Variabel `ADMIN_PASS` hanya dipakai saat `data/store.json` pertama kali dibuat.
4. **Reverse Proxy Nginx + HTTPS (disarankan):**
   ```nginx
   server {
       listen 80;
       server_name mikhmon.domainanda.com;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```
   Aktifkan SSL gratis dengan `sudo certbot --nginx -d mikhmon.domainanda.com`.
5. **Keamanan VPS ↔ MikroTik:**
   - Gunakan **VPN (WireGuard / OpenVPN / L2TP)** atau **API-SSL (`8729`)** untuk menghubungkan VPS ke RouterOS — **hindari membuka port API `8728` ke internet publik**.
   - Backup rutin folder `data/` (berisi `store.json`, `.secret.key`, dan `logos/`).

### Variabel Environment (Opsional)

| Variabel | Default | Fungsi |
|---|---|---|
| `PORT` | `3000` | Port server HTTP |
| `HOST` | `127.0.0.1` | Alamat bind server |
| `ADMIN_USER` | `admin` | Username admin awal (saat `data/store.json` belum ada) |
| `ADMIN_PASS` | `admin123` | Password admin awal (saat `data/store.json` belum ada) |
| `TRUST_PROXY` | *(kosong)* | Set `1` saat berjalan di belakang Nginx/reverse proxy agar rate limiter & `req.secure` akurat |
| `COOKIE_SECURE` | *(kosong)* | Set `1` untuk memaksa cookie sesi hanya terkirim lewat HTTPS |
| `ROUTEROS_ALLOW_INSECURE_TLS` | *(kosong)* | Set `1` jika mengizinkan sertifikat self-signed API-SSL (`8729`) secara global |

---

## Keamanan
- Password admin di-hash dengan `crypto.scrypt` + salt acak dan diverifikasi menggunakan `timingSafeEqual`.
- Password router MikroTik dienkripsi dengan `AES-256-GCM` (kunci master tersimpan di `data/.secret.key`, diabaikan oleh `.gitignore`).
- Sesi login menggunakan cookie `HttpOnly` dan `SameSite=Lax` (TTL 12 jam).
- Upload logo dibatasi tipe `PNG/JPEG/WebP` maksimal `400 KB` dengan sanitasi nama file (`basename`).
- Seluruh output dinamis di frontend di-escape (`escapeHtml`).

---

## Struktur Proyek

```text
mikhmon-node/
├── data/                    # store.json, .secret.key, logos/ (dibuat otomatis)
├── public/
│   ├── index.html           # Shell SPA & modal
│   ├── styles.css           # Tema terang modern & kompak
│   ├── i18n.js              # Kamus ID / EN (ASD-STE100)
│   ├── app.js               # Auth, sessions, dashboard, navigasi
│   ├── hotspot.js           # Modul Hotspot
│   ├── stage3.js            # Modul PPPoE & System (Traffic, Backup, Ping, Power)
│   ├── stage4.js            # Modul Laporan, Ringkasan Bulan, Quick Print, Voucher
│   ├── server.html          # Health check kompatibel MIKHMON asli
│   └── js/
│       ├── lucide.min.js    # Ikon Lucide offline
│       └── qrious.min.js    # Generator QR Code voucher offline
├── src/
│   ├── server.js            # Entry point Express 5
│   ├── config/store.js      # Penyimpanan JSON atomik + crypto
│   ├── middleware/auth.js   # Middleware sesi cookie HttpOnly
│   ├── lib/
│   │   ├── routeros.js      # Client RouterOS API native Node.js (TCP/TLS)
│   │   └── ros-date.js      # Parser tanggal universal ROS 6 & ROS 7
│   └── routes/
│       ├── api.js           # Health, auth, sessions, logo, dashboard
│       ├── hotspot.js       # Hotspot CRUD, generate, expired, batch delete
│       ├── ppp.js           # PPPoE secrets, profiles, active
│       ├── system.js        # DHCP, traffic, scheduler, backup, export, ping, power
│       ├── reports.js       # Selling, user log, months, resume, vouchers
│       └── quickprint.js    # Quick Print presets
└── package.json
```

---

## Lisensi
**GPL-2.0-or-later** — mengikuti lisensi [MIKHMON](https://laksa19.github.io/) asli karya Laksamadi Guko.
