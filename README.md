# LangkahHijau Mobile

Aplikasi mobile pemantau jejak emisi karbon dari mobilitas kendaraan mahasiswa Universitas Padjadjaran. Aplikasi mencatat perjalanan secara otomatis di latar belakang melalui GPS, membedakan perjalanan yang berkaitan dengan area kampus (**Unpad**) dan perjalanan **Pribadi** menggunakan geofencing, menghitung estimasi emisi karbon berdasarkan profil kendaraan aktif, serta menyimpannya secara *offline-first* sebelum disinkronkan ke server.

Repositori ini merupakan bagian dari ekosistem **LangkahHijau**:
- **Mobile App** (repositori ini): [framework-kita-blur/mobile-langkah-hijau](https://github.com/framework-kita-blur/mobile-langkah-hijau)
- **Backend API**: [framework-kita-blur/backend-langkah-hijau](https://github.com/framework-kita-blur/backend-langkah-hijau)
- **Web Dashboard**: [framework-kita-blur/web-langkah-hijau](https://github.com/framework-kita-blur/web-langkah-hijau)

---

## Unduh Aplikasi (Android)

Ingin langsung mencoba tanpa menjalankan lingkungan pengembangan? Unduh berkas `.apk` terbaru di halaman [Releases](https://github.com/framework-kita-blur/mobile-langkah-hijau/releases).

Langkah awal setelah instalasi:
1. Daftar akun baru (nama, email, NPM, dan pilihan 16 fakultas resmi Unpad) lalu masuk.
2. Buka tab **Kendaraan**, tambahkan minimal satu kendaraan (motor atau mobil, kapasitas mesin/CC, serta jenis bahan bakar), lalu pastikan statusnya **Aktif**.
3. Buka **Pengaturan → Izin aplikasi**, aktifkan izin **GPS** dan **Perekaman Latar Belakang** (pilih **Izinkan sepanjang waktu** pada pengaturan lokasi Android).

---

## Fitur Utama

- **Autentikasi & Akun Mahasiswa**
  - Registrasi dengan validasi NPM dan pemilih standar 16 fakultas Universitas Padjadjaran.
  - Login, penyimpanan token aman menggunakan `expo-secure-store`, tampilan profil, dan ubah kata sandi.
- **Manajemen Kendaraan & Faktor Emisi**
  - Tambah, ubah, hapus, dan pilih kendaraan aktif (`Motorcycle` / `Car`).
  - Perhitungan faktor emisi (`kg CO2e/km`) secara otomatis dari jenis kendaraan, kapasitas mesin (CC), dan jenis bahan bakar (`Pertalite / Gasoline_90`, `Pertamax / Gasoline_92`, `Solar / Diesel`, `Listrik / Electric`).
- **Pelacakan GPS Latar Belakang & Geofencing Kampus**
  - Deteksi sesi perjalanan otomatis saat kecepatan melampaui ambang berkendara dan penutupan sesi otomatis setelah berhenti.
  - Segmentasi perjalanan **Unpad** vs **Pribadi** berdasarkan koordinat awal atau akhir terhadap poligon geofence Kampus Unpad Jatinangor (disinkronkan dari `/api/geofence` dengan poligon bawaan sebagai *fallback*).
- **Offline-First & Sinkronisasi Batch**
  - Riwayat perjalanan, cache kendaraan, dan poligon geofence disimpan secara lokal di `expo-sqlite`.
  - Ringkasan bulanan di tab **Beranda** dan riwayat di tab **Trip** tetap dapat diakses saat offline dan menggabungkan perjalanan yang belum tersinkron.
  - Sinkronisasi otomatis maupun manual ke backend melalui `POST /api/activity/sync`.

---

## Teknologi

- **Framework:** Expo (SDK 58) & React Native (0.88)
- **Routing:** Expo Router (`src/app/`)
- **Bahasa:** TypeScript
- **Penyimpanan Lokal:** `expo-sqlite` & `expo-secure-store`
- **Lokasi & Latar Belakang:** `expo-location` & `expo-task-manager`
- **Build & Distribusi:** EAS Build

---

## Struktur Proyek

```text
src/
├── app/                   # Halaman berbasis Expo Router (login, register, tabs)
│   └── (tabs)/            # home, trip, vehicle, dan settings (profile, permissions)
├── components/            # Komponen UI reusable (Card, Button, TextField, VehicleFormModal, dll.)
├── constants/             # Palet warna, tema, dan aset gambar
├── features/tracking/     # Mesin sesi GPS, kalkulasi emisi, geofence, SQLite, background task
├── hooks/                 # Custom React hooks
├── lib/                   # HTTP client (api.ts), formatter, penyimpanan token
├── providers/             # AuthProvider & lifecycle sesi
├── services/              # Layanan API (auth, vehicle, geofence, sync, data summary)
└── types/                 # Definisi tipe domain (user, vehicle, trip)
```

---

## Menjalankan di Lokal (Pengembangan)

### Prasyarat
- Node.js (disarankan versi LTS) dan `npm`
- Akun Expo untuk build dengan EAS (karena proyek memakai modul native seperti `expo-location`, `expo-task-manager`, `expo-sqlite`, dan `expo-secure-store`)

### Instalasi & Konfigurasi

```bash
git clone https://github.com/framework-kita-blur/mobile-langkah-hijau.git
cd mobile-langkah-hijau
npm install
cp .env.example .env
```

Secara bawaan, `.env.example` mengarah ke backend dev yang sudah di-deploy:

```env
EXPO_PUBLIC_API_URL=https://backend-langkah-hijau-dev.vercel.app
```

Ubah nilai `EXPO_PUBLIC_API_URL` jika ingin mengarahkan aplikasi ke server backend lokal.

### Menjalankan Dev Server

```bash
npx expo start --dev-client -c
```

### Pemeriksaan Kode & Pengujian Mesin Sesi

```bash
# Typecheck
npx tsc --noEmit

# Linting
npx expo lint

# Pengujian unit logika pelacakan, geofencing, dan faktor emisi
npx tsx src/features/tracking/session-engine.check.ts
```

---

## Build APK Android dengan EAS

Pastikan sudah login ke akun Expo (`npx eas-cli@latest login`), lalu pilih profil yang sesuai di `eas.json`:

- **APK mandiri (langsung pakai tanpa server Metro di laptop):**
  ```bash
  npx eas-cli@latest build --profile preview --platform android
  ```
- **Development build (untuk debugging dengan `expo start --dev-client`):**
  ```bash
  npx eas-cli@latest build --profile development --platform android
  ```

---

## Lisensi

Proyek ini menggunakan lisensi yang tercantum pada berkas [LICENSE](./LICENSE).
