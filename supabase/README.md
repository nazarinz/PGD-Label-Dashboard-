# Penyimpanan dashboard di Supabase

1. Buka SQL Editor di proyek Supabase yang akan dipakai. Jalankan isi `migrations/202612140001_dashboard_uploads.sql`.
2. Buat akun aplikasi melalui **Authentication → Users**. Salin User UID, lalu beri peran `editor` untuk pengguna yang boleh mengimpor laporan atau `viewer` untuk pengguna yang boleh membaca data.

   ```sql
   insert into public.pgd_dashboard_members (user_id, role)
   values ('GANTI-DENGAN-USER-UID', 'editor')
   on conflict (user_id) do update set role = excluded.role;
   ```

3. Atur `VITE_SUPABASE_URL` dan `VITE_SUPABASE_PUBLISHABLE_KEY` dengan nilai Project URL dan Publishable Key dari Supabase. Buat ulang build dengan `npm run build`, lalu jalankan `npm run start`. Gunakan Publishable Key untuk aplikasi browser.
4. Masuk menggunakan akun aplikasi. Dari **Update Data**, unggah laporan printer/material terlebih dahulu, lalu daily printing, lalu tracking. Klik **Terapkan Data ke Dashboard** untuk setiap file, dan muat ulang halaman untuk mengecek hasilnya.

Setiap impor yang berhasil menyimpan data aktif dan riwayat unggahan sebagai satu versi di Supabase. Jika sesi lain sudah mengimpor data, muat ulang sebelum mencoba lagi. Simpan file Excel asli di lokasi penyimpanan tim. Versi ini menyimpan hasil olahan Excel di database saat impor. Perubahan di layar di luar proses impor belum memiliki sinkronisasi Supabase tersendiri.
