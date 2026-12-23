# Orinesia Store Visit

Web statis (GitHub Pages) untuk kunjungan toko. Login Google, data ke Google Sheet, foto ke Google Drive.

## Pasang (sekali saja)

### 1. Google Sheet dan folder foto
1. Upload `Template Store Visit.xlsx` ke Drive, buka, lalu **File > Save as Google Sheets**.
2. Buat folder Drive `Store Visit - Foto`.
3. Share Sheet **dan** folder ke email tiap anggota tim sebagai **Editor**.
4. Catat ID Sheet (bagian di URL setelah `/d/`) dan ID folder (bagian setelah `/folders/`).

### 2. GitHub Pages
1. Buat repo baru, upload `index.html`, `app.js`, `config.js`, `logo.png`, `README.md`. Jangan upload file template.
2. **Settings > Pages > Deploy from a branch > main / (root)**.
3. Alamat web: `https://USERNAME.github.io/NAMA-REPO/`

### 3. Google Cloud (console.cloud.google.com)
1. Buat project baru.
2. **APIs & Services > Library**: aktifkan **Google Sheets API** dan **Google Drive API**.
3. **Google Auth Platform**: isi nama app. Audience: **Internal** kalau tim pakai Google Workspace. Kalau Gmail biasa, pilih **External**, biarkan status **Testing**, lalu tambahkan email tim di **Test users**.
4. **Clients > Create client > Web application**. Authorized JavaScript origins: `https://USERNAME.github.io` (tanpa nama repo).
5. Salin Client ID.

### 4. Isi config.js
Masukkan Client ID, ID Sheet, dan ID folder, lalu commit. Tunggu 1-2 menit.

## Catatan
- Buka di Chrome atau Safari, bukan dari browser dalam WhatsApp/Instagram.
- Mengeluarkan orang: cabut share Sheet dan folder, hapus dari Test users.
- Login berlaku sekitar 1 jam, setelah itu Google minta konfirmasi lagi.
