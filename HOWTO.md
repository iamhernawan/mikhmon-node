# Panduan Penggunaan (How-To) — MIKHMON Node

Panduan langkah demi langkah untuk menjalankan, mengonfigurasi, dan menggunakan **MIKHMON Node** di komputer lokal (Windows) maupun server.

---

## 1. Menjalankan Aplikasi di Windows

### Cara Cepat (Recommended) — `start-mikhmon.bat`
1. Pastikan **Node.js 18+** sudah terpasang (cek dengan `node -v` di PowerShell/CMD).
2. Buka folder `mikhmon-node`.
3. **Double-click** file **`start-mikhmon.bat`**.
   - Script otomatis mengecek Node.js, menginstall dependensi jika `node_modules` belum ada, membuka browser ke `http://127.0.0.1:3000`, dan menjalankan server.
4. Untuk menghentikan server, tekan **`Ctrl+C`** atau tutup jendela Command Prompt.

> **Tip:** Klik kanan `start-mikhmon.bat` → *Show more options* → *Send to* → *Desktop (create shortcut)* agar mudah dijalankan kapan saja.

### Cara Manual (PowerShell / Terminal)
```powershell
cd c:\Users\Iwan\Documents\mikhmon\mikhmon-node
npm install --omit=dev
npm start
```
Buka browser di **http://127.0.0.1:3000**.

### Akses dari Perangkat Lain (LAN)
```powershell
$env:HOST="0.0.0.0"
$env:PORT="3000"
npm start
```
Akses dari HP/laptop di jaringan Wi-Fi/LAN yang sama melalui `http://<IP-Komputer>:3000`.

---

## 2. Login Pertama & Ganti Password

1. Login menggunakan akun default:
   - Username: `admin`
   - Password: *(default awal `admin123`, atau nilai `ADMIN_PASS` yang Anda set)*
2. Segera klik **Ganti Sandi** di sidebar kiri bawah.
3. Masukkan password lama dan password baru (minimal 6 karakter).
   - Semua sesi login lain di perangkat/browser lain akan otomatis dicabut.

---

## 3. Menyiapkan MikroTik & Menambah Sesi Router

### Persiapan di MikroTik (Winbox / Terminal)
Aktifkan layanan API (disarankan **API-SSL `8729`** jika memakai sertifikat, atau **API `8728`** di LAN terpercaya):

```routeros
/ip service enable api
# atau untuk SSL:
/ip service enable api-ssl
```

> **Catatan TLS/SSL:** Secara default aplikasi memverifikasi sertifikat TLS (`rejectUnauthorized: true`, min `TLSv1.2`). Jika router Anda masih memakai **self-signed certificate**, tambahkan baris berikut di bagian atas `start-mikhmon.bat`:
> ```bat
> set ROUTEROS_ALLOW_INSECURE_TLS=1
> ```

### Menambah Sesi di MIKHMON Node
1. Di halaman **Sesi Router**, klik **+ Tambah Router**.
2. Isi:
   - **Name**: nama sesi (mis. `Rumah Utama`).
   - **Hotspot Name**: nama yang muncul di kartu voucher.
   - **Host**: IP/domain router (mis. `192.168.88.1`).
   - **Port**: `8728` (API) atau `8729` (API-SSL).
   - **Username / Password**: user MikroTik dengan akses API.
   - **DNS Name**: alamat login hotspot (mis. `hotspot.local`) untuk QR Code voucher.
   - **Currency** (`Rp`) dan **Interface** default trafik (mis. `ether1`).
3. Simpan, lalu klik **Test** untuk memastikan koneksi berhasil, dan **Open Dashboard**.

---

## 4. Menggunakan Fitur Utama

### Membuat & Mencetak Voucher
1. Masuk ke **Hotspot** → tab **Users** → **+ Generate** (untuk batch 1–200 voucher) atau **+ Add User** (satuan).
   - Mode `vc`: username = password.
   - Mode `up`: username dan password acak berbeda.
2. Untuk mencetak, buka **Print Vouchers** (atau **Reports** → **Print Vouchers**).
3. Pilih **Profile**, **Batch/Comment**, template (**Default**, **Small**, atau **Thermal 58mm**), aktifkan **QR Code** jika perlu, dan unggah **Logo** (PNG/JPEG/WebP maks 400 KB).
4. Klik **Print**.

### Preset Cetak Cepat (`Quick Print`)
1. Di halaman **Print Vouchers**, klik **+ Add Preset** pada bagian *Quick Print Presets*.
2. Isi nama paket, profil, jumlah per klik, limit waktu, harga, dan komentar.
3. Setelah tersimpan, klik tombol **Jalankan** pada preset untuk langsung generate + membuka tampilan cetak.

### Laporan Penjualan & Log
1. Buka menu **Reports** → **Selling Report** atau **User Log**.
2. Filter berdasarkan hari, bulan, atau tahun.
3. Gunakan **Export CSV** untuk mengunduh laporan (sudah dilindungi dari *CSV Formula Injection*).
4. Untuk menghapus data penjualan di MikroTik, pilih bulan atau gunakan tombol hapus sesuai filter.

### Backup & Sistem
1. Buka menu **System**:
   - **Traffic Monitor**: grafik Rx/Tx live (2 detik).
   - **DHCP Leases** & **Schedulers**: pantau atau enable/disable/hapus scheduler.
   - **Backup**: simpan file `.backup` (opsional password) atau ekspor `.rsc` langsung di router.
   - **Power**: **Uji Ping** (ke host/port sesi), **Reboot**, atau **Shutdown**.

---

## 5. Variabel Environment (Opsional)

| Variabel | Default | Fungsi |
| --- | --- | --- |
| `PORT` | `3000` | Port server HTTP |
| `HOST` | `127.0.0.1` | Alamat bind server (`0.0.0.0` untuk akses LAN) |
| `ADMIN_USER` | `admin` | Username admin awal (saat `data/store.json` belum ada) |
| `ADMIN_PASS` | `admin123` | Password admin awal |
| `TRUST_PROXY` | *(kosong)* | Set `1` jika dijalankan di belakang reverse proxy (Nginx/Caddy) |
| `COOKIE_SECURE` | *(kosong)* | Set `1` untuk memaksa cookie hanya terkirim lewat HTTPS |
| `ROUTEROS_ALLOW_INSECURE_TLS` | *(kosong)* | Set `1` jika RouterOS API-SSL memakai sertifikat *self-signed* |

---

## 6. Troubleshooting Singkat

| Masalah | Solusi |
| --- | --- |
| `Node.js tidak ditemukan` | Install Node.js LTS dari https://nodejs.org lalu buka ulang `start-mikhmon.bat`. |
| Port `3000` sudah dipakai | Tutup proses lama atau ubah `set PORT=3001` di `start-mikhmon.bat`. |
| Gagal koneksi API-SSL (error sertifikat) | Router memakai *self-signed certificate*; set `ROUTEROS_ALLOW_INSECURE_TLS=1`. |
| `429 Too many login attempts` | Rate limiter aktif (maks 10 percobaan / 15 menit). Tunggu hingga reset atau restart server. |
| `403 Origin mismatch` saat akses via domain/IP lain | Pastikan mengakses aplikasi melalui URL host yang sama (bukan embed/proxy tanpa header `Host`). |
| Reset password admin lupa | Hentikan server, hapus `data/store.json` (data sesi router akan ikut terreset — backup dulu jika perlu), lalu jalankan ulang server. |
